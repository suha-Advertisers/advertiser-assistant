// دمج المكرَّرين: الاختيار الافتراضي لمن يبقى، تتبّع سلاسل الدمج، واستدعاء دوال القاعدة (التنفيذ الفعلي داخل Postgres في معاملة واحدة).
import { must } from './ingest.js';

/** من يبقى: المعتمد أولًا، ثم الأكثر أدلة، ثم الأقدم. يعيد {keep, drop} من معلنَين {id,status,created_at} وعدّاد الأدلة. */
export function pickKeeper(a, b, evidence = new Map()) {
  const score = (x) => (x.status === 'approved' ? 100000 : 0) + (evidence.get(x.id) ?? 0);
  const sa = score(a), sb = score(b);
  const keepA = sa !== sb ? sa > sb : String(a.created_at ?? '') <= String(b.created_at ?? '');
  return keepA ? { keep: a, drop: b } : { keep: b, drop: a };
}

/** جذر المعلن بعد سلاسل الدمج (A مدموج في B، وB في C => C). mergedMap: id -> merged_into_id */
export function rootOf(id, mergedMap) {
  const seen = new Set();
  while (mergedMap.get(id) && !seen.has(id)) { seen.add(id); id = mergedMap.get(id); }
  return id;
}

const friendly = (e) => (e.code === '42501' ? 'الدمج للمراجع أو المالك فقط.' : e.code === '55000' ? 'أحد المعلنين مدموج أو محذوف مسبقًا. أعد تحميل الصفحة.' : e.message);

export async function mergePair(sb, keepId, dropId) {
  const { data, error } = await sb.rpc('merge_advertisers', { p_keep: keepId, p_drop: dropId });
  if (error) { const e = new Error(friendly(error)); e.code = error.code; throw e; }
  return data;
}
export async function unmergeLog(sb, logId) {
  const { data, error } = await sb.rpc('unmerge_advertisers', { p_log: logId });
  if (error) { const e = new Error(friendly(error)); e.code = error.code; throw e; }
  return data;
}

/**
 * يدمج عدة أزواج بالتتابع. لكل زوج: يُحلّ الطرفان إلى جذريهما الحاليين (لأن دمجًا سابقًا قد يغيّرهما)؛ إن تطابق الجذران يُتخطّى.
 * pairs: [{a_id,b_id,keep?}] حيث keep اختياري (معرّف من يبقى). يستمر عند الفشل ويجمع الأخطاء.
 */
export async function mergeMany(sb, pairs, { mergedMap, pick, onProgress }) {
  const done = [], skipped = [], failed = [];
  for (const [i, p] of pairs.entries()) {
    const ra = rootOf(p.a_id, mergedMap), rb = rootOf(p.b_id, mergedMap);
    if (ra === rb) { skipped.push(p); onProgress?.({ i: i + 1, total: pairs.length }); continue; }
    let { keep, drop } = pick(ra, rb, p.keep);
    try { const r = await mergePair(sb, keep, drop); mergedMap.set(drop, keep); done.push({ ...p, keep, drop, log_id: r?.log_id }); }
    catch (e) { failed.push({ ...p, error: e.message }); if (e.code === '42501') break; }
    onProgress?.({ i: i + 1, total: pairs.length });
  }
  return { done, skipped, failed };
}
