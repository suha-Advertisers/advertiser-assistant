import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWhatsAppExport } from '../src/engine/whatsapp.mjs';
import { extractPricesFromMessages, pricesFromExcelRow } from '../src/engine/prices.mjs';
import { parseFollowers } from '../src/engine/followers.mjs';

const H = (d, t, who) => `${d}/9/2026، ${t} - ${who}: `;
const chat = [
  H('٣٠', '٨:٥١ ص', 'معلنة') + 'وعليكم السلام',
  'الإعلان الحضوري ', '1800 ', 'الاعلان المنزلي ', '1500 ', 'يشمل جميع المنصات',
  H('٢٠', '٣:٤٤ م', '✨✨') + 'صورة الصنف الجديد بسعر 52 في حال الحاجه',
  H('٢٠', '٧:١٨ م', '✨✨') + 'الأسعار كالتالي',
  'بوكس الوردات سابقا 115 حاليا 105 ريال',
  H('٢٣', '٩:٠٦ م', '✨✨') + 'سعر الاعلان 1800صحيح',
  H('٢٣', '٩:١٣ م', 'معلنة') + 'صحيح',
  H('٢٤', '٩:٠٦ م', '✨✨') + 'سعر الاعلان 2500 صحيح',
  H('٢٤', '٩:٠٧ م', 'معلنة') + 'خليني اشوف وارد لك',
  H('٢٥', '١٠:٠٠ ص', 'معلنة') + 'عندي عرض خاص هالاسبوع خصم 20%',
  H('٢٦', '١٠:٠٠ ص', 'معلنة') + 'الاعلان المنزلي 1,200 ريال والحضوري ٩٠٠',
  H('٢٧', '١٠:٠٠ ص', 'معلنة') + 'البيانات البنكية\nرقم الحساب:\n11100000000000\nالآيبان:\nSA0000000000000000000000',
  H('٢٧', '١٠:٠١ ص', 'معلنة') + 'ابدأ الساعة 5:30 وجوالي 0555123456',
].join('\r\n');
const msgs = parseWhatsAppExport(chat, { myNames: ['✨✨'] }).messages;
const recs = extractPricesFromMessages(msgs);
const brief = (r) => [r.value.ad_type, r.value.amount, r.value.price_kind, r.value.verification].join('|');

test('رسالة المعلنة متعددة الأسطر: حضوري 1800 ومنزلي 1500', () => {
  const r = recs.filter((x) => x.message_ordinal === 0);
  assert.deepEqual(r.map(brief).sort(), ['home|1500|unspecified|inferred', 'onsite|1800|unspecified|inferred']);
  assert.equal(r.every((x) => x.quote.length > 0), true);
});

test('أرقامي (أسعار المنتجات 52/105/115) لا تُستخرج كأسعار المعلنة', () => {
  const amounts = recs.map((r) => r.value.amount);
  for (const bad of [52, 105, 115]) assert.equal(amounts.includes(bad), false, String(bad));
});

test('سعر أسأل عنه وتؤكده المعلنة = agreed + text_confirmed', () => {
  const r = recs.filter((x) => x.value.price_kind === 'agreed');
  assert.equal(r.length, 1);
  assert.equal(brief(r[0]), '|1800|agreed|text_confirmed');
  assert.equal(r[0].quote.includes('صحيح'), true);
});

test('سعر أسأل عنه دون تأكيد صريح لا يُستخرج', () => {
  assert.equal(recs.some((r) => r.value.amount === 2500), false);
});

test('خصم المعلنة بنسبة يُسجَّل promo مع السبب', () => {
  const r = recs.filter((x) => x.value.price_kind === 'promo');
  assert.equal(r.length, 1);
  assert.equal(r[0].value.discount_percent, 20);
  assert.equal(r[0].value.amount, null);
});

test('الفواصل والأرقام الهندية والعملة في السطر نفسه', () => {
  const r = recs.filter((x) => x.message_ordinal === msgs.findIndex((m) => m.text.includes('1,200')));
  assert.deepEqual(r.map(brief).sort(), ['home|1200|unspecified|inferred', 'onsite|900|unspecified|inferred']);
});

test('الآيبان ورقم الحساب والوقت والجوال لا تُلتقط كأسعار', () => {
  const bankIdx = msgs.findIndex((m) => m.text.includes('البيانات البنكية'));
  const timeIdx = msgs.findIndex((m) => m.text.includes('5:30'));
  assert.equal(recs.some((r) => r.message_ordinal === bankIdx || r.message_ordinal === timeIdx), false);
});

test('كل سجل له اقتباس ومفتاح تكرار فريد (إعادة المحاولة لا تكرر)', () => {
  assert.equal(recs.every((r) => r.quote && r.dedupe_key), true);
  assert.equal(new Set(recs.map((r) => r.dedupe_key)).size, recs.length);
  const again = extractPricesFromMessages(parseWhatsAppExport(chat, { myNames: ['✨✨'] }).messages);
  assert.deepEqual(again.map((r) => r.dedupe_key), recs.map((r) => r.dedupe_key));
});

test('إكسل: أسعار منزلي/حضوري، والفارغ يُتجاهل، والمرفوض يُبلَّغ عنه', () => {
  const a = pricesFromExcelRow({ home: 1200, onsite: '1,500' });
  assert.deepEqual(a.prices.map((p) => [p.ad_type, p.amount]), [['home', 1200], ['onsite', 1500]]);
  const b = pricesFromExcelRow({ home: null, onsite: 400 });
  assert.equal(b.prices.length, 1);
  const c = pricesFromExcelRow({ home: 'اتفاق', onsite: 0 });
  assert.equal(c.prices.length, 0);
  assert.equal(c.issues.length, 2);
  const d = pricesFromExcelRow({ single: 1500 }, { condition: 'حملة اختبار' });
  assert.equal(d.prices[0].ad_type, null);
  assert.equal(d.prices[0].price_kind, 'unspecified');
  assert.equal(d.prices[0].condition_text, 'حملة اختبار');
});

test('المتابعون بلا منصة = تيك توك بقاعدة المستخدم، مع تمييز المصدر', () => {
  const r = parseFollowers('سناب 204,960 | تيك توك 104k', { defaultPlatform: 'tiktok' });
  assert.deepEqual(r.map((x) => [x.platform, x.platform_source]), [['snapchat', 'label'], ['tiktok', 'label']]);
  const p = parseFollowers('212k', { defaultPlatform: 'tiktok' });
  assert.deepEqual([p[0].platform, p[0].platform_source], ['tiktok', 'default_rule']);
  const n = parseFollowers('212k');
  assert.deepEqual([n[0].platform, n[0].platform_source], [null, 'unspecified']);
});

test('خلية إكسل مركّبة «200 / 250 مع سناب» لا تُحوَّل لسعر بل تذهب للمراجعة', () => {
  const r = pricesFromExcelRow({ home: 300, onsite: '200 / 250 مع سناب' });
  assert.deepEqual(r.prices.map((p) => [p.ad_type, p.amount]), [['home', 300]]);
  assert.equal(r.issues.length, 1);
  assert.equal(r.issues[0].issue, 'complex_text');
  assert.deepEqual(r.issues[0].candidates, [200, 250]);
  assert.equal(pricesFromExcelRow({ home: '1,500 ريال' }).prices[0].amount, 1500);
  assert.equal(pricesFromExcelRow({ home: '١٢٠٠' }).prices[0].amount, 1200);
});

test('التأكيد يُلتقط رغم رسائل أخرى منّي بين السؤال والرد (خريطة/رابط/ملف)', () => {
  const c = [
    '٢٣/١١/٢٠٢٦، ٩:٠٦ م - ✨✨: سعر الاعلان 1800صحيح',
    '٢٣/١١/٢٠٢٦، ٩:٠٦ م - ✨✨: https://maps.example/x',
    '٢٣/١١/٢٠٢٦، ٩:٠٦ م - ✨✨: https://linktr.example/x',
    '٢٣/١١/٢٠٢٦، ٩:٠٦ م - ✨✨: DOC-1.pdf (الملف مرفق)',
    '٢٣/١١/٢٠٢٦، ٩:١٣ م - معلنة: صحيح',
  ].join('\n');
  const r = extractPricesFromMessages(parseWhatsAppExport(c, { myNames: ['✨✨'] }).messages);
  assert.equal(r.length, 1);
  assert.equal(r[0].value.price_kind, 'agreed');
});

test('رد بعد أكثر من ساعة، أو بعد سؤال سعر آخر منّي، لا يُعتبر تأكيدًا', () => {
  const late = ['١/٩/٢٠٢٦، ٩:٠٦ م - ✨✨: سعر الاعلان 1800', '٢/٩/٢٠٢٦، ٩:٠٦ ص - معلنة: صحيح'].join('\n');
  assert.equal(extractPricesFromMessages(parseWhatsAppExport(late, { myNames: ['✨✨'] }).messages).length, 0);
  const two = ['١/٩/٢٠٢٦، ٩:٠٦ م - ✨✨: سعر الاعلان 1800', '١/٩/٢٠٢٦، ٩:٠٧ م - ✨✨: سعر الاعلان 2000', '١/٩/٢٠٢٦، ٩:٠٨ م - معلنة: صحيح'].join('\n');
  const r = extractPricesFromMessages(parseWhatsAppExport(two, { myNames: ['✨✨'] }).messages);
  assert.deepEqual(r.map((x) => x.value.amount), [2000]);
});

test('التأكيد في الرد الثاني بعد تحية: يُلتقط بثقة أقل؛ وفي الرابع لا يُلتقط', () => {
  const mk = (replies) => ['٢٣/١١/٢٠٢٦، ٩:٠٦ م - ✨✨: سعر الاعلان 1800', ...replies.map((x, k) => `٢٣/١١/٢٠٢٦، ٩:١${k} م - معلنة: ${x}`)].join('\n');
  const two = extractPricesFromMessages(parseWhatsAppExport(mk(['وعليكم السلام ورحمة الله', 'صحيح']), { myNames: ['✨✨'] }).messages);
  assert.equal(two.length, 1);
  assert.equal(two[0].confidence, 0.75);
  assert.equal(two[0].value.reply_position, 2);
  const first = extractPricesFromMessages(parseWhatsAppExport(mk(['صحيح']), { myNames: ['✨✨'] }).messages);
  assert.equal(first[0].confidence, 0.9);
  const fourth = extractPricesFromMessages(parseWhatsAppExport(mk(['اهلا', 'كيف حالك', 'تمام الحمدلله', 'صحيح']), { myNames: ['✨✨'] }).messages);
  assert.equal(fourth.length, 0);
});

test('«تمام الحمدلله» كرد ثالث ليس تأكيد سعر، لكن «تمام 👍🏻» وحدها تأكيد', () => {
  const mk = (replies) => ['٢٣/١١/٢٠٢٦، ٩:٠٦ م - ✨✨: سعر الاعلان 1800', ...replies.map((x, k) => `٢٣/١١/٢٠٢٦، ٩:١${k} م - معلنة: ${x}`)].join('\n');
  assert.equal(extractPricesFromMessages(parseWhatsAppExport(mk(['اهلا', 'كيف حالك', 'تمام الحمدلله']), { myNames: ['✨✨'] }).messages).length, 0);
  assert.equal(extractPricesFromMessages(parseWhatsAppExport(mk(['اهلا', 'تمام 👍🏻']), { myNames: ['✨✨'] }).messages).length, 1);
});

// ===== نموذج الأسعار: خانتان (منزلي/حضوري) + ملاحظات (أول تعامل / خاص) =====
const run = (lines, my = ['✨✨']) => extractPricesFromMessages(parseWhatsAppExport(lines.join('\n'), { myNames: my }).messages);
const A = (d, who, body) => `${d}/9/2026، ١٠:٠٠ ص - ${who}: ${body}`;
const sl = (r) => [r.value.slot, r.value.note_label ?? null, r.value.amount];

test('منزلي وحضوري يذهبان إلى خانتيهما', () => {
  const r = run([A('١', 'معلنة', 'الاعلان الحضوري\n1800\nالاعلان المنزلي\n1500')]);
  assert.deepEqual(r.map(sl).sort(), [['home', null, 1500], ['onsite', null, 1800]]);
});

test('سعر أول تعامل يذهب للملاحظات بوسم first_deal حتى لو ذُكر معه نوع الإعلان', () => {
  const r = run([A('١', 'معلنة', 'اول تعامل الاعلان المنزلي 1000')]);
  assert.deepEqual(r.map(sl), [['note', 'first_deal', 1000]]);
  assert.equal(r[0].value.ad_type, 'home'); // المعلومة محفوظة، لكنها ليست خانة «منزلي» الأساسية
  const r2 = run([A('١', 'معلنة', 'سعر أول تعامل 900')]);
  assert.deepEqual(r2.map(sl), [['note', 'first_deal', 900]]);
});

test('سعر خاص أو خصم يذهب للملاحظات بوسم special', () => {
  const r = run([A('١', 'معلنة', 'سعر خاص لكم 1200'), A('٢', 'معلنة', 'عندي عرض خاص خصم 20%')]);
  assert.deepEqual(r.map((x) => x.value.note_label), ['special', 'special']);
  assert.equal(r.every((x) => x.value.slot === 'note'), true);
});

test('سعر بلا نوع ولا وسم يذهب للملاحظات بلا وسم (المراجع يقرّر)، ولا يُكتب فوق خانة', () => {
  const r = run([A('١', 'معلنة', 'سعري 700')]);
  assert.deepEqual(r.map(sl), [['note', null, 700]]);
});

test('أنواع إعلان أخرى (ستوري/ريلز) لا تأخذ خانة: ملاحظات', () => {
  const r = run([A('١', 'معلنة', 'ستوري 400 والريلز 900')]);
  assert.equal(r.length, 2);
  assert.equal(r.every((x) => x.value.slot === 'note'), true);
  assert.deepEqual(r.map((x) => x.value.ad_type).sort(), ['reel', 'story']);
});

test('تلميح فقط: التأكيد 1800 بلا نوع يبقى ملاحظة لكنه يُعلَّم أنه يطابق «حضوري»', () => {
  const r = run([
    A('١', 'معلنة', 'الاعلان الحضوري\n1800'),
    A('٢', '✨✨', 'سعر الاعلان 1800'),
    A('٢', 'معلنة', 'صحيح'),
  ]);
  const agreed = r.find((x) => x.value.price_kind === 'agreed');
  assert.equal(agreed.value.slot, 'note');
  assert.equal(agreed.value.hint_matches_slot, 'onsite');
  assert.equal(r.find((x) => x.value.slot === 'onsite').value.hint_matches_slot, undefined);
});

test('إكسل: منزلي/حضوري في خانتيهما، والسعر المفرد للحملة ملاحظة', () => {
  const a = pricesFromExcelRow({ home: 1200, onsite: 1500 });
  assert.deepEqual(a.prices.map((p) => [p.slot, p.note_label]), [['home', null], ['onsite', null]]);
  const b = pricesFromExcelRow({ single: 1500 }, { condition: 'حملة اختبار', noteLabel: 'special' });
  assert.deepEqual([b.prices[0].slot, b.prices[0].note_label], ['note', 'special']);
  const c = pricesFromExcelRow({ single: 1500 });
  assert.equal(c.prices[0].note_label, null);
});
