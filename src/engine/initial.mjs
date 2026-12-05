// السجل الأولي: يُنشأ دائمًا حتى لو كانت المحادثة ناقصة، بحالة «يحتاج استكمال» وقائمة بما ينقص.
import { normalizeArabic, extractPhones } from './normalize.mjs';
import { redactSensitive } from './sensitive.mjs';

const AR_L = '\\u0621-\\u064A';
const REFERRAL_HINT = new RegExp(`(?<![${AR_L}])(?:انصح|ارشح|اقترح|تعامل(?:ي|وا)? مع(?![${AR_L}])|تواصل(?:ي|وا)? مع(?![${AR_L}])|زميلتي|صديقتي|اختي|فيه وحده)`);

/** أرقام جوال ذكرتها المعلنة (تُستبعد الرسائل التي فيها عبارة ترشيح: الرقم عندها لغيرها) */
export function extractContacts(messages) {
  const out = [];
  for (const msg of messages) {
    if (msg.direction !== 'from_advertiser' || msg.isSystem || msg.deleted || !msg.text) continue;
    const text = redactSensitive(msg.text).text;
    if (REFERRAL_HINT.test(normalizeArabic(text))) continue;
    for (const p of extractPhones(text)) out.push({
      field: 'contact', message_ordinal: msg.ordinal, message_fingerprint: msg.fingerprint,
      value: { kind: 'phone', value_norm: p.value_norm }, quote: p.raw, confidence: 0.7,
      dedupe_key: `contact|${msg.fingerprint}|${p.value_norm}`,
    });
  }
  return out;
}

/** records: كل سجلات الاستخراج لهذه المحادثة/الصف */
export function completeness(records) {
  const has = {
    contact: records.some((r) => r.field === 'contact'),
    platform: records.some((r) => r.field === 'account' && r.value.ownership !== 'theirs') || records.some((r) => r.field === 'platform'),
    price: records.some((r) => r.field === 'price' && (r.value.slot === 'home' || r.value.slot === 'onsite')),
    location: records.some((r) => r.field === 'location' && r.value.kind === 'residence'),
  };
  const missing = Object.entries(has).filter(([, v]) => !v).map(([k]) => k);
  return { has, missing, status: missing.length ? 'needs_completion' : 'in_review' };
}

/** من محادثة: العنوان من اسم الملف، والاسم المستعار من اسم المرسِل إن اختلف */
export function buildInitialAdvertiser({ title, senders = [], myNames = [], records = [] }) {
  const mine = new Set(myNames.map(normalizeArabic));
  const others = senders.filter((s) => s && !mine.has(normalizeArabic(s)));
  const display_name = title || others[0] || 'معلن غير مسمّى';
  const aliases = [...new Set(others.filter((s) => normalizeArabic(s) !== normalizeArabic(display_name)))];
  const c = completeness(records);
  return { display_name, aliases, status: c.status, missing: c.missing, name_missing: !title && !others.length };
}
