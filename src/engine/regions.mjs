// المناطق والمدن والأحياء. قاموس صغير مقصود: الاسم غير المعروف لا يُخمَّن بل يُترك.
// الاستخراج من رسائل المعلنة فقط (موقعي أنا ليس موقعها).
import { normalizeArabic } from './normalize.mjs';
import { redactSensitive } from './sensitive.mjs';

export const REGIONS = {
  riyadh: 'الرياض', makkah: 'مكة المكرمة', madinah: 'المدينة المنورة', qassim: 'القصيم',
  eastern: 'المنطقة الشرقية', asir: 'عسير', tabuk: 'تبوك', hail: 'حائل',
  northern_borders: 'الحدود الشمالية', jazan: 'جازان', najran: 'نجران', baha: 'الباحة', jouf: 'الجوف',
};

// [اسم، منطقة، نوع]: city = مدينة، region = منطقة فقط. needsCue: اسم يلتبس بكلمة عادية فلا يُقبل بلا قرينة.
const PLACES = [
  ['الرياض', 'riyadh', 'city'], ['الخرج', 'riyadh', 'city'], ['الدرعية', 'riyadh', 'city'], ['المجمعة', 'riyadh', 'city'],
  ['الدوادمي', 'riyadh', 'city'], ['وادي الدواسر', 'riyadh', 'city'],
  ['جدة', 'makkah', 'city'], ['مكة المكرمة', 'makkah', 'city'], ['مكة', 'makkah', 'city'], ['الطائف', 'makkah', 'city'], ['رابغ', 'makkah', 'city'],
  ['المدينة المنورة', 'madinah', 'city'], ['ينبع', 'madinah', 'city'],
  ['بريدة', 'qassim', 'city'], ['عنيزة', 'qassim', 'city'], ['القصيم', 'qassim', 'region'],
  ['الدمام', 'eastern', 'city'], ['الخبر', 'eastern', 'city', true], ['الظهران', 'eastern', 'city'], ['القطيف', 'eastern', 'city'],
  ['الجبيل', 'eastern', 'city'], ['الأحساء', 'eastern', 'city'], ['الهفوف', 'eastern', 'city'], ['حفر الباطن', 'eastern', 'city'],
  ['الخفجي', 'eastern', 'city'], ['رأس تنورة', 'eastern', 'city'], ['المنطقة الشرقية', 'eastern', 'region'], ['الشرقية', 'eastern', 'region'],
  ['أبها', 'asir', 'city'], ['خميس مشيط', 'asir', 'city'], ['بيشة', 'asir', 'city'], ['النماص', 'asir', 'city'], ['عسير', 'asir', 'region'],
  ['تبوك', 'tabuk', 'city'], ['تيماء', 'tabuk', 'city'],
  ['حائل', 'hail', 'city'],
  ['عرعر', 'northern_borders', 'city'], ['رفحاء', 'northern_borders', 'city'], ['الحدود الشمالية', 'northern_borders', 'region'],
  ['جازان', 'jazan', 'city'], ['صبيا', 'jazan', 'city'], ['أبو عريش', 'jazan', 'city'],
  ['نجران', 'najran', 'city'],
  ['الباحة', 'baha', 'city'],
  ['سكاكا', 'jouf', 'city'], ['القريات', 'jouf', 'city'], ['دومة الجندل', 'jouf', 'city'], ['الجوف', 'jouf', 'region'],
];

const AR = '\\u0621-\\u064A';
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MATCHERS = PLACES.map(([name, region, type, needsCue]) => {
  const norm = normalizeArabic(name);
  const body = norm.split(' ').map(esc).join('\\s+');
  // الأسماء التي تبدأ بـ«ال» تُطلب بها (أو «لل») حتى لا نلتقط أسماء أشخاص مثل «رياض»
  const re = norm.startsWith('ال')
    ? new RegExp(`(?<![${AR}])(?:[بوف]?ال|لل)${body.slice(2)}(?![${AR}])`, 'g')
    : new RegExp(`(?<![${AR}])[بوفل]?${body}(?![${AR}])`, 'g');
  return { norm, name, region, type, needsCue: !!needsCue, re };
}).sort((a, b) => b.norm.length - a.norm.length);

function findPlaces(n) {
  const taken = [];
  const out = [];
  for (const m of MATCHERS) {
    for (const x of n.matchAll(m.re)) {
      const s = x.index, e = s + x[0].length;
      if (taken.some(([a, b]) => s < b && e > a)) continue;   // الأطول أولًا: «مكة المكرمة» قبل «مكة»
      taken.push([s, e]);
      out.push({ place: m, index: s });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

const STOP = new Set(['في', 'و', 'من', 'على', 'عشان', 'بس', 'او', 'ثم', 'ومن', 'عند', 'قريب', 'بجانب', 'مقابل', 'خلف']);
function neighborhoodOf(seg) {
  // يعمل على النص الأصلي ليحفظ الكتابة كما وردت؛ التوحيد يُستعمل فقط لمقارنة كلمات التوقف
  const m = seg.match(new RegExp(`(?<![${AR}])حي\\s+([${AR}]+(?:\\s+[${AR}]+){0,2})`));
  if (!m) return null;
  const words = [];
  for (const w of m[1].split(/\s+/)) { if (STOP.has(normalizeArabic(w))) break; words.push(w); }
  return words.length ? words.join(' ') : null;
}

const COVERAGE = /(?:اغطي|نغطي|تغطيه|تغطيتي|اروح|اوصل|اسافر|سفر|ازور|اتنقل|مناطق|بين مدن|داخل وخارج|اقدر اجي)/;
const RES_STRONG = /(?:اسكن|ساكن|مقيم|اقيم|اعيش|عايش|مقر سكني|مكان سكني|من سكان)/;
const RES_WEAK = /(?:انا\s+(?:في|ب)|موجود|متواجد|مقري)/;
const ACCEPTS = /(?:اقبل|اشتغل|اعمل|احضر|ابي اشتغل)/;
function kindOf(n) {
  if (COVERAGE.test(n)) return { kind: 'coverage', confidence: 0.75 };
  if (RES_STRONG.test(n)) return { kind: 'residence', confidence: 0.8 };
  if (RES_WEAK.test(n)) return { kind: 'residence', confidence: 0.55 };
  if (ACCEPTS.test(n)) return { kind: 'accepts_work', confidence: 0.6 };
  return { kind: null, confidence: 0.4 }; // مذكور بلا قرينة: السكن/التغطية يقررها المراجع
}

export function extractLocations(messages) {
  const out = [];
  for (const msg of messages) {
    if (msg.direction !== 'from_advertiser' || msg.isSystem || msg.deleted || !msg.text) continue;
    const text = redactSensitive(msg.text).text;
    for (const seg of text.split(/[\n.،؛!؟?]+/).map((x) => x.trim()).filter(Boolean)) {
      const n = normalizeArabic(seg);
      const { kind, confidence } = kindOf(n);
      let places = findPlaces(n).filter((f) => !f.place.needsCue || kind);
      const nb = neighborhoodOf(seg);
      if (!places.length && !nb) continue;
      const push = (city, region, type) => out.push({
        field: 'location', message_ordinal: msg.ordinal, message_fingerprint: msg.fingerprint,
        value: { kind, city, region_slug: region, neighborhood: places.length <= 1 ? nb : null, place_type: type },
        quote: seg.slice(0, 200), confidence: places.length ? confidence : Math.min(confidence, 0.4),
        dedupe_key: `loc|${msg.fingerprint}|${kind}|${city ?? region ?? nb}`,
      });
      if (!places.length) push(null, null, 'neighborhood_only');
      for (const f of places) push(f.place.type === 'city' ? f.place.name : null, f.place.region, f.place.type);
    }
  }
  return out;
}
