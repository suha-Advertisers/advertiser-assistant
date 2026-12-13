// عقد التصدير مع استيراد الموقع: نمرّر الملف الناتج على نسخة حرفية من كود الموقع (parseCsv/HEADER_MAP/resolveArea/keyOf/cleanPhone).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildSiteCsv, SITE_HEADERS, accountUrl } from '../web/js/site-export.js';
import { parseCsv, parseFollowers, normalizePlatform, toLatinDigits, urlKey } from './fixtures/site-contract/csv.ts';
import { HEADER_MAP, resolveArea as siteResolve, keyOf, cleanPhone } from './fixtures/site-contract/import-contract.ts';
const resolveArea = (c, a) => { const r = siteResolve(c, a); return r && { region_slug: r.region_slug, city: r.city }; };   // نقارن المنطقة والمدينة (الحقل fallbackCity يُختبر في ملف آخر)

const AREA = JSON.parse(fs.readFileSync(new URL('./fixtures/site-contract/regions.json', import.meta.url), 'utf8'));
const adv = (id, name, status = 'approved') => ({ id, display_name: name, status, deleted_at: null, merged_into_id: null });
const data = {
  advertisers: [adv('1', 'ريم'), adv('2', 'هند'), adv('3', 'منى'), adv('4', 'سارة'), adv('5', 'غير معتمدة', 'in_review'), adv('6', '=SUM(1)'), { ...adv('7', 'مدموجة'), merged_into_id: '1' }],
  platforms: [
    { advertiser_id: '1', platform: 'tiktok', handle: 'reem_ad', url_canonical: null, followers: 212000 }, { advertiser_id: '1', platform: 'snapchat', handle: 'reem_s', followers: null },
    { advertiser_id: '2', platform: 'instagram', handle: null, url_canonical: 'https://www.instagram.com/hind.ads/', followers: 5000 },
    { advertiser_id: '4', platform: 'facebook', handle: 'sara', followers: 10 }, { advertiser_id: '6', platform: 'tiktok', handle: 'x1', followers: 1 },
  ],
  contacts: [{ advertiser_id: '1', kind: 'phone', value_norm: '966551234567' }, { advertiser_id: '6', kind: 'phone', value_norm: '966500000000' }],
  locations: [
    { advertiser_id: '1', kind: 'coverage', region_slug: 'makkah', city: 'جدة' }, { advertiser_id: '1', kind: 'residence', region_slug: 'riyadh', city: 'الدرعية', neighborhood: 'حي الملقا' },
    { advertiser_id: '2', kind: 'residence', region_slug: 'makkah', city: 'جدة' }, { advertiser_id: '4', kind: 'residence', region_slug: 'northern_borders', city: null },
    { advertiser_id: '6', kind: 'residence', region_slug: 'riyadh', city: null }, { advertiser_id: '5', kind: 'residence', region_slug: 'asir', city: 'أبها' }, { advertiser_id: '3', kind: 'residence', region_slug: null, city: 'غير معروفة' },
  ],
  prices: [{ advertiser_id: '1', slot: 'home', amount: 1500, verification: 'approved' }, { advertiser_id: '1', slot: 'onsite', amount: 1800, verification: 'approved' }, { advertiser_id: '1', slot: 'home', amount: 999, verification: 'inferred' }],
};

function asSite(csv) {                                  // ما سيفعله استيراد الموقع بالملف: قراءة، ربط الأعمدة، حل المنطقة
  const rows = parseCsv(csv); const headers = rows[0].map((h) => HEADER_MAP[h.trim().toLowerCase()] ?? HEADER_MAP[h.trim()] ?? '');
  return { headers, items: rows.slice(1).map((cells) => { const v = {}; headers.forEach((h, i) => { if (h) v[h] = (cells[i] ?? '').trim(); }); return v; }) };
}

test('كل أعمدة التصدير يتعرّف عليها استيراد الموقع (لا عمود مهمل)', () => {
  const { csv } = buildSiteCsv(data); const { headers } = asSite(csv);
  assert.equal(headers.length, SITE_HEADERS.length); assert.ok(headers.every(Boolean), `أعمدة غير معروفة: ${SITE_HEADERS.filter((_, i) => !headers[i])}`);
  for (const k of ['full_name', 'username', 'area', 'city_raw', 'neighborhood', 'platform', 'followers', 'profile_url', 'phone', 'price_attendance', 'price_home']) assert.ok(headers.includes(k), k);
});

test('الصفوف: حسابان لريم، المنطقة والمدينة تُحلّان كما يحلّهما الموقع، والأسعار والجوال والمتابعون صحيحة', () => {
  const { csv, report } = buildSiteCsv(data); const { items } = asSite(csv);
  const reem = items.filter((r) => r.full_name === 'ريم'); assert.equal(reem.length, 2, 'صف لكل حساب');
  assert.deepEqual(reem.map((r) => normalizePlatform(r.platform)).sort(), ['Snapchat', 'TikTok']);
  const tk = reem.find((r) => r.platform === 'TikTok');
  assert.equal(tk.profile_url, 'https://www.tiktok.com/@reem_ad'); assert.equal(parseFollowers(tk.followers), 212000);
  assert.equal(Number(tk.price_home), 1500, 'منزلي المعتمد (لا 999 غير المعتمد)'); assert.equal(Number(tk.price_attendance), 1800);
  assert.equal(cleanPhone(tk.phone), '0551234567');
  assert.deepEqual(resolveArea([tk.area, '', tk.city_raw].filter(Boolean), AREA), { region_slug: 'riyadh', city: 'الدرعية' }, 'السكن يغلب التغطية');
  assert.equal(tk.neighborhood, 'حي الملقا');
  const hind = items.find((r) => r.full_name === 'هند'); assert.deepEqual(resolveArea([hind.area, '', hind.city_raw].filter(Boolean), AREA), { region_slug: 'makkah', city: 'جدة' });
  assert.equal(hind.profile_url, 'https://www.instagram.com/hind.ads/');
  const sara = items.find((r) => r.full_name === 'سارة'); assert.equal(resolveArea([sara.area, '', sara.city_raw].filter(Boolean), AREA)?.region_slug, 'northern-borders', 'اختلاف الشرطة/الشرطة السفلية يُحلّ بالاسم');
  assert.equal(report.exported, 4 - 0 + 1 - 1, 'ريم وهند وسارة والمعادلة');
});

test('كل المناطق الـ13 تُحلّ عند الموقع إلى منطقة صحيحة دون أن تُنسب خطأً إلى مدينة بنفس الاسم (مكة، تبوك، حائل...)', async () => {
  const { engineRegions } = await import('../src/engine/regions.mjs').then((m) => ({ engineRegions: Object.keys(m.REGIONS) }));
  const seen = new Set();
  for (const slug of engineRegions) {
    const d = { advertisers: [adv('1', 'م')], platforms: [], contacts: [], prices: [], locations: [{ advertiser_id: '1', kind: 'residence', region_slug: slug, city: null }] };
    const { items } = asSite(buildSiteCsv(d).csv); const r = resolveArea([items[0].area, '', items[0].city_raw].filter(Boolean), AREA);
    assert.ok(r, `المنطقة ${slug} لم تُحل`); assert.equal(r.city, null, `المنطقة ${slug} حُلّت خطأً إلى مدينة ${r.city}`); seen.add(r.region_slug);
  }
  assert.equal(seen.size, 13);
});

test('يُستبعد المعلن بلا منطقة (يتخطاه الموقع) ويُبلَّغ، ولا يُصدَّر غير المعتمد ولا المدموج', () => {
  const { csv, report } = buildSiteCsv(data); const names = asSite(csv).items.map((r) => r.full_name);
  assert.ok(!names.includes('منى') && report.skippedNoRegion.includes('منى')); assert.ok(!names.includes('غير معتمدة') && !names.includes('مدموجة'));
  assert.ok(buildSiteCsv(data, { includeUnapproved: true }).csv.includes('غير معتمدة'));
});

test('حساب غير مدعوم (فيسبوك) لا يُصدَّر لكن المعلن يُصدَّر بصف بلا حساب، ويُبلَّغ', () => {
  const { csv, report } = buildSiteCsv(data); const sara = asSite(csv).items.filter((r) => r.full_name === 'سارة');
  assert.equal(sara.length, 1); assert.equal(sara[0].platform, ''); assert.equal(sara[0].profile_url, '');
  assert.deepEqual(report.skippedAccounts, [{ name: 'سارة', platform: 'facebook' }]); assert.ok(report.withoutAccount.includes('سارة'));
});

test('مفاتيح التكرار عند الموقع ثابتة وفريدة: إعادة التصدير لا تنتج مفاتيح جديدة', () => {
  const keys = (csv) => asSite(csv).items.map((v) => keyOf(normalizePlatform(v.platform ?? ''), v.profile_url ?? '', v.username ?? '', v.full_name));
  const k1 = keys(buildSiteCsv(data).csv), k2 = keys(buildSiteCsv(data).csv);
  assert.deepEqual(k1, k2); assert.equal(new Set(k1).size, k1.length, 'لا مفاتيح مكررة بين حسابين مختلفين');
  const reemKey = (d) => { const { items } = asSite(buildSiteCsv(d).csv); const v = items.find((r) => r.full_name === 'ريم' && r.platform === 'TikTok'); return keyOf(normalizePlatform(v.platform), v.profile_url, v.username, v.full_name); };
  assert.equal(reemKey({ ...data, platforms: [{ ...data.platforms[0], url_canonical: 'https://tiktok.com/@reem_ad/?utm=1' }] }), reemKey(data), 'urlKey يوحّد الرابط');
});

test('بلا أرقام جوال عند الطلب، وحقن المعادلات مُحيَّد، ورابط من نطاق غريب لا يُعتمد', () => {
  const { csv } = buildSiteCsv(data, { includePhones: false, includeUnapproved: true }); const { items } = asSite(csv);
  assert.ok(items.every((r) => !r.phone), 'لا جوالات'); const f = items.find((r) => r.full_name.includes('SUM')); assert.ok(f.full_name.startsWith("'="));
  assert.equal(accountUrl({ platform: 'tiktok', handle: 'ok', url_canonical: 'https://evil.example/@ok' }), 'https://www.tiktok.com/@ok');
});
