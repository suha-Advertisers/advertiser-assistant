// كشف البيانات الحساسة (آيبان، رقم حساب، رموز شراكة، هويات). لا تُخزَّن ولا تُصدَّر.
import { toAsciiDigits } from './normalize.mjs';

const RULES = [
  { kind: 'bank_block', re: /البيانات\s*البنكي[هة][\s\S]*$/g }, // من العنوان حتى نهاية الرسالة (يشمل اسم صاحب الحساب والبنك)
  { kind: 'iban', re: /(?<![A-Za-z0-9])[A-Za-z]{2}\d{2}[A-Za-z0-9]{11,30}(?![A-Za-z0-9])/g },
  { kind: 'account_number', re: /(?:رقم\s*الحساب|حساب\s*رقم|account\s*(?:no\.?|number))\s*[:：]*\s*(\d[\d\s-]{6,24}\d)/gi, group: 1 },
  { kind: 'id_number', re: /(?:الهويه|الهوية|السجل\s*التجاري|الرقم\s*الضريبي|رقم\s*الاقامه|رقم\s*الإقامة)\s*[:：]*\s*(\d{9,15})/g, group: 1 },
  { kind: 'partner_code', re: /adcode_[A-Za-z0-9\-]{8,}/g },
  { kind: 'token', re: /(?<![A-Za-z0-9+/=_#-])(?=[A-Za-z0-9+/=_#-]*[A-Za-z])(?=[A-Za-z0-9+/=_#-]*\d)[A-Za-z0-9+/=_#-]{32,}(?![A-Za-z0-9+/=_#-])/g },
];

/** يعيد المقاطع الحساسة [{kind,start,end}] بعد دمج المتداخل */
export function detectSensitive(text) {
  const src = toAsciiDigits(text);
  const found = [];
  for (const r of RULES) {
    for (const m of src.matchAll(r.re)) {
      let start = m.index, end = m.index + m[0].length;
      if (r.group) {
        const g = m[r.group];
        start = m.index + m[0].indexOf(g);
        end = start + g.length;
      }
      found.push({ kind: r.kind, start, end });
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [];
  for (const f of found) {
    const last = merged[merged.length - 1];
    if (last && f.start < last.end) { last.end = Math.max(last.end, f.end); if (!last.kinds.includes(f.kind)) last.kinds.push(f.kind); continue; }
    merged.push({ ...f, kinds: [f.kind] });
  }
  return merged;
}

/** يستبدل المقاطع الحساسة بعلامة محجوبة، ويعيد النص والمقاطع المكتشفة */
export function redactSensitive(text) {
  const src = toAsciiDigits(text);
  const spans = detectSensitive(src);
  let out = '', pos = 0;
  for (const s of spans) { out += src.slice(pos, s.start) + `[محجوب:${s.kind}]`; pos = s.end; }
  out += src.slice(pos);
  return { text: out, findings: [...new Set(spans.flatMap((x) => x.kinds))] };
}
