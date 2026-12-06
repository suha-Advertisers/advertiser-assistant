import { h, toast } from '../ui.js';
import { must } from '../ingest.js';
import { refreshDuplicates } from '../data.js';
const CLS = { confirmed: 'مؤكد', probable: 'محتمل' };
export async function duplicatesView(ctx) {
  const { sb } = ctx;
  const rows = must(await sb.from('duplicate_candidates').select('*').eq('decision', 'pending').order('class').limit(300), 'dups');
  const ids = [...new Set(rows.flatMap((r) => [r.a_id, r.b_id]))];
  const names = new Map(ids.length ? must(await sb.from('advertisers').select('id,display_name').in('id', ids), 'names').map((a) => [a.id, a.display_name]) : []);
  const decide = async (r, decision, tr) => { const x = await sb.from('duplicate_candidates').update({ decision }).eq('id', r.id); if (x.error) return toast(x.error.code === '42501' ? 'القرار للمراجع أو المالك فقط.' : x.error.message, 5000); tr.remove(); toast('حُفظ القرار'); };
  const ev = (e) => [e.shared_handles?.length ? `حسابات مشتركة: ${e.shared_handles.join('، ')}` : '', e.shared_phones?.length ? 'جوال مشترك (قد يكون لوكالة)' : '', e.name_relation ? `الاسم: ${{ exact: 'مطابق', close: 'متقارب', partial: 'جزئي' }[e.name_relation] ?? e.name_relation}` : '', e.conflicting_platforms?.length ? `حسابات مختلفة في: ${e.conflicting_platforms.join('، ')}` : ''].filter(Boolean).join(' · ');
  return h('div', {}, h('h1', {}, 'التكرارات المحتملة'),
    h('div', { class: 'msg warn' }, 'النظام يقترح فقط ولا يدمج أبدًا. «تعليم للدمج» يحفظ قرارك فقط؛ تنفيذ الدمج الفعلي (نقل الأدلة والأسعار) غير مبني بعد.'),
    h('div', { class: 'row' }, h('button', { onclick: async (e) => { e.target.disabled = true; try { const r = await refreshDuplicates(sb); toast(`فُحص ${r.advertisers} معلنًا`); location.reload(); } catch (err) { toast(err.message); e.target.disabled = false; } } }, 'إعادة الفحص')),
    rows.length ? h('div', { class: 'card table-wrap' }, h('table', {}, h('tbody', {}, rows.map((r) => { const tr = h('tr', {},
      h('td', {}, h('a', { href: `#/advertiser/${r.a_id}` }, names.get(r.a_id)), ' ⟷ ', h('a', { href: `#/advertiser/${r.b_id}` }, names.get(r.b_id))), h('td', {}, h('span', { class: `tag ${r.class === 'confirmed' ? 'bad' : 'warn'}` }, CLS[r.class])), h('td', { class: 'small' }, ev(r.evidence_json ?? {})),
      h('td', {}, h('div', { class: 'row' }, h('button', { disabled: !ctx.canReview, onclick: () => decide(r, 'keep_separate', tr) }, 'إبقاؤهما منفصلين'), h('button', { disabled: !ctx.canReview, onclick: () => decide(r, 'merge', tr) }, 'تعليم للدمج')))); return tr; })))) : h('p', { class: 'empty' }, 'لا تكرارات بانتظار القرار.'));
}
