import test from 'node:test';
import assert from 'node:assert/strict';
import { startFake, makeClient } from './support/fake-supabase.mjs';
import { cleanOcrLines, redactLines, planScreenshot, cleanHeaderName, pickHeaderName, profileHeaderBand } from '../web/js/screenshot.js';
import { ingestScreenshot } from '../web/js/ingest.js';

const L = (text, conf = 90, cx = 0.3) => ({ text, conf, cx });
const base = () => startFake({ users: { 'owner@test': { id: 'u1', email: 'owner@test', password: 'pw' } } });
const SHA = 'ab'.repeat(32);

test('تنظيف OCR: يُسقط سطور الوقت والمشوّش والمنخفض الثقة، ويصفّي الجانب', () => {
  const lines = [L('هلا فيك', 96, 0.9), L('6م', 86, 0.9), L('9:06 م', 80), L('سعر الإعلان حضوري 1800', 92, 0.2), L('ءء', 90), L('كلام غير واضح', 20), L('جوالي 0551234567', 92, 0.2)];
  assert.deepEqual(cleanOcrLines(lines).map((l) => l.text), ['هلا فيك', 'سعر الإعلان حضوري 1800', 'جوالي 0551234567']);
  assert.deepEqual(cleanOcrLines(lines, { side: 'left' }).map((l) => l.text), ['سعر الإعلان حضوري 1800', 'جوالي 0551234567']);
  assert.deepEqual(cleanOcrLines(lines, { side: 'right' }).map((l) => l.text), ['هلا فيك']);
});

test('حجب البيانات البنكية قبل أي معالجة', () => {
  const r = redactLines(['جوالي 0551234567', 'الآيبان SA0380000000608010167519']);
  assert.ok(!r.lines.join('\n').includes('SA0380000000608010167519')); assert.ok(r.findings.includes('iban'));
});

test('تخطيط: يستخرج بالمحرك نفسه، يوسم المصدر OCR، ويخفض الثقة دون 0.9', () => {
  const lines = ['سعر الإعلان حضوري 1800 ومنزلي 1500', 'جوالي 0551234567', 'ساكنة في الرياض حي الملقا'];
  const { messages, records } = planScreenshot({ lines, sha: SHA, confByText: new Map([[lines[0], 92], [lines[1], 60]]) });
  assert.equal(messages.length, 3); assert.ok(messages.every((m) => m.direction === 'from_advertiser'));
  const fields = new Set(records.map((r) => r.field)); for (const f of ['price', 'contact', 'location']) assert.ok(fields.has(f), f);
  assert.ok(records.every((r) => r.value.source === 'ocr' && r.confidence <= 0.9 && r.confidence > 0 && r.quote.trim()));
  const price = records.find((r) => r.field === 'price' && r.value.slot === 'home'); const phone = records.find((r) => r.field === 'contact');
  assert.equal(price.value.amount, 1500); assert.ok(phone.confidence < price.confidence, 'سطر أقل ثقة => دليل أقل ثقة');
});

test('حفظ لقطة لمعلن جديد: ملف pasted ومحادثة مؤكدة وأدلة معلّقة، بلا الصورة نفسها', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  const bytes = new Uint8Array([1, 2, 3, 4, 5]);
  const r = await ingestScreenshot(sb, { name: 'x.png', bytes, lines: ['سعر الإعلان حضوري 1800 ومنزلي 1500', 'جوالي 0551234567'], newAdvertiserName: 'نورة' });
  assert.equal(r.status, 'done'); assert.equal(r.createdAdvertiser, true);
  assert.equal(f.db.advertisers.length, 1); assert.equal(f.db.advertisers[0].display_name, 'نورة');
  assert.equal(f.db.source_files[0].file_type, 'pasted'); assert.equal(f.db.source_files[0].storage_path, undefined, 'لا تخزين للصورة');
  assert.equal(f.db.source_conversations[0].link_status, 'confirmed');
  assert.ok(f.db.extraction_records.length >= 3 && f.db.extraction_records.every((x) => x.status === 'pending' && x.value_json.source === 'ocr' && x.message_id));
  const again = await ingestScreenshot(sb, { name: 'x.png', bytes, lines: ['x'], newAdvertiserName: 'نورة' });
  assert.equal(again.status, 'already_imported'); assert.equal(f.db.advertisers.length, 1);
  await f.close();
});

test('حفظ لقطة لمعلن موجود: لا ينشئ معلنًا ولا يغيّر حالته، ويربط الأدلة به', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  await sb.from('advertisers').insert({ id: 'adv-existing', display_name: 'ريم', status: 'approved' });
  const r = await ingestScreenshot(sb, { name: 'y.png', bytes: new Uint8Array([9, 9]), lines: ['جوالي 0551234567'], advertiserId: 'adv-existing' });
  assert.equal(r.status, 'done'); assert.equal(f.db.advertisers.length, 1); assert.equal(f.db.advertisers[0].status, 'approved');
  assert.ok(f.db.extraction_records.every((x) => x.advertiser_id === 'adv-existing'));
  await f.close();
});

test('لقطة بنص بنكي: لا يصل شيء إلى الرسائل أو الأدلة حتى لو مرّره المستدعي', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  await ingestScreenshot(sb, { name: 'z.png', bytes: new Uint8Array([7, 7, 7]), lines: ['جوالي 0551234567', 'الآيبان SA0380000000608010167519'], newAdvertiserName: 'هند' });
  assert.ok(!JSON.stringify([f.db.extracted_messages, f.db.extraction_records]).includes('SA0380000000608010167519'));
  await f.close();
});

test('تلقائي: معرّف حساب مسجّل عند معلن => تُدمج الأدلة عنده ويُتجاهل المعروف', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  await sb.from('advertisers').insert({ id: 'adv-1', display_name: 'ريم', status: 'approved' });
  await sb.from('advertiser_platforms').insert({ id: 'p1', advertiser_id: 'adv-1', platform: 'snapchat', handle: 'reem_s', handle_norm: 'reem_s' });
  await sb.from('advertiser_contacts').insert({ id: 'c1', advertiser_id: 'adv-1', kind: 'phone', value: '966551234567', value_norm: '966551234567' });
  const r = await ingestScreenshot(sb, { name: 'a.png', bytes: new Uint8Array([4, 4]), lines: ['حسابي @reem_s', 'جوالي 0551234567', 'سعر الإعلان منزلي 1500'] });
  assert.equal(r.status, 'done'); assert.equal(r.createdAdvertiser, false); assert.equal(r.matchedBy, 'handle'); assert.equal(r.advertiserName, 'ريم');
  assert.equal(f.db.advertisers.length, 1);
  assert.ok(r.summary.skippedKnown >= 2, 'الحساب والجوال معروفان');
  assert.ok(f.db.extraction_records.every((x) => x.advertiser_id === 'adv-1') && f.db.extraction_records.some((x) => x.field === 'price'));
  assert.ok(!f.db.extraction_records.some((x) => x.field === 'contact'));
  await f.close();
});

test('تلقائي: اسم معلن موجود يظهر في النص => يُربط به', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  await sb.from('advertisers').insert({ id: 'adv-2', display_name: 'نورة العتيبي', status: 'in_review' });
  await sb.from('advertiser_names').insert({ id: 'n2', advertiser_id: 'adv-2', value: 'نورة العتيبي', value_norm: 'نوره العتيبي', kind: 'primary' });
  const r = await ingestScreenshot(sb, { name: 'b.png', bytes: new Uint8Array([6, 6]), lines: ['نورة العتيبي', 'جوالي 0559876543'] });
  assert.equal(r.matchedBy, 'name'); assert.equal(r.createdAdvertiser, false); assert.equal(f.db.advertisers.length, 1);
  await f.close();
});

test('تلقائي: معلن غير معروف => يُسجَّل جديدًا ويُستخرج منه كل شيء (مكان وجوال وسعر)', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  const r = await ingestScreenshot(sb, { name: 'c.png', bytes: new Uint8Array([8, 8]), lines: ['هند الشمري', 'ساكنة في الرياض حي الملقا', 'جوالي 0551112233', 'سعر الإعلان حضوري 1800'] });
  assert.equal(r.status, 'done'); assert.equal(r.createdAdvertiser, true); assert.equal(r.matchedBy, 'new_guess'); assert.equal(r.advertiserName, 'هند الشمري');
  const fields = new Set(f.db.extraction_records.map((x) => x.field)); for (const k of ['location', 'contact', 'price']) assert.ok(fields.has(k), k);
  await f.close();
});

test('تلقائي بلا أي دلالة: سجل مؤقت الاسم ولا خطأ', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  const r = await ingestScreenshot(sb, { name: 'q.png', bytes: new Uint8Array([5]), lines: ['جوالي 0551234567'] });
  assert.equal(r.status, 'done'); assert.equal(r.matchedBy, 'new_placeholder'); assert.match(f.db.advertisers[0].display_name, /^معلن من صورة/);
  await f.close();
});

test('اسم من عنوان ملف شخصي: تنظيف الفاصل والزخارف، واختيار سطرين متقاربين، وشريط العنوان', () => {
  assert.equal(cleanHeaderName('تغطيات الشرق | مرخص ض اعلاميا ا ++'), 'تغطيات الشرق مرخص اعلاميا');
  assert.equal(cleanHeaderName('سارة و نورة 2'), 'سارة و نورة');
  const hl = [{ text: 'تغطيات الشرق | مرخص', conf: 90, y0: 100, y1: 150 }, { text: 'اعلاميا ++', conf: 91, y0: 160, y1: 210 }, { text: '@oo.jm', conf: 80, y0: 230, y1: 260 }, { text: 'ءء', conf: 90, y0: 600, y1: 640 }];
  assert.equal(pickHeaderName(hl).name, 'تغطيات الشرق مرخص اعلاميا');
  assert.equal(pickHeaderName([{ text: 'xx', conf: 90, y0: 1, y1: 2 }]), null);
  const lines = [{ text: '0 5 ألف 306.5 ألف', conf: 96, y0: 330, y1: 370 }, { text: 'أتابعه متابعين تسجيلات الإعجاب', conf: 89, y0: 380, y1: 410 }];
  const b = profileHeaderBand({ lines, pageH: 1600 }); assert.ok(b && b.top < 120 && b.bottom < 330 && b.bottom > 300);
  assert.equal(profileHeaderBand({ lines: [{ text: 'سعر الإعلان 1800', y0: 300, y1: 340 }], pageH: 1600 }), null, 'ليست لقطة ملف شخصي');
});

test('سطر العنوان يبقى مهما كان «الجانب» المختار', () => {
  const ls = [{ text: 'تغطيات الشرق مرخص', conf: 90, cx: 0.5, header: true }, { text: 'جوالي 0551234567', conf: 90, cx: 0.8 }];
  assert.deepEqual(cleanOcrLines(ls, { side: 'left' }).map((l) => l.text), ['تغطيات الشرق مرخص']);
});

test('تلقائي مع اسم مقروء من العنوان: يُسجَّل معلن جديد بهذا الاسم لا «معلن من صورة»', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  const r = await ingestScreenshot(sb, { name: 'p.png', bytes: new Uint8Array([3, 1]), lines: ['تغطيات وتخفيضات شرق الرياض', 'لتغطيات: 0537670744'], detectedName: 'تغطيات الشرق مرخص اعلاميا' });
  assert.equal(r.createdAdvertiser, true); assert.equal(r.matchedBy, 'new_header'); assert.equal(f.db.advertisers[0].display_name, 'تغطيات الشرق مرخص اعلاميا');
  await f.close();
});

test('تلقائي مع اسم مقروء مطابق لمعلن موجود: تُضاف الأدلة إليه ولا يُنشأ مكرر', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  await sb.from('advertisers').insert({ id: 'adv-e', display_name: 'تغطيات الشرق مرخص اعلاميا', status: 'in_review' });
  await sb.from('advertiser_names').insert({ id: 'ne', advertiser_id: 'adv-e', value: 'تغطيات الشرق مرخص اعلاميا', value_norm: 'تغطيات الشرق مرخص اعلاميا', kind: 'primary' });
  const r = await ingestScreenshot(sb, { name: 'p2.png', bytes: new Uint8Array([3, 2]), lines: ['لتغطيات: 0537670744'], detectedName: 'تغطيات الشرق مرخص اعلاميا' });
  assert.equal(r.createdAdvertiser, false); assert.equal(r.matchedBy, 'name'); assert.equal(f.db.advertisers.length, 1);
  await f.close();
});
