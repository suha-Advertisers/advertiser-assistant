import test from 'node:test';
import assert from 'node:assert/strict';
import { startFake, makeClient } from './support/fake-supabase.mjs';
import { ingestExcel } from '../web/js/ingest.js';
import { refreshDuplicates, loadExportData, fetchAll } from '../web/js/data.js';
import { buildExportSheets } from '../src/engine/export.mjs';
import { approveRecord } from '../web/js/promote.js';

const base = () => startFake({ users: { 'owner@test': { id: 'u1', email: 'owner@test', password: 'pw' } } });
const cell = (v, link) => (link ? { v, link } : { v });
const mk = (rows) => [{ name: 'ورقة', headers: ['المعلن', 'رابط تيك توك', 'سعر منزلي', 'سعر حضوري'], rows }];
const b = (s) => new TextEncoder().encode(s);

test('fetchAll يتجاوز حدّ 1000 صف بالترقيم', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  const rows = Array.from({ length: 2300 }, (_, i) => ({ id: `id-${String(i).padStart(5, '0')}`, display_name: `م${i}` }));
  f.db.advertisers.push(...rows);
  assert.equal((await fetchAll(sb, 'advertisers')).length, 2300);
  await f.close();
});

test('تكرارات: مؤكد عند حساب مشترك + اسم متوافق، ولا يُدمج شيء، وإعادة التشغيل تحفظ القرار', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  await ingestExcel(sb, { name: 'a.xlsx', bytes: b('1'), sheets: mk([[cell('ريم'), cell('x', 'https://www.tiktok.com/@reem_ad'), cell(1500), cell(1800)], [cell('سارة'), cell('x', 'https://www.tiktok.com/@sara'), cell(1000), cell(1200)]]) });
  await ingestExcel(sb, { name: 'b.xlsx', bytes: b('2'), sheets: mk([[cell('ريم'), cell('x', 'https://www.tiktok.com/@reem_ad'), cell(1400), cell(1700)]]) });
  const r = await refreshDuplicates(sb);
  assert.equal(r.advertisers, 3);
  assert.equal(f.db.duplicate_candidates.length, 1);
  const d = f.db.duplicate_candidates[0];
  assert.equal(d.class, 'confirmed'); assert.ok(d.a_id < d.b_id); assert.equal(d.decision, 'pending');
  assert.equal(f.db.advertisers.filter((a) => !a.merged_into_id).length, 3, 'لا دمج تلقائي');
  await sb.from('duplicate_candidates').update({ decision: 'keep_separate' }).eq('id', d.id);
  await refreshDuplicates(sb);
  assert.equal(f.db.duplicate_candidates.length, 1); assert.equal(f.db.duplicate_candidates[0].decision, 'keep_separate');
  await f.close();
});

test('التصدير: المعتمد فقط افتراضيًا، و«ما ينقص» من البيانات المعتمدة الفعلية', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  await ingestExcel(sb, { name: 'a.xlsx', bytes: b('1'), sheets: mk([[cell('ريم'), cell('x', 'https://www.tiktok.com/@reem_ad'), cell(1500), cell(1800)]]) });
  let data = await loadExportData(sb);
  assert.equal(buildExportSheets(data).find((s) => s.name === 'المعلنون').rows.length, 0, 'غير معتمد لا يُصدَّر');
  assert.equal(buildExportSheets(data, { includeUnapproved: true }).find((s) => s.name === 'المعلنون').rows.length, 1);
  const home = f.db.extraction_records.find((x) => x.field === 'price' && x.value_json.slot === 'home');
  await approveRecord(sb, home);
  await sb.from('advertisers').update({ status: 'approved' }).eq('id', home.advertiser_id);
  data = await loadExportData(sb);
  const sheet = buildExportSheets(data).find((s) => s.name === 'المعلنون');
  assert.equal(sheet.rows.length, 1);
  assert.equal(sheet.rows[0][8], 1500, 'سعر منزلي معتمد');
  assert.equal(sheet.rows[0][9], '', 'الحضوري غير معتمد فلا يظهر');
  assert.match(sheet.rows[0][15], /جوال/); assert.doesNotMatch(sheet.rows[0][15], /سعر/);
  await f.close();
});
