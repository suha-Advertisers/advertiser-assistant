// تصدير المعلنين بصيغة استيراد موقع «دليل المعلنين» (CSV بصف لكل حساب). الربط عبر صفحة الاستيراد في الموقع نفسه:
// فتبقى صلاحياته (advertisers.edit) وفروعه وسجل تدقيقه وفحصه للتكرار كما هي، ولا يُكتب شيء في قاعدته من هنا.
// يُصدَّر المعتمد فقط افتراضيًا. المعلن بلا منطقة معروفة لا يُصدَّر (الموقع يتخطاه) ويُذكر في التقرير.
// رمز المنطقة عند الموقع (regions.slug). نرسل الرمز لا الاسم: استيراد الموقع يقارن النص بأسماء المدن أولًا، واسم «منطقة مكة المكرمة»
// يطابق مدينة «مكة المكرمة» فكان سيُنسب كل معلن في جدة إلى مكة. الرمز يُحلّ كمنطقة فقط، والمدينة تبقى في عمودها.
// الفرق الوحيد عن رموز المساعد: northern_borders هناك northern-borders.
import { REGIONS } from '../../src/engine/regions.mjs';
const SITE_REGION = {
  riyadh: 'riyadh', makkah: 'makkah', eastern: 'eastern', madinah: 'madinah', qassim: 'qassim', asir: 'asir', tabuk: 'tabuk', hail: 'hail',
  jazan: 'jazan', najran: 'najran', jouf: 'jouf', northern_borders: 'northern-borders', baha: 'baha',
};
const SITE_PLATFORM = { tiktok: 'TikTok', snapchat: 'Snapchat', instagram: 'Instagram', youtube: 'YouTube', x: 'X' };
const BUILD_URL = {
  tiktok: (h) => `https://www.tiktok.com/@${h}`, snapchat: (h) => `https://www.snapchat.com/add/${h}`, instagram: (h) => `https://www.instagram.com/${h}/`,
  x: (h) => `https://x.com/${h}`, youtube: (h) => `https://www.youtube.com/@${h}`,
};
const HOST_OK = { tiktok: /tiktok\.com/i, snapchat: /snapchat\.com/i, instagram: /instagram\.com/i, x: /(^|\/\/|\.)x\.com|twitter\.com/i, youtube: /youtube\.com|youtu\.be/i };
const ORDER = { residence: 0, coverage: 1, accepts_work: 2 };

export const SITE_HEADERS = ['الاسم الكامل', 'اسم المستخدم', 'المنطقة', 'المدينة', 'الحي', 'المنصة', 'المتابعون', 'رابط الحساب', 'رقم التواصل', 'سعر الحضور', 'سعر المنزل'];

const localPhone = (n) => { const d = String(n ?? '').replace(/\D/g, ''); return /^9665\d{8}$/.test(d) ? `0${d.slice(3)}` : d || ''; };
const safe = (v) => { const s = v == null ? '' : String(v); return /^[=+@-]/.test(s) && !/^[-+]?\d[\d.]*$/.test(s) ? `'${s}` : s; };   // منع حقن المعادلات عند فتح الملف في Excel
const cell = (v) => { const s = safe(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const group = (rows, key) => { const m = new Map(); for (const r of rows) (m.get(r[key]) ?? m.set(r[key], []).get(r[key])).push(r); return m; };

export function accountUrl(p) {
  const handle = (p.handle ?? '').replace(/^@/, '').trim();
  const u = (p.url_canonical ?? '').trim();
  if (u && HOST_OK[p.platform]?.test(u)) return /^https?:\/\//i.test(u) ? u : `https://${u}`;
  return handle && BUILD_URL[p.platform] ? BUILD_URL[p.platform](handle) : '';
}

/** يجمع سجلات «صف لكل حساب» جاهزة للتصدير أو للدفع المباشر. data: {advertisers, platforms, contacts, locations, prices} كما في loadExportData. */
export function collectSiteRecords(data, { includeUnapproved = false, includePhones = true } = {}) {
  const P = group(data.platforms.filter((p) => !p.deleted_at), 'advertiser_id'), C = group(data.contacts, 'advertiser_id'), L = group(data.locations, 'advertiser_id'), PR = group(data.prices.filter((p) => p.verification === 'approved'), 'advertiser_id');
  const live = data.advertisers.filter((a) => !a.deleted_at && !a.merged_into_id && (includeUnapproved || a.status === 'approved')).sort((x, y) => x.display_name.localeCompare(y.display_name, 'ar'));
  const records = []; const report = { advertisers: live.length, exported: 0, rows: 0, skippedNoRegion: [], skippedAccounts: [], withoutAccount: [], withoutPhone: 0, withoutPrice: 0 };
  for (const a of live) {
    const loc = [...(L.get(a.id) ?? [])].filter((l) => SITE_REGION[l.region_slug]).sort((x, y) => (ORDER[x.kind] ?? 9) - (ORDER[y.kind] ?? 9))[0];
    if (!loc) { report.skippedNoRegion.push(a.display_name); continue; }
    const phone = includePhones ? localPhone((C.get(a.id) ?? []).find((c) => (c.kind ?? 'phone') === 'phone')?.value_norm) : '';
    const price = (slot) => (PR.get(a.id) ?? []).find((p) => p.slot === slot)?.amount ?? '';
    const home = price('home'), onsite = price('onsite');
    if (home === '' && onsite === '') report.withoutPrice++;
    if (includePhones && !phone) report.withoutPhone++;
    const accounts = [];
    for (const p of P.get(a.id) ?? []) {
      if (!SITE_PLATFORM[p.platform]) { report.skippedAccounts.push({ name: a.display_name, platform: p.platform }); continue; }
      const url = accountUrl(p);
      if (!url) { report.skippedAccounts.push({ name: a.display_name, platform: p.platform, reason: 'بلا رابط ولا معرّف' }); continue; }
      accounts.push({ platform: SITE_PLATFORM[p.platform], username: (p.handle ?? '').replace(/^@/, ''), url, followers: p.followers ?? '' });
    }
    if (!accounts.length) { report.withoutAccount.push(a.display_name); accounts.push({ platform: '', username: '', url: '', followers: '' }); }
    for (const ac of accounts) records.push({ name: a.display_name, username: ac.username, regionSlug: SITE_REGION[loc.region_slug], city: loc.city ?? '', neighborhood: loc.neighborhood ?? '', platform: ac.platform, followers: ac.followers, url: ac.url, phone, onsite, home });
    report.exported++;
  }
  report.rows = records.length;
  return { records, report };
}

export function buildSiteCsv(data, opts = {}) {
  const { records, report } = collectSiteRecords(data, opts);
  const rows = records.map((r) => [r.name, r.username, r.regionSlug, r.city, r.neighborhood, r.platform, r.followers, r.url, r.phone, r.onsite, r.home]);
  const csv = '\uFEFF' + [SITE_HEADERS, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  return { csv, report };
}

// ---------- ملف CSV شامل (صف لكل معلن) للقراءة والمراجعة والاستعمال الداخلي ----------
// يحوي: الاسم، المنطقة (بالعربية)، المدينة/الجهة (مثل شرق/غرب الرياض)، الحي، الجوال، رابط كل منصة في عمود، المتابعون، سعر الحضور وسعر المنزل، وباقي الأسعار كملاحظات.
// لا يتخطى معلنًا بلا منطقة أو بلا جوال (الخانة تبقى فارغة). المرفوض لا يُصدَّر أبدًا.
export const FULL_HEADERS = ['الاسم', 'المنطقة', 'المدينة / الجهة', 'الحي', 'نوع المكان', 'رقم التواصل', 'تيك توك', 'سناب شات', 'إنستغرام', 'يوتيوب', 'إكس', 'روابط/منصات أخرى', 'إجمالي المتابعين', 'سعر الحضور', 'سعر المنزل', 'أسعار أخرى', 'الحالة'];
const KIND_AR = { residence: 'سكن', coverage: 'تغطية', accepts_work: 'يقبل العمل في' };
const NOTE_AR = { first_deal: 'أول تعامل', special: 'سعر خاص' };
const STATUS_AR = { initial: 'أولي', needs_completion: 'يحتاج استكمال', in_review: 'قيد المراجعة', approved: 'معتمد' };

export function buildFullCsv(data, { includeUnapproved = true, includePhones = true } = {}) {
  const P = group(data.platforms.filter((p) => !p.deleted_at), 'advertiser_id'), C = group(data.contacts, 'advertiser_id'), L = group(data.locations, 'advertiser_id'), PR = group(data.prices.filter((p) => p.verification === 'approved'), 'advertiser_id');
  const live = data.advertisers.filter((a) => !a.deleted_at && !a.merged_into_id && a.status !== 'rejected' && (includeUnapproved || a.status === 'approved')).sort((x, y) => x.display_name.localeCompare(y.display_name, 'ar'));
  const report = { exported: 0, withoutRegion: 0, withoutPhone: 0, withoutPrice: 0 };
  const rows = live.map((a) => {
    const loc = [...(L.get(a.id) ?? [])].sort((x, y) => (ORDER[x.kind] ?? 9) - (ORDER[y.kind] ?? 9))[0];
    const phones = [...new Set((C.get(a.id) ?? []).filter((c) => (c.kind ?? 'phone') === 'phone').map((c) => localPhone(c.value_norm)).filter(Boolean))];
    const byPlat = {}; const other = []; let total = 0;
    for (const p of P.get(a.id) ?? []) {
      const url = accountUrl(p) || (p.handle ? `@${p.handle.replace(/^@/, '')}` : '');
      if (p.followers) total += p.followers;
      if (SITE_PLATFORM[p.platform]) (byPlat[p.platform] ??= []).push(url); else other.push(`${p.platform ?? ''} ${url}`.trim());
    }
    const prices = PR.get(a.id) ?? []; const slot = (s) => prices.find((p) => p.slot === s)?.amount ?? '';
    const notes = prices.filter((p) => p.slot === 'note').map((p) => `${NOTE_AR[p.note_label] ?? 'ملاحظة'}: ${p.amount}`).join(' | ');
    if (!loc) report.withoutRegion++; if (!phones.length) report.withoutPhone++; if (slot('home') === '' && slot('onsite') === '') report.withoutPrice++;
    report.exported++;
    return [a.display_name, loc?.region_slug ? REGIONS[loc.region_slug] ?? '' : '', loc?.city ?? '', loc?.neighborhood ?? '', loc ? KIND_AR[loc.kind] ?? '' : '',
      includePhones ? phones.join(' / ') : '', ...['tiktok', 'snapchat', 'instagram', 'youtube', 'x'].map((k) => (byPlat[k] ?? []).join(' ، ')), other.join(' ، '),
      total || '', slot('onsite'), slot('home'), notes, STATUS_AR[a.status] ?? a.status ?? ''];
  });
  return { csv: '\uFEFF' + [FULL_HEADERS, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n', report };
}
