// خادم محاكاة لـ PostgREST + GoTrue (مجموعة جزئية كافية للتطبيق) لاختبار العميل الحقيقي supabase-js
// دون شبكة. يطبّق القيود الفريدة المهمة. لا يطبّق RLS (يُتحقق منها على قاعدة البيانات الحقيقية بشكل منفصل).
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PK = {};                       // الافتراضي id
const UNIQUE = {                     // قيود فريدة (أعمدة)
  source_files: [['sha256']], extracted_messages: [['conversation_id', 'fingerprint']],
  extraction_records: [['run_id', 'dedupe_key']], processing_jobs: [['file_id']], duplicate_candidates: [['a_id', 'b_id']],
};
const PARTIAL = {                    // فهارس فريدة جزئية: [أعمدة, شرط]
  advertiser_prices: [[['advertiser_id', 'slot'], (r) => r.verification === 'approved' && ['home', 'onsite'].includes(r.slot)]],
  advertiser_platforms: [[['platform', 'handle_norm'], (r) => r.handle_norm != null && r.deleted_at == null]],
};
const DEFAULTS = {
  advertisers: () => ({ status: 'initial', merged_into_id: null, deleted_at: null, created_at: new Date().toISOString() }),
  extraction_records: () => ({ status: 'pending', created_at: new Date().toISOString() }),
  review_queue: () => ({ status: 'open', created_at: new Date().toISOString() }),
  advertiser_prices: () => ({ currency: 'SAR', price_kind: 'unspecified', subject: 'unspecified', verification: 'inferred', slot: 'note', note_label: null, created_at: new Date().toISOString() }),
  advertiser_platforms: () => ({ deleted_at: null, followers: null, followers_as_of: null }),
  duplicate_candidates: () => ({ decision: 'pending' }),
  source_files: () => ({ state: 'uploaded' }),
};

export function startFake({ users = {}, profiles = {}, tables = {} } = {}) {
  const db = new Proxy({ profiles: Object.values(profiles), app_settings: [{ id: true, my_names: [], retention_days: null }], ...Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, [...v]])) }, { get: (t, k) => (typeof k === 'string' ? (t[k] ??= []) : t[k]) });
  const log = []; const state = { fail: null, capture: null };
  const tbl = (n) => (db[n] ??= []);

  const parseFilter = (key, val) => {
    const m = /^(not\.)?(eq|neq|gt|gte|lt|lte|in|is|like|ilike)\.(.*)$/.exec(val); if (!m) return null;
    const [, neg, op, arg] = m;
    const cast = (x, ref) => (typeof ref === 'number' ? Number(x) : typeof ref === 'boolean' ? x === 'true' : x);
    const fn = (row) => {
      const v = row[key];
      let r;
      switch (op) {
        case 'eq': r = v != null && String(v) === arg; break;
        case 'neq': r = v == null || String(v) !== arg; break;
        case 'gt': r = v > cast(arg, v); break; case 'gte': r = v >= cast(arg, v); break;
        case 'lt': r = v < cast(arg, v); break; case 'lte': r = v <= cast(arg, v); break;
        case 'in': r = arg.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, '')).includes(String(v)); break;
        case 'is': r = arg === 'null' ? v == null : arg === 'true' ? v === true : v === false; break;
        case 'like': case 'ilike': r = new RegExp('^' + arg.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*|%/g, '.*') + '$', op === 'ilike' ? 'i' : '').test(String(v ?? '')); break;
      }
      return neg ? !r : r;
    };
    return fn;
  };
  const filters = (q) => [...q.entries()].filter(([k]) => !['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)).map(([k, v]) => parseFilter(k, v)).filter(Boolean);
  const pick = (rows, sel) => (!sel || sel === '*' ? rows : rows.map((r) => Object.fromEntries(sel.split(',').map((c) => [c.trim(), r[c.trim()]]))));
  const violates = (table, row, ignoreIdx) => {
    for (const cols of UNIQUE[table] ?? []) if (tbl(table).some((x, i) => i !== ignoreIdx && cols.every((c) => x[c] != null && x[c] === row[c]))) return cols.join(',');
    for (const [cols, cond] of PARTIAL[table] ?? []) if (cond(row) && tbl(table).some((x, i) => i !== ignoreIdx && cond(x) && cols.every((c) => x[c] === row[c]))) return cols.join(',');
    return null;
  };
  const err = (res, code, message, status = 409) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ code, message, details: null, hint: null })); };

  const mkToken = (u) => {
    const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    return { access_token: `${b({ alg: 'HS256' })}.${b({ sub: u.id, exp, role: 'authenticated', email: u.email })}.sig`, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r-' + u.id, user: { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } };
  };
  const userOf = (req) => { try { const sub = JSON.parse(Buffer.from(req.headers.authorization.split(' ')[1].split('.')[1], 'base64url')).sub; return Object.values(users).find((u) => u.id === sub); } catch { return null; } };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'); const body = await new Promise((r) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => r(s)); });
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'content-range' };
    for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    log.push(`${req.method} ${url.pathname}${url.search}`);
    if (state.fail && state.fail.test(`${req.method} ${url.pathname}`)) { res.writeHead(state.failStatus ?? 503, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ message: 'offline', code: state.failCode })); }

    if (url.pathname.startsWith('/__db/')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(tbl(url.pathname.slice(6)))); }   // للاختبارات فقط
    if (url.pathname === '/auth/v1/token') {
      const b = JSON.parse(body || '{}'); const u = users[b.email];
      if (!u || u.password !== b.password) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' })); }
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(mkToken(u)));
    }
    if (url.pathname === '/auth/v1/user') { const u = userOf(req); res.writeHead(u ? 200 : 401, { 'content-type': 'application/json' }); return res.end(JSON.stringify(u ? { id: u.id, email: u.email, aud: 'authenticated' } : { msg: 'no' })); }
    if (url.pathname === '/auth/v1/logout') { res.writeHead(204); return res.end(); }

    const rp = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(url.pathname);
    if (rp) {
      // تقريب مبسّط لدالتي الدمج/التراجع لاختبار الواجهة فقط. المنطق الحقيقي (بما فيه التراجع المطابق تمامًا والحراسة) مُختبر داخل Postgres.
      if (!userOf(req)) return err(res, '42501', 'permission denied', 401);
      const b = JSON.parse(body || '{}'); const adv = (id) => tbl('advertisers').find((a) => a.id === id);
      const out = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
      if (rp[1] === 'merge_advertisers') {
        const k = adv(b.p_keep), d = adv(b.p_drop);
        if (!k || !d || k === d) return err(res, 'P0002', 'advertiser not found', 404);
        if (k.merged_into_id || d.merged_into_id) return err(res, '55000', 'advertiser already merged or deleted', 409);
        const moved = { records: [] };
        for (const r of tbl('extraction_records')) if (r.advertiser_id === d.id) { r.advertiser_id = k.id; moved.records.push(r.id); }
        d.merged_into_id = k.id;
        const log = { id: crypto.randomUUID(), from_id: d.id, into_id: k.id, moved, merged_at: new Date().toISOString(), undone_at: null }; tbl('merge_log').push(log);
        for (const c of tbl('duplicate_candidates')) if (c.a_id === [k.id, d.id].sort()[0] && c.b_id === [k.id, d.id].sort()[1]) c.decision = 'merge';
        return out(200, { log_id: log.id, moved });
      }
      if (rp[1] === 'unmerge_advertisers') {
        const log = tbl('merge_log').find((l) => l.id === b.p_log); if (!log) return err(res, 'P0002', 'merge log not found', 404);
        if (log.undone_at) return err(res, '55000', 'merge already undone', 409);
        for (const r of tbl('extraction_records')) if (log.moved.records.includes(r.id)) r.advertiser_id = log.from_id;
        adv(log.from_id).merged_into_id = null; log.undone_at = new Date().toISOString();
        for (const c of tbl('duplicate_candidates')) if (c.a_id === [log.from_id, log.into_id].sort()[0] && c.b_id === [log.from_id, log.into_id].sort()[1]) c.decision = 'pending';
        return out(200, { log_id: log.id });
      }
      return err(res, 'PGRST202', 'function not found', 404);
    }
    const m = /^\/rest\/v1\/([a-z_]+)$/.exec(url.pathname);
    if (!m) { res.writeHead(404); return res.end('nf'); }
    const table = m[1]; const q = url.searchParams; const prefer = req.headers.prefer ?? '';
    if (state.capture && ['POST', 'PATCH'].includes(req.method)) state.capture.push({ method: req.method, table, query: Object.fromEntries(q), prefer, body: JSON.parse(body || 'null') });
    const json = (status, data, extra = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...extra }); res.end(data === undefined ? '' : JSON.stringify(data)); };
    if (!userOf(req)) return err(res, '42501', 'permission denied for table ' + table, 401);

    if (req.method === 'GET' || req.method === 'HEAD') {
      let rows = tbl(table).filter((r) => filters(q).every((f) => f(r)));
      const ord = q.get('order'); if (ord) for (const part of ord.split(',').reverse()) { const [c, d = 'asc'] = part.split('.'); rows = [...rows].sort((a, b) => ((a[c] ?? '') > (b[c] ?? '') ? 1 : (a[c] ?? '') < (b[c] ?? '') ? -1 : 0) * (d === 'desc' ? -1 : 1)); }
      const total = rows.length; const off = +(q.get('offset') ?? 0); const lim = q.get('limit') != null ? +q.get('limit') : 1000;
      rows = rows.slice(off, off + Math.min(lim, 1000));
      const cr = `${rows.length ? off : '*'}${rows.length ? '-' + (off + rows.length - 1) : ''}/${/count=/.test(prefer) ? total : '*'}`;
      const wantObj = /vnd.pgrst.object/.test(req.headers.accept ?? '');
      if (wantObj) { if (rows.length !== 1) return err(res, 'PGRST116', 'JSON object requested, multiple (or no) rows returned', 406); return json(200, pick(rows, q.get('select'))[0], { 'content-range': cr }); }
      if (req.method === 'HEAD') { res.writeHead(200, { 'content-range': cr }); return res.end(); }
      return json(200, pick(rows, q.get('select')), { 'content-range': cr });
    }
    if (req.method === 'POST') {
      const input = JSON.parse(body || '[]'); const list = Array.isArray(input) ? input : [input];
      const conflictCols = (q.get('on_conflict') ?? 'id').split(','); const merge = /merge-duplicates/.test(prefer), ignore = /ignore-duplicates/.test(prefer);
      const out = []; const staged = [];
      for (const raw of list) {
        const row = { ...(DEFAULTS[table]?.() ?? {}), ...raw }; if (!row.id && !['processing_jobs', 'app_settings'].includes(table)) row.id = crypto.randomUUID();
        const idx = tbl(table).findIndex((x) => conflictCols.every((c) => x[c] != null && x[c] === row[c]));
        const idx2 = staged.findIndex((x) => conflictCols.every((c) => x[c] != null && x[c] === row[c]));
        if (idx >= 0 || idx2 >= 0) {
          if (ignore) continue;
          if (merge && idx >= 0) { const merged = { ...tbl(table)[idx], ...raw }; const v = violates(table, merged, idx); if (v) return err(res, '23505', `duplicate key value violates unique constraint (${v})`); staged.push({ idx, row: merged }); out.push(merged); continue; }
          return err(res, '23505', 'duplicate key value violates unique constraint (' + conflictCols.join(',') + ')');
        }
        const v = violates(table, row, -1) ?? (() => { const o = staged.find((s) => s.idx < 0 && (UNIQUE[table] ?? []).some((cols) => cols.every((c) => s.row[c] != null && s.row[c] === row[c]))); return o ? 'dup-in-batch' : null; })();
        if (v) return err(res, '23505', `duplicate key value violates unique constraint (${v})`);
        staged.push({ idx: -1, row }); out.push(row);
      }
      for (const s of staged) { if (s.idx >= 0) tbl(table)[s.idx] = s.row; else tbl(table).push(s.row); }
      return /return=representation/.test(prefer) ? json(201, pick(out, q.get('select'))) : json(201);
    }
    if (req.method === 'PATCH') {
      const patch = JSON.parse(body); const hit = [];
      tbl(table).forEach((r, i) => { if (filters(q).every((f) => f(r))) { const n = { ...r, ...patch }; const v = violates(table, n, i); if (v) hit.push({ v }); else hit.push({ i, n }); } });
      const bad = hit.find((h) => h.v); if (bad) return err(res, '23505', `duplicate key value violates unique constraint (${bad.v})`);
      hit.forEach((h) => { tbl(table)[h.i] = h.n; });
      return /return=representation/.test(prefer) ? json(200, pick(hit.map((h) => h.n), q.get('select'))) : json(204);
    }
    if (req.method === 'DELETE') { const before = tbl(table).length; db[table] = tbl(table).filter((r) => !filters(q).every((f) => f(r))); return json(204, undefined, { 'x-deleted': String(before - db[table].length) }); }
    res.writeHead(405); res.end();
  });

  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => { server.unref(); resolve({ state, url: `http://127.0.0.1:${server.address().port}`, db, log, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }), server }); }));
}

/** عميل supabase-js الحقيقي (من الحزمة المضمّنة في web/vendor) موجّه إلى الخادم الوهمي */
export async function makeClient(url, email = 'owner@test', password = 'pw') {
  const vm = await import('node:vm'); const code = fs.readFileSync(path.resolve(import.meta.dirname, '../../web/vendor/supabase.js'), 'utf8');
  const ctx = { ...globalThis }; const sup = vm.runInThisContext(code + '\n;supabase');
  const sb = sup.createClient(url, 'test-key', { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw error;
  return sb;
}
