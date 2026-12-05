// تحليل أعداد المتابعين والمشاهدات. المتابعون لا يُخلطون بالمشاهدات أبدًا.
import { toAsciiDigits } from './normalize.mjs';

const PLATFORM_LABELS = [
  ['tiktok', /تيك\s*توك|تك\s*توك|tiktok/i],
  ['snapchat', /سناب(?:\s*شات)?|snap(?:chat)?/i],
  ['instagram', /[اإ]نستغرام|[اإ]نستا|instagram|insta/i],
  ['x', /تويتر|twitter/i],
  ['youtube', /يوتيوب|youtube/i],
];

/** اسم المنصة من نص (عنوان عمود أو بطاقة): tiktok|snapchat|instagram|x|youtube أو null */
export function detectPlatform(text) {
  for (const [name, re] of PLATFORM_LABELS) if (re.test(String(text ?? ''))) return name;
  return null;
}

const SUFFIX = { k: 1e3, m: 1e6, 'ألف': 1e3, 'الف': 1e3, 'مليون': 1e6 };

/** يحوّل "212k" و"1.3M" و"204,960" إلى عدد. الغامض يعيد null مع ambiguous */
export function parseCount(raw) {
  const s = toAsciiDigits(raw).replace(/٬/g, ',').replace(/٫/g, '.').trim();
  const m = s.match(/^(\d[\d,]*(?:\.\d+)?)\s*(k|m|ألف|الف|مليون)?$/i);
  if (!m) return { count: null, ambiguous: false };
  const suffix = m[2] ? m[2].toLowerCase() : null;
  let num = m[1];
  if (suffix) {
    if (num.includes(',')) num = num.replace(/,/g, '');
    return { count: Math.round(parseFloat(num) * SUFFIX[suffix]), ambiguous: false };
  }
  if (/^\d{1,3}(,\d{3})+$/.test(num)) return { count: parseInt(num.replace(/,/g, ''), 10), ambiguous: false };
  if (/^\d+$/.test(num)) return { count: parseInt(num, 10), ambiguous: false };
  return { count: null, ambiguous: true }; // مثل 1.234 بلا لاحقة: لا نخمّن
}

/** خلية متابعين: "212k" أو "تيك توك 234.7k | سناب 73.8k". المنصة غير المذكورة تبقى null (لا تخمين). */
export function parseFollowers(cell, opts = {}) {
  const defaultPlatform = opts.defaultPlatform ?? null; // قاعدة المستخدم: بلا اسم منصة = تيك توك (تُمرَّر من الإعدادات)
  if (cell == null || String(cell).trim() === '') return [];
  return String(cell).split(/[|\n؛;،]+/).map((x) => x.trim()).filter(Boolean).map((part) => {
    let platform = null, rest = part;
    for (const [name, re] of PLATFORM_LABELS) {
      const m = part.match(re);
      if (m) { platform = name; rest = part.replace(m[0], '').replace(/[:：]/g, '').trim(); break; }
    }
    const { count, ambiguous } = parseCount(rest);
    const labeled = platform != null;
    if (!labeled && defaultPlatform) platform = defaultPlatform;
    const out = { platform, platform_source: labeled ? 'label' : (defaultPlatform ? 'default_rule' : 'unspecified'), count, raw: part };
    if (count == null) out.issue = ambiguous ? 'ambiguous_number' : 'unparsed';
    return out;
  });
}

const KINDS = [
  ['followers', /^\s*(?:متابع|متابعين|متابعا|followers?)/i],
  ['views', /^\s*(?:مشاهد|مشاهدة|مشاهدات|views?)/i],
  ['likes', /^\s*(?:اعجاب|إعجاب|لايك|likes?)/i],
];

/** من نص حر: يستخرج فقط الأعداد المتبوعة بكلمة نوع صريحة (متابع/مشاهدة/إعجاب) */
export function extractCountsWithKind(text) {
  const src = toAsciiDigits(text);
  const out = [];
  const re = /(\d[\d,]*(?:\.\d+)?\s*(?:[kKmM]|ألف|الف|مليون)?)(?![\d%])/g;
  for (const m of src.matchAll(re)) {
    const after = src.slice(m.index + m[0].length, m.index + m[0].length + 14);
    if (/^\s*%/.test(after)) continue;
    for (const [kind, kre] of KINDS) {
      if (kre.test(after)) {
        const { count } = parseCount(m[1].trim());
        if (count != null) out.push({ kind, count, raw: (m[1] + after.match(kre)[0]).trim() });
        break;
      }
    }
  }
  return out;
}
