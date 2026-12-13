import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startFake, makeClient } from './support/fake-supabase.mjs';
import { detectArea, OTHER_CITY, SITE_CITIES } from '../web/js/areas.js';
import { ingestExcel } from '../web/js/ingest.js';
import { approveRecord } from '../web/js/promote.js';
import { collectSiteRecords } from '../web/js/site-export.js';
import { planSitePush, executeSitePush } from '../web/js/site-push.js';

const AREA = JSON.parse(fs.readFileSync(new URL('./fixtures/site-contract/regions.json', import.meta.url), 'utf8'));
const base = () => startFake({ users: { 'owner@test': { id: 'u1', email: 'owner@test', password: 'pw' } } });
const c = (v, link) => (link ? { v, link } : { v });
const sheets = [{ name: 'ورقة', headers: ['المعلن', 'رابط تيك توك', 'سعر منزلي'], rows: [[c('ريم'), c('x', 'https://www.tiktok.com/@reem_ad'), c(1500)], [c('هند'), c('y', 'https://www.tiktok.com/@hind_ad'), c(900)]] }];
const bytes = (s) => new TextEncoder().encode(s);

test('اسم الملف يحدد المنطقة والمدينة بأطول اسم أولًا، ولا يُخمَّن ما لا يُحدَّد', () => {
  const t = (n) => detectArea(n) && [detectArea(n).region_slug, detectArea(n).city];
  assert.deepEqual(t('بلوقرز غرب الرياض.xlsx'), ['riyadh', 'غرب الرياض']);
  assert.deepEqual(t('معلنين_شرق_الرياض (2).csv'), ['riyadh', 'شرق الرياض']);
  assert.deepEqual(t('بلوقرات الرياض.xlsx'), ['riyadh', null]);
  assert.deepEqual(t('معلنين جدة.xlsx'), ['makkah', 'جدة']);
  assert.deepEqual(t('بلوقرز الشرقية 3.xlsx'), ['eastern', null]);
  assert.deepEqual(t('مدونين الحدود الشمالية.xlsx'), ['northern_borders', null]);
  for (const n of ['معلنين.xlsx', 'بلوقرز شرق.xlsx', 'ملف الجنوب.xlsx', '']) assert.equal(detectArea(n), null, n);
});

test('كل مدينة من مدن الموقع الـ78 تُفهم من اسم ملف يحتوي اسمها، وإلى منطقتها الصحيحة', () => {
  let n = 0;
  for (const [slug, cities] of Object.entries(SITE_CITIES)) for (const city of cities) { const a = detectArea(`بلوقرز ${city}.xlsx`); assert.equal(a?.city, city, city); assert.equal(a.region_slug, slug, city); n++; }
  assert.equal(n, 78);
});

test('استيراد إكسل باسم «بلوقرز غرب الرياض»: لكل معلن دليل مكان بانتظار الاعتماد، وبعد الاعتماد يُصدَّر بمنطقته ومدينته', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  const r = await ingestExcel(sb, { name: 'بلوقرز غرب الرياض.xlsx', bytes: bytes('a1'), sheets });
  assert.equal(r.status, 'done'); assert.deepEqual([r.summary.area.region_slug, r.summary.area.city], ['riyadh', 'غرب الرياض']);
  const locs = f.db.extraction_records.filter((x) => x.field === 'location');
  assert.equal(locs.length, 2); assert.ok(locs.every((x) => x.status === 'pending' && x.value_json.source === 'filename' && x.value_json.kind === 'residence' && x.quote.includes('بلوقرز غرب الرياض')));
  for (const l of locs) assert.equal((await approveRecord(sb, l)).ok, true);
  for (const a of f.db.advertisers) a.status = 'approved';
  const { records } = collectSiteRecords({ advertisers: f.db.advertisers, platforms: [], contacts: [], locations: f.db.advertiser_locations, prices: [] });
  assert.deepEqual([...new Set(records.map((x) => [x.regionSlug, x.city].join('|')))], ['riyadh|غرب الرياض']);
  await f.close();
});

test('ملف باسم عام «معلنين»: لا يُخترع مكان، ويُبلَّغ أن المنطقة لم تُفهم', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  const r = await ingestExcel(sb, { name: 'معلنين.xlsx', bytes: bytes('a2'), sheets });
  assert.equal(r.summary.area, null); assert.equal(f.db.extraction_records.filter((x) => x.field === 'location').length, 0); await f.close();
});

test('إعادة استيراد ملف مصنَّف لا تكرر دليل المكان (idempotent)', async () => {
  const f = await base(); const sb = await makeClient(f.url);
  await ingestExcel(sb, { name: 'معلنين جدة.xlsx', bytes: bytes('a3'), sheets }); const n = f.db.extraction_records.length;
  assert.equal((await ingestExcel(sb, { name: 'معلنين جدة.xlsx', bytes: bytes('a3'), sheets })).status, 'already_imported'); assert.equal(f.db.extraction_records.length, n); await f.close();
});

const withOther = () => [...AREA.cities, ...AREA.regions.map((r) => ({ region_slug: r.slug, name_ar: OTHER_CITY }))];
const mkSite = async (cities) => { const f = await startFake({ users: { 'site@test': { id: 'su', email: 'site@test', password: 'pw' } }, tables: { regions: AREA.regions, cities, advertiser_phones: [], advertisers: [{ id: 'S1', full_name: 'قديمة', username: 'old1', platform: 'TikTok', profile_url: 'https://www.tiktok.com/@old1', region_slug: 'riyadh', city: null, followers: null }] } }); return { f, sb: await makeClient(f.url, 'site@test') }; };
const adv = (id, n) => ({ id, display_name: n, status: 'approved', deleted_at: null, merged_into_id: null });
const data = {
  advertisers: [adv('1', 'ريم'), adv('2', 'هند'), adv('3', 'سارة'), adv('4', 'قديمة')],
  platforms: ['1', '2', '3', '4'].map((id, i) => ({ advertiser_id: id, platform: 'tiktok', handle: id === '4' ? 'old1' : `u${i}`, followers: id === '4' ? 77 : 1 })), contacts: [], prices: [],
  locations: [{ advertiser_id: '1', kind: 'residence', region_slug: 'riyadh', city: 'الرياض' }, { advertiser_id: '2', kind: 'residence', region_slug: 'makkah', city: 'جدة' }, { advertiser_id: '3', kind: 'residence', region_slug: 'jazan', city: null }, { advertiser_id: '4', kind: 'residence', region_slug: 'riyadh', city: null }],
};

test('الإرسال: من عُرفت منطقته ولم تُعرف جهته يدخل «أخرى» في منطقته، والمعروف المدينة يبقى، والموجود عند الموقع لا يُلمس', async () => {
  const { f, sb } = await mkSite(withOther());
  await executeSitePush(sb, await planSitePush(sb, data));
  const city = (n) => f.db.advertisers.find((a) => a.full_name === n)?.city;
  assert.equal(city('ريم'), OTHER_CITY, 'الرياض (اسم المنطقة) ليست جهة فرعية');
  assert.equal(city('هند'), 'جدة'); assert.equal(city('سارة'), OTHER_CITY);
  const old = f.db.advertisers.find((a) => a.id === 'S1'); assert.equal(old.city, null, 'الموجود لا يُملأ بـ«أخرى»'); assert.equal(old.followers, 77, 'لكن الفارغ الحقيقي يُكمل');
  await f.close();
});

test('قبل تطبيق ترحيلة «أخرى» في الموقع: لا تُكتب مدينة غير موجودة عنده', async () => {
  const { f, sb } = await mkSite(AREA.cities); await executeSitePush(sb, await planSitePush(sb, data));
  assert.equal(f.db.advertisers.find((a) => a.full_name === 'ريم').city, undefined); assert.equal(f.db.advertisers.find((a) => a.full_name === 'هند').city, 'جدة'); await f.close();
});
