// يشغّل سيناريو الاستيراد+الاعتماد عبر كود التطبيق الحقيقي، ويلتقط كل طلبات الكتابة ويحوّلها إلى SQL
// يُنفَّذ داخل معاملة تُلغى دائمًا على قاعدة Supabase الحقيقية بدور authenticated. بذلك تُفحص القيود وRLS والمشغّلات
// بنفس الحمولات التي سيرسلها التطبيق فعليًا. الاستعمال: node test/tools/replay-sql.mjs <owner-uuid> > replay.sql
import { startFake, makeClient } from '../support/fake-supabase.mjs';
import { ingestWhatsApp, ingestExcel } from '../../web/js/ingest.js';
import { approveRecord } from '../../web/js/promote.js';
import { refreshDuplicates } from '../../web/js/data.js';

const owner = process.argv[2];
const f = await startFake({ users: { 'owner@test': { id: owner, email: 'owner@test', password: 'pw' } } });
const sb = await makeClient(f.url); f.state.capture = [];
const T = (s) => new TextEncoder().encode(s);
const CHAT = ['12/3/2025, 9:05 م - سها: هلا', '12/3/2025, 9:06 م - نورة: سعر الإعلان حضوري 1800 ومنزلي 1500', '12/3/2025, 9:07 م - نورة: جوالي 0551234567 ساكنة في الرياض حي الملقا', '13/3/2025, 9:00 م - نورة: بس الحين منزلي 1700'].join('\n');
await ingestWhatsApp(sb, { name: 'دردشة واتساب مع نورة.txt', bytes: T(CHAT), myNames: ['سها'] });
const c = (v, link) => (link ? { v, link } : { v });
await ingestExcel(sb, { name: 'a.xlsx', bytes: T('x1'), sheets: [{ name: 'ورقة', headers: ['المعلن', 'رابط تيك توك', 'سعر منزلي', 'سعر حضوري', 'المتابعين'], rows: [[c('ريم'), c('ريم', 'https://www.tiktok.com/@reem_ad'), c(1500), c(1800), c('212k')], [c('هند'), c('غير متوفر'), c('200 / 250 مع سناب'), c(900), c('')]] }] });
await ingestExcel(sb, { name: 'b.xlsx', bytes: T('x2'), sheets: [{ name: 'ورقة', headers: ['المعلن', 'رابط تيك توك', 'سعر منزلي', 'سعر حضوري'], rows: [[c('ريم'), c('ريم', 'https://www.tiktok.com/@reem_ad'), c(1400), c(1700)]] }] });
await refreshDuplicates(sb);
const recs = f.db.extraction_records;
const nora = f.db.advertisers.find((a) => a.display_name === 'نورة');
for (const r of recs.filter((x) => x.advertiser_id === nora.id)) {
  const res = await approveRecord(sb, r, { overrides: r.field === 'account' || r.field === 'followers' ? { platform: 'snapchat' } : r.field === 'location' && !r.value_json.kind ? { kind: 'residence' } : {} });
  if (res.conflict === 'price_slot') await approveRecord(sb, r, { replace: true });
}
for (const r of recs.filter((x) => x.advertiser_id !== nora.id && ['account', 'followers'].includes(x.field)).slice(0, 2)) await approveRecord(sb, r, { overrides: { platform: 'tiktok' } });
await sb.from('advertisers').update({ status: 'approved' }).eq('id', nora.id);
const q = f.db.review_queue[0]; if (q) await sb.from('review_queue').update({ status: 'resolved', resolved_by: owner, resolved_at: new Date().toISOString() }).eq('id', q.id);
const d = f.db.duplicate_candidates[0]; if (d) await sb.from('duplicate_candidates').update({ decision: 'keep_separate' }).eq('id', d.id);

const lit = (o) => `$j$${JSON.stringify(o)}$j$`;
const out = []; const seen = new Set();
for (const c of f.state.capture) {
  // نختصر التكرار الذي لا يضيف فحصًا جديدًا (نفس الجدول/العملية/الأعمدة لإيقاف الحالة أو المؤشر)
  const shape = `${c.method}|${c.table}|${Object.keys(Array.isArray(c.body) ? c.body[0] ?? {} : c.body).join(',')}`;
  if (['processing_jobs', 'source_files', 'extraction_runs'].includes(c.table) && c.method === 'PATCH' | c.table === 'processing_jobs') { if (seen.has(shape)) continue; seen.add(shape); }
  const t = `public.${c.table}`;
  if (c.method === 'POST') {
    let rows = Array.isArray(c.body) ? c.body : [c.body]; if (!rows.length) continue;
    // الخادم الحقيقي يولّد معرّفات الرسائل؛ هنا نثبّتها كي تعمل مفاتيح message_id الأجنبية في السجلات
    if (c.table === 'extracted_messages') rows = rows.map((r) => ({ id: f.db.extracted_messages.find((m) => m.fingerprint === r.fingerprint && m.conversation_id === r.conversation_id).id, ...r }));
    const ignore = /ignore-duplicates/.test(c.prefer); const oc = c.query.on_conflict;
    // الأعمدة المرسلة فقط (PostgREST يطبّق قيم DEFAULT للمفقود؛ jsonb_populate يضع NULL)
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    out.push(`insert into ${t} (${cols.join(',')}) select ${cols.join(',')} from jsonb_populate_recordset(null::${t}, ${lit(rows)}::jsonb)${oc ? ` on conflict (${oc}) ${ignore ? 'do nothing' : `do update set ${cols[0]} = excluded.${cols[0]}`}` : ''};`);
  } else {
    const where = Object.entries(c.query).filter(([k, v]) => /^eq\./.test(v)).map(([k, v]) => `${k} = '${v.slice(3)}'`).join(' and ');
    const val = (v) => (v === null ? 'null' : typeof v === 'object' ? `${lit(v)}::jsonb` : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
    const sets = Object.entries(c.body).map(([k, v]) => `${k} = ${val(v)}`).join(', ');
    out.push(`update ${t} set ${sets} where ${where};`);
  }
}
let body = out.join('\n'); const ids = new Map(); body = body.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (u) => (u === owner ? u : (ids.has(u) ? ids.get(u) : (ids.set(u, `00000000-0000-4000-8000-${String(ids.size + 1).padStart(12, '0')}`), ids.get(u)))));
const sql = `do $$ declare r record; begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"${owner}","role":"authenticated"}',true);
${body.split('\n').map((x) => '  ' + x).join('\n')}
  raise exception 'ROLLBACK_OK advertisers=% records=% approved=% prices=% history=% platforms=% contacts=% locations=% queue_resolved=% dups=%',
    (select count(*) from public.advertisers), (select count(*) from public.extraction_records), (select count(*) from public.extraction_records where status='approved'),
    (select count(*) from public.advertiser_prices), (select count(*) from public.advertiser_price_history), (select count(*) from public.advertiser_platforms),
    (select count(*) from public.advertiser_contacts), (select count(*) from public.advertiser_locations), (select count(*) from public.review_queue where status='resolved'), (select count(*) from public.duplicate_candidates where decision='keep_separate');
end $$;`;
import fs from 'node:fs'; fs.writeFileSync(process.argv[3] ?? '/tmp/replay.sql', sql);
console.error(`${f.state.capture.length} طلب كتابة، ${sql.length} حرفًا`);
await f.close();
