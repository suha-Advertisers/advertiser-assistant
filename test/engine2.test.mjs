import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWhatsAppExport, titleFromFilename } from '../src/engine/whatsapp.mjs';
import { detectSensitive, redactSensitive } from '../src/engine/sensitive.mjs';
import { parseCount, parseFollowers, extractCountsWithKind } from '../src/engine/followers.mjs';
import { extractPhones } from '../src/engine/normalize.mjs';

const RLM = '\u200f';
// محادثة اصطناعية بنفس صيغة العيّنة الحقيقية (أرقام هندية + علامات اتجاه + CRLF + نصوص متعددة الأسطر)
const chat = [
  `٣٠${RLM}/٨${RLM}/٢٠٢٦، ١٢:٠٩ ص - ${RLM}الرسائل والمكالمات مشفرة تمامًا بين الطرفين.`,
  `٣٠${RLM}/٨${RLM}/٢٠٢٦، ١٢:٠٩ ص - ✨✨: السلام عليكم`,
  `نستفسر عن الأسعار`,
  `٣٠${RLM}/٨${RLM}/٢٠٢٦، ٨:٥١ ص - معلنة تجريبية: وعليكم السلام`,
  `الإعلان الحضوري`,
  `1800`,
  `الاعلان المنزلي`,
  `1500`,
  `١٥${RLM}/٩${RLM}/٢٠٢٦، ١٢:٠٢ م - معلنة تجريبية: <تم استبعاد الوسائط>`,
  `IMG_0001`,
  `١٥${RLM}/٩${RLM}/٢٠٢٦، ٥:٠٢ م - ✨✨: IMG-20260915-WA0001.jpg (الملف مرفق)`,
  `١٥${RLM}/٩${RLM}/٢٠٢٦، ٥:٠٣ م - ✨✨: تمام`,
  `١٥${RLM}/٩${RLM}/٢٠٢٦، ٥:٠٣ م - ✨✨: تمام`,
].join('\r\n');

test('عنوان المحادثة من اسم الملف', () => {
  assert.equal(titleFromFilename('_دردشة_في_واتساب_مع_متجر_تجريبي.txt'), 'متجر تجريبي');
  assert.equal(titleFromFilename('WhatsApp Chat with Test Shop.txt'), 'Test Shop');
});

test('تحليل صيغة واتساب: عدد الرسائل والنظام والأسطر المتعددة', () => {
  const r = parseWhatsAppExport(chat, { myNames: ['✨✨'], fileName: '_دردشة_في_واتساب_مع_متجر_تجريبي.txt' });
  assert.equal(r.stats.total, 7);
  assert.equal(r.stats.system, 1);
  assert.deepEqual(r.senders.sort(), ['معلنة تجريبية', '✨✨'].sort());
  assert.equal(r.messages[2].text.includes('1800') && r.messages[2].text.includes('1500'), true);
  assert.equal(r.messages[1].body, 'السلام عليكم\nنستفسر عن الأسعار');
});

test('التاريخ يوم/شهر، و12 ص = 00 و12 م = 12 و5 م = 17', () => {
  const r = parseWhatsAppExport(chat, { myNames: ['✨✨'] });
  assert.equal(r.dateOrder, 'dmy');
  assert.equal(r.dateOrderAmbiguous, false);
  assert.equal(r.messages[0].sentAt, '2026-08-30T00:09:00');
  assert.equal(r.messages[2].sentAt, '2026-08-30T08:51:00');
  assert.equal(r.messages[3].sentAt, '2026-09-15T12:02:00');
  assert.equal(r.messages[4].sentAt, '2026-09-15T17:02:00');
});

test('اتجاه الرسالة: مني/من المعلن/نظام، وبدون أسمائي يبقى unknown', () => {
  const r = parseWhatsAppExport(chat, { myNames: ['✨✨'] });
  assert.deepEqual(r.messages.map((m) => m.direction),
    ['system', 'from_me', 'from_advertiser', 'from_advertiser', 'from_me', 'from_me', 'from_me']);
  const u = parseWhatsAppExport(chat, {});
  assert.equal(u.messages[1].direction, 'unknown');
  assert.equal(u.stats.unknownDirection, 6);
});

test('المرفقات بالصيغتين: وسائط مستبعدة مع اسم، وملف مرفق', () => {
  const r = parseWhatsAppExport(chat, { myNames: ['✨✨'] });
  assert.deepEqual(r.messages[3].attachments, [{ kind: 'omitted', name: 'IMG_0001' }]);
  assert.equal(r.messages[3].text, '');
  assert.deepEqual(r.messages[4].attachments, [{ kind: 'file', name: 'IMG-20260915-WA0001.jpg' }]);
});

test('رسالتان متطابقتان تماماً تحصلان على بصمتين مختلفتين وثابتتين', () => {
  const a = parseWhatsAppExport(chat, { myNames: ['✨✨'] });
  const b = parseWhatsAppExport(chat, { myNames: ['✨✨'] });
  assert.notEqual(a.messages[5].fingerprint, a.messages[6].fingerprint);
  assert.deepEqual(a.messages.map((m) => m.fingerprint), b.messages.map((m) => m.fingerprint));
  assert.equal(new Set(a.messages.map((m) => m.fingerprint)).size, a.messages.length);
});

test('تاريخ غامض (كل الحقول ≤ 12) يُعلَّم ولا يُخمَّن بصمت', () => {
  const r = parseWhatsAppExport('3/4/2026, 5:00 PM - A: hi\n4/5/2026, 6:00 PM - B: yo', { myNames: [] });
  assert.equal(r.dateOrderAmbiguous, true);
});

test('ملف فارغ أو بلا ترويسات لا يسبب خطأ', () => {
  assert.equal(parseWhatsAppExport('', {}).stats.total, 0);
  assert.equal(parseWhatsAppExport('نص عشوائي بلا تاريخ', {}).stats.total, 0);
});

test('البيانات الحساسة: آيبان ورقم حساب ورموز شراكة تُحجب', () => {
  const body = 'البيانات البنكية\nالاسم:\nاسم تجريبي\nالآيبان:\nSA0000000000000000000000\nرقم الحساب:\n11100000000000\nرمز الشراكة\nadcode_00000000-0000-0000-0000-000000000000';
  const r = redactSensitive(body);
  assert.deepEqual(r.findings.sort(), ['account_number', 'bank_block', 'iban', 'partner_code', 'token']);
  assert.equal(r.text.includes('SA0000'), false);
  assert.equal(r.text.includes('11100000000000'), false);
  assert.equal(r.text.includes('adcode_'), false);
  assert.equal(r.text.includes('اسم تجريبي'), false); // اسم صاحب الحساب داخل الكتلة البنكية يُحجب أيضًا
});

test('نص عادي بأسعار لا يُحجب منه شيء', () => {
  assert.deepEqual(detectSensitive('الإعلان الحضوري 1800 والمنزلي 1500 بوكس 105 ريال'), []);
});

test('جزء من آيبان لا يُلتقط كرقم جوال', () => {
  assert.equal(extractPhones('الآيبان SA0351234567890123456789').length, 0);
  assert.equal(extractPhones('رقمي 0555123456 شكرا').length, 1);
});

test('أعداد المتابعين بكل الصيغ', () => {
  assert.equal(parseCount('212k').count, 212000);
  assert.equal(parseCount('1.3M').count, 1300000);
  assert.equal(parseCount('204,960').count, 204960);
  assert.equal(parseCount('٢١٢ ألف').count, 212000);
  assert.equal(parseCount('1.234').ambiguous, true);
  assert.equal(parseCount('1.234').count, null);
  assert.equal(parseCount('abc').count, null);
});

test('خلية متابعين بعدة منصات، والخلية بلا منصة تبقى platform=null', () => {
  assert.deepEqual(parseFollowers('تيك توك 234.7k | سناب 73.8k | انستغرام 113k').map((x) => [x.platform, x.count]),
    [['tiktok', 234700], ['snapchat', 73800], ['instagram', 113000]]);
  assert.deepEqual(parseFollowers('سناب 204,960 | تيك توك 104k').map((x) => [x.platform, x.count]),
    [['snapchat', 204960], ['tiktok', 104000]]);
  const plain = parseFollowers('212k');
  assert.equal(plain[0].platform, null);
  assert.equal(plain[0].count, 212000);
  assert.deepEqual(parseFollowers(null), []);
});

test('المتابعون لا يُخلطون بالمشاهدات في النص الحر', () => {
  const r = extractCountsWithKind('سناب: 76.2K مشاهدة خلال 28 يومًا (+114.7%)، و137.1K متابع، و86.1% من الجمهور سعودي');
  assert.deepEqual(r.map((x) => [x.kind, x.count]), [['views', 76200], ['followers', 137100]]);
});

test('علامة «تم تعديل هذه الرسالة» تُزال من النص وتُعلَّم، والرسالة المحذوفة تُعلَّم', () => {
  const r = parseWhatsAppExport('١/٩/٢٠٢٦، ٥:٠٠ م - ✨✨: تم التعميد <تم تعديل هذه الرسالة>\n١/٩/٢٠٢٦، ٥:٠١ م - ✨✨: تم حذف هذه الرسالة\n١/٩/٢٠٢٦، ٥:٠٢ م - ✨✨: عادية', { myNames: ['✨✨'] });
  assert.equal(r.messages[0].edited, true);
  assert.equal(r.messages[0].text, 'تم التعميد');
  assert.equal(r.messages[0].body.includes('تعديل'), true); // الأصل يبقى كما هو
  assert.equal(r.messages[1].deleted, true);
  assert.equal(r.messages[2].edited, false);
  assert.equal(r.messages[2].deleted, false);
});
