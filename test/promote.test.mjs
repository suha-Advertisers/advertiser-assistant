import test from 'node:test';
import assert from 'node:assert/strict';
import { startFake, makeClient } from './support/fake-supabase.mjs';
import { approveRecord, rejectRecord } from '../web/js/promote.js';

const setup = async () => {
  const f = await startFake({ users: { 'owner@test': { id: 'u1', email: 'owner@test', password: 'pw' } } });
  const sb = await makeClient(f.url);
  await sb.from('advertisers').insert([{ id: 'adv1', display_name: 'نورة' }, { id: 'adv2', display_name: 'ريم' }]);
  return { f, sb };
};
let n = 0;
const rec = async (sb, advertiser_id, field, value_json, extra = {}) => {
  const row = { id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, run_id: 'r', advertiser_id, field, value_json, quote: 'اقتباس', confidence: 0.8, status: 'pending', dedupe_key: `k${n}`, source_date: '2025-03-12T21:06:00+03:00', ...extra };
  await sb.from('extraction_records').insert(row); return row;
};
const price = (slot, amount, extra = {}) => ({ amount, currency: 'SAR', ad_type: slot, price_kind: 'unspecified', subject: 'ad_fee', slot, note_label: null, ...extra });

test('اعتماد سعر منزلي ينشئ سعرًا معتمدًا وسجلًا تاريخيًا ويضع الدليل «معتمد»', async () => {
  const { f, sb } = await setup();
  const r = await rec(sb, 'adv1', 'price', price('home', 1500));
  assert.deepEqual(await approveRecord(sb, r), { ok: true });
  assert.equal(f.db.advertiser_prices.length, 1);
  assert.deepEqual([f.db.advertiser_prices[0].slot, f.db.advertiser_prices[0].amount, f.db.advertiser_prices[0].verification, f.db.advertiser_prices[0].price_date], ['home', 1500, 'approved', '2025-03-12']);
  assert.equal(f.db.advertiser_price_history.length, 1);
  assert.equal(f.db.extraction_records.find((x) => x.id === r.id).status, 'approved');
  await f.close();
});

test('الاعتماد مرتين لا يكرر السعر (إعادة بعد انقطاع)', async () => {
  const { f, sb } = await setup();
  const r = await rec(sb, 'adv1', 'price', price('onsite', 1800));
  await approveRecord(sb, r); await approveRecord(sb, r);
  assert.equal(f.db.advertiser_prices.length, 1); assert.equal(f.db.advertiser_price_history.length, 1);
  await f.close();
});

test('سعر معتمد ثانٍ لنفس الخانة: يتوقف بتعارض، ومع replace يُخرج القديم ويحفظه في السجل', async () => {
  const { f, sb } = await setup();
  const a = await rec(sb, 'adv1', 'price', price('home', 1500)); await approveRecord(sb, a);
  const b = await rec(sb, 'adv1', 'price', price('home', 1700));
  const r = await approveRecord(sb, b);
  assert.equal(r.conflict, 'price_slot'); assert.equal(r.existing.amount, 1500);
  assert.equal(f.db.extraction_records.find((x) => x.id === b.id).status, 'pending', 'لم يُعتمد');
  assert.deepEqual(await approveRecord(sb, b, { replace: true }), { ok: true });
  const approved = f.db.advertiser_prices.filter((p) => p.verification === 'approved');
  assert.deepEqual(approved.map((p) => p.amount), [1700]);
  assert.equal(f.db.advertiser_prices.find((p) => p.amount === 1500).verification, 'inferred');
  assert.ok(f.db.advertiser_price_history.some((h) => h.amount === 1500));
  await f.close();
});

test('أسعار الملاحظات (أول تعامل/خاص) لا تتعارض ولا تدخل خانتي منزلي/حضوري', async () => {
  const { f, sb } = await setup();
  const a = await rec(sb, 'adv1', 'price', price('note', 900, { note_label: 'first_deal', ad_type: null }));
  const b = await rec(sb, 'adv1', 'price', price('note', 950, { note_label: 'special', ad_type: null }));
  assert.equal((await approveRecord(sb, a)).ok, true); assert.equal((await approveRecord(sb, b)).ok, true);
  assert.deepEqual(f.db.advertiser_prices.map((p) => [p.slot, p.note_label]).sort(), [['note', 'first_deal'], ['note', 'special']]);
  await f.close();
});

test('سعر منتج لا يُعتمد كأجر إعلان', async () => {
  const { f, sb } = await setup();
  const r = await rec(sb, 'adv1', 'price', price('note', 99, { subject: 'product_price' }));
  assert.deepEqual(await approveRecord(sb, r), { blocked: 'product_price' });
  assert.equal(f.db.advertiser_prices.length, 0);
  await f.close();
});

test('حساب: يحتاج منصة إن لم تُعرف؛ ومعرّف مأخوذ عند معلن آخر يُمنع بوضوح', async () => {
  const { f, sb } = await setup();
  const bare = await rec(sb, 'adv1', 'account', { platform: null, handle: 'noura_ad', ownership: 'unknown' });
  assert.deepEqual(await approveRecord(sb, bare), { need: 'platform' });
  assert.equal((await approveRecord(sb, bare, { overrides: { platform: 'snapchat' } })).ok, true);
  assert.equal(f.db.advertiser_platforms[0].handle_norm, 'noura_ad');
  const other = await rec(sb, 'adv2', 'account', { platform: 'snapchat', handle: '@Noura_Ad', ownership: 'own' });
  const r = await approveRecord(sb, other);
  assert.equal(r.conflict, 'handle_taken'); assert.equal(r.advertiser_id, 'adv1');
  assert.equal(f.db.advertiser_platforms.length, 1);
  await f.close();
});

test('متابعون: يحدّثون صف المنصة الموجود أو ينشئون صفًا', async () => {
  const { f, sb } = await setup();
  await approveRecord(sb, await rec(sb, 'adv1', 'account', { platform: 'tiktok', handle: 'noura', ownership: 'own' }));
  await approveRecord(sb, await rec(sb, 'adv1', 'followers', { platform: 'tiktok', count: 212000 }));
  await approveRecord(sb, await rec(sb, 'adv1', 'followers', { platform: 'instagram', count: 5000 }));
  const t = f.db.advertiser_platforms.find((p) => p.platform === 'tiktok');
  assert.equal(t.followers, 212000); assert.equal(f.db.advertiser_platforms.length, 2);
  await f.close();
});

test('جوال وموقع وتعاون وترشيح: يُنشأ الصف الفعلي، والموقع بلا نوع يحتاج اختيار المراجع', async () => {
  const { f, sb } = await setup();
  await approveRecord(sb, await rec(sb, 'adv1', 'contact', { kind: 'phone', value_norm: '966551234567' }));
  await approveRecord(sb, await rec(sb, 'adv1', 'contact', { kind: 'phone', value_norm: '966551234567' }));
  assert.equal(f.db.advertiser_contacts.length, 1);
  const loc = await rec(sb, 'adv1', 'location', { kind: null, city: 'جدة', region_slug: 'makkah', neighborhood: null });
  assert.deepEqual(await approveRecord(sb, loc), { need: 'kind' });
  assert.equal((await approveRecord(sb, loc, { overrides: { kind: 'coverage' } })).ok, true);
  assert.equal(f.db.advertiser_locations[0].kind, 'coverage');
  await approveRecord(sb, await rec(sb, 'adv1', 'compensation', { type: 'cash' }));
  assert.equal(f.db.advertiser_offers[0].compensation_type, 'cash');
  await approveRecord(sb, await rec(sb, 'adv1', 'referral', { name_raw: 'سارة', handle: 'sara', platform: 'tiktok', price_raw: '1200' }));
  assert.equal(f.db.advertiser_referrals[0].referrer_id, 'adv1');
  await f.close();
});

test('الرفض لا ينشئ شيئًا', async () => {
  const { f, sb } = await setup();
  const r = await rec(sb, 'adv1', 'price', price('home', 1500));
  await rejectRecord(sb, r);
  assert.equal(f.db.advertiser_prices.length, 0); assert.equal(f.db.extraction_records[0].status, 'rejected');
  await f.close();
});
