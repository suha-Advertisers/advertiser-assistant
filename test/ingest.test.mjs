import test from 'node:test';
import assert from 'node:assert/strict';
import { startFake, makeClient } from './support/fake-supabase.mjs';
import { ingestWhatsApp, ingestExcel } from '../web/js/ingest.js';

const CHAT = [
  '12/3/2025, 9:05 م - سها: هلا',
  '12/3/2025, 9:06 م - نورة: هلا فيك، سعر الإعلان حضوري 1800 ومنزلي 1500',
  '12/3/2025, 9:07 م - نورة: جوالي 0551234567',
  '12/3/2025, 9:08 م - نورة: ساكنة في الرياض حي الملقا',
  '12/3/2025, 9:09 م - نورة: حسابي https://www.tiktok.com/@noura_ad',
  '12/3/2025, 9:10 م - نورة: البيانات البنكية',
  'الآيبان SA0380000000608010167519',
  'اسم الحساب: نورة محمد',
].join('\n');
const bytes = (s) => new TextEncoder().encode(s);
const base = () => startFake({ users: { 'owner@test': { id: 'u1', email: 'owner@test', password: 'pw' } } });
const noSleep = { sleep: async () => {}, retries: 1 };

test('واتساب: يحفظ معلنًا أوليًا ومحادثة ورسائل وسجلات معلّقة بأدلتها', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  const r = await ingestWhatsApp(sb, { name: 'دردشة واتساب مع نورة.txt', bytes: bytes(CHAT), myNames: ['سها'], size: 3 });
  assert.equal(r.status, 'done');
  assert.equal(f.db.advertisers.length, 1);
  assert.equal(f.db.advertisers[0].display_name, 'نورة');
  assert.equal(f.db.advertisers[0].status, 'in_review');           // جوال وحساب وسعر وسكن كلها موجودة
  assert.equal(f.db.extracted_messages.length, r.summary.messages);
  assert.equal(f.db.extraction_records.length, r.summary.records);
  assert.ok(f.db.extraction_records.every((x) => x.status === 'pending' && x.quote.trim() && x.advertiser_id === f.db.advertisers[0].id));
  const withMsg = f.db.extraction_records.filter((x) => x.message_id);
  assert.equal(withMsg.length, f.db.extraction_records.length, 'كل سجل مربوط برسالة مصدره');
  assert.equal(f.db.source_files[0].state, 'done');
  assert.equal(f.db.processing_jobs[0].state, 'done');
  const fields = new Set(f.db.extraction_records.map((x) => x.field));
  for (const k of ['price', 'contact', 'location', 'account']) assert.ok(fields.has(k), `يوجد سجل ${k}`);
  await f.close();
});

test('واتساب: البيانات البنكية لا تصل إلى جدول الرسائل ولا إلى السجلات', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  await ingestWhatsApp(sb, { name: 'دردشة واتساب مع نورة.txt', bytes: bytes(CHAT), myNames: ['سها'] });
  const all = JSON.stringify([f.db.extracted_messages, f.db.extraction_records]);
  assert.ok(!all.includes('SA0380000000608010167519'), 'الآيبان');
  assert.ok(!all.includes('نورة محمد'), 'اسم صاحبة الحساب ضمن كتلة البيانات البنكية');
  await f.close();
});

test('إعادة استيراد نفس الملف بعد اكتماله: لا تكرار', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  await ingestWhatsApp(sb, { name: 'x.txt', bytes: bytes(CHAT), myNames: ['سها'] });
  const n = f.db.extraction_records.length;
  const again = await ingestWhatsApp(sb, { name: 'x.txt', bytes: bytes(CHAT), myNames: ['سها'] });
  assert.equal(again.status, 'already_imported');
  assert.equal(f.db.extraction_records.length, n); assert.equal(f.db.advertisers.length, 1);
  await f.close();
});

test('قطع الإنترنت وسط حفظ السجلات ثم الاستكمال: النتيجة مطابقة للمعالجة الكاملة', async () => {
  const ref = await base(); const sbr = await makeClient(ref.url);
  await ingestWhatsApp(sbr, { name: 'x.txt', bytes: bytes(CHAT), myNames: ['سها'], size: 2 });
  const expected = ref.db.extraction_records.map((x) => x.dedupe_key).sort();

  const f = await base(); const sb = await makeClient(f.url);
  let n = 0; f.state.fail = { test: (s) => s.startsWith('POST /rest/v1/extraction_records') && ++n >= 2 };   // الدفعة الأولى تنجح ثم ينقطع
  const r1 = await ingestWhatsApp(sb, { name: 'x.txt', bytes: bytes(CHAT), myNames: ['سها'], size: 2, retry: noSleep });
  assert.equal(r1.status, 'failed');
  assert.equal(f.db.source_files[0].state, 'failed');
  assert.ok(f.db.extraction_records.length > 0 && f.db.extraction_records.length < expected.length, 'حُفظ جزء فقط');
  f.state.fail = null;
  const r2 = await ingestWhatsApp(sb, { name: 'x.txt', bytes: bytes(CHAT), myNames: ['سها'], size: 2, retry: noSleep });
  assert.equal(r2.status, 'done');
  assert.deepEqual(f.db.extraction_records.map((x) => x.dedupe_key).sort(), expected);
  assert.equal(f.db.advertisers.length, 1); assert.equal(f.db.extracted_messages.length, ref.db.extracted_messages.length);
  await ref.close(); await f.close();
});

test('خطأ صلاحيات (42501) لا يُعاد محاولته، بينما انقطاع الشبكة يُعاد', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  let calls = 0; f.state.fail = { test: (s) => s.startsWith('POST /rest/v1/extracted_messages') && ++calls > 0 };
  f.state.failStatus = 403; f.state.failCode = '42501';
  const r = await ingestWhatsApp(sb, { name: 'x.txt', bytes: bytes(CHAT), myNames: ['سها'], retry: { sleep: async () => {}, retries: 3 } });
  assert.equal(r.status, 'failed'); assert.equal(calls, 1, 'محاولة واحدة فقط');
  f.state.failStatus = 503; f.state.failCode = undefined; calls = 0;
  const r2 = await ingestWhatsApp(sb, { name: 'x.txt', bytes: bytes(CHAT), myNames: ['سها'], retry: { sleep: async () => {}, retries: 3 } });
  assert.equal(r2.status, 'failed'); assert.equal(calls, 4, 'أربع محاولات (1 + 3 إعادات)');
  await f.close();
});

const cell = (v, link) => (link ? { v, link } : { v });
test('إكسل: معلنون وحسابات وأسعار وسجلات، والخلية المركّبة تذهب لقائمة المراجعة', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  const sheets = [{ name: 'الورقة1', headers: ['المعلن', 'رابط تيك توك', 'سعر منزلي', 'سعر حضوري', 'المتابعين'], rows: [
    [cell('ريم'), cell('ريم تيك', 'https://www.tiktok.com/@reem_ad'), cell(1500), cell(1800), cell('212k')],
    [cell('هند'), cell('غير متوفر'), cell('200 / 250 مع سناب'), cell(900), cell('50k')],
  ] }];
  const r = await ingestExcel(sb, { name: 'معلنين.xlsx', bytes: bytes('xl-bytes-1'), sheets });
  assert.equal(r.status, 'done');
  assert.deepEqual(f.db.advertisers.map((a) => a.display_name).sort(), ['ريم', 'هند']);
  const reem = f.db.advertisers.find((a) => a.display_name === 'ريم');
  const prices = f.db.extraction_records.filter((x) => x.field === 'price' && x.advertiser_id === reem.id);
  assert.deepEqual(prices.map((p) => p.value_json.slot).sort(), ['home', 'onsite']);
  assert.ok(f.db.extraction_records.some((x) => x.field === 'account' && x.value_json.handle === 'reem_ad'));
  assert.ok(f.db.review_queue.length >= 1 && f.db.review_queue.every((q) => q.status === 'open'));
  assert.ok(f.db.extraction_records.every((x) => x.conversation_id == null && x.file_id));
  const again = await ingestExcel(sb, { name: 'معلنين.xlsx', bytes: bytes('xl-bytes-1'), sheets });
  assert.equal(again.status, 'already_imported');
  await f.close();
});
