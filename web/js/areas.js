// مفردات المناطق والمدن كما في موقع «دليل المعلنين» (جدول cities)، برموز المساعد. تُستعمل لفهم المنطقة من اسم الملف.
// نسخة ثابتة مأخوذة من بذرة الموقع؛ عند الإرسال تُقرأ القوائم الحية من الموقع نفسه.
import { REGIONS } from '../../src/engine/regions.mjs';

/** المدينة/الجهة الاحتياطية في كل منطقة: لمن عُرفت منطقته ولم تُعرف جهته. تُضاف في الموقع كمدينة اسمها «أخرى» لكل منطقة. */
export const OTHER_CITY = 'أخرى';

export const normalizeAr = (s) => s.replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase().replace(/\s+/g, ' ').trim().replace(/^منطقه\s+/, '');

export const SITE_CITIES = {
  riyadh: ["شمال الرياض", "جنوب الرياض", "شرق الرياض", "غرب الرياض", "وسط الرياض", "الخرج", "الدرعية", "المجمعة", "الدوادمي", "الزلفي", "وادي الدواسر", "عفيف"],
  makkah: ["مكة المكرمة", "جدة", "الطائف", "رابغ", "القنفذة", "الليث", "الجموم"],
  eastern: ["الدمام", "الخبر", "الظهران", "الأحساء", "الجبيل", "القطيف", "حفر الباطن", "الخفجي"],
  madinah: ["المدينة المنورة", "ينبع", "العلا", "بدر", "خيبر", "المهد"],
  qassim: ["بريدة", "عنيزة", "الرس", "البكيرية", "المذنب", "البدائع"],
  asir: ["أبها", "خميس مشيط", "بيشة", "النماص", "محايل عسير", "سراة عبيدة"],
  tabuk: ["تبوك", "الوجه", "ضباء", "تيماء", "أملج", "حقل"],
  hail: ["حائل", "بقعاء", "الغزالة", "الشنان"],
  jazan: ["جازان", "صبيا", "أبو عريش", "صامطة", "فرسان", "بيش"],
  najran: ["نجران", "شرورة", "حبونا", "بدر الجنوب"],
  jouf: ["سكاكا", "دومة الجندل", "القريات", "طبرجل"],
  northern_borders: ["عرعر", "رفحاء", "طريف", "العويقيلة"],
  baha: ["الباحة", "بلجرشي", "المندق", "المخواة", "قلوة"],
};

// كلمات تدل على المنطقة بلا أن تكون اسمها الرسمي
const ALIASES = { eastern: ['الشرقية', 'المنطقة الشرقية'], madinah: ['المدينة', 'المدينة المنورة'], makkah: ['مكة', 'مكة المكرمة'], northern_borders: ['الحدود الشمالية', 'الشمالية'], baha: ['الباحة'], jouf: ['الجوف'] };

let index;
function buildIndex() {
  const rows = [];
  for (const [slug, cities] of Object.entries(SITE_CITIES)) {
    for (const c of cities) rows.push({ key: normalizeAr(c), region_slug: slug, city: c });
    rows.push({ key: normalizeAr(REGIONS[slug]), region_slug: slug, city: null });
    for (const a of ALIASES[slug] ?? []) rows.push({ key: normalizeAr(a), region_slug: slug, city: null });
  }
  return rows.sort((x, y) => y.key.length - x.key.length);                     // الأطول أولًا: «غرب الرياض» قبل «الرياض»
}

/**
 * يستخرج المنطقة (والمدينة إن وُجدت) من نص مثل اسم ملف: «بلوقرز غرب الرياض (2).xlsx» -> {riyadh, «غرب الرياض»}.
 * مطابقة بكلمات كاملة وأطول اسم أولًا. «شرق» أو «الجنوب» وحدها لا تكفي (لا تُحدد منطقة)، فلا يُخمَّن شيء.
 */
export function detectArea(text) {
  const t = ` ${normalizeAr(String(text ?? '').replace(/\.[^.]+$/, '').replace(/[_\-.()\d\u0660-\u0669]+/g, ' '))} `;
  index ??= buildIndex();
  const hit = index.find((r) => t.includes(` ${r.key} `));
  return hit ? { region_slug: hit.region_slug, city: hit.city, label: hit.city ?? REGIONS[hit.region_slug] } : null;
}
