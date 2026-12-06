import { h, clear, toast } from '../ui.js';
import { must } from '../ingest.js';
import { FIELD } from '../labels.js';
import { recordRow } from './records.js';

const PAGE = 25;
export async function reviewView(ctx) {
  const { sb } = ctx; const st = { field: '', minConf: 0, page: 0 };
  const box = h('div', {}); const list = h('div', {});
  const filters = h('div', { class: 'row card' },
    h('label', { for: 'ff' }, 'النوع'), h('select', { id: 'ff', onchange: (e) => { st.field = e.target.value; st.page = 0; load(); } }, h('option', { value: '' }, 'الكل'), Object.entries(FIELD).map(([k, v]) => h('option', { value: k }, v))),
    h('label', { for: 'fc' }, 'الثقة من'), h('select', { id: 'fc', onchange: (e) => { st.minConf = +e.target.value; st.page = 0; load(); } }, [[0, 'الكل'], [0.5, '50%'], [0.7, '70%'], [0.8, '80%']].map(([v, t]) => h('option', { value: v }, t))));
  async function load() {
    clear(list).append(h('p', { class: 'boot' }, 'جارٍ التحميل…'));
    let q = sb.from('extraction_records').select('*', { count: 'exact' }).in('status', ['pending', 'conflict']).order('advertiser_id').order('confidence', { ascending: false }).order('id').range(st.page * PAGE, st.page * PAGE + PAGE - 1);
    if (st.field) q = q.eq('field', st.field); if (st.minConf) q = q.gte('confidence', st.minConf);
    const res = await q; const rows = must(res, 'load records'); const total = res.count ?? rows.length;
    const ids = [...new Set(rows.map((r) => r.advertiser_id).filter(Boolean))];
    const names = new Map(ids.length ? must(await sb.from('advertisers').select('id,display_name').in('id', ids), 'names').map((a) => [a.id, a.display_name]) : []);
    clear(list);
    if (!rows.length) return list.append(h('p', { class: 'empty' }, st.page ? 'لا مزيد من الأدلة.' : 'لا أدلة بانتظار المراجعة 🎉'));
    list.append(h('div', { class: 'card table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['المعلن', 'النوع', 'القيمة المستخرجة', 'الدليل (اقتباس)', 'الثقة', 'القرار'].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.map((r) => recordRow(ctx, r, { advName: names.get(r.advertiser_id), onChange: load }))))),
      h('div', { class: 'row' }, h('button', { disabled: st.page === 0, onclick: () => { st.page--; load(); } }, 'السابق'),
        h('span', { class: 'mut' }, `${st.page * PAGE + 1}–${st.page * PAGE + rows.length} من ${total}`),
        h('button', { disabled: (st.page + 1) * PAGE >= total, onclick: () => { st.page++; load(); } }, 'التالي')));
  }
  const issues = await loadIssues(ctx);
  box.append(h('h1', {}, 'المراجعة'), h('p', { class: 'mut' }, 'كل ما استخرجه النظام يبقى «بانتظار المراجعة» حتى تعتمده أو ترفضه. الاقتباس هو دليل القرار.'), issues, filters, list);
  await load(); return box;
}

async function loadIssues(ctx) {
  const { sb } = ctx;
  const rows = must(await sb.from('review_queue').select('*').eq('status', 'open').order('created_at').limit(200), 'queue');
  if (!rows.length) return h('span', {});
  const names = new Map(must(await sb.from('advertisers').select('id,display_name').in('id', [...new Set(rows.map((r) => r.item_id))]), 'names').map((a) => [a.id, a.display_name]));
  const wrap = h('div', { class: 'card' }, h('h2', {}, `ملاحظات من ملفات الإكسل (${rows.length})`), h('p', { class: 'mut small' }, 'خلايا لم يستطع النظام تحويلها بأمان (مثل سعر مركّب أو رابط مختصر). عالجها يدويًا ثم علّمها.'));
  const done = async (r, status, tr) => { const { data: { user } } = await sb.auth.getUser(); must(await sb.from('review_queue').update({ status, resolved_by: user.id, resolved_at: new Date().toISOString() }).eq('id', r.id), 'resolve'); tr.remove(); toast(status === 'resolved' ? 'تمت المعالجة' : 'أُجّلت'); };
  wrap.append(h('div', { class: 'table-wrap' }, h('table', {}, h('tbody', {}, rows.map((r) => { const tr = h('tr', {}, h('td', {}, h('a', { href: `#/advertiser/${r.item_id}` }, names.get(r.item_id) ?? '—')), h('td', {}, r.reason),
    h('td', {}, h('div', { class: 'row' }, h('button', { class: 'ok', disabled: !ctx.canReview, onclick: () => done(r, 'resolved', tr).catch((e) => toast(e.message)) }, 'تمت المعالجة'), h('button', { disabled: !ctx.canReview, onclick: () => done(r, 'deferred', tr).catch((e) => toast(e.message)) }, 'تأجيل')))); return tr; })))));
  return wrap;
}
