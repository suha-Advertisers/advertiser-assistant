import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyHeader, parseSheet, parseWorkbook, advertiserToRecords } from '../src/engine/excel.mjs';

const C = (v, link) => ({ v, link: link ?? null });
// ورقة بصيغة الملف الأول: أعمدة بأسماء عربية وروابط مخفية خلف نصوص عرض
const sheetA = {
  name: 'المعلنون',
  headers: ['اسم المعلن', 'عدد المتابعين', 'رابط تيك توك', 'رابط سناب', 'رابط انستغرام', 'سعر الإعلان (منزلي)', 'سعر الإعلان (حضوري)'],
  rows: [
    [C('لمياء'), C('212k'), C('تيك توك', 'https://www.tiktok.com/@lamya.test?is_from_webapp=1'), C('سناب', 'https://www.snapchat.com/add/lamya1?share_id=x'), C(null), C(1200), C(1500)],
    [C('منى'), C('تيك توك 84.5k | انستغرام 62k'), C('تيك توك', 'https://vm.tiktok.com/ZSabc/'), C('سناب', 'https://www.snapchat.com/t/AbCd'), C('انستغرام', 'https://instagram.com/mona.test'), C(null), C('200 / 250 مع سناب')],
    [C(null), C(null), C(null), C(null), C(null), C(null), C(null)],
    [C('ريم'), C(null), C('تيك توك'), C('غير متوفر'), C(null), C('1,300'), C(null)],
  ],
};

test('تصنيف أعمدة الإكسل العربية بأسمائها', () => {
  const role = (h) => classifyHeader(h).role;
  assert.equal(role('اسم المعلن'), 'name');
  assert.equal(role('المعلنة'), 'name');
  assert.equal(role('عدد المتابعين'), 'followers');
  assert.equal(role('رابط تيك توك'), 'link');
  assert.equal(role('إنستغرام'), 'link');
  assert.equal(role('سناب شات'), 'link');
  assert.deepEqual(classifyHeader('سعر الإعلان (منزلي)'), { role: 'price', slot: 'home' });
  assert.deepEqual(classifyHeader('سعر الإعلان (حضوري)'), { role: 'price', slot: 'onsite' });
  assert.deepEqual(classifyHeader('السعر (ريال)'), { role: 'price', slot: 'single' });
  assert.equal(role('المنصات'), 'platforms_included');
  assert.equal(role('الإحصائيات'), 'analytics');
  assert.equal(role('الترتيب'), 'ignore');
  assert.equal(role('عمود غريب'), 'unknown');
});

test('الروابط المخفية خلف النص تُقرأ، والسطر الفارغ يُتجاهل، ومرجع السطر رقمه في إكسل', () => {
  const r = parseSheet(sheetA, { defaultFollowersPlatform: 'tiktok' });
  assert.equal(r.advertisers.length, 3);
  assert.deepEqual(r.advertisers.map((a) => a.source_ref), ['المعلنون!2', 'المعلنون!3', 'المعلنون!5']);
  const a = r.advertisers[0];
  assert.deepEqual(a.accounts.map((x) => [x.platform, x.handle]), [['tiktok', 'lamya.test'], ['snapchat', 'lamya1']]);
});

test('أسعار منزلي/حضوري، والخلية المركّبة للمراجعة، و«1,300» نص رقمي مقبول', () => {
  const r = parseSheet(sheetA, {});
  assert.deepEqual(r.advertisers[0].prices.map((p) => [p.slot, p.amount]), [['home', 1200], ['onsite', 1500]]);
  assert.deepEqual(r.advertisers[1].prices, []);
  assert.equal(r.advertisers[1].issues.find((i) => i.issue === 'complex_text').candidates.join(), '200,250');
  assert.deepEqual(r.advertisers[2].prices.map((p) => [p.slot, p.amount]), [['home', 1300]]);
});

test('المتابعون: بلا منصة = القاعدة الافتراضية (تيك توك) وبالتسمية تبقى تسميتها', () => {
  const r = parseSheet(sheetA, { defaultFollowersPlatform: 'tiktok' });
  assert.deepEqual(r.advertisers[0].followers.map((f) => [f.platform, f.platform_source, f.count]), [['tiktok', 'default_rule', 212000]]);
  assert.deepEqual(r.advertisers[1].followers.map((f) => [f.platform, f.platform_source]), [['tiktok', 'label'], ['instagram', 'label']]);
  const none = parseSheet(sheetA, {});
  assert.equal(none.advertisers[0].followers[0].platform, null);
});

test('رابط مختصر يُعلَّم، ونص بلا رابط تنبيه، و«غير متوفر» غياب صريح بلا تنبيه', () => {
  const r = parseSheet(sheetA, {});
  assert.deepEqual(r.advertisers[1].accounts.map((x) => [x.platform, x.short_link]), [['tiktok', true], ['snapchat', true], ['instagram', false]]);
  const mm = r.advertisers[2];
  assert.deepEqual(mm.issues.map((i) => [i.column, i.issue]), [['رابط تيك توك', 'label_without_url']]);
});

test('ورقة بلا عمود اسم تُتجاوز مع السبب', () => {
  const r = parseSheet({ name: 'الخلاصة', headers: ['الخلاصة والتوصية'], rows: [[C('نص حر')]] });
  assert.equal(r.kind, 'skipped');
  assert.equal(r.reason, 'no_name_column');
});

const main = {
  name: 'المعلنين',
  headers: ['الترتيب', 'المعلنة', 'السعر (ريال)', 'المنصات', 'سناب شات', 'تيك توك', 'الإحصائيات', 'الملاحظات', 'التقييم'],
  rows: [
    [C(1), C('سلمى'), C(1500), C('سناب + تيك توك'), C('سناب', 'https://www.snapchat.com/add/salma1'), C('تيك توك', 'https://www.tiktok.com/@salma.t'),
      C('سناب: 76.2K مشاهدة خلال 28 يومًا (+114.7%)، و137.1K متابع. 20K مشاهد و87 ساعة مشاهدة.'), C('نمو قوي'), C('8.5/10')],
    [C(2), C('هند'), C(1500), C('سناب'), C('سناب', 'https://www.snapchat.com/add/hind1'), C('غير متوفر'), C(null), C(null), C(null)],
  ],
};
const companion = { name: 'الروابط المباشرة', headers: ['المعلنة', 'سناب شات', 'تيك توك'], rows: [
  [C('سلمى'), C('سناب', 'https://www.snapchat.com/add/salma1'), C('تيك توك', 'https://www.tiktok.com/@salma.t')],
  [C('هند'), C('سناب', 'https://www.snapchat.com/add/hind1'), C('تيك توك', 'https://www.tiktok.com/@hind.extra')],
  [C('جميلة'), C('سناب', 'https://www.snapchat.com/add/jam1'), C('تيك توك')],
] };

test('الورقة المساعدة (روابط فقط) تُدمج بالاسم المطابق دون تكرار الحسابات، وما لا يطابق يبقى منفصلًا', () => {
  const r = parseWorkbook([main, companion, { name: 'الخلاصة', headers: ['ملخص'], rows: [[C('x')]] }], {});
  assert.equal(r.advertisers.length, 3);
  const salma = r.advertisers.find((a) => a.name === 'سلمى');
  assert.equal(salma.accounts.length, 2);                     // لم تتكرر
  assert.deepEqual(salma.source_refs, ['المعلنين!2', 'الروابط المباشرة!2']);
  const hind = r.advertisers.find((a) => a.name === 'هند');
  assert.deepEqual(hind.accounts.map((x) => x.handle).sort(), ['hind.extra', 'hind1']);  // حساب جديد أُضيف من الورقة المساعدة
  assert.equal(r.advertisers.find((a) => a.name === 'جميلة').source_refs.length, 1);
  assert.equal(r.issues[0].issue, 'no_match_in_main_sheet');
  assert.deepEqual(r.skipped_sheets, [{ sheet: 'الخلاصة', reason: 'no_name_column' }]);
});

test('اسم مكرر في الورقة الرئيسية: لا دمج صامت مع الورقة المساعدة', () => {
  const dupMain = { ...main, rows: [main.rows[0], main.rows[0]] };
  const r = parseWorkbook([dupMain, { ...companion, rows: [companion.rows[0]] }], {});
  assert.equal(r.advertisers.length, 3);
  assert.equal(r.issues[0].issue, 'ambiguous_name_in_companion_sheet');
});

test('الإحصاءات: مشاهدات ومتابعون مفصولة، و«ساعة مشاهدة» لا تُحسب، والملاحظات داخلية', () => {
  const r = parseWorkbook([main], {});
  const a = r.advertisers[0];
  assert.deepEqual(a.analytics.map((c) => [c.kind, c.count]), [['views', 76200], ['followers', 137100], ['views', 20000]]);
  assert.deepEqual(a.followers, []);                          // لا يتحول أي منها إلى عمود المتابعين
  const recs = advertiserToRecords(a);
  assert.equal(recs.some((x) => x.field === 'followers'), false);
  assert.equal(recs.find((x) => x.field === 'internal_note').value.rating, '8.5/10');
});

test('السعر المفرد (ملف حملة) ملاحظة بلا وسم، وسجلات الإكسل باقتباس ومفتاح فريد ومرجع', () => {
  const r = parseWorkbook([main], { singlePriceCondition: 'حملة اختبار' });
  const a = r.advertisers[0];
  assert.deepEqual([a.prices[0].slot, a.prices[0].note_label, a.prices[0].condition_text], ['note', null, 'حملة اختبار']);
  const recs = advertiserToRecords(a);
  assert.equal(new Set(recs.map((x) => x.dedupe_key)).size, recs.length);
  assert.equal(recs.every((x) => x.quote.trim() && x.source_ref === 'المعلنين!2'), true);
});
