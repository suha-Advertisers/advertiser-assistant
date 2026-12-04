// استخراج الأسعار. قواعد صارمة:
//  - الأرقام في رسائلي (from_me) لا تُعتبر أسعار المعلنة إلا إذا أكّدتها المعلنة برد صريح قريب.
//  - لا سعر بلا اقتباس يدعمه. لا تخمين لنوع الإعلان.
//  - تعمل على نص بعد حجب البيانات الحساسة.
import { toAsciiDigits, normalizeArabic } from './normalize.mjs';
import { redactSensitive } from './sensitive.mjs';

const MIN_PRICE = 50, MAX_PRICE = 100000;

const AD_TYPES = [
  ['onsite', /حضوري/], ['home', /منزلي|بيتي/], ['remote', /عن بعد|اونلاين/],
  ['story', /ستوري/], ['reel', /ريلز|ريل\b/], ['coverage', /تغطيه/], ['post', /بوست/], ['live', /لايف/],
];
const AFFIRM = /^(?:صحيح|صح|تمام|ايوه|ايوا|اي|نعم|مضبوط|بالضبط|اكيد|ابشر|ايه)(?:\s|$|[.!،,؟?])/;
const AFFIRM_STRICT = /^(?:صحيح|صح|تمام|ايوه|ايوا|اي|نعم|مضبوط|بالضبط|اكيد|ابشر|ايه)[\s.!،,؟?\p{Extended_Pictographic}\u200d\ufe0f\u{1F3FB}-\u{1F3FF}]*$/u;
const PROMO_WORDS = /خصم|تخفيض|عرض خاص|بدل من|بدلا من/;

const amountOf = (txt) => {
  const m = toAsciiDigits(txt).match(/(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/);
  if (!m) return null;
  const n = parseInt(m[1].replace(/,/g, ''), 10);
  return n >= MIN_PRICE && n <= MAX_PRICE ? n : null;
};
const stripNoise = (line) => toAsciiDigits(line)
  .replace(/https?:\/\/\S+/g, ' ').replace(/\b\d{1,2}[:.]\d{2}\b/g, ' ')
  .replace(/(?<!\d)(?:\+?966|0)?5\d{8}(?!\d)/g, ' ');
const currencyOf = (txt) => (/دولار|\$|usd/i.test(txt) ? 'USD' : 'SAR');
const adTypeOf = (norm) => { for (const [k, re] of AD_TYPES) if (re.test(norm)) return k; return null; };

/** يربط كل رقم في السطر بأقرب نوع إعلان يسبقه، وإلا بأقرب نوع يليه. لا نوع => لا ربط. */
function pairsInLine(line) {
  const s = normalizeArabic(stripNoise(line));
  const types = [];
  for (const [k, re] of AD_TYPES) {
    const g = new RegExp(re.source, 'g');
    for (const m of s.matchAll(g)) types.push({ type: k, pos: m.index });
  }
  if (!types.length) return [];
  types.sort((a, b) => a.pos - b.pos);
  const out = [];
  for (const m of s.matchAll(/(\d{1,3}(?:,\d{3})+|\d+)/g)) {
    const n = parseInt(m[1].replace(/,/g, ''), 10);
    if (n < MIN_PRICE || n > MAX_PRICE) continue;
    const before = types.filter((t) => t.pos < m.index);
    const t = before.length ? before[before.length - 1] : types[0];
    out.push({ type: t.type, amount: n });
  }
  return out;
}

const WINDOW_MIN = 60;
const MAX_REPLIES = 3;
/** أول ردود المعلنة (حتى 3) بعد الرسالة i، خلال ساعة، وتتوقف عند سؤال سعر آخر منّي. */
function repliesAfter(messages, i) {
  const t0 = messages[i].sentAt ? Date.parse(messages[i].sentAt) : null;
  const out = [];
  for (let j = i + 1; j < messages.length && out.length < MAX_REPLIES; j++) {
    const m = messages[j];
    if (m.isSystem) continue;
    if (t0 != null && m.sentAt && (Date.parse(m.sentAt) - t0) / 60000 > WINDOW_MIN) break;
    if (t0 == null && j - i > 8) break; // بلا تواريخ صالحة: نافذة ضيقة بعدد الرسائل
    if (m.direction === 'from_advertiser') out.push(m);
    else if (m.direction === 'from_me' && /سعر\s*(?:ال)?اعلان/.test(normalizeArabic(m.text)) && amountOf(stripNoise(m.text)) != null) break;
  }
  return out;
}

// نموذج الأسعار: خانتان فقط (home/onsite). أي سعر آخر => قائمة الملاحظات (note) بوسم first_deal أو special.
const FIRST_DEAL = /اول\s*(?:تعامل|مره|تعاون|اعلان)|للتعامل الاول|لاول تعامل|اول تجربه/;
const SPECIAL = /خاص|خصم|تخفيض|عرض/;
export function noteLabelFor(text) {
  const n = normalizeArabic(text ?? '');
  if (FIRST_DEAL.test(n)) return 'first_deal';
  if (SPECIAL.test(n)) return 'special';
  return null; // لا نخمّن: يختار المراجع
}
function slotFor(value, quote) {
  const label = value.price_kind === 'promo' ? 'special' : noteLabelFor(quote);
  if (label) return { slot: 'note', note_label: label };           // «أول تعامل/خاص» ملاحظة حتى لو ذُكر معه نوع الإعلان
  if (value.ad_type === 'home') return { slot: 'home', note_label: null };
  if (value.ad_type === 'onsite') return { slot: 'onsite', note_label: null };
  return { slot: 'note', note_label: null };
}
const cut = (s, n = 200) => s.length > n ? s.slice(0, n) : s;

function record(msg, value, quote, confidence, tag) {
  value = { ...value, ...slotFor(value, quote) };
  return {
    field: 'price', message_ordinal: msg.ordinal, message_fingerprint: msg.fingerprint,
    value, quote: cut(quote.trim()), confidence,
    dedupe_key: `price|${msg.fingerprint}|${tag}|${value.ad_type ?? 'na'}|${value.amount ?? 'p' + value.discount_percent}`,
  };
}

/** @param {Array} messages ناتج parseWhatsAppExport().messages */
export function extractPricesFromMessages(messages) {
  const out = [];
  messages.forEach((msg, i) => {
    if (msg.isSystem || msg.deleted) return;
    const text = redactSensitive(msg.text).text;
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);

    // === رسائل المعلنة ===
    if (msg.direction === 'from_advertiser') {
      const used = new Set();
      for (let k = 0; k < lines.length; k++) {
        const norm = normalizeArabic(lines[k]);
        // أ) نوع إعلان + رقم: كل رقم يُربط بأقرب نوع يسبقه في السطر (وإلا بأقرب نوع يليه)
        if (/اعلان|سعر|ستوري|ريل|تغطيه|بوست|لايف|حضوري|منزلي/.test(norm)) {
          const pairs = pairsInLine(lines[k]);
          if (pairs.length) {
            used.add(k);
            for (const pr of pairs) out.push(record(msg, { amount: pr.amount, currency: currencyOf(lines[k]), ad_type: pr.type, price_kind: 'unspecified', subject: 'ad_fee', verification: 'inferred' }, lines[k], 0.8, 'typed'));
            continue;
          }
          const type = adTypeOf(norm);
          if (type && lines[k + 1] && /^[\d,٬.\s]+(?:ريال|ر\.?س|sar)?\s*$/i.test(toAsciiDigits(lines[k + 1]).trim())) {
            const amt = amountOf(lines[k + 1]);
            if (amt != null) {
              used.add(k); used.add(k + 1);
              out.push(record(msg, { amount: amt, currency: currencyOf(lines[k + 1]), ad_type: type, price_kind: 'unspecified', subject: 'ad_fee', verification: 'inferred' }, lines[k] + '\n' + lines[k + 1], 0.8, 'typed'));
              continue;
            }
          }
        }
        // ب) «سعري/السعر/سعر الإعلان ... رقم» بلا نوع
        if (/^(?:سعري|السعر|سعر\s*(?:ال)?اعلان|سعر\s*(?:اول|خاص))/.test(norm) && !PROMO_WORDS.test(norm)) {
          const amt = amountOf(stripNoise(lines[k]));
          if (amt != null) {
            used.add(k);
            out.push(record(msg, { amount: amt, currency: currencyOf(lines[k]), ad_type: null, price_kind: 'unspecified', subject: 'ad_fee', verification: 'inferred' }, lines[k], 0.6, 'plain'));
          }
        }
      }
      // ج) خصومات المعلنة
      lines.forEach((l, k) => {
        if (used.has(k)) return;
        const norm = normalizeArabic(l);
        if (!PROMO_WORDS.test(norm)) return;
        const pct = toAsciiDigits(l).match(/(\d{1,2}(?:\.\d+)?)\s*(?:%|٪|بالميه|بالمئه|في الميه)/) || toAsciiDigits(norm).match(/(\d{1,2}(?:\.\d+)?)\s*(?:%|بالميه|بالمئه|في الميه)/);
        const amt = amountOf(stripNoise(l.replace(/(\d{1,2}(?:\.\d+)?)\s*(?:%|٪)/, ' ')));
        if (pct) out.push(record(msg, { amount: null, discount_percent: parseFloat(pct[1]), currency: 'SAR', ad_type: adTypeOf(norm), price_kind: 'promo', subject: 'ad_fee', discount_reason: cut(l, 120), verification: 'inferred' }, l, 0.5, 'promo'));
        else if (amt != null) out.push(record(msg, { amount: amt, currency: currencyOf(l), ad_type: adTypeOf(norm), price_kind: 'promo', subject: 'ad_fee', discount_reason: cut(l, 120), verification: 'inferred' }, l, 0.5, 'promo'));
      });
    }

    // === رسائلي: لا تُستخرج إلا إذا أكّدتها المعلنة بأول رد لها بعد السؤال ===
    if (msg.direction === 'from_me') {
      for (const l of lines) {
        const norm = normalizeArabic(l);
        if (!/سعر\s*(?:ال)?اعلان/.test(norm) || PROMO_WORDS.test(norm)) continue;
        const amt = amountOf(stripNoise(l));
        if (amt == null) continue;
        const replies = repliesAfter(messages, i);
        // الرد الأول ملاصق للسؤال فتُقبل صيغته المرنة؛ ما بعده يجب أن يكون تأكيدًا خالصًا (لا «تمام الحمدلله»)
        const idx = replies.findIndex((r, n) => { const rn = normalizeArabic(r.text); return n === 0 ? (rn.length <= 25 && AFFIRM.test(rn)) : AFFIRM_STRICT.test(rn); });
        if (idx < 0) continue;
        const r = replies[idx];
        out.push(record(msg, { amount: amt, currency: currencyOf(l), ad_type: adTypeOf(norm), price_kind: 'agreed', subject: 'ad_fee', verification: 'text_confirmed', confirmed_by_ordinal: r.ordinal, reply_position: idx + 1 }, `${l}\n— ${r.text.trim()}`, idx === 0 ? 0.9 : 0.75, 'confirmed'));
      }
    }
  });
  return annotateHints(out);
}

/** تلميح للمراجع فقط: ملاحظة بلا وسم مبلغها يطابق سعر خانة. لا يغيّر الخانة. */
function annotateHints(recs) {
  const bySlot = new Map();
  for (const r of recs) if (r.value.slot !== 'note' && r.value.amount != null) bySlot.set(r.value.amount, r.value.slot);
  return recs.map((r) => {
    if (r.value.slot === 'note' && r.value.amount != null && bySlot.has(r.value.amount)) {
      return { ...r, value: { ...r.value, hint_matches_slot: bySlot.get(r.value.amount) } };
    }
    return r;
  });
}

const PLAIN_NUMBER = /^[\d,٬.\s]+(?:ريال|ر\.?س|sar)?$/i;
const toAmount = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= MIN_PRICE && v <= MAX_PRICE ? v : null;
  const t = toAsciiDigits(v).trim();
  if (!PLAIN_NUMBER.test(t)) return null;
  const n = parseFloat(t.replace(/[,٬\s]/g, '').replace(/(?:ريال|ر\.?س|sar)$/i, ''));
  return Number.isFinite(n) && n >= MIN_PRICE && n <= MAX_PRICE ? n : null;
};

/**
 * صف إكسل: أعمدة السعر بحسب نوع الإعلان.
 * @param {{home?:any, onsite?:any, single?:any}} cells
 * @param {{condition?:string}} ctx  مثال: اسم الحملة للسعر المفرد
 */
export function pricesFromExcelRow(cells, ctx = {}) {
  const defs = [['home', cells.home, 'home'], ['onsite', cells.onsite, 'onsite'], ['single', cells.single, null]];
  const out = []; const issues = [];
  for (const [col, raw, adType] of defs) {
    if (raw == null || String(raw).trim() === '') continue;
    const amount = toAmount(raw);
    if (amount == null) {
      // نص مركّب مثل «200 / 250 مع سناب»: لا نأخذ أول رقم بصمت، ونمرّره للمراجعة مع الأرقام المرشّحة
      const cands = [...toAsciiDigits(raw).matchAll(/\d{1,3}(?:,\d{3})+|\d+/g)].map((m) => parseInt(m[0].replace(/,/g, ''), 10)).filter((n) => n >= MIN_PRICE && n <= MAX_PRICE);
      issues.push({ column: col, raw: String(raw), issue: cands.length ? 'complex_text' : 'invalid_or_out_of_range', candidates: cands });
      continue;
    }
    const slot = adType ?? 'note';
    out.push({ amount, currency: 'SAR', ad_type: adType, slot, note_label: slot === 'note' ? (ctx.noteLabel ?? null) : null, price_kind: 'unspecified', subject: 'ad_fee', verification: 'inferred', condition_text: ctx.condition ?? null, source_column: col });
  }
  return { prices: out, issues };
}
