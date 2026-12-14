import test from 'node:test';
import assert from 'node:assert/strict';
import { startFake, makeClient } from './support/fake-supabase.mjs';
import { approveAll, listPending } from '../web/js/bulk.js';

const base = async () => { const f = await startFake({ users: { 'owner@test': { id: 'u1', email: 'owner@test', password: 'pw' } } }); const sb = await makeClient(f.url); return { f, sb }; };
let n = 0;
const rec = (sb, adv, field, value_json, extra = {}) => sb.from('extraction_records').insert({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, run_id: 'r', advertiser_id: adv, field, value_json, quote: 'q', confidence: 0.8, status: 'pending', dedupe_key: `k${n}`, source_date: '2026-01-01T00:00:00+03:00', ...extra });
const price = (slot, amount, extra = {}) => ({ amount, currency: 'SAR', ad_type: slot, price_kind: 'unspecified', subject: 'ad_fee', slot, note_label: null, ...extra });
const seed = async (sb) => {
  await sb.from('advertisers').insert([{ id: 'good', display_name: 'ريم', status: 'in_review' }, { id: 'mixed', display_name: 'هند', status: 'in_review' }, { id: 'rej', display_name: 'مرفوضة', status: 'rejected' }]);
  await rec(sb, 'good', 'price', price('home', 1500)); await rec(sb, 'good', 'contact', { kind: 'phone', value_norm: '966551111111' }); await rec(sb, 'good', 'location', { kind: 'residence', city: 'الرياض', region_slug: 'riyadh' });
  await rec(sb, 'mixed', 'price', price('home', 900), { confidence: 0.9 }); await rec(sb, 'mixed', 'price', price('home', 950)); await rec(sb, 'mixed', 'account', { platform: null, handle: 'h1' });
  await rec(sb, 'mixed', 'location', { kind: null, city: 'جدة' }); await rec(sb, 'mixed', 'price', price('note', 99, { subject: 'product_price' })); await rec(sb, 'mixed', 'contact', { kind: 'phone', value_norm: '966552222222' });
  await rec(sb, 'rej', 'contact', { kind: 'phone', value_norm: '966553333333' });
};

test('اعتماد الكل: يعتمد ما لا يحتاج قرارًا ويترك الباقي بأسبابه، ولا يستبدل ولا يخمّن', async () => {
  const { f, sb } = await base(); await seed(sb);
  const r = await approveAll(sb, {});
  assert.equal(r.total, 10); assert.equal(r.approved, 5, 'good×3 + mixed: سعر 900 + جوال');
  assert.deepEqual(r.left, { price_slot: 1, need_platform: 1, need_kind: 1, product_price: 1, advertiser_rejected: 1 });
  assert.equal(f.db.advertiser_prices.filter((p) => p.verification === 'approved' && p.slot === 'home').length, 2, 'سعر ريم 1500 وسعر هند 900 فقط');
  assert.equal(f.db.advertiser_prices.find((p) => p.advertiser_id === 'mixed').amount, 900, 'الأعلى ثقة أولًا، والثاني لم يستبدله');
  assert.equal(f.db.advertiser_platforms.length, 0, 'لم تُخمَّن منصة'); assert.equal(f.db.advertiser_locations.length, 1);
  assert.equal(f.db.extraction_records.filter((x) => x.status === 'pending').length, 5, 'الأربعة + دليل المعلن المرفوض');
  await f.close();
});

test('المعلن يصير «معتمد» فقط إذا لم يبق له شيء معلّق، والمرفوض يبقى مرفوضًا', async () => {
  const { f, sb } = await base(); await seed(sb);
  const r = await approveAll(sb, {}); const st = (id) => f.db.advertisers.find((a) => a.id === id).status;
  assert.equal(st('good'), 'approved'); assert.equal(st('mixed'), 'in_review', 'بقي له أدلة تحتاج قرارًا'); assert.equal(st('rej'), 'rejected');
  assert.equal(r.advertisersApproved, 1);
  const r2 = await approveAll(sb, {}, { markAdvertisers: false }); assert.equal(r2.approved, 0, 'الإعادة لا تغيّر شيئًا (idempotent)');
  await f.close();
});

test('التصفية بالنوع والثقة والمعلن، والإيقاف في المنتصف', async () => {
  const { f, sb } = await base(); await seed(sb);
  assert.equal((await listPending(sb, { field: 'contact' })).length, 3);
  assert.equal((await listPending(sb, { minConf: 0.85 })).length, 1);
  assert.equal((await listPending(sb, { advertiserId: 'good' })).length, 3);
  let k = 0; const r = await approveAll(sb, {}, { shouldStop: () => ++k > 3 });
  assert.equal(r.stopped, true); assert.equal(r.approved, 3); assert.equal(f.db.extraction_records.filter((x) => x.status === 'pending').length, 7);
  await f.close();
});

test('فقدان الصلاحية (42501) يوقف العملية كلها ولا يعلّم المعلنين', async () => {
  const { f, sb } = await base(); await seed(sb);
  f.state.fail = { test: (s) => s.startsWith('PATCH /rest/v1/extraction_records') }; f.state.failStatus = 403; f.state.failCode = '42501';
  const r = await approveAll(sb, {}); assert.equal(r.permission, true); assert.equal(r.stopped, true); assert.equal(r.advertisersApproved, 0);
  await f.close();
});

test('اعتماد الكل مع منصة ونوع مكان افتراضيين: تُعتمد الحسابات والمتابعون والأماكن بلا منصة/نوع دفعة واحدة', async () => {
  const { f, sb } = await base();
  await sb.from('advertisers').insert({ id: 'dflt', display_name: 'سارة', status: 'in_review' });
  await rec(sb, 'dflt', 'account', { platform: null, handle: 'sara_a' });
  await rec(sb, 'dflt', 'followers', { platform: null, count: 12000 });
  await rec(sb, 'dflt', 'location', { kind: null, city: 'جدة', region_slug: 'makkah' });
  const none = await approveAll(sb, {}, { markAdvertisers: false });
  assert.equal(none.approved, 0, 'بلا اختيار تبقى معلّقة');
  const r = await approveAll(sb, {}, { markAdvertisers: false, defaults: { platform: 'tiktok', kind: 'residence' } });
  assert.equal(r.approved, 3);
  assert.equal(f.db.advertiser_platforms.find((p) => p.handle_norm === 'sara_a').platform, 'tiktok');
  assert.equal(f.db.advertiser_locations.find((l) => l.advertiser_id === 'dflt').kind, 'residence');
  await f.close();
});
