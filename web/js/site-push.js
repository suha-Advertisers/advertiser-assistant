// دفع مباشر إلى موقع «دليل المعلنين» بصلاحيات مستخدم الموقع نفسه (لا مفتاح خدمة): معاينة ثم إرسال.
// سياسة عدم التعارض: لا نكتب فوق أي قيمة موجودة في الموقع أبدًا. الجديد يُضاف، والموجود تُكمَل خاناته الفارغة فقط،
// وأي اختلاف في قيمة معبّأة يُعرض كتعارض ولا يُطبَّق. المطابقة بنفس مفتاح استيراد الموقع (منصة + رابط الحساب، وإلا المنصة+المعرّف+الاسم).
import { collectSiteRecords } from './site-export.js';
import { normalizeAr, OTHER_CITY } from './areas.js';
export { normalizeAr };

// ---- نسخ حرفية من تطبيع الموقع (src/lib/csv.ts) ويُختبر تطابقها مع نسخته الأصلية
export const toLatinDigits = (s) => s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
export const urlKey = (u) => u.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
export const keyOf = (platform, url, username, name) => (url ? `${platform.toLowerCase()}|${urlKey(url)}` : `${platform.toLowerCase()}|${username.toLowerCase()}|${name.toLowerCase()}`);
export const PLATFORM_URL_COLUMN = { TikTok: 'tiktok_url', Snapchat: 'snapchat_url', Instagram: 'instagram_url', YouTube: 'youtube_url', X: 'x_url' };
// الأعمدة التي يكتبها الدفع (مأخوذة من استيراد الموقع؛ لا نلمس غيرها). branch_id وcreated_by يتركان لإعدادات الموقع الافتراضية كما يفعل استيراده.
export const PATCH_COLUMNS = ['full_name', 'region_slug', 'city', 'username', 'platform', 'followers', 'profile_url', 'neighborhood', 'price_attendance', 'price_home', 'tiktok_url', 'snapchat_url', 'instagram_url', 'youtube_url', 'x_url'];

const PAGE = 1000;
const empty = (v) => v === null || v === undefined || v === '';
const URL_COLS = new Set(['profile_url', 'tiktok_url', 'snapchat_url', 'instagram_url', 'youtube_url', 'x_url']);
const TEXT_COLS = new Set(['full_name', 'username', 'city', 'neighborhood', 'platform']);
// تكافؤ لا تطابق حرفي: نفس الرابط بصيغتين، أو نفس النص العربي بتشكيل/همزة مختلفة، ليس تعارضًا حقيقيًا
const same = (a, b, k) => (URL_COLS.has(k) ? urlKey(String(a ?? '')) === urlKey(String(b ?? '')) : TEXT_COLS.has(k) ? normalizeAr(String(a ?? '')) === normalizeAr(String(b ?? '')) : String(a ?? '') === String(b ?? ''));
const err = (e, what) => { const x = new Error(`${what}: ${e.message}`); x.code = e.code; return x; };

export function siteLink() { try { return JSON.parse(localStorage.getItem('site-link') ?? 'null'); } catch { return null; } }
export function saveSiteLink(v) { localStorage.setItem('site-link', JSON.stringify(v)); }

/** عميل منفصل تمامًا عن جلسة المساعد (مفتاح تخزين مختلف، بلا حفظ جلسة). */
export async function siteLogin(createClient, { url, key }, email, password) {
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'site-auth' } });
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.status === 400 ? 'بريد الموقع أو كلمة مروره غير صحيحة.' : `تعذّر الدخول إلى الموقع: ${error.message}`);
  return sb;
}

async function fetchAllSite(sb, table, select) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb.from(table).select(select).range(from, from + PAGE - 1);
    if (error) throw err(error, `قراءة ${table}`);
    out.push(...data); if (data.length < PAGE) return out;
  }
}

/** سجلات المساعد -> رقع (patch) بصيغة جدول المعلنين عند الموقع. المدينة تُحلّ فقط إن كانت من مدن المنطقة عنده. */
export function toPatches(records, cities) {
  const cityOf = new Map(cities.map((c) => [`${c.region_slug}|${normalizeAr(c.name_ar)}`, c.name_ar]));
  const hasOther = (slug) => cityOf.has(`${slug}|${normalizeAr(OTHER_CITY)}`);
  return records.map((r) => {
    const patch = { full_name: r.name, region_slug: r.regionSlug };
    const city = r.city ? cityOf.get(`${r.regionSlug}|${normalizeAr(r.city)}`) : null; if (city) patch.city = city;
    const put = (k, v) => { if (!empty(v)) patch[k] = v; };
    put('username', r.username); put('platform', r.platform); put('followers', r.followers === '' ? '' : Number(r.followers)); put('profile_url', r.url); put('neighborhood', r.neighborhood);
    if (r.onsite !== '') patch.price_attendance = Number(r.onsite); if (r.home !== '') patch.price_home = Number(r.home);
    const col = PLATFORM_URL_COLUMN[r.platform]; if (col && r.url) patch[col] = r.url;
    // «أخرى»: معلن عُرفت منطقته ولم تُعرف جهته. تُكتب عند الإضافة فقط (لا نملأ بها خانة مدينة فارغة في معلن موجود)، وبشرط وجودها في مدن المنطقة عند الموقع.
    const insertPatch = !patch.city && hasOther(r.regionSlug) ? { ...patch, city: OTHER_CITY } : patch;
    return { key: keyOf(r.platform ?? '', r.url ?? '', r.username ?? '', r.name), patch, insertPatch, phone: r.phone || null, name: r.name };
  });
}

/** المعاينة: لا تكتب شيئًا. تعيد {inserts, updates, conflicts, unchanged, skipped, regionsMissing, ...}. */
export async function planSitePush(site, data, opts = {}) {
  const { records, report } = collectSiteRecords(data, opts);
  const [regions, cities, existing] = await Promise.all([
    fetchAllSite(site, 'regions', 'slug,name_ar'), fetchAllSite(site, 'cities', 'region_slug,name_ar'),
    fetchAllSite(site, 'advertisers', 'id,full_name,username,platform,profile_url,followers,region_slug,city,neighborhood,price_attendance,price_home,tiktok_url,snapchat_url,instagram_url,youtube_url,x_url,deleted_at'),
  ]);
  const slugs = new Set(regions.map((r) => r.slug));
  const items = toPatches(records, cities);
  const missingRegion = items.filter((i) => !slugs.has(i.patch.region_slug)); const usable = items.filter((i) => slugs.has(i.patch.region_slug));
  const byKey = new Map(existing.map((e) => [keyOf(e.platform ?? '', e.profile_url ?? '', e.username ?? '', e.full_name ?? ''), e]));
  const plan = { report, inserts: [], updates: [], conflicts: [], unchanged: 0, skipped: [], regionsMissing: missingRegion.map((i) => ({ name: i.name, region: i.patch.region_slug })), phonesToAdd: 0, canPhones: true };
  const seen = new Set(); const matched = [];
  for (const it of usable) {
    if (seen.has(it.key)) { plan.skipped.push({ name: it.name, reason: 'حساب مكرر داخل الدفعة' }); continue; } seen.add(it.key);
    const e = byKey.get(it.key);
    if (!e) { plan.inserts.push(it); continue; }
    if (e.deleted_at) { plan.skipped.push({ name: it.name, reason: 'موجود في سلة المحذوفات بالموقع' }); continue; }
    matched.push({ it, e });
  }
  // الجوالات الموجودة عند الموقع لا تُستبدل: نقرأ من عنده جوال فعلًا (قد لا يملك المستخدم صلاحيتها)
  const have = new Set(); const ids = matched.filter((m) => m.it.phone).map((m) => m.e.id);
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await site.from('advertiser_phones').select('advertiser_id').in('advertiser_id', ids.slice(i, i + 100));
    if (error) { plan.canPhones = false; break; } data.forEach((d) => have.add(d.advertiser_id));
  }
  for (const { it, e } of matched) {
    const diff = {}; const conf = [];
    for (const [k, v] of Object.entries(it.patch)) { if (empty(e[k])) diff[k] = v; else if (!same(e[k], v, k)) conf.push({ field: k, site: e[k], assistant: v }); }
    if (conf.length) plan.conflicts.push({ id: e.id, name: it.name, fields: conf });
    const addPhone = plan.canPhones && it.phone && !have.has(e.id) ? it.phone : null;
    if (Object.keys(diff).length || addPhone) plan.updates.push({ id: e.id, diff, phone: addPhone, item: it }); else plan.unchanged++;
  }
  plan.phonesToAdd = plan.inserts.filter((i) => i.phone).length + plan.updates.filter((u) => u.phone).length;
  return plan;
}

/** التنفيذ. canPhones: هل يملك مستخدم الموقع صلاحية الجوال؛ الجوال الموجود لا يُستبدل. */
export async function executeSitePush(site, plan, { canPhones = true, onProgress } = {}) {
  const errors = []; const phones = []; let inserted = 0, updated = 0, step = 0; const total = plan.inserts.length + plan.updates.length;
  for (let i = 0; i < plan.inserts.length; i += 100) {
    const chunk = plan.inserts.slice(i, i + 100);
    const { data, error } = await site.from('advertisers').insert(chunk.map((c) => c.insertPatch ?? c.patch)).select('id,platform,profile_url,username,full_name');
    if (error) { errors.push(error.code === '42501' ? 'لا تملك صلاحية إضافة المعلنين في الموقع (advertisers.edit).' : error.message); if (error.code === '42501') break; step += chunk.length; onProgress?.({ step, total }); continue; }
    inserted += data.length;
    for (const r of data) { const it = chunk.find((c) => c.key === keyOf(r.platform ?? '', r.profile_url ?? '', r.username ?? '', r.full_name ?? '')); if (it?.phone) phones.push({ advertiser_id: r.id, phone: it.phone }); }
    step += chunk.length; onProgress?.({ step, total });
  }
  for (const u of plan.updates) {
    if (Object.keys(u.diff).length) {
      const { error } = await site.from('advertisers').update({ ...u.diff, updated_at: new Date().toISOString() }).eq('id', u.id);
      if (error) { errors.push(error.message); step++; onProgress?.({ step, total }); continue; } updated++;
    }
    if (u.phone) phones.push({ advertiser_id: u.id, phone: u.phone, existing: true });
    step++; onProgress?.({ step, total });
  }
  let phonesSaved = 0, phonesKept = 0;
  if (canPhones && phones.length) {
    const have = new Set();
    for (let i = 0; i < phones.length; i += 100) {
      const { data, error } = await site.from('advertiser_phones').select('advertiser_id').in('advertiser_id', phones.slice(i, i + 100).map((p) => p.advertiser_id));
      if (error) { errors.push(`قراءة الجوالات: ${error.message}`); break; } data.forEach((d) => have.add(d.advertiser_id));
    }
    const fresh = phones.filter((p) => !have.has(p.advertiser_id)).map(({ advertiser_id, phone }) => ({ advertiser_id, phone })); phonesKept = phones.length - fresh.length;
    for (let i = 0; i < fresh.length; i += 100) { const { error } = await site.from('advertiser_phones').upsert(fresh.slice(i, i + 100), { onConflict: 'advertiser_id' }); if (error) errors.push(error.message); else phonesSaved += Math.min(100, fresh.length - i); }
  }
  return { inserted, updated, phonesSaved, phonesKept, phonesSkippedNoPermission: canPhones ? 0 : phones.length, errors: [...new Set(errors)] };
}
