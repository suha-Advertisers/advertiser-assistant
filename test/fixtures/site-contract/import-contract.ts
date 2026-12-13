// نسخة حرفية من أجزاء استيراد الموقع (src/routes/import.tsx في مشروع pixel-perfect-replica) لاختبار «العقد» بين التصدير والاستيراد.
// عند تغيير استيراد الموقع يجب تحديث هذا الملف ثم إعادة تشغيل الاختبار. لا يُعدَّل يدويًا.
import { normalizeAr, urlKey, toLatinDigits } from "./csv.ts";
const HEADER_MAP: Record<string, string> = {
  "اسم المعلن": "full_name", "الاسم الكامل": "full_name", "الاسم": "full_name", full_name: "full_name", name: "full_name",
  "اسم المستخدم": "username", username: "username", "المعرف": "username",
  "المنطقة": "area", region: "area", region_slug: "area",
  "المدينة": "city_raw", city: "city_raw",
  "الحي": "neighborhood", neighborhood: "neighborhood",
  "الفئة": "category", "فئة المحتوى": "category", category: "category",
  "المنصة": "platform", "المنصة الرئيسية": "platform", platform: "platform",
  "المتابعون": "followers", "عدد المتابعين": "followers", followers: "followers",
  "رابط الحساب": "profile_url", "الرابط": "profile_url", profile_url: "profile_url",
  "رقم التواصل": "phone", "رقم الجوال": "phone", "الجوال": "phone", phone: "phone",
  "الجنس": "gender", gender: "gender",
  "سعر الحضور": "price_attendance", price_attendance: "price_attendance",
  "سعر المنزل": "price_home", price_home: "price_home",
  "سعر الضيافة": "price_hospitality", price_hospitality: "price_hospitality",
  "السعر": "price_text", "الأسعار": "price_text", "الاسعار": "price_text", price_text: "price_text",
  "مرخص وموثوق": "verified", "موثوق ومرخص": "verified", "موثوق": "verified", "مرخص": "verified",
  "ملاحظات": "notes", "ملاحظات عامة": "notes", "الملاحظات": "notes", notes: "notes",
};
const PLATFORM_URL_COLUMN: Record<string, string> = {
  TikTok: "tiktok_url", Snapchat: "snapchat_url", Instagram: "instagram_url", YouTube: "youtube_url", X: "x_url",
};
type Area = { regions: { slug: string; name_ar: string }[]; cities: { region_slug: string; name_ar: string }[] };

/** مدينة احتياطية موجودة في كل منطقة (ترحيلة 20261211): لمن عُرفت منطقته ولم تُعرف جهته. تُكتب عند الإضافة فقط، وتُدار من الإدارة لاحقًا. */
const OTHER_CITY = "أخرى";

/** يبحث عن أطول اسم (مدينة أو منطقة) يرد ككلمات كاملة داخل النص: «بلوقرز غرب الرياض» ← غرب الرياض. */

function containedName<T extends { key: string }>(cands: string[], entries: T[]): T | undefined {
  const sorted = [...entries].sort((a, b) => b.key.length - a.key.length);
  for (const raw of cands) {
    const text = ` ${normalizeAr(raw.replace(/[_\-.()\d]+/g, " "))} `;
    const hit = sorted.find((e) => e.key && text.includes(` ${e.key} `));
    if (hit) return hit;
  }
  return undefined;
}

function resolveArea(cands: string[], area: Area): { region_slug: string; city: string | null; fallbackCity: string | null } | null {
  const cityMap = new Map<string, { region_slug: string; name_ar: string }>();
  for (const c of area.cities) if (c.name_ar !== OTHER_CITY) cityMap.set(normalizeAr(c.name_ar), c); // «أخرى» في كل منطقة فلا تُحلّ بالاسم
  const regionByName = new Map(area.regions.map((r) => [normalizeAr(r.name_ar), r.slug] as const));
  const slugs = new Set(area.regions.map((r) => r.slug));
  const fallbackFor = (slug: string) => (area.cities.some((c) => c.region_slug === slug && c.name_ar === OTHER_CITY) ? OTHER_CITY : null);
  for (const raw of cands) {
    const c = cityMap.get(normalizeAr(raw));
    if (c) return { region_slug: c.region_slug, city: c.name_ar, fallbackCity: null };
  }
  const city = containedName(cands, [...cityMap.entries()].map(([key, c]) => ({ key, ...c })));
  if (city) return { region_slug: city.region_slug, city: city.name_ar, fallbackCity: null };
  for (const raw of cands) {
    const slug = regionByName.get(normalizeAr(raw)) ?? (slugs.has(raw.trim().toLowerCase()) ? raw.trim().toLowerCase() : undefined);
    if (slug) return { region_slug: slug, city: null, fallbackCity: fallbackFor(slug) };
  }
  // «المنطقة الشرقية» تُذكر في الملفات «الشرقية»: نفهم الاسمين
  const region = containedName(cands, [...regionByName.entries()].flatMap(([key, slug]) => [key, key.replace(/^المنطقه\s+/, "")].map((k) => ({ key: k, slug }))));
  if (region) return { region_slug: region.slug, city: null, fallbackCity: fallbackFor(region.slug) };
  return null;
}

const keyOf = (platform: string, url: string, username: string, name: string) =>
  url ? `${platform.toLowerCase()}|${urlKey(url)}` : `${platform.toLowerCase()}|${username.toLowerCase()}|${name.toLowerCase()}`;


function cleanPhone(raw: string): string | null {
  const p = toLatinDigits(raw).replace(/[^\d+/ ]/g, "").replace(/\s+/g, " ").trim();
  return p.length >= 5 && p.length <= 30 ? p : null;
}

export { HEADER_MAP, PLATFORM_URL_COLUMN, OTHER_CITY, resolveArea, keyOf, cleanPhone };
