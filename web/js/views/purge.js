// حذف معلنين نهائيًا من قاعدة بيانات الموقع المساعد (للمالك فقط: سياسات RLS تمنع غيره).
// ما يُحذف تلقائيًا بالتتالي: الأسماء والحسابات والجوالات والأماكن والعروض والأسعار والترشيحات التي هو مرجعها وقرارات التكرار.
// ما يلزم حذفه/فكّه هنا لأن مفاتيحه الخارجية لا تتتالى: أدلته المستخرجة، ومحادثاته/صوره التي كانت له وحده، وترشيحات أشارت إليه،
// وسجل الدمج. معلن دُمج فيه معلنون آخرون (وليسوا ضمن الحذف) لا يُحذف: يُبلَّغ عنه، لأن حذفه يكسر سجل الدمج.
import { must } from './ingest.js';

const BATCH = 40;
const chunks = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

/** @returns {Promise<{deleted:number, blocked:string[]}>} blocked = معرفات لم تُحذف لأن غيرهم مدموج فيهم */
export async function purgeAdvertisers(sb, advIds, { onProgress } = {}) {
  const all = [...new Set(advIds)]; const inSet = new Set(all); const res = { deleted: 0, blocked: [] };
  for (const batch of chunks(all, BATCH)) {
    // 1) المدموجون فيه: من هم خارج الحذف يمنعونه، ومن هم ضمنه نفكّ ارتباطهم ليُحذف الجميع معًا
    const kids = must(await sb.from('advertisers').select('id,merged_into_id').in('merged_into_id', batch), 'merged children');
    const blocked = new Set(kids.filter((k) => !inSet.has(k.id)).map((k) => k.merged_into_id));
    const inner = kids.filter((k) => inSet.has(k.id)).map((k) => k.id);
    if (inner.length) must(await sb.from('advertisers').update({ merged_into_id: null }).in('id', inner), 'unlink merged');
    const ids = batch.filter((id) => !blocked.has(id)); res.blocked.push(...blocked);
    if (!ids.length) continue;

    // 2) محادثات/ملفات كانت له: الملف الذي كل محادثاته لمحذوفين يُحذف كاملًا (فيُحذف تجزئته وأدلته)، وغيره يُفكّ ارتباطه فقط
    const convs = must(await sb.from('source_conversations').select('id,file_id,owner_advertiser_id').in('owner_advertiser_id', ids), 'conversations');
    const fileIds = [...new Set(convs.map((c) => c.file_id))];
    if (fileIds.length) {
      const sib = must(await sb.from('source_conversations').select('id,file_id,owner_advertiser_id').in('file_id', fileIds), 'file conversations');
      const owned = fileIds.filter((f) => sib.filter((c) => c.file_id === f).every((c) => c.owner_advertiser_id && inSet.has(c.owner_advertiser_id)));
      if (owned.length) must(await sb.from('source_files').delete().in('id', owned), 'delete files');
      const rest = convs.filter((c) => !owned.includes(c.file_id)).map((c) => c.id);
      if (rest.length) must(await sb.from('source_conversations').update({ owner_advertiser_id: null }).in('id', rest), 'unlink conversations');
    }
    // 3) أدلته، وترشيحات أشارت إليه، وسجل الدمج، وبنود الطابور
    must(await sb.from('extraction_records').delete().in('advertiser_id', ids), 'delete records');
    must(await sb.from('advertiser_referrals').update({ referred_id: null }).in('referred_id', ids), 'unlink referrals');
    must(await sb.from('merge_log').delete().in('from_id', ids), 'delete merge log (from)');
    must(await sb.from('merge_log').delete().in('into_id', ids), 'delete merge log (into)');
    must(await sb.from('review_queue').delete().in('item_id', ids), 'delete queue items');
    // 4) المعلن نفسه (والباقي بالتتالي)
    must(await sb.from('advertisers').delete().in('id', ids), 'delete advertisers');
    res.deleted += ids.length; onProgress?.({ done: res.deleted, total: all.length });
  }
  return res;
}
