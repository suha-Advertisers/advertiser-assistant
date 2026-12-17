// الاستيراد: ملف -> تحليل بالمحرك -> حفظ idempotent في Supabase على دفعات مع مؤشر استكمال.
// لا يعتمد على المتصفح عدا crypto.subtle؛ يُمرَّر عميل Supabase من الخارج فيُختبر في Node.
import { parseWhatsAppExport } from '../../src/engine/whatsapp.mjs';
import { extractAll, runJob, newJob, toJobRow } from '../../src/engine/pipeline.mjs';
import { buildInitialAdvertiser, completeness } from '../../src/engine/initial.mjs';
import { parseWorkbook, advertiserToRecords } from '../../src/engine/excel.mjs';
import { normalizeArabic, normalizeHandle } from '../../src/engine/normalize.mjs';
import { redactSensitive } from '../../src/engine/sensitive.mjs';
import { sha256Hex, detUuid } from './ids.js';
import { detectArea } from './areas.js';
import { looksGarbled } from './screenshot.js';

export const ENGINE_VERSION = 'rules-2026.12';
// ملف واتساب لا يحمل منطقة زمنية. افتراض معلن: توقيت السعودية.
export const EXPORT_TZ_OFFSET = '+03:00';
const PAGE = 1000;

/** يرمي خطأ مقروءًا إن فشل طلب Supabase (نحافظ على code ليعرف المحرك أي أخطاء لا تُعاد). */
export function must({ data, error }, what = 'request') {
  if (error) { const e = new Error(`${what}: ${error.message}`); e.code = error.code; throw e; }
  return data;
}
// أخطاء لا فائدة من إعادتها (صلاحيات/قيود): 42501 RLS، 23xxx قيود، PGRST3xx/JWT
export const isRetryable = (e) => !(e?.code && /^(42501|23\d{3}|PGRST3|PGRST1)/.test(String(e.code)));

// ---------- خطط تحليل (نقية، بلا شبكة) ----------
export function planWhatsApp({ text, fileName, myNames }) {
  const parsed = parseWhatsAppExport(text, { myNames, fileName });
  const records = extractAll(parsed.messages);
  const initial = buildInitialAdvertiser({ title: parsed.title, senders: parsed.senders, myNames, records });
  return { parsed, records, initial };
}

export function messageRow(m, conversation_id) {
  const body = redactSensitive(m.isSystem ? m.body : m.text).text;   // البيانات البنكية لا تُحفظ في الرسائل
  return {
    conversation_id, sent_at: m.sentAt ? `${m.sentAt}${EXPORT_TZ_OFFSET}` : null, sender: m.sender,
    direction: m.direction, body, has_attachment: m.hasAttachment, fingerprint: m.fingerprint,
  };
}

export function recordRow(r, ctx) {
  return {
    run_id: ctx.run_id, file_id: ctx.file_id, conversation_id: ctx.conversation_id ?? null,
    message_id: r.message_fingerprint ? (ctx.fpToId?.get(r.message_fingerprint) ?? null) : null,
    source_ref: r.source_ref ?? (r.message_ordinal != null ? `msg#${r.message_ordinal}` : null),
    advertiser_id: r.advertiser_id ?? ctx.advertiser_id ?? null,
    field: r.field, value_json: r.value, quote: r.quote, confidence: r.confidence, status: 'pending',
    dedupe_key: r.dedupe_key, source_date: r.message_fingerprint ? (ctx.fpToDate?.get(r.message_fingerprint) ?? null) : null,
  };
}

const ISSUE_AR = {
  label_without_url: 'نص في خانة الرابط بلا رابط فعلي (تعذّر استخراج الحساب)', invalid_url: 'رابط غير صالح',
  ambiguous_name_in_companion_sheet: 'الاسم يطابق أكثر من معلن في الورقة الرئيسية', no_match_in_main_sheet: 'لا يوجد معلن بهذا الاسم في الورقة الرئيسية',
  ambiguous_number: 'رقم المتابعين غير واضح (قد يكون ألفًا أو عددًا كاملًا)', complex_text: 'سعر مكتوب بنص مركّب لا يمكن حسمه آليًا', invalid_or_out_of_range: 'قيمة غير صالحة أو خارج النطاق المعقول',
};
const COL_AR = { home: 'سعر منزلي', onsite: 'سعر حضوري' };
const reasonText = (ref, iss) => `${ref} | ${COL_AR[iss.column] ?? iss.column ?? ''}${iss.column ? ': ' : ''}${ISSUE_AR[iss.issue] ?? iss.issue}${iss.raw ? ` — «${String(iss.raw).slice(0, 80)}»` : ''}`;

const nameRows = async (advId, display, aliases, norm = normalizeArabic) => [
  { id: await detUuid(`${advId}:n:${display}`), advertiser_id: advId, value: display, value_norm: norm(display), kind: 'primary' },
  ...(await Promise.all(aliases.map(async (a) => ({ id: await detUuid(`${advId}:n:${a}`), advertiser_id: advId, value: a, value_norm: norm(a), kind: 'alias' })))),
];

// ---------- مشترك: مهمة معالجة قابلة للاستكمال ----------
async function loadJob(sb, fileId) {
  const row = must(await sb.from('processing_jobs').select('*').eq('file_id', fileId).maybeSingle(), 'load job');
  if (!row) return newJob();
  const c = row.cursor ?? {};
  return { state: row.state, phase: c.phase ?? 'messages', cursor: { messages: c.messages ?? 0, records: c.records ?? 0 }, attempts: row.attempts ?? 0, error_code: row.error_code, last_heartbeat: row.last_heartbeat };
}
const saveJob = async (sb, fileId, job) => must(await sb.from('processing_jobs').upsert(toJobRow(fileId, job), { onConflict: 'file_id' }), 'save job');

async function loadFingerprintMap(sb, conversationId) {
  const map = new Map();
  for (let from = 0; ; from += PAGE) {
    const rows = must(await sb.from('extracted_messages').select('id,fingerprint').eq('conversation_id', conversationId).order('id').range(from, from + PAGE - 1), 'load messages');
    rows.forEach((r) => map.set(r.fingerprint, r.id));
    if (rows.length < PAGE) return map;
  }
}

/** ينفّذ الحفظ على دفعات ويحدّث حالة الملف والمهمة. يعيد {state, job}. */
async function drive(sb, { fileId, runId, messageRows, recordItems, makeRow, conversationId, size, retry, shouldStop, onProgress }) {
  let job = await loadJob(sb, fileId);
  if (job.state === 'done') return { state: 'done', job };
  must(await sb.from('source_files').update({ state: 'processing' }).eq('id', fileId), 'file state');
  const ctx = { fpToId: new Map() };
  const saveMessages = async (batch) => { must(await sb.from('extracted_messages').upsert(batch, { onConflict: 'conversation_id,fingerprint', ignoreDuplicates: true }), 'save messages'); };
  const saveRecords = async (batch) => {
    if (conversationId && !ctx.loaded) { ctx.fpToId = await loadFingerprintMap(sb, conversationId); ctx.loaded = true; }
    must(await sb.from('extraction_records').upsert(batch.map((r) => makeRow(r, ctx.fpToId)), { onConflict: 'run_id,dedupe_key', ignoreDuplicates: true }), 'save records');
  };
  const snap = { ...job, cursor: { ...job.cursor } };
  const progress = (p) => {
    snap.phase = p.phase; snap.cursor[p.phase === 'messages' ? 'messages' : 'records'] = p.cursor; snap.state = 'processing';
    saveJob(sb, fileId, snap).catch(() => {});          // أفضل جهد: الحفظ idempotent فالمؤشر تحسين لا شرط صحة
    onProgress?.({ ...p, messagesTotal: messageRows.length, recordsTotal: recordItems.length });
  };
  const out = await runJob(job, { messages: messageRows, records: recordItems, saveMessages, saveRecords, size, retry: { isRetryable, ...retry }, shouldStop, onProgress: progress });
  await saveJob(sb, fileId, out);
  const fileState = out.state === 'done' ? 'done' : out.state;      // paused | failed
  must(await sb.from('source_files').update({ state: fileState }).eq('id', fileId), 'file state');
  if (out.state === 'done') must(await sb.from('extraction_runs').update({ finished_at: new Date().toISOString() }).eq('id', runId), 'run finish');
  return { state: out.state, job: out, error: out.error_code };
}

async function existingFile(sb, sha) {
  return must(await sb.from('source_files').select('id,state,name').eq('sha256', sha).maybeSingle(), 'check file');
}

// ---------- واتساب ----------
export async function ingestWhatsApp(sb, { name, bytes, myNames, size = 50, retry, shouldStop, onProgress }) {
  const sha = await sha256Hex(bytes);
  const prior = await existingFile(sb, sha);
  if (prior?.state === 'done') return { status: 'already_imported', fileId: prior.id, name: prior.name };

  const text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
  const plan = planWhatsApp({ text, fileName: name, myNames });
  const fileId = await detUuid(`${sha}:file`), convId = await detUuid(`${sha}:conv`), runId = await detUuid(`${sha}:run`), advId = await detUuid(`${sha}:adv`);

  must(await sb.from('source_files').upsert({ id: fileId, sha256: sha, name, file_type: 'whatsapp_txt', size_bytes: bytes.byteLength, state: 'queued' }, { onConflict: 'id', ignoreDuplicates: true }), 'save file');
  must(await sb.from('advertisers').upsert({ id: advId, display_name: plan.initial.display_name, status: plan.initial.status }, { onConflict: 'id', ignoreDuplicates: true }), 'save advertiser');
  must(await sb.from('advertiser_names').upsert(await nameRows(advId, plan.initial.display_name, plan.initial.aliases), { onConflict: 'id', ignoreDuplicates: true }), 'save names');
  const others = plan.parsed.senders.filter((s) => s && !(myNames ?? []).map(normalizeArabic).includes(normalizeArabic(s)));
  must(await sb.from('source_conversations').upsert({ id: convId, file_id: fileId, title: plan.parsed.title, owner_hint: plan.initial.display_name, owner_advertiser_id: advId, link_status: 'probable', is_group: others.length > 1, message_count: plan.parsed.messages.length }, { onConflict: 'id', ignoreDuplicates: true }), 'save conversation');
  must(await sb.from('extraction_runs').upsert({ id: runId, file_id: fileId, engine_version: ENGINE_VERSION, method: 'rules' }, { onConflict: 'id', ignoreDuplicates: true }), 'save run');

  const fpToDate = new Map(plan.parsed.messages.map((m) => [m.fingerprint, m.sentAt ? `${m.sentAt}${EXPORT_TZ_OFFSET}` : null]));
  const r = await drive(sb, {
    fileId, runId, conversationId: convId, size, retry, shouldStop, onProgress,
    messageRows: plan.parsed.messages.map((m) => messageRow(m, convId)),
    recordItems: plan.records,
    makeRow: (rec, fpToId) => recordRow(rec, { run_id: runId, file_id: fileId, conversation_id: convId, advertiser_id: advId, fpToId, fpToDate }),
  });
  return { status: r.state, fileId, advertiserId: advId, error: r.error, summary: { messages: plan.parsed.messages.length, records: plan.records.length, missing: plan.initial.missing, dateOrderAmbiguous: plan.parsed.dateOrderAmbiguous } };
}

// ---------- إكسل ----------
export async function ingestExcel(sb, { name, bytes, sheets, size = 50, retry, shouldStop, onProgress, parseOpts }) {
  const sha = await sha256Hex(bytes);
  const prior = await existingFile(sb, sha);
  if (prior?.state === 'done') return { status: 'already_imported', fileId: prior.id, name: prior.name };

  const wb = parseWorkbook(sheets, parseOpts ?? {});
  const fileId = await detUuid(`${sha}:file`), runId = await detUuid(`${sha}:run`);
  const isCsv = /\.csv$/i.test(name);
  must(await sb.from('source_files').upsert({ id: fileId, sha256: sha, name, file_type: isCsv ? 'csv' : 'excel', size_bytes: bytes.byteLength, state: 'queued' }, { onConflict: 'id', ignoreDuplicates: true }), 'save file');
  must(await sb.from('extraction_runs').upsert({ id: runId, file_id: fileId, engine_version: ENGINE_VERSION, method: 'rules' }, { onConflict: 'id', ignoreDuplicates: true }), 'save run');

  const items = []; const advRows = []; const names = []; const queue = [];
  // اسم الملف يحدد منطقة كل من فيه («بلوقرز غرب الرياض» => غرب الرياض). الأعمدة داخل الورقة لا يقرؤها المحرك، فهذا مصدر التصنيف.
  const area = detectArea(name);
  for (const a of wb.advertisers) {
    const advId = await detUuid(`${sha}:adv:${a.source_ref}`);
    const recs = advertiserToRecords(a).map((r) => ({ ...r, advertiser_id: advId }));
    if (area) recs.push({ field: 'location', value: { kind: 'residence', region_slug: area.region_slug, city: area.city, neighborhood: null, source: 'filename' }, quote: `اسم الملف: ${name}`, confidence: 0.75, source_ref: a.source_ref, dedupe_key: `xl|${a.source_ref}|filename-location`, advertiser_id: advId });
    const c = completeness(recs);
    advRows.push({ id: advId, display_name: a.name, status: c.status });
    names.push(...await nameRows(advId, a.name, []));
    items.push(...recs);
    for (const [k, iss] of (a.issues ?? []).entries()) {
      queue.push({ id: await detUuid(`${sha}:q:${a.source_ref}:${k}`), item_type: 'excel_issue', item_id: advId, status: 'open', reason: reasonText(a.source_ref, iss) });
    }
  }
  for (const [k, iss] of wb.issues.entries()) {
    const target = advRows.find((x) => x.display_name === wb.advertisers.find((a) => a.source_ref === iss.source_ref)?.name);
    if (target) queue.push({ id: await detUuid(`${sha}:qs:${k}`), item_type: 'excel_issue', item_id: target.id, status: 'open', reason: reasonText(iss.source_ref, { issue: iss.issue }) });
  }
  for (let i = 0; i < advRows.length; i += size) must(await sb.from('advertisers').upsert(advRows.slice(i, i + size), { onConflict: 'id', ignoreDuplicates: true }), 'save advertisers');
  for (let i = 0; i < names.length; i += size) must(await sb.from('advertiser_names').upsert(names.slice(i, i + size), { onConflict: 'id', ignoreDuplicates: true }), 'save names');
  for (let i = 0; i < queue.length; i += size) must(await sb.from('review_queue').upsert(queue.slice(i, i + size), { onConflict: 'id', ignoreDuplicates: true }), 'save review queue');

  const r = await drive(sb, {
    fileId, runId, conversationId: null, size, retry, shouldStop, onProgress, messageRows: [], recordItems: items,
    makeRow: (rec) => recordRow(rec, { run_id: runId, file_id: fileId }),
  });
  return { status: r.state, fileId, error: r.error, summary: { area: area ? { label: area.label, region_slug: area.region_slug, city: area.city } : null, advertisers: wb.advertisers.length, records: items.length, reviewItems: queue.length, skipped_sheets: wb.skipped_sheets, unmapped_headers: wb.unmapped_headers } };
}

// ---------- لقطات الشاشة ----------
// file_type='pasted': القيد في القاعدة لا يتضمن «image»، والنص المستخرج من صورة هو في الحقيقة نص لُصق من صورة (لا تغيير في المخطط).
// الصورة الأصلية لا تُرفع ولا تُحفظ: المحفوظ فقط النص (بعد حجب البيانات البنكية) والأدلة المستخرجة.
export async function ingestScreenshot(sb, { name, bytes, lines: inLines, confByText, advertiserId, newAdvertiserName, detectedName, size = 50, retry, shouldStop, onProgress }) {
  const { planScreenshot, redactLines } = await import('./screenshot.js');
  let lines = redactLines(inLines).lines;                       // حجب ثانٍ دفاعيًا: لا يصل نص بنكي إلى القاعدة مهما كان المستدعي
  const sha = await sha256Hex(bytes);
  const prior = await existingFile(sb, sha);
  if (prior?.state === 'done') return { status: 'already_imported', fileId: prior.id, name: prior.name };
  if (!lines.length) return { status: 'empty' };

  const fileId = await detUuid(`${sha}:file`), convId = await detUuid(`${sha}:conv`), runId = await detUuid(`${sha}:run`);
  const plan = planScreenshot({ lines, sha, confByText });
  let advId = advertiserId; let created = false; let display = newAdvertiserName?.trim() || ''; let matchedBy = advId ? 'selected' : display ? 'new_name' : null;
  if (!advId && !display) {                                      // لا اختيار من المستخدم: يحدد النظام المعلن من الصورة نفسها
    const hint = String(detectedName ?? '').trim();
    const acct = plan.records.find((r) => r.field === 'account' && r.value?.handle);
    if (acct) {
      const hn = normalizeHandle(acct.value.handle);
      const hit = hn ? must(await sb.from('advertiser_platforms').select('advertiser_id').eq('handle_norm', hn).is('deleted_at', null), 'handle lookup') : [];
      const owners = [...new Set(hit.map((x) => x.advertiser_id))];
      if (owners.length === 1) { advId = owners[0]; matchedBy = 'handle'; }   // المعرّف مسجّل عند معلن واحد: تُضاف الأدلة إليه ولا يُنشأ مكرر
    }
    if (!advId) {                                                // لا معرّف معروف: نبحث عن اسم معلن موجود (أو اسمه المستعار) داخل النص
      const byName = await matchAdvertiserByName(sb, hint ? [hint, ...lines] : lines);
      if (byName) { advId = byName; matchedBy = 'name'; }
    }
    if (!advId) {
      if (hint) { display = hint; matchedBy = 'new_header'; }       // الاسم المقروء من عنوان الصورة (ملف شخصي)
      else if (acct) { display = `@${acct.value.handle}`; matchedBy = 'new_handle'; }
      else { const g = guessAdvertiserName(lines, plan.records); if (g) { display = g; matchedBy = 'new_guess'; } }
    }
    if (!advId && !display) {
      if (!plan.records.length) return { status: 'empty', fileId: null, advertiserId: null, advertiserName: '', matchedBy: null, createdAdvertiser: false, summary: { lines: plan.messages.length, records: 0, skippedKnown: 0 } };   // لا اسم ولا معلومة موثوقة: لا يُنشأ معلن فارغ
      display = `معلن من صورة (${sha.slice(0, 6)})`; matchedBy = 'new_placeholder';
    }   // لا شيء يدل عليه: سجل أولي «يحتاج استكمال» يسمّيه المراجع
  }
  let skippedKnown = 0;
  if (!advId) {
    advId = await detUuid(`${sha}:adv`); created = true;
    must(await sb.from('advertisers').upsert({ id: advId, display_name: display, status: completeness(plan.records.map((r) => ({ field: r.field, value: r.value }))).status }, { onConflict: 'id', ignoreDuplicates: true }), 'save advertiser');
    must(await sb.from('advertiser_names').upsert(await nameRows(advId, display, []), { onConflict: 'id', ignoreDuplicates: true }), 'save names');
  } else {
    const a = must(await sb.from('advertisers').select('id,display_name').eq('id', advId).maybeSingle(), 'advertiser lookup');
    if (!a) throw new Error('المعلن المختار غير موجود');
    display = a.display_name;
    const k = await dropKnown(sb, advId, plan.records);          // معلن موجود: لا نكرر ما نعرفه عنه، نُبقي الجديد (وما يختلف عن المعتمد ليقرره المراجع)
    plan.records = k.records; skippedKnown = k.skipped;
  }
  must(await sb.from('source_files').upsert({ id: fileId, sha256: sha, name: `صورة: ${name}`, file_type: 'pasted', size_bytes: bytes.byteLength, state: 'queued' }, { onConflict: 'id', ignoreDuplicates: true }), 'save file');
  must(await sb.from('source_conversations').upsert({ id: convId, file_id: fileId, title: `صورة: ${name}`, owner_hint: display || null, owner_advertiser_id: advId, link_status: matchedBy === 'selected' || matchedBy === 'new_name' ? 'confirmed' : 'probable', is_group: false, message_count: plan.messages.length }, { onConflict: 'id', ignoreDuplicates: true }), 'save conversation');
  must(await sb.from('extraction_runs').upsert({ id: runId, file_id: fileId, engine_version: `${ENGINE_VERSION}+ocr`, method: 'rules' }, { onConflict: 'id', ignoreDuplicates: true }), 'save run');

  const r = await drive(sb, {
    fileId, runId, conversationId: convId, size, retry, shouldStop, onProgress,
    messageRows: plan.messages.map((m) => ({ conversation_id: convId, sent_at: null, sender: null, direction: m.direction, body: m.text, has_attachment: false, fingerprint: m.fingerprint })),
    recordItems: plan.records,
    makeRow: (rec, fpToId) => recordRow(rec, { run_id: runId, file_id: fileId, conversation_id: convId, advertiser_id: advId, fpToId, fpToDate: new Map() }),
  });
  return { status: r.state, fileId, advertiserId: advId, advertiserName: display, matchedBy, createdAdvertiser: created, error: r.error, summary: { lines: plan.messages.length, records: plan.records.length, skippedKnown } };
}

// ---------- تحديد المعلن تلقائيًا من نص الصورة ----------
const NAME_STOP = /(?:سعر|ريال|جوال|رقم|اعلان|إعلان|تواصل|حساب|متابع|منزلي|حضوري|مرحبا|هلا|السلام|شكرا|تمام|ابشر|الف|ألف)/;
/** اسم معلن موجود (أو مستعار) يظهر في النص؛ يُرجَع فقط إن طابق معلنًا واحدًا (غير ذلك: لا تخمين) */
export async function matchAdvertiserByName(sb, lines) {
  const hay = ` ${normalizeArabic(lines.join(' \n '))} `;
  const rows = []; 
  for (let from = 0; ; from += PAGE) { const b = must(await sb.from('advertiser_names').select('advertiser_id,value_norm').order('id').range(from, from + PAGE - 1), 'names'); rows.push(...b); if (b.length < PAGE) break; }
  const hits = new Set();
  for (const r of rows) { const n = r.value_norm; if (n && n.length >= 4 && !n.startsWith('@') && !n.startsWith('معلن من صوره') && hay.includes(n)) hits.add(r.advertiser_id); }
  if (hits.size !== 1) return null;
  const id = [...hits][0];
  const adv = must(await sb.from('advertisers').select('id,deleted_at,merged_into_id').eq('id', id).maybeSingle(), 'advertiser');
  return adv && !adv.deleted_at && !adv.merged_into_id ? id : null;
}

/** اسم مرجّح من أول سطر قصير خالٍ من أرقام وكلمات الأسعار (عادة عنوان المحادثة). يُعاد null إن لم يوجد شيء مقنع */
export function guessAdvertiserName(lines, records = []) {
  const used = new Set(records.map((r) => r.message_ordinal));
  for (const [i, t] of lines.slice(0, 4).entries()) {
    const x = t.trim();
    if (used.has(i) || x.length < 3 || x.length > 30 || /[\d٠-٩@:/]/.test(x) || NAME_STOP.test(x) || x.split(/\s+/).length > 4) continue;
    if ((x.match(/[\u0621-\u064AA-Za-z]/g) ?? []).length < 3 || /[^\s\u0621-\u064AA-Za-z.&_-]/.test(x) || looksGarbled(x)) continue;   // رموز/طلاسم لا تصلح اسمًا
    return x;
  }
  return null;
}

/** يحذف من الأدلة ما هو معروف أصلًا عند المعلن (جوال/حساب/متابعون/سعر معتمد مطابق/مكان مطابق) */
export async function dropKnown(sb, advId, records) {
  const get = async (table, cols) => must(await sb.from(table).select(cols).eq('advertiser_id', advId), table);
  const [contacts, plats, prices, locs] = await Promise.all([get('advertiser_contacts', 'value_norm'), get('advertiser_platforms', 'platform,handle_norm,followers,deleted_at'), get('advertiser_prices', 'slot,amount,verification'), get('advertiser_locations', 'region_slug,city')]);
  const livePlats = plats.filter((p) => !p.deleted_at);
  const known = (r) => {
    const v = r.value ?? {};
    switch (r.field) {
      case 'contact': return contacts.some((c) => c.value_norm === v.value_norm);
      case 'account': { const hn = normalizeHandle(v.handle); return !!hn && livePlats.some((p) => p.handle_norm === hn && (!v.platform || p.platform === v.platform)); }
      case 'followers': return v.count != null && livePlats.some((p) => (!v.platform || p.platform === v.platform) && Number(p.followers) === Number(v.count));
      case 'price': return ['home', 'onsite'].includes(v.slot) && prices.some((p) => p.verification === 'approved' && p.slot === v.slot && Number(p.amount) === Number(v.amount));
      case 'location': return !!(v.city || v.region_slug) && locs.some((l) => (v.city ? l.city === v.city : l.region_slug === v.region_slug && !l.city));
      default: return false;
    }
  };
  const kept = records.filter((r) => !known(r));
  return { records: kept, skipped: records.length - kept.length };
}
