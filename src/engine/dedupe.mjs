// اكتشاف التكرار: يقترح فقط، ولا يدمج أبدًا. الدمج قرار المراجع.
import { normalizeArabic } from './normalize.mjs';

export function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** exact | contains (الأقصر ≥ كلمتين وكلها داخل الأطول) | similar (تشابه ≥ 0.88 وطول ≥ 5) | null */
export function nameRelation(a, b) {
  const x = normalizeArabic(a), y = normalizeArabic(b);
  if (!x || !y) return null;
  if (x === y) return 'exact';
  const tx = x.split(' '), ty = y.split(' ');
  const [short, long] = tx.length <= ty.length ? [tx, ty] : [ty, tx];
  if (short.length >= 2 && short.every((t) => long.includes(t))) return 'contains';
  const len = Math.max(x.length, y.length);
  if (Math.min(x.length, y.length) >= 5 && 1 - levenshtein(x, y) / len >= 0.88) return 'similar';
  return null;
}
const RANK = { exact: 3, contains: 2, similar: 1 };

/**
 * @param {{id:string,names:string[],platforms?:{platform:string,handle:string}[],phones?:string[]}[]} advs
 * يعيد مرشّحات مرتّبة a_id < b_id مع الدليل. confirmed = حساب مشترك + اسم متوافق (أو حسابان مشتركان).
 */
export function findDuplicateCandidates(advs) {
  const out = [];
  for (let i = 0; i < advs.length; i++) {
    for (let j = i + 1; j < advs.length; j++) {
      const A = advs[i], B = advs[j];
      const ha = new Map((A.platforms ?? []).filter((p) => p.handle).map((p) => [`${p.platform}:${p.handle.toLowerCase()}`, p]));
      const shared = (B.platforms ?? []).filter((p) => p.handle && ha.has(`${p.platform}:${p.handle.toLowerCase()}`)).map((p) => `${p.platform}:${p.handle.toLowerCase()}`);
      const pa = new Set(A.phones ?? []);
      const sharedPhones = (B.phones ?? []).filter((p) => pa.has(p));
      let best = null;
      for (const x of A.names ?? []) for (const y of B.names ?? []) {
        const r = nameRelation(x, y);
        if (r && (!best || RANK[r] > RANK[best])) best = r;
      }
      const platformsA = new Map((A.platforms ?? []).filter((p) => p.handle).map((p) => [p.platform, p.handle.toLowerCase()]));
      const conflicting = (B.platforms ?? []).filter((p) => p.handle && platformsA.has(p.platform) && platformsA.get(p.platform) !== p.handle.toLowerCase()).map((p) => p.platform);

      let cls = null;
      if (shared.length && best) cls = 'confirmed';
      else if (new Set(shared).size >= 2) cls = 'confirmed';
      else if (shared.length) cls = 'probable';                    // حساب مشترك لكن الاسمان غير متوافقين
      else if (sharedPhones.length && best) cls = 'probable';      // الجوال قد يكون لوكالة: لا يكفي وحده
      else if (best === 'exact') cls = 'probable';                 // اسم مطابق فقط
      if (!cls) continue;
      const [a, b] = A.id < B.id ? [A, B] : [B, A];
      out.push({ a_id: a.id, b_id: b.id, class: cls, evidence: { shared_handles: shared, shared_phones: sharedPhones, name_relation: best, conflicting_platforms: conflicting } });
    }
  }
  return out;
}
