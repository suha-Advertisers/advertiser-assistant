import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExportSheets, safeCell } from '../src/engine/export.mjs';

const data = () => ({
  advertisers: [
    { id: 'a1', display_name: 'لمياء', status: 'approved', names: [{ value: 'لمياء' }, { value: 'لمي' }] },
    { id: 'a2', display_name: 'منى', status: 'needs_completion', names: [] },
    { id: 'a3', display_name: 'مدموجة', status: 'approved', merged_into_id: 'a1', names: [] },
    { id: 'a4', display_name: 'محذوفة', status: 'approved', deleted_at: '2026-01-01', names: [] },
    { id: 'a5', display_name: '=HYPERLINK("http://x")', status: 'approved', names: [] },
  ],
  platforms: [
    { advertiser_id: 'a1', platform: 'tiktok', handle: 'lamya.test', url_canonical: 'https://tiktok.com/@lamya.test', followers: 212000 },
    { advertiser_id: 'a1', platform: 'snapchat', handle: 'lamya1', url_canonical: 'https://snapchat.com/add/lamya1' },
    { advertiser_id: 'a1', platform: 'instagram', handle: null, url_canonical: null, deleted_at: '2026-02-01' },
  ],
  contacts: [{ advertiser_id: 'a1', kind: 'phone', value_norm: '966555123456', value: '0555123456' }],
  locations: [
    { advertiser_id: 'a1', kind: 'residence', region_slug: 'makkah', city: 'جدة', neighborhood: 'الروضة' },
    { advertiser_id: 'a1', kind: 'coverage', region_slug: 'riyadh', city: 'الرياض' },
    { advertiser_id: 'a1', kind: 'coverage', region_slug: 'eastern', city: null },
  ],
  prices: [
    { advertiser_id: 'a1', slot: 'home', amount: 1500, verification: 'approved', currency: 'SAR' },
    { advertiser_id: 'a1', slot: 'onsite', amount: 1800, verification: 'approved', currency: 'SAR' },
    { advertiser_id: 'a1', slot: 'note', note_label: 'first_deal', amount: 1000, verification: 'approved', currency: 'SAR' },
    { advertiser_id: 'a1', slot: 'note', note_label: 'special', amount: 1200, verification: 'inferred', currency: 'SAR' },
    { advertiser_id: 'a2', slot: 'home', amount: 900, verification: 'inferred', currency: 'SAR' },
  ],
  offers: [{ advertiser_id: 'a1', compensation_type: 'cash' }, { advertiser_id: 'a1', compensation_type: 'product' }],
  referrals: [{ referrer_id: 'a1', name_raw: 'سارة', handle: 'sara_t', platform: 'tiktok', price_raw: '900' }],
  claims: [
    { advertiser_id: 'a1', field: 'price', value_json: { slot: 'home', amount: 1500 }, quote: 'الاعلان المنزلي\n1500', source_ref: 'ملف!1', confidence: 0.8, status: 'approved' },
    { advertiser_id: 'a1', field: 'price', value_json: { slot: 'note', note_label: 'special', amount: 1200 }, quote: 'سعر خاص 1200', confidence: 0.5, status: 'pending' },
  ],
  duplicates: [{ a_id: 'a1', b_id: 'a2', class: 'probable', decision: 'pending', evidence_json: { name_relation: 'exact', shared_handles: [] } }],
  missing: { a2: ['contact', 'location'] },
});
const sheet = (s, n) => s.find((x) => x.name === n);

test('الافتراضي: المعتمد فقط، والمدموج والمحذوف يُستبعدان', () => {
  const s = buildExportSheets(data());
  const advRows = sheet(s, 'المعلنون').rows;
  assert.deepEqual(advRows.map((r) => r[1]).sort(), ['=HYPERLINK("http://x")'.replace(/^=/, "'="), 'لمياء'].sort());
});

test('الأسعار المعتمدة فقط تظهر، وخانتا منزلي/حضوري وملاحظات الأسعار في ورقة المعلنين', () => {
  const s = buildExportSheets(data());
  const a1 = sheet(s, 'المعلنون').rows.find((r) => r[1] === 'لمياء');
  const H = sheet(s, 'المعلنون').headers;
  const col = (n) => H.indexOf(n);
  assert.equal(a1[col('سعر منزلي')], 1500);
  assert.equal(a1[col('سعر حضوري')], 1800);
  assert.equal(a1[col('ملاحظات الأسعار')], 'أول تعامل: 1000');      // الخاص غير معتمد فلا يظهر
  assert.equal(sheet(s, 'الأسعار').rows.length, 3);
  assert.equal(typeof a1[col('سعر منزلي')], 'number');             // الأرقام تبقى أرقامًا
});

test('includeUnapproved: يظهر غير المعتمد، لكن المرفوض لا يظهر أبدًا', () => {
  const d = data(); d.prices.push({ advertiser_id: 'a1', slot: 'home', amount: 1, verification: 'rejected' });
  const s = buildExportSheets(d, { includeUnapproved: true });
  assert.equal(sheet(s, 'المعلنون').rows.some((r) => r[1] === 'منى'), true);
  assert.equal(sheet(s, 'الأسعار').rows.some((r) => r[3] === 1), false);
  assert.equal(sheet(s, 'الأسعار').rows.some((r) => r[0] === 'منى' && r[3] === 900), true);
  assert.equal(sheet(s, 'معلومات').rows[1][1].includes('غير المعتمد'), true);
});

test('الحسابات: المحذوفة تُستبعد، والحساب والمتابعون في أعمدتهم', () => {
  const s = buildExportSheets(data());
  assert.equal(sheet(s, 'الحسابات').rows.length, 2);
  const r = sheet(s, 'المعلنون').rows.find((x) => x[1] === 'لمياء');
  const H = sheet(s, 'المعلنون').headers;
  assert.deepEqual([r[H.indexOf('تيك توك')], r[H.indexOf('متابعو تيك توك')], r[H.indexOf('إنستغرام')]], ['lamya.test', 212000, '']);
});

test('المواقع والتعاون: سكن ومناطق تغطية، ومبلغ+منتج = مبلغ ومنتج', () => {
  const s = buildExportSheets(data());
  const H = sheet(s, 'المعلنون').headers;
  const r = sheet(s, 'المعلنون').rows.find((x) => x[1] === 'لمياء');
  assert.deepEqual([r[H.indexOf('مدينة السكن')], r[H.indexOf('منطقة السكن')], r[H.indexOf('مناطق التغطية')], r[H.indexOf('نوع التعاون')]],
    ['جدة', 'مكة المكرمة', 'الرياض، المنطقة الشرقية', 'مبلغ ومنتج']);
});

test('الجوال يُصدَّر نصًا (لا رقمًا علميًا)، والأسماء البديلة بلا الاسم الأساسي', () => {
  const s = buildExportSheets(data());
  assert.equal(typeof sheet(s, 'التواصل').rows[0][2], 'string');
  assert.equal(sheet(s, 'التواصل').rows[0][2], '966555123456');
  const r = sheet(s, 'المعلنون').rows.find((x) => x[1] === 'لمياء');
  assert.equal(r[3], 'لمي');
});

test('حماية حقن المعادلات: نص يبدأ بـ = + - @ يُحصَّن في كل الأوراق', () => {
  assert.equal(safeCell('=1+1'), "'=1+1");
  assert.equal(safeCell('+966'), "'+966");
  assert.equal(safeCell('@cmd'), "'@cmd");
  assert.equal(safeCell('-5'), "'-5");
  assert.equal(safeCell('عادي'), 'عادي');
  assert.equal(safeCell(42), 42);
  assert.equal(safeCell(null), '');
  const d = data(); d.claims.push({ advertiser_id: 'a5', field: 'price', value_json: {}, quote: '=cmd|"/c calc"!A1', confidence: 1, status: 'approved' });
  const s = buildExportSheets(d);
  for (const sh of s) for (const row of sh.rows) for (const c of row) if (typeof c === 'string') assert.equal(/^[=+\-@\t\r]/.test(c), false, `${sh.name}: ${c}`);
});

test('الأدلة تحمل الاقتباس والمصدر والحالة بالعربية، والتكرارات المحتملة بقرارها', () => {
  const s = buildExportSheets(data());
  const ev = sheet(s, 'الأدلة').rows;
  assert.equal(ev.length, 1);                                   // المعتمد فقط
  assert.deepEqual([ev[0][1], ev[0][2], ev[0][4], ev[0][7]], ['سعر', 'منزلي 1500', 'ملف!1', 'معتمد']);
  const sd = buildExportSheets(data(), { includeUnapproved: true });
  assert.equal(sheet(sd, 'تكرارات محتملة').rows[0][2], 'محتمل');
  assert.equal(sheet(sd, 'تكرارات محتملة').rows[0][4], 'بانتظار القرار');
});

test('ما ينقص يظهر بالعربية، والأوراق كلها RTL بأسماء فريدة وترويسات بعدد الأعمدة', () => {
  const s = buildExportSheets(data(), { includeUnapproved: true });
  const m = sheet(s, 'المعلنون').rows.find((r) => r[1] === 'منى');
  assert.equal(m[sheet(s, 'المعلنون').headers.indexOf('ما ينقص')], 'جوال/تواصل، مكان السكن');
  assert.equal(new Set(s.map((x) => x.name)).size, s.length);
  for (const sh of s) { assert.equal(sh.rtl, true); assert.equal(sh.widths.length, sh.headers.length); for (const r of sh.rows) assert.equal(r.length, sh.headers.length, sh.name); }
  assert.equal(s.every((sh) => sh.name.length <= 31), true);     // حد اسم الورقة في Excel
});
