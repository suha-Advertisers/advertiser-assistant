import { h, clear, toast, fmtNum, fmtDate, ask } from '../ui.js';
import { purgeAdvertisers, findBlocked } from '../purge.js';
import { must } from '../ingest.js';
import { fetchAll } from '../data.js';
import { STATUS, STATUS_CLASS, SLOT, NOTE, pl, LOC_KIND, COMP, MISSING, FIELD } from '../labels.js';
import { recordRow } from './records.js';
import { approveAll, BULK_REASONS } from '../bulk.js';
import { completeness } from '../../../src/engine/initial.mjs';
import { REGIONS } from '../../../src/engine/regions.mjs';
import { OTHER_CITY, SITE_CITIES } from '../areas.js';
import { assignPlace, citiesFor } from '../place.js';
import { nextIncomplete } from '../next.js';

let saved = null;   // تصفية المعلنين تبقى بعد التعيين (إعادة رسم الصفحة)

/** حوار اختيار المنطقة والمدينة (المدن تتبع المنطقة). يعيد {region_slug, city, kind, overwrite} أو null عند الإلغاء. */
function placeDialog({ title, note, bulk }) {
  return new Promise((resolve) => {
    const rg = h('select', { id: 'pd-rg' }, h('option', { value: '' }, '— اختر المنطقة —'), Object.keys(SITE_CITIES).map((k) => h('option', { value: k }, REGIONS[k] ?? k)));
    const ct = h('select', { id: 'pd-ct', disabled: true }, h('option', { value: '' }, 'اختر المنطقة أولًا'));
    rg.addEventListener('change', () => { clear(ct).append(h('option', { value: '' }, rg.value ? `بدون مدينة محددة (تظهر «${OTHER_CITY}»)` : 'اختر المنطقة أولًا'), ...citiesFor(rg.value).map((c) => h('option', { value: c }, c))); ct.disabled = !rg.value; });
    const kind = h('select', { id: 'pd-kind' }, Object.entries(LOC_KIND).map(([k, v]) => h('option', { value: k }, v)));
    const ow = h('select', { id: 'pd-ow' }, h('option', { value: bulk ? 'skip' : 'replace' }, bulk ? 'اترك من له مكان من هذا النوع كما هو' : 'استبدل مكانه الحالي'), h('option', { value: bulk ? 'replace' : 'skip' }, bulk ? 'استبدل مكان الجميع' : 'اتركه إن كان له مكان'));
    const err = h('div', { class: 'msg bad', role: 'alert', hidden: true });
    const dlg = h('dialog', {}, h('form', { method: 'dialog' }, h('h2', {}, title), note && h('p', { class: 'mut small' }, note),
      h('label', { for: 'pd-rg' }, 'المنطقة'), rg, h('label', { for: 'pd-ct' }, 'المدينة'), ct, h('label', { for: 'pd-kind' }, 'نوع المكان'), kind, h('label', { for: 'pd-ow' }, 'إن كان له مكان من هذا النوع'), ow, err,
      h('div', { class: 'row', style: 'margin-block-start:1rem' }, h('button', { class: 'pri', value: 'ok' }, 'تعيين'), h('button', { value: 'cancel', formnovalidate: true }, 'إلغاء'))));
    dlg.querySelector('button.pri').addEventListener('click', (e) => { if (!rg.value) { e.preventDefault(); err.hidden = false; err.textContent = 'اختر المنطقة أولًا.'; } });
    dlg.addEventListener('close', () => { const ok = dlg.returnValue === 'ok' && rg.value; const out = ok ? { region_slug: rg.value, city: ct.value || null, kind: kind.value, overwrite: ow.value === 'replace' } : null; dlg.remove(); resolve(out); });
    document.body.append(dlg); dlg.showModal();
  });
}

/** يفتح الحوار ثم ينفّذ التعيين ويعيد رسم الصفحة. */
async function runAssign(ctx, ids, label, onDone) {
  const a = await placeDialog({ title: `تعيين المنطقة والمدينة (${label})`, bulk: ids.length > 1, note: ids.length > 1 ? `يُطبَّق على ${ids.length} معلنًا. يُسجَّل المكان معتمدًا مباشرة (قرارك أنت، لا يمر بالمراجعة).` : 'يُسجَّل المكان معتمدًا مباشرة (قرارك أنت).' });
  if (!a) return;
  toast('جارٍ التعيين…', 60000);
  try {
    const r = await assignPlace(ctx.sb, ids, a);
    toast(`عُيّن المكان لـ ${r.set} معلنًا${r.skipped ? ` — وتُرك ${r.skipped} لهم مكان من هذا النوع` : ''}`, 6000); onDone?.();
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } catch (e) { console.error(e); toast(e.code === '42501' ? 'لا تملك صلاحية التعديل.' : `تعذّر التعيين: ${e.message}`, 8000); }
}

export async function advertisersView(ctx) {
  const [rows, locs, plats] = await Promise.all([
    fetchAll(ctx.sb, 'advertisers', { select: 'id,display_name,status,deleted_at,merged_into_id', order: 'display_name' }),
    fetchAll(ctx.sb, 'advertiser_locations', { select: 'id,advertiser_id,kind,region_slug,city' }),
    fetchAll(ctx.sb, 'advertiser_platforms', { select: 'id,advertiser_id,deleted_at' }),
  ]);
  const linkN = new Map(); for (const p of plats) if (!p.deleted_at) linkN.set(p.advertiser_id, (linkN.get(p.advertiser_id) ?? 0) + 1);
  const all = rows.filter((a) => !a.deleted_at && !a.merged_into_id);
  // التصنيف من الأماكن المعتمدة فقط: السكن أولًا ثم التغطية ثم «يقبل العمل في»
  const ORDER = { residence: 0, coverage: 1, accepts_work: 2 };
  const byAdv = new Map();
  for (const l of locs) (byAdv.get(l.advertiser_id) ?? byAdv.set(l.advertiser_id, []).get(l.advertiser_id)).push(l);
  const place = (id) => [...(byAdv.get(id) ?? [])].sort((x, y) => (ORDER[x.kind] ?? 9) - (ORDER[y.kind] ?? 9))[0] ?? null;
  const regionOf = (id) => { const p = place(id); return p?.region_slug ?? (p ? 'other' : 'none'); };
  const cityOf = (id) => place(id)?.city ?? '';
  const counts = {}; for (const a of all) { const r = regionOf(a.id); counts[r] = (counts[r] ?? 0) + 1; }
  const st = { q: '', status: '', region: '', city: '', nolinks: false, ...(saved ?? {}) }; saved = null;
  const sel = new Set(); let cur = [];
  const tbody = h('tbody', {}); const total = h('span', { class: 'mut small' });
  const regionName = (r) => (r === 'none' ? 'غير مصنّف' : r === 'other' ? 'منطقة غير محددة' : REGIONS[r] ?? r);
  const cities = [...new Set(all.map((a) => cityOf(a.id)).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'ar'));
  const can = !!ctx.canReview; const why = can ? null : 'للمراجع أو المالك فقط';
  const selInfo = h('span', { class: 'mut small' });
  const assignSel = h('button', { class: 'pri', type: 'button', disabled: true, title: why, onclick: () => runAssign(ctx, [...sel], `${sel.size} محدد`, () => { saved = { ...st }; }) }, 'تعيين المنطقة والمدينة للمحدد');
  const allBox = h('input', { type: 'checkbox', 'aria-label': 'تحديد كل المعروض', disabled: !can, onchange: (e) => { cur.forEach((a) => (e.target.checked ? sel.add(a.id) : sel.delete(a.id))); draw(); } });
  const syncSel = () => { selInfo.textContent = sel.size ? `محدد: ${sel.size}` : ''; assignSel.disabled = !can || !sel.size; purgeSel.disabled = !ctx.isOwner || !sel.size; purgeSel.textContent = sel.size ? `حذف نهائي للمحدد (${sel.size})` : 'حذف نهائي للمحدد'; assignSel.textContent = sel.size ? `تعيين المنطقة والمدينة للمحدد (${sel.size})` : 'تعيين المنطقة والمدينة للمحدد'; allBox.checked = cur.length > 0 && cur.every((a) => sel.has(a.id)); };
  const draw = () => { clear(tbody); const q = st.q.trim();
    cur = all.filter((a) => (!q || a.display_name.includes(q)) && (!st.status || a.status === st.status) && (!st.region || regionOf(a.id) === st.region) && (!st.city || cityOf(a.id) === st.city) && (!st.nolinks || !linkN.get(a.id)));
    total.textContent = `${cur.length} من ${all.length}`;
    if (!cur.length) tbody.append(h('tr', {}, h('td', { colspan: 7, class: 'empty' }, 'لا نتائج.')));
    cur.slice(0, 300).forEach((a) => tbody.append(h('tr', {},
      h('td', {}, h('input', { type: 'checkbox', 'aria-label': `تحديد ${a.display_name}`, disabled: !can, checked: sel.has(a.id), onchange: (e) => { e.target.checked ? sel.add(a.id) : sel.delete(a.id); syncSel(); } })),
      h('td', {}, h('a', { href: `#/advertiser/${a.id}` }, a.display_name)), h('td', {}, h('span', { class: `tag ${STATUS_CLASS[a.status] ?? ''}` }, STATUS[a.status])),
      h('td', {}, linkN.get(a.id) ?? h('span', { class: 'mut' }, '—')),
      h('td', {}, regionOf(a.id) === 'none' ? h('span', { class: 'mut' }, 'غير مصنّف') : regionName(regionOf(a.id))), h('td', {}, cityOf(a.id) || (['none', 'other'].includes(regionOf(a.id)) ? '—' : OTHER_CITY)),
      h('td', {}, h('button', { type: 'button', disabled: !can, title: why, onclick: () => runAssign(ctx, [a.id], a.display_name, () => { saved = { ...st }; }) }, 'تعيين'))))); syncSel(); };
  const chip = (r) => h('button', { class: 'tag', type: 'button', 'aria-pressed': 'false', onclick: () => { st.region = st.region === r ? '' : r; regionSel.value = st.region; draw(); } }, `${regionName(r)} (${counts[r]})`);
  const regionSel = h('select', { id: 'rg', onchange: (e) => { st.region = e.target.value; draw(); } }, h('option', { value: '' }, 'كل المناطق'),
    [...Object.keys(REGIONS), 'other', 'none'].filter((r) => counts[r]).map((r) => h('option', { value: r }, `${regionName(r)} (${counts[r]})`)));
  const citySel = h('select', { id: 'ct', onchange: (e) => { st.city = e.target.value; draw(); } }, h('option', { value: '' }, 'كل المدن'), cities.map((c) => h('option', { value: c }, c)));
  const statusSel = h('select', { id: 's', onchange: (e) => { st.status = e.target.value; draw(); } }, h('option', { value: '' }, 'الكل'), Object.entries(STATUS).map(([k, v]) => h('option', { value: k }, v)));
  const qIn = h('input', { id: 'q', type: 'search', oninput: (e) => { st.q = e.target.value; draw(); } });
  qIn.value = st.q; regionSel.value = st.region; citySel.value = st.city; statusSel.value = st.status; st.region = regionSel.value; st.city = citySel.value; st.status = statusSel.value;
  const nlBox = h('input', { type: 'checkbox', id: 'nl', checked: st.nolinks, onchange: (e) => { st.nolinks = e.target.checked; draw(); } });
  const rejectedIds = all.filter((a) => a.status === 'rejected').map((a) => a.id);
  const purgeSel = h('button', { type: 'button', disabled: true, title: ctx.isOwner ? null : 'للمالك فقط', onclick: () => runPurge(ctx, [...sel], `${sel.size} معلنًا محددًا`, () => { saved = { ...st }; }) }, 'حذف نهائي للمحدد');
  const purgeRej = h('button', { type: 'button', disabled: !ctx.isOwner || !rejectedIds.length, title: ctx.isOwner ? null : 'للمالك فقط', onclick: () => runPurge(ctx, rejectedIds, `كل المعلنين المرفوضين (${rejectedIds.length})`, () => { saved = { ...st }; }) }, `حذف كل المرفوضين نهائيًا (${rejectedIds.length})`);
  const selectFiltered = h('button', { type: 'button', disabled: !can, title: why, onclick: () => { cur.forEach((a) => sel.add(a.id)); draw(); } }, 'تحديد كل نتائج التصفية');
  const clearSel = h('button', { type: 'button', onclick: () => { sel.clear(); draw(); } }, 'إلغاء التحديد');
  const box = h('div', {}, h('h1', {}, `المعلنون (${all.length})`),
    h('p', { class: 'mut small' }, 'التصنيف حسب المنطقة والمدينة يعتمد على الأماكن المعتمدة (في المراجعة أو بالتعيين اليدوي)؛ من لم يُعتمد له مكان يظهر «غير مصنّف».'),
    h('div', { class: 'row', style: 'margin-block-end:.5rem' }, Object.keys(counts).sort((x, y) => counts[y] - counts[x]).map(chip)),
    h('div', { class: 'row card' }, h('label', { for: 'q' }, 'بحث بالاسم'), qIn, h('label', { for: 'rg' }, 'المنطقة'), regionSel, h('label', { for: 'ct' }, 'المدينة'), citySel, h('label', { for: 's' }, 'الحالة'), statusSel, h('label', { for: 'nl', class: 'small' }, nlBox, ' بلا روابط/حسابات فقط'), total),
    h('div', { class: 'row card' }, h('b', {}, 'تعيين المنطقة والمدينة:'), h('span', { class: 'mut small' }, 'لمعلن واحد من زر «تعيين» في صفّه، أو لعدة معلنين بتحديدهم هنا (يمكنك تصفيتهم أولًا ثم «تحديد كل نتائج التصفية»).'), selectFiltered, clearSel, assignSel, selInfo, purgeSel, purgeRej),
    h('div', { class: 'card table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, [allBox, ...['المعلن', 'الحالة', 'الروابط', 'المنطقة', 'المدينة', ''].map((t) => t)].map((t) => h('th', {}, t)))), tbody)));
  draw(); return box;
}

const AUTO_KEY = 'auto-next';
const autoNext = () => { try { return localStorage.getItem(AUTO_KEY) !== '0'; } catch { return true; } };

/** المعلن التالي الذي يحتاج استكمالًا (بترتيب قائمة المعلنين) أو null. */
async function findNext(ctx, id) {
  const rows = await fetchAll(ctx.sb, 'advertisers', { select: 'id,status,deleted_at,merged_into_id', order: 'display_name' });
  return nextIncomplete(rows.filter((a) => !a.deleted_at && !a.merged_into_id), id);
}
const goTo = (nextId) => {
  if (!nextId) { toast('لا يوجد معلن آخر يحتاج استكمالًا', 5000); location.hash = '#/advertisers'; return; }
  location.hash = `#/advertiser/${nextId}`;
};
const goNext = async (ctx, id) => goTo(await findNext(ctx, id));

/** حذف نهائي لمعلنين (للمالك فقط) بعد تأكيد صريح، ثم إعادة رسم الصفحة. */
async function runPurge(ctx, ids, label, onDone) {
  if (!ctx.isOwner) return toast('الحذف النهائي للمالك فقط.', 5000);
  if (!ids.length) return;
  let merged = { ids: [], kids: 0 };
  try { merged = await findBlocked(ctx.sb, ids); } catch (e) { console.warn(e); }
  const warn = merged.ids.length ? ` تنبيه: ${merged.ids.length} من المحددين دُمج فيهم ${merged.kids} معلنًا آخر؛ سيُحذف المحدد فقط، ويعود المدموجون فيه معلنين مستقلين في القائمة.` : '';
  const ok = await ask({ title: 'حذف نهائي', body: `سيُحذف ${label} نهائيًا من قاعدة بيانات الموقع المساعد مع كل أدلته وأسعاره وحساباته ومحادثاته الخاصة. لا يمكن التراجع (لا توجد سلة محذوفات هنا).${warn}`, ok: `حذف نهائي (${ids.length})` });
  if (!ok) return;
  toast('جارٍ الحذف…', 120000);
  try {
    const r = await purgeAdvertisers(ctx.sb, ids, { force: true });
    toast(`حُذف ${r.deleted} نهائيًا${merged.kids ? ` — وعاد ${merged.kids} معلنًا كانوا مدموجين فيهم مستقلين` : ''}`, 9000);
    onDone?.(); window.dispatchEvent(new HashChangeEvent('hashchange'));
  } catch (e) { console.error(e); toast(e.code === '42501' ? 'الحذف النهائي للمالك فقط.' : `تعذّر الحذف: ${e.message}`, 9000); }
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
    if (statusSel.value === 'rejected' && ctx.isOwner) {            // الرفض = حذف نهائي من قاعدة بيانات الموقع المساعد
      let merged = { ids: [], kids: 0 };
      try { merged = await findBlocked(sb, [id]); } catch (e) { console.warn(e); }
      const warn = merged.kids ? ` تنبيه: دُمج فيه ${merged.kids} معلنًا آخر؛ سيُحذف هو فقط ويعود أولئك معلنين مستقلين.` : '';
      const ok = await ask({ title: 'رفض المعلن وحذفه نهائيًا', body: `سيُحذف «${a.display_name}» نهائيًا من قاعدة البيانات مع كل أدلته وأسعاره وحساباته ومحادثاته الخاصة. لا يمكن التراجع.${warn}`, ok: 'رفض وحذف نهائي' });
      if (!ok) { statusSel.value = a.status; return; }
      toast('جارٍ الحذف…', 60000);
      try {
        const nextId = autoNext() ? await findNext(ctx, id) : null;
        await purgeAdvertisers(sb, [id], { force: true });
        toast('حُذف المعلن نهائيًا', 5000);
        if (autoNext()) goTo(nextId); else location.hash = '#/advertisers';
      } catch (e) { console.error(e); toast(`تعذّر الحذف: ${e.message}`, 9000); statusSel.value = a.status; }
      return;
    }
    const r = await sb.from('advertisers').update({ status: statusSel.value }).eq('id', id);
    if (r.error) { toast(r.error.code === '42501' ? 'الاعتماد والرفض للمراجع أو المالك فقط.' : r.error.message, 6000); statusSel.value = a.status; } else { a.status = statusSel.value; toast(a.status === 'rejected' ? 'حُدّثت الحالة (الحذف النهائي للمرفوضين يتم بيد المالك)' : 'حُدّثت الحالة'); if (['approved', 'rejected'].includes(a.status) && autoNext()) await goNext(ctx, id); }
  });
  const bulk = pend.length ? h('button', { class: 'pri', disabled: !ctx.canReview, onclick: async (e) => {
    e.target.disabled = true; const r = await approveAll(sb, { advertiserId: id }, { markAdvertisers: true });
    const left = Object.entries(r.left).map(([k, n]) => `${BULK_REASONS[k] ?? k} (${n})`).join('، ');
    toast(`اعتُمد ${r.approved} من ${r.total}${left ? ` — بقي: ${left}` : ''}${r.advertisersApproved ? ' — والمعلن صار معتمدًا' : ''}`, 9000);
    if (r.advertisersApproved && autoNext()) await goNext(ctx, id); else setTimeout(() => location.reload(), 1200);
  } }, `اعتماد كل أدلته (${pend.length})`) : null;
  const nextBtn = h('button', { type: 'button', onclick: () => goNext(ctx, id) }, 'التالي المحتاج استكمالًا ←');
  const autoChk = h('input', { type: 'checkbox', id: 'auto-next', checked: autoNext(), onchange: (e) => { try { localStorage.setItem(AUTO_KEY, e.target.checked ? '1' : '0'); } catch { /* تخزين محجوب: يبقى الافتراضي */ } } });
  const nameIn = h('input', { id: 'dn', value: a.display_name });
  const saveName = h('button', { onclick: async () => { const v = nameIn.value.trim(); if (!v) return toast('الاسم مطلوب'); const r = await sb.from('advertisers').update({ display_name: v }).eq('id', id); toast(r.error ? r.error.message : 'حُفظ الاسم'); } }, 'حفظ الاسم');

  return h('div', {},
    h('p', {}, h('a', { href: '#/advertisers' }, '→ كل المعلنين')),
    h('h1', {}, a.display_name),
    h('div', { class: 'card' }, h('div', { class: 'row' }, h('label', { for: 'dn', style: 'margin:0' }, 'الاسم'), nameIn, saveName, h('label', { for: 'st', style: 'margin:0' }, 'الحالة'), statusSel, bulk),
      h('div', { class: 'row', style: 'margin-block-start:.5rem' }, nextBtn, h('label', { for: 'auto-next', style: 'margin:0', class: 'small' }, autoChk, ' بعد الاعتماد أو الرفض: انتقل تلقائيًا للتالي المحتاج استكمالًا')),
      comp.missing.length ? h('div', { class: 'msg warn' }, 'ينقص (من المعتمد): ', comp.missing.map((m) => MISSING[m]).join('، ')) : h('div', { class: 'msg ok' }, 'البيانات الأساسية مكتملة.'),
      names.length > 1 && h('p', { class: 'mut small' }, 'أسماء أخرى: ', names.filter((n) => n.value !== a.display_name).map((n) => n.value).join('، '))),
    sec('الأسعار المعتمدة', h('dl', { class: 'kv' }, h('dt', {}, 'منزلي'), h('dd', {}, slot('home') ? `${fmtNum(slot('home').amount)} ريال` : '—'), h('dt', {}, 'حضوري'), h('dd', {}, slot('onsite') ? `${fmtNum(slot('onsite').amount)} ريال` : '—'),
      approvedPrices.filter((p) => p.slot === 'note').map((p) => [h('dt', {}, NOTE[p.note_label] ?? 'ملاحظة سعر'), h('dd', {}, `${fmtNum(p.amount)} ريال`)]))),
    sec('الحسابات', plats.length ? h('ul', {}, plats.map((p) => h('li', {}, `${pl(p.platform)} ${p.handle ? '@' + p.handle : '(رابط بلا معرّف)'}`, p.followers != null && ` — ${fmtNum(p.followers)} متابع`))) : none()),
    sec('الجوال', contacts.length ? h('ul', { dir: 'ltr', style: 'text-align:right' }, contacts.map((c) => h('li', {}, c.value_norm))) : none()),
    sec('الأماكن', [locs.length ? h('ul', {}, locs.map((l) => h('li', {}, [LOC_KIND[l.kind], l.city ?? REGIONS[l.region_slug], l.neighborhood && `حي ${l.neighborhood}`].filter(Boolean).join(' — ')))) : none(), h('button', { type: 'button', disabled: !ctx.canReview, title: ctx.canReview ? null : 'للمراجع أو المالك فقط', onclick: () => runAssign(ctx, [id], a.display_name) }, 'تعيين المنطقة والمدينة')]),
    (offers.length || refs.length) && sec('التعاون والترشيحات', [offers.length ? h('p', {}, 'نوع التعاون: ', [...new Set(offers.map((o) => COMP[o.compensation_type]))].join('، ')) : null, refs.length ? h('ul', {}, refs.map((r) => h('li', {}, `${r.name_raw ?? 'بلا اسم'}${r.handle ? ' @' + r.handle : ''}`))) : null]),
    sec(`أدلة بانتظار المراجعة (${pend.length})`, pend.length ? h('div', { class: 'table-wrap' }, h('table', {}, h('tbody', {}, pend.map((r) => recordRow(ctx, r, { showAdvertiser: false, onChange: () => location.reload() }))))) : none('لا أدلة معلّقة.')));
}
