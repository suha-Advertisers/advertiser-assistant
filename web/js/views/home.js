import { h, fmtDate } from '../ui.js';
import { must } from '../ingest.js';
import { duplicateCounts } from '../data.js';
const count = async (sb, table, f) => { let q = sb.from(table).select('id', { count: 'exact', head: true }); if (f) q = f(q); const r = await q; if (r.error) throw r.error; return r.count ?? 0; };
export async function homeView({ sb }) {
  const [advs, pending, queue, dups, files] = await Promise.all([
    count(sb, 'advertisers', (q) => q.is('deleted_at', null).is('merged_into_id', null)),
    count(sb, 'extraction_records', (q) => q.eq('status', 'pending')),
    count(sb, 'review_queue', (q) => q.eq('status', 'open')),
    duplicateCounts(sb),
    sb.from('source_files').select('id,name,state,created_at').order('created_at', { ascending: false }).limit(5).then((r) => must(r, 'files')),
  ]);
  const stat = (href, n, t) => h('a', { class: 'stat', href }, h('b', {}, n), h('span', {}, t));
  const STATE = { done: 'اكتمل', failed: 'فشل (يمكن الاستكمال)', paused: 'متوقف مؤقتًا', processing: 'قيد المعالجة', queued: 'في الانتظار', uploaded: 'مرفوع', rejected: 'مرفوض' };
  return h('div', {}, h('h1', {}, 'الرئيسية'),
    h('div', { class: 'grid' }, stat('#/advertisers', advs, 'معلنون'), stat('#/review', pending, 'أدلة بانتظار المراجعة'), stat('#/review', queue, 'ملاحظات إكسل مفتوحة'), stat('#/duplicates', dups.pending, 'تكرارات بانتظار القرار'), stat('#/duplicates', dups.ready, 'أزواج معلّقة للدمج')),
    h('h2', {}, 'آخر الملفات'),
    files.length ? h('div', { class: 'card table-wrap' }, h('table', {}, h('tbody', {}, files.map((f) => h('tr', {}, h('td', {}, f.name), h('td', {}, STATE[f.state] ?? f.state), h('td', { class: 'mut' }, fmtDate(f.created_at))))))) : h('p', { class: 'empty' }, 'لم يُستورد شيء بعد. ابدأ من «الاستيراد».'));
}
