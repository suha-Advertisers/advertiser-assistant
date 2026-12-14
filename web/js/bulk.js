// اعتماد جماعي: يعتمد كل دليل لا يحتاج قرارًا بشريًا، ويترك الباقي معلّقًا مع سبب واضح (لا يخمّن منصة ولا يستبدل سعرًا).
import { approveRecord } from './promote.js';
import { must } from './ingest.js';

const PAGE = 1000;
const REASON = { need_platform: 'حساب بلا منصة معروفة', need_kind: 'مكان بلا نوع (سكن/تغطية)', price_slot: 'سعر ثانٍ لخانة معتمدة (استبدال يحتاج قرارك)', handle_taken: 'معرّف حساب عند معلن آخر (تكرار محتمل)', product_price: 'سعر منتج وليس أجر إعلان', no_advertiser: 'دليل بلا معلن', advertiser_rejected: 'معلن مرفوض (لا تُعتمد بياناته)' };
export const BULK_REASONS = REASON;

/** كل الأدلة المعلّقة المطابقة للتصفية (عبر كل الصفحات). filter: {field, minConf, advertiserId} */
export async function listPending(sb, { field, minConf, advertiserId } = {}) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    let q = sb.from('extraction_records').select('*').in('status', ['pending', 'conflict']).order('advertiser_id').order('confidence', { ascending: false }).order('id').range(from, from + PAGE - 1);
    if (field) q = q.eq('field', field); if (minConf) q = q.gte('confidence', minConf); if (advertiserId) q = q.eq('advertiser_id', advertiserId);
    const rows = must(await q, 'load pending'); out.push(...rows); if (rows.length < PAGE) return out;
  }
}

/**
 * يعتمد بالتتابع (الترتيب يهمّ: أول سعر منزلي لمعلن يُعتمد والثاني يُترك لقرارك).
 * markAdvertisers: يضع المعلن «معتمد» إذا لم يبق له دليل معلّق (ولم يكن مرفوضًا).
 */
export async function approveAll(sb, filter, { markAdvertisers = true, defaults = {}, onProgress, shouldStop } = {}) {
  const rows = await listPending(sb, filter);
  const ids = [...new Set(rows.map((r) => r.advertiser_id).filter(Boolean))]; const rejected = new Set();
  for (let i = 0; i < ids.length; i += 100) must(await sb.from('advertisers').select('id,status').in('id', ids.slice(i, i + 100)), 'advertisers').forEach((a) => a.status === 'rejected' && rejected.add(a.id));
  const res = { total: rows.length, approved: 0, left: {}, failed: [], stopped: false, advertisersApproved: 0, touched: new Set() };
  for (const [i, rec] of rows.entries()) {
    if (shouldStop?.()) { res.stopped = true; break; }
    if (rejected.has(rec.advertiser_id)) { res.left.advertiser_rejected = (res.left.advertiser_rejected ?? 0) + 1; onProgress?.({ i: i + 1, total: rows.length }); continue; }
    try {
      const val = rec.value_json ?? {}; const ov = {};
      if (['account', 'followers'].includes(rec.field) && !val.platform && defaults.platform) ov.platform = defaults.platform;   // اختيار صريح من المراجع في حوار الاعتماد
      if (rec.field === 'location' && !val.kind && defaults.kind) ov.kind = defaults.kind;
      const r = await approveRecord(sb, rec, { overrides: ov });
      if (r.ok) { res.approved++; if (rec.advertiser_id) res.touched.add(rec.advertiser_id); }
      else { const why = r.need === 'platform' ? 'need_platform' : r.need === 'kind' ? 'need_kind' : r.conflict ?? r.blocked; res.left[why] = (res.left[why] ?? 0) + 1; }
    } catch (e) {
      res.failed.push({ id: rec.id, error: e.message });
      if (e.code === '42501') { res.stopped = true; res.permission = true; break; }       // لا صلاحية: لا فائدة من المتابعة
    }
    onProgress?.({ i: i + 1, total: rows.length });
  }
  if (markAdvertisers && !res.permission) {
    for (const id of res.touched) {
      const left = await sb.from('extraction_records').select('id', { count: 'exact', head: true }).eq('advertiser_id', id).in('status', ['pending', 'conflict']);
      if (left.error || left.count) continue;
      const adv = must(await sb.from('advertisers').select('status').eq('id', id).maybeSingle(), 'advertiser');
      if (!adv || ['approved', 'rejected'].includes(adv.status)) continue;
      const u = await sb.from('advertisers').update({ status: 'approved' }).eq('id', id);
      if (!u.error) res.advertisersApproved++;
    }
  }
  res.touched = res.touched.size;
  return res;
}
