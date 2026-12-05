// نوع التعاون: مبلغ مالي / منتج / كلاهما. بالعبارات الصريحة فقط.
// تنبيه: «شراكة مدفوعة» ميزة داخل تيك توك/سناب وليست نوع تعاون، و«بوكس الورد» اسم المنتج المُعلَن عنه لا مقابل المعلنة.
import { normalizeArabic } from './normalize.mjs';
import { redactSensitive } from './sensitive.mjs';

const PLATFORM_FEATURE = /شراكه\s+مدفوعه|طلب\s+شراكه|شراكه\s+الاعلان|الشراكه\s+المدفوعه/g;
const PRODUCT_EXPLICIT = /(?:مقابل\s+منتج(?:ات)?|بدل\s+(?:منتج(?:ات)?|مبلغ|ماد[يى])|منتج(?:ات)?\s+فقط|بس\s+منتج(?:ات)?|بالمنتج(?:ات)?|تبادل|بدون\s+(?:مقابل\s+ماد[يى]|مبلغ)|هدي[هة]\s+فقط|تجربه\s+مجانيه|عينه\s+مجانيه|اقبل\s+(?:منتج(?:ات)?|بوكس(?:ات)?|هدايا))/;
const CASH_EXPLICIT = /(?:مقابل\s+ماد[يى]|مبلغ\s+مالي|مبلغ\s+ماد[يى]|اجر\s+ماد[يى]|ادفع(?:وا)?|دفعه\s+اولى)/;
const CASH_INDIRECT = /(?:حواله|تحويل\s+بنكي|ايصال|الفاتوره|فاتوره|ارسلك\s+الفاتوره)/;
const BOTH = /(?:منتج(?:ات)?\s*(?:و|\+|مع)\s*(?:مبلغ|ماد[يى])|(?:مبلغ|ماد[يى])\s*(?:و|\+|مع)\s*منتج(?:ات)?)/;

export function extractCooperation(messages) {
  const out = [];
  for (const msg of messages) {
    if (msg.isSystem || msg.deleted || !msg.text) continue;
    const text = redactSensitive(msg.text).text;
    const n = normalizeArabic(text).replace(PLATFORM_FEATURE, ' ');
    const hit = (type, confidence, tag) => out.push({
      field: 'compensation', message_ordinal: msg.ordinal, message_fingerprint: msg.fingerprint,
      value: { type, direction: msg.direction, explicit: confidence >= 0.7 },
      quote: text.replace(/\s+/g, ' ').slice(0, 200), confidence,
      dedupe_key: `comp|${msg.fingerprint}|${type}|${tag}`,
    });
    if (BOTH.test(n)) { hit('both', 0.8, 'both'); continue; }
    const p = PRODUCT_EXPLICIT.test(n), c = CASH_EXPLICIT.test(n);
    if (p && c) { hit('both', 0.7, 'both2'); continue; }
    if (p) hit('product', 0.8, 'product');
    else if (c) hit('cash', 0.8, 'cash');
    else if (CASH_INDIRECT.test(n)) hit('cash', 0.55, 'cash_indirect');
  }
  return out;
}

/** يلخّص الأدلة إلى نوع واحد: cash | product | both | unknown (للعرض فقط؛ الاعتماد بيد المراجع) */
export function summarizeCooperation(records) {
  const types = new Set(records.filter((r) => r.field === 'compensation').map((r) => r.value.type));
  if (types.has('both') || (types.has('cash') && types.has('product'))) return { type: 'both', evidence: records.length };
  if (types.has('cash')) return { type: 'cash', evidence: records.length };
  if (types.has('product')) return { type: 'product', evidence: records.length };
  return { type: 'unknown', evidence: 0 };
}
