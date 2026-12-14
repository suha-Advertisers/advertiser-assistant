import { h, clear, toast, ask } from '../ui.js';
import { approveAll, BULK_REASONS } from '../bulk.js';
import { must } from '../ingest.js';
import { FIELD, PLATFORM, LOC_KIND } from '../labels.js';
import { recordRow } from './records.js';

const PAGE = 25;
export async function reviewView(ctx) {
  const { sb } = ctx; const st = { field: '', minConf: 0, page: 0 };
  const box = h('div', {}); const list = h('div', {}); const bulkBox = h('div', {}); const bulkBtn = h('button', { class: 'pri', disabled: !ctx.canReview, title: ctx.canReview ? null : 'للمراجع أو المالك فقط', onclick: () => bulkApprove() }, 'اعتماد الكل');
  const filters = h('div', { class: 'row card' },
    h('label', { for: 'ff' }, 'النوع'), h('select', { id: 'ff', onchange: (e) => { st.field = e.target.value; st.page = 0; load(); } }, h('option', { value: '' }, 'الكل'), Object.entries(FIELD).map(([k, v]) => h('option', { value: k }, v))),
    h('label', { for: 'fc' }, 'الثقة من'), h('select', { id: 'fc', onchange: (e) => { st.minConf = +e.target.value; st.page = 0; load(); } }, [[0, 'الكل'], [0.5, '50%'], [0.7, '70%'], [0.8, '80%']].map(([v, t]) => h('option', { value: v }, t))), bulkBtn);
  async function bulkApprove() {
    const N = st.total ?? 0;
    const ans = await ask({ title: `اعتماد ${N} دليلًا`, body: h('div', {}, h('p', {}, 'يُعتمد كل ما ينطبق عليه التصفية الحالية (النوع والثقة) في كل الصفحات، عدا ما يحتاج قرارك: حساب بلا منصة، مكان بلا نوع، سعر ثانٍ لخانة معتمدة، سعر منتج، معرّف عند معلن آخر. هذه تبقى معلّقة مع بيان سببها.'), h('p', { class: 'mut small' }, 'الأدلة من الصور أقل دقة: ارفع «الثقة من» إن أردت استثناءها. الاعتماد لا يُلغى بزر واحد، فراجع التصفية قبل المتابعة.')),
      fields: [
        { name: 'platform', label: 'الحسابات والمتابعون بلا منصة محددة: اعتبرها', options: [['', 'اتركها معلّقة (لا أخمّن)'], ...Object.entries(PLATFORM)] },
        { name: 'kind', label: 'الأماكن بلا نوع: اعتبرها', options: [['', 'اتركها معلّقة (لا أخمّن)'], ...Object.entries(LOC_KIND)] },
        { name: 'mark', label: 'عند اكتمال أدلة المعلن', options: [['yes', 'ضعه «معتمدًا» تلقائيًا'], ['no', 'لا تغيّر حالته']] }], ok: 'اعتماد الكل' });
    if (!ans) return;
    let stop = false; const bar = h('progress', { max: Math.max(1, N), value: 0 }); const info = h('div', { class: 'small mut' }, 'جارٍ الاعتماد…');
    const stopBtn = h('button', { onclick: () => { stop = true; stopBtn.disabled = true; info.textContent = 'سيتوقف بعد الدليل الحالي…'; } }, 'إيقاف');
    clear(bulkBox).append(h('div', { class: 'card' }, bar, info, stopBtn)); bulkBtn.disabled = true;
    const r = await approveAll(sb, { field: st.field, minConf: st.minConf }, { markAdvertisers: ans.mark === 'yes', defaults: { platform: ans.platform || null, kind: ans.kind || null }, shouldStop: () => stop, onProgress: (p) => { bar.max = p.total; bar.value = p.i; info.textContent = `${p.i} من ${p.total}`; } });
    const left = Object.entries(r.left);
    clear(bulkBox).append(h('div', { class: r.failed.length || r.permission ? 'msg bad' : 'msg ok', role: 'status' }, `اعتُمد ${r.approved} من ${r.total}${r.advertisersApproved ? ` — وصار ${r.advertisersApproved} معلنًا «معتمدًا»` : ''}${r.stopped ? ' (توقف قبل الانتهاء)' : ''}.`,
      r.permission ? ' لا تملك صلاحية الاعتماد.' : '', r.failed.length ? ` فشل ${r.failed.length}: ${r.failed[0].error}` : ''),
      left.length ? h('div', { class: 'msg warn' }, h('b', {}, 'بقي معلّقًا لأنه يحتاج قرارك: '), left.map(([k, n]) => `${BULK_REASONS[k] ?? k} (${n})`).join('، ')) : null);
    await load();
  }
  async function load() {
    clear(list).append(h('p', { class: 'boot' }, 'جارٍ التحميل…'));
    let q = sb.from('extraction_records').select('*', { count: 'exact' }).in('status', ['pending', 'conflict']).order('advertiser_id').order('confidence', { ascending: false }).order('id').range(st.page * PAGE, st.page * PAGE + PAGE - 1);
    if (st.field) q = q.eq('field', st.field); if (st.minConf) q = q.gte('confidence', st.minConf);
    const res = await q; const rows = must(res, 'load records'); const total = res.count ?? rows.length; st.total = total; bulkBtn.textContent = `اعتماد الكل (${total})`; bulkBtn.disabled = !ctx.canReview || !total;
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
  box.append(h('h1', {}, 'المراجعة'), h('p', { class: 'mut' }, 'كل ما استخرجه النظام يبقى «بانتظار المراجعة» حتى تعتمده أو ترفضه. الاقتباس هو دليل القرار.'), issues, filters, bulkBox, list);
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
