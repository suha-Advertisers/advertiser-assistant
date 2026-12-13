import { h, clear, toast, fmtNum, fmtDate } from '../ui.js';
import { must } from '../ingest.js';
import { fetchAll } from '../data.js';
import { STATUS, STATUS_CLASS, SLOT, NOTE, pl, LOC_KIND, COMP, MISSING, FIELD } from '../labels.js';
import { recordRow } from './records.js';
import { approveAll, BULK_REASONS } from '../bulk.js';
import { completeness } from '../../../src/engine/initial.mjs';
import { REGIONS } from '../../../src/engine/regions.mjs';
import { OTHER_CITY } from '../areas.js';

export async function advertisersView(ctx) {
  const [rows, locs] = await Promise.all([
    fetchAll(ctx.sb, 'advertisers', { select: 'id,display_name,status,deleted_at,merged_into_id', order: 'display_name' }),
    fetchAll(ctx.sb, 'advertiser_locations', { select: 'id,advertiser_id,kind,region_slug,city' }),
  ]);
  const all = rows.filter((a) => !a.deleted_at && !a.merged_into_id);
  // التصنيف من الأماكن المعتمدة فقط: السكن أولًا ثم التغطية ثم «يقبل العمل في»
  const ORDER = { residence: 0, coverage: 1, accepts_work: 2 };
  const byAdv = new Map();
  for (const l of locs) (byAdv.get(l.advertiser_id) ?? byAdv.set(l.advertiser_id, []).get(l.advertiser_id)).push(l);
  const place = (id) => [...(byAdv.get(id) ?? [])].sort((x, y) => (ORDER[x.kind] ?? 9) - (ORDER[y.kind] ?? 9))[0] ?? null;
  const regionOf = (id) => { const p = place(id); return p?.region_slug ?? (p ? 'other' : 'none'); };
  const cityOf = (id) => place(id)?.city ?? '';
  const counts = {}; for (const a of all) { const r = regionOf(a.id); counts[r] = (counts[r] ?? 0) + 1; }
  const st = { q: '', status: '', region: '', city: '' }; const tbody = h('tbody', {}); const total = h('span', { class: 'mut small' });
  const regionName = (r) => (r === 'none' ? 'غير مصنّف' : r === 'other' ? 'منطقة غير محددة' : REGIONS[r] ?? r);
  const cities = [...new Set(all.map((a) => cityOf(a.id)).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'ar'));
  const draw = () => { clear(tbody); const q = st.q.trim();
    const list = all.filter((a) => (!q || a.display_name.includes(q)) && (!st.status || a.status === st.status) && (!st.region || regionOf(a.id) === st.region) && (!st.city || cityOf(a.id) === st.city));
    total.textContent = `${list.length} من ${all.length}`;
    if (!list.length) tbody.append(h('tr', {}, h('td', { colspan: 4, class: 'empty' }, 'لا نتائج.')));
    list.slice(0, 300).forEach((a) => tbody.append(h('tr', {},
      h('td', {}, h('a', { href: `#/advertiser/${a.id}` }, a.display_name)), h('td', {}, h('span', { class: `tag ${STATUS_CLASS[a.status] ?? ''}` }, STATUS[a.status])),
      h('td', {}, regionOf(a.id) === 'none' ? h('span', { class: 'mut' }, 'غير مصنّف') : regionName(regionOf(a.id))), h('td', {}, cityOf(a.id) || (['none', 'other'].includes(regionOf(a.id)) ? '—' : OTHER_CITY))))); };
  const chip = (r) => h('button', { class: 'tag', type: 'button', 'aria-pressed': 'false', onclick: (e) => { st.region = st.region === r ? '' : r; regionSel.value = st.region; draw(); } }, `${regionName(r)} (${counts[r]})`);
  const regionSel = h('select', { id: 'rg', onchange: (e) => { st.region = e.target.value; draw(); } }, h('option', { value: '' }, 'كل المناطق'),
    [...Object.keys(REGIONS), 'other', 'none'].filter((r) => counts[r]).map((r) => h('option', { value: r }, `${regionName(r)} (${counts[r]})`)));
  const box = h('div', {}, h('h1', {}, `المعلنون (${all.length})`),
    h('p', { class: 'mut small' }, 'التصنيف حسب المنطقة والمدينة يعتمد على الأماكن المعتمدة في المراجعة فقط؛ من لم يُعتمد له مكان يظهر «غير مصنّف».'),
    h('div', { class: 'row', style: 'margin-block-end:.5rem' }, Object.keys(counts).sort((x, y) => counts[y] - counts[x]).map(chip)),
    h('div', { class: 'row card' }, h('label', { for: 'q' }, 'بحث بالاسم'), h('input', { id: 'q', type: 'search', oninput: (e) => { st.q = e.target.value; draw(); } }),
      h('label', { for: 'rg' }, 'المنطقة'), regionSel,
      h('label', { for: 'ct' }, 'المدينة'), h('select', { id: 'ct', onchange: (e) => { st.city = e.target.value; draw(); } }, h('option', { value: '' }, 'كل المدن'), cities.map((c) => h('option', { value: c }, c))),
      h('label', { for: 's' }, 'الحالة'), h('select', { id: 's', onchange: (e) => { st.status = e.target.value; draw(); } }, h('option', { value: '' }, 'الكل'), Object.entries(STATUS).map(([k, v]) => h('option', { value: k }, v))), total),
    h('div', { class: 'card table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['المعلن', 'الحالة', 'المنطقة', 'المدينة'].map((t) => h('th', {}, t)))), tbody)));
  draw(); return box;
}

const sec = (title, kids) => h('div', { class: 'card' }, h('h2', { style: 'margin-block-start:0' }, title), kids);
const none = (t = 'لا شيء معتمد بعد') => h('p', { class: 'mut' }, t);

export async function advertiserView(ctx, [id]) {
  const { sb } = ctx;
  const a = must(await sb.from('advertisers').select('*').eq('id', id).maybeSingle(), 'advertiser');
  if (!a) return h('p', { class: 'empty' }, 'المعلن غير موجود.');
  const q = (t, f) => { let r = sb.from(t).select('*').eq('advertiser_id', id); if (f) r = f(r); return r.then((x) => must(x, t)); };
  const [names, plats, contacts, locs, prices, offers, refs, pend] = await Promise.all([
    q('advertiser_names'), q('advertiser_platforms', (r) => r.is('deleted_at', null)), q('advertiser_contacts'), q('advertiser_locations'),
    q('advertiser_prices', (r) => r.neq('verification', 'rejected')), q('advertiser_offers'), sb.from('advertiser_referrals').select('*').eq('referrer_id', id).then((x) => must(x, 'refs')),
    q('extraction_records', (r) => r.in('status', ['pending', 'conflict']).order('confidence', { ascending: false })),
  ]);
  const approvedPrices = prices.filter((p) => p.verification === 'approved');
  const slot = (s) => approvedPrices.find((p) => p.slot === s);
  const comp = completeness([...(contacts.length ? [{ field: 'contact', value: {} }] : []), ...(plats.length ? [{ field: 'platform', value: {} }] : []), ...approvedPrices.map((p) => ({ field: 'price', value: { slot: p.slot } })), ...locs.map((l) => ({ field: 'location', value: { kind: l.kind } }))]);

  const statusSel = h('select', { id: 'st', disabled: !ctx.canReview && ['approved', 'rejected'].includes(a.status) }, Object.entries(STATUS).map(([k, v]) => h('option', { value: k, selected: k === a.status }, v)));
  statusSel.addEventListener('change', async () => {
    const r = await sb.from('advertisers').update({ status: statusSel.value }).eq('id', id);
    if (r.error) { toast(r.error.code === '42501' ? 'الاعتماد والرفض للمراجع أو المالك فقط.' : r.error.message, 6000); statusSel.value = a.status; } else { a.status = statusSel.value; toast('حُدّثت الحالة'); }
  });
  const bulk = pend.length ? h('button', { class: 'pri', disabled: !ctx.canReview, onclick: async (e) => {
    e.target.disabled = true; const r = await approveAll(sb, { advertiserId: id }, { markAdvertisers: true });
    const left = Object.entries(r.left).map(([k, n]) => `${BULK_REASONS[k] ?? k} (${n})`).join('، ');
    toast(`اعتُمد ${r.approved} من ${r.total}${left ? ` — بقي: ${left}` : ''}${r.advertisersApproved ? ' — والمعلن صار معتمدًا' : ''}`, 9000); setTimeout(() => location.reload(), 1200);
  } }, `اعتماد كل أدلته (${pend.length})`) : null;
  const nameIn = h('input', { id: 'dn', value: a.display_name });
  const saveName = h('button', { onclick: async () => { const v = nameIn.value.trim(); if (!v) return toast('الاسم مطلوب'); const r = await sb.from('advertisers').update({ display_name: v }).eq('id', id); toast(r.error ? r.error.message : 'حُفظ الاسم'); } }, 'حفظ الاسم');

  return h('div', {},
    h('p', {}, h('a', { href: '#/advertisers' }, '→ كل المعلنين')),
    h('h1', {}, a.display_name),
    h('div', { class: 'card' }, h('div', { class: 'row' }, h('label', { for: 'dn', style: 'margin:0' }, 'الاسم'), nameIn, saveName, h('label', { for: 'st', style: 'margin:0' }, 'الحالة'), statusSel, bulk),
      comp.missing.length ? h('div', { class: 'msg warn' }, 'ينقص (من المعتمد): ', comp.missing.map((m) => MISSING[m]).join('، ')) : h('div', { class: 'msg ok' }, 'البيانات الأساسية مكتملة.'),
      names.length > 1 && h('p', { class: 'mut small' }, 'أسماء أخرى: ', names.filter((n) => n.value !== a.display_name).map((n) => n.value).join('، '))),
    sec('الأسعار المعتمدة', h('dl', { class: 'kv' }, h('dt', {}, 'منزلي'), h('dd', {}, slot('home') ? `${fmtNum(slot('home').amount)} ريال` : '—'), h('dt', {}, 'حضوري'), h('dd', {}, slot('onsite') ? `${fmtNum(slot('onsite').amount)} ريال` : '—'),
      approvedPrices.filter((p) => p.slot === 'note').map((p) => [h('dt', {}, NOTE[p.note_label] ?? 'ملاحظة سعر'), h('dd', {}, `${fmtNum(p.amount)} ريال`)]))),
    sec('الحسابات', plats.length ? h('ul', {}, plats.map((p) => h('li', {}, `${pl(p.platform)} ${p.handle ? '@' + p.handle : '(رابط بلا معرّف)'}`, p.followers != null && ` — ${fmtNum(p.followers)} متابع`))) : none()),
    sec('الجوال', contacts.length ? h('ul', { dir: 'ltr', style: 'text-align:right' }, contacts.map((c) => h('li', {}, c.value_norm))) : none()),
    sec('الأماكن', locs.length ? h('ul', {}, locs.map((l) => h('li', {}, [LOC_KIND[l.kind], l.city ?? REGIONS[l.region_slug], l.neighborhood && `حي ${l.neighborhood}`].filter(Boolean).join(' — ')))) : none()),
    (offers.length || refs.length) && sec('التعاون والترشيحات', [offers.length ? h('p', {}, 'نوع التعاون: ', [...new Set(offers.map((o) => COMP[o.compensation_type]))].join('، ')) : null, refs.length ? h('ul', {}, refs.map((r) => h('li', {}, `${r.name_raw ?? 'بلا اسم'}${r.handle ? ' @' + r.handle : ''}`))) : null]),
    sec(`أدلة بانتظار المراجعة (${pend.length})`, pend.length ? h('div', { class: 'table-wrap' }, h('table', {}, h('tbody', {}, pend.map((r) => recordRow(ctx, r, { showAdvertiser: false, onChange: () => location.reload() }))))) : none('لا أدلة معلّقة.')));
}
