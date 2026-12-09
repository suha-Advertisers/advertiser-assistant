// قراءة بيانات مجمّعة (مع ترقيم الصفحات: حدّ PostgREST الافتراضي 1000 صف) + التكرارات + بيانات التصدير.
import { findDuplicateCandidates } from '../../src/engine/dedupe.mjs';
import { completeness } from '../../src/engine/initial.mjs';
import { must } from './ingest.js';

const PAGE = 1000;
export async function fetchAll(sb, table, { select = '*', order = 'id', where } = {}) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    let q = sb.from(table).select(select).order(order).range(from, from + PAGE - 1);
    if (where) q = where(q);
    const rows = must(await q, `load ${table}`);
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

const live = (a) => !a.deleted_at && !a.merged_into_id;
const group = (rows, key) => { const m = new Map(); for (const r of rows) (m.get(r[key]) ?? m.set(r[key], []).get(r[key])).push(r); return m; };

/** يقترح تكرارات فقط (لا يدمج). القرارات السابقة محفوظة: ignoreDuplicates. */
export async function refreshDuplicates(sb) {
  const [advs, names, claims] = await Promise.all([
    fetchAll(sb, 'advertisers', { select: 'id,display_name,deleted_at,merged_into_id' }),
    fetchAll(sb, 'advertiser_names', { select: 'id,advertiser_id,value' }),
    fetchAll(sb, 'extraction_records', { select: 'id,advertiser_id,field,value_json,status', where: (q) => q.in('field', ['account', 'contact']).neq('status', 'rejected') }),
  ]);
  const byNames = group(names, 'advertiser_id'), byClaims = group(claims, 'advertiser_id');
  const input = advs.filter(live).map((a) => {
    const c = byClaims.get(a.id) ?? [];
    return {
      id: a.id, names: [...new Set([a.display_name, ...(byNames.get(a.id) ?? []).map((n) => n.value)])],
      platforms: c.filter((x) => x.field === 'account' && x.value_json.handle && x.value_json.platform && x.value_json.ownership !== 'theirs').map((x) => ({ platform: x.value_json.platform, handle: x.value_json.handle })),
      phones: c.filter((x) => x.field === 'contact').map((x) => x.value_json.value_norm),
    };
  });
  const found = findDuplicateCandidates(input);
  for (let i = 0; i < found.length; i += 100) {
    must(await sb.from('duplicate_candidates').upsert(found.slice(i, i + 100).map((d) => ({ a_id: d.a_id, b_id: d.b_id, class: d.class, evidence_json: d.evidence })), { onConflict: 'a_id,b_id', ignoreDuplicates: true }), 'save duplicates');
  }
  return { advertisers: input.length, candidates: found.length };
}

/** كل ما يحتاجه buildExportSheets، مع «ما ينقص» محسوبًا من البيانات المعتمدة الفعلية */
export async function loadExportData(sb) {
  const [advertisers, names, platforms, contacts, locations, prices, offers, referrals, claims, duplicates] = await Promise.all(
    ['advertisers', 'advertiser_names', 'advertiser_platforms', 'advertiser_contacts', 'advertiser_locations', 'advertiser_prices', 'advertiser_offers', 'advertiser_referrals', 'extraction_records', 'duplicate_candidates'].map((t) => fetchAll(sb, t)));
  const byNames = group(names, 'advertiser_id');
  const advs = advertisers.map((a) => ({ ...a, names: byNames.get(a.id) ?? [] }));
  const P = group(platforms.filter((p) => !p.deleted_at), 'advertiser_id'), C = group(contacts, 'advertiser_id'), L = group(locations, 'advertiser_id'), PR = group(prices.filter((p) => p.verification === 'approved'), 'advertiser_id');
  const missing = {};
  for (const a of advs) {
    const fake = [
      ...(C.get(a.id)?.length ? [{ field: 'contact' }] : []), ...(P.get(a.id)?.length ? [{ field: 'platform' }] : []),
      ...(PR.get(a.id) ?? []).map((p) => ({ field: 'price', value: { slot: p.slot } })), ...(L.get(a.id) ?? []).map((l) => ({ field: 'location', value: { kind: l.kind } })),
    ].map((r) => ({ value: {}, ...r }));
    missing[a.id] = completeness(fake).missing;
  }
  return { advertisers: advs, platforms, contacts, locations, prices, offers, referrals, claims, duplicates, missing };
}

/** عدّادات التكرارات للصفحة الرئيسية: بانتظار القرار، ومعلّقة للدمج (قُرّر دمجها ولم تُدمج)، وكلاهما بين معلنين غير مدموجين */
export async function duplicateCounts(sb) {
  const [cands, advs] = await Promise.all([fetchAll(sb, 'duplicate_candidates', { select: 'id,a_id,b_id,decision' }), fetchAll(sb, 'advertisers', { select: 'id,merged_into_id,deleted_at' })]);
  const dead = new Set(advs.filter((a) => a.merged_into_id || a.deleted_at).map((a) => a.id));
  const alive = cands.filter((c) => !dead.has(c.a_id) && !dead.has(c.b_id));
  return { pending: alive.filter((c) => c.decision === 'pending').length, ready: alive.filter((c) => c.decision === 'merge').length };
}
