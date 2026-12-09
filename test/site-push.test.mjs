import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startFake, makeClient } from './support/fake-supabase.mjs';
import { planSitePush, executeSitePush, keyOf, normalizeAr, urlKey, toLatinDigits, toPatches, PATCH_COLUMNS, PLATFORM_URL_COLUMN } from '../web/js/site-push.js';
import * as site from './fixtures/site-contract/csv.ts';
import * as contract from './fixtures/site-contract/import-contract.ts';

const AREA = JSON.parse(fs.readFileSync(new URL('./fixtures/site-contract/regions.json', import.meta.url), 'utf8'));
// أعمدة جدول advertisers عند الموقع (من types.ts وترحيلاته + ما يكتبه استيراده): أي عمود خارجها يفشل الإدراج عنده
const SITE_COLUMNS = ['branch_id', 'category', 'city', 'created_at', 'created_by', 'deleted_at', 'followers', 'full_name', 'gender', 'id', 'instagram_url', 'neighborhood', 'platform', 'price_attendance', 'price_free', 'price_home', 'price_hospitality', 'profile_url', 'region_slug', 'snapchat_url', 'tiktok_url', 'updated_at', 'username', 'x_url', 'youtube_url', 'price_text', 'notes', 'is_verified'];

test('تطابق تطبيع المفاتيح مع كود الموقع الأصلي (نفس المفتاح = نفس المعلن عنده)', () => {
  const urls = ['https://www.tiktok.com/@reem_ad', 'http://tiktok.com/@Reem_AD/?utm=1#x', 'https://www.instagram.com/hind.ads/', 'WWW.snapchat.com/add/x/', '', 'https://x.com/a///'];
  for (const u of urls) assert.equal(urlKey(u), site.urlKey(u), u);
  for (const s of ['منطقة الرياض', 'مكّة المكرمة', 'أبها', 'الطائف ', 'ٱلمدينة', 'حائل  ']) assert.equal(normalizeAr(s), site.normalizeAr(s), s);
  assert.equal(toLatinDigits('٠٥٠١٢٣'), site.toLatinDigits('٠٥٠١٢٣'));
  for (const [p, u, n, nm] of [['TikTok', 'https://www.tiktok.com/@a', 'a', 'ريم'], ['Snapchat', '', 'Sara', 'سارة'], ['', '', '', 'منى']]) assert.equal(keyOf(p, u, n, nm), contract.keyOf(p, u, n, nm));
  assert.deepEqual(PLATFORM_URL_COLUMN, contract.PLATFORM_URL_COLUMN);
});

test('الأعمدة المكتوبة كلها موجودة في جدول المعلنين عند الموقع', () => { for (const c of PATCH_COLUMNS) assert.ok(SITE_COLUMNS.includes(c), c); });

const adv = (id, name, status = 'approved') => ({ id, display_name: name, status, deleted_at: null, merged_into_id: null });
const data = {
  advertisers: [adv('1', 'ريم'), adv('2', 'هند'), adv('3', 'سارة'), adv('4', 'منى'), adv('5', 'بلا منطقة')],
  platforms: [
    { advertiser_id: '1', platform: 'tiktok', handle: 'reem_ad', followers: 212000 }, { advertiser_id: '2', platform: 'instagram', url_canonical: 'https://www.instagram.com/hind.ads/', followers: 5000 },
    { advertiser_id: '3', platform: 'tiktok', handle: 'sara_ad', followers: 8000 }, { advertiser_id: '4', platform: 'tiktok', handle: 'mona_ad', followers: 1 }, { advertiser_id: '5', platform: 'tiktok', handle: 'x5' },
  ],
  contacts: [{ advertiser_id: '1', kind: 'phone', value_norm: '966551234567' }, { advertiser_id: '3', kind: 'phone', value_norm: '966500000003' }],
  locations: [
    { advertiser_id: '1', kind: 'residence', region_slug: 'riyadh', city: 'الدرعية' }, { advertiser_id: '2', kind: 'residence', region_slug: 'makkah', city: 'جدة' },
    { advertiser_id: '3', kind: 'residence', region_slug: 'riyadh', city: 'مدينة غير موجودة عند الموقع' }, { advertiser_id: '4', kind: 'residence', region_slug: 'jazan', city: null },
  ],
  prices: [{ advertiser_id: '1', slot: 'home', amount: 1500, verification: 'approved' }, { advertiser_id: '1', slot: 'onsite', amount: 1800, verification: 'approved' },
    { advertiser_id: '3', slot: 'home', amount: 1500, verification: 'approved' }, { advertiser_id: '3', slot: 'onsite', amount: 1800, verification: 'approved' }],
};
const mkSite = async () => {
  const f = await startFake({ users: { 'site@test': { id: 'su1', email: 'site@test', password: 'pw' } }, tables: {
    regions: AREA.regions, cities: AREA.cities,
    advertisers: [
      { id: 'S3', full_name: 'سارة', username: 'sara_ad', platform: 'TikTok', profile_url: 'https://tiktok.com/@sara_ad/', region_slug: 'riyadh', city: null, price_home: 1200, price_attendance: null, followers: null, deleted_at: null },
      { id: 'S4', full_name: 'منى', username: 'mona_ad', platform: 'TikTok', profile_url: 'https://www.tiktok.com/@mona_ad', region_slug: 'jazan', deleted_at: '2026-01-01' },
    ],
    advertiser_phones: [{ advertiser_id: 'S3', phone: '0599999999' }],
  } });
  return { f, sb: await makeClient(f.url, 'site@test') };
};

test('المعاينة: جديد وإكمال فراغات وتعارض وسلة محذوفات، دون كتابة أي شيء', async () => {
  const { f, sb } = await mkSite();
  const plan = await planSitePush(sb, data);
  assert.deepEqual(plan.inserts.map((i) => i.name).sort(), ['هند', 'ريم'].sort());
  assert.equal(plan.updates.length, 1); const u = plan.updates[0]; assert.equal(u.id, 'S3');
  assert.deepEqual(Object.keys(u.diff).sort(), ['followers', 'price_attendance', 'tiktok_url'], 'يُكمَل الفارغ فقط (والرابط بصيغة مختلفة ليس تعارضًا)');
  assert.equal(u.diff.price_attendance, 1800); assert.equal(u.diff.followers, 8000); assert.equal(u.phone, null, 'للموقع جوال لسارة: لا يُستبدل');
  assert.deepEqual(plan.conflicts.map((c) => [c.name, c.fields.map((x) => [x.field, x.site, x.assistant])]), [['سارة', [['price_home', 1200, 1500]]]], 'السعر المعبّأ يختلف => تعارض لا استبدال');
  assert.deepEqual(plan.skipped.map((s) => s.name), ['منى']); assert.equal(plan.report.skippedNoRegion[0], 'بلا منطقة');
  assert.equal(f.db.advertisers.length, 2, 'المعاينة لا تكتب'); await f.close();
});

test('التنفيذ: إضافة الجدد والجوالات، إكمال الفراغ، ولا استبدال لقيمة موجودة', async () => {
  const { f, sb } = await mkSite();
  const plan = await planSitePush(sb, data); const r = await executeSitePush(sb, plan);
  assert.deepEqual([r.inserted, r.updated, r.errors], [2, 1, []]);
  const reem = f.db.advertisers.find((a) => a.full_name === 'ريم'); assert.deepEqual([reem.region_slug, reem.city, reem.platform, reem.followers, reem.price_home, reem.price_attendance, reem.tiktok_url], ['riyadh', 'الدرعية', 'TikTok', 212000, 1500, 1800, 'https://www.tiktok.com/@reem_ad']);
  assert.equal(f.db.advertisers.find((a) => a.full_name === 'هند').city, 'جدة');
  const sara = f.db.advertisers.find((a) => a.id === 'S3'); assert.equal(sara.price_home, 1200, 'لم يُستبدل'); assert.equal(sara.price_attendance, 1800, 'أُكمل'); assert.equal(sara.followers, 8000);
  assert.equal(sara.city, null, 'مدينة غير معروفة عند الموقع لا تُكتب');
  assert.deepEqual(f.db.advertiser_phones.map((p) => [p.advertiser_id === 'S3' ? 'S3' : 'new', p.phone]).sort(), [['S3', '0599999999'], ['new', '0551234567']].sort(), 'جوال سارة بقي، وجوال ريم أُضيف');
  assert.equal(f.db.advertisers.find((a) => a.id === 'S4').deleted_at, '2026-01-01'); assert.equal(f.db.advertisers.length, 4);
  await f.close();
});

test('الإرسال مرة ثانية لا يكرر شيئًا ولا يغيّر شيئًا (idempotent)', async () => {
  const { f, sb } = await mkSite(); await executeSitePush(sb, await planSitePush(sb, data));
  const snap = JSON.stringify([f.db.advertisers, f.db.advertiser_phones]);
  const again = await planSitePush(sb, data); assert.equal(again.inserts.length, 0); assert.equal(again.updates.length, 0); assert.equal(again.conflicts.length, 1);
  await executeSitePush(sb, again); assert.equal(JSON.stringify([f.db.advertisers, f.db.advertiser_phones]), snap); await f.close();
});

test('منطقة غير موجودة في جدول المناطق عند الموقع لا تُرسل، ومن لا يملك صلاحية الجوال لا تُكتب أرقامه', async () => {
  const { f, sb } = await mkSite(); f.db.regions.splice(f.db.regions.findIndex((r) => r.slug === 'jazan'), 1);
  const d2 = { ...data, advertisers: [adv('4', 'نجلاء')], platforms: [{ advertiser_id: '4', platform: 'tiktok', handle: 'n1' }], contacts: [{ advertiser_id: '4', kind: 'phone', value_norm: '966511111111' }], prices: [] };
  const plan = await planSitePush(sb, d2); assert.deepEqual(plan.regionsMissing, [{ name: 'نجلاء', region: 'jazan' }]); assert.equal(plan.inserts.length, 0);
  const plan2 = await planSitePush(sb, { ...data, advertisers: [adv('1', 'ريم')] }); const r = await executeSitePush(sb, plan2, { canPhones: false });
  assert.equal(r.inserted, 1); assert.equal(f.db.advertiser_phones.length, 1, 'لا جوال جديد'); assert.equal(r.phonesSkippedNoPermission, 1); await f.close();
});

test('رفض الصلاحية (42501) يوقف الإرسال برسالة واضحة', async () => {
  const { f, sb } = await mkSite(); const plan = await planSitePush(sb, data);
  f.state.fail = { test: (s) => s === 'POST /rest/v1/advertisers' }; f.state.failStatus = 403; f.state.failCode = '42501';
  const r = await executeSitePush(sb, plan); assert.equal(r.inserted, 0); assert.match(r.errors[0], /advertisers\.edit/); await f.close();
});
