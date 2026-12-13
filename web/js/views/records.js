// صف دليل واحد مع أزرار الاعتماد/الرفض ومعالجة الحالات الخاصة (تعارض سعر، منصة ناقصة، إلخ)
import { h, ask, toast, fmtDate } from '../ui.js';
import { approveRecord, rejectRecord } from '../promote.js';
import { FIELD, describeRecord, PLATFORM, LOC_KIND, SLOT, CLAIM_STATUS } from '../labels.js';

const opts = (map) => Object.entries(map).map(([k, v]) => [k, v]);

async function approveFlow(ctx, rec, extra = {}) {
  let r = await approveRecord(ctx.sb, rec, extra);
  if (r.need === 'platform') {
    const a = await ask({ title: 'أي منصة؟', body: 'المنصة غير معروفة من النص. اختر المنصة لاعتماد هذا الحساب.', fields: [{ name: 'platform', label: 'المنصة', options: opts(PLATFORM) }], ok: 'اعتماد' });
    if (!a) return null; return approveFlow(ctx, rec, { ...extra, overrides: { ...(extra.overrides ?? {}), platform: a.platform } });
  }
  if (r.need === 'kind') {
    const a = await ask({ title: 'نوع المكان', body: `«${rec.quote}»`, fields: [{ name: 'kind', label: 'هذا المكان', options: opts(LOC_KIND) }], ok: 'اعتماد' });
    if (!a) return null; return approveFlow(ctx, rec, { ...extra, overrides: { ...(extra.overrides ?? {}), kind: a.kind } });
  }
  if (r.conflict === 'price_slot') {
    const old = r.existing;
    const a = await ask({ title: `يوجد سعر ${SLOT[r.slot]} معتمد`, body: `السعر المعتمد الحالي ${old.amount} ريال. الاستبدال يحفظ القديم في السجل التاريخي ويعتمد الجديد (${rec.value_json.amount}).`, ok: 'استبدال' });
    if (!a) return null; return approveFlow(ctx, rec, { ...extra, replace: true });
  }
  if (r.conflict === 'handle_taken') { toast('هذا المعرّف مسجّل عند معلن آخر. راجع «التكرارات» قبل الاعتماد.', 6000); return null; }
  if (r.blocked === 'product_price') { toast('هذا سعر منتج وليس أجر إعلان؛ لا يُعتمد. ارفضه أو اتركه.', 6000); return null; }
  if (r.blocked === 'no_advertiser') { toast('هذا الدليل غير مرتبط بمعلن.', 5000); return null; }
  return r;
}

export function recordRow(ctx, rec, { advName, onChange, showAdvertiser = true } = {}) {
  const busy = (btns, on) => btns.forEach((b) => { b.disabled = on; });
  const run = (fn) => async (e) => {
    const btns = [...e.currentTarget.closest('td').querySelectorAll('button')]; busy(btns, true);
    try { const r = await fn(); if (r) { toast(r.msg ?? 'تم'); onChange?.(); } }
    catch (err) { toast(err.code === '42501' ? 'الاعتماد والرفض للمراجع أو المالك فقط.' : `تعذّر: ${err.message}`, 6000); }
    finally { busy(btns, false); }
  };
  const pending = rec.status === 'pending' || rec.status === 'conflict';
  const acts = pending
    ? h('td', {}, h('div', { class: 'row' },
      h('button', { class: 'ok', disabled: !ctx.canReview, title: ctx.canReview ? null : 'للمراجع أو المالك فقط', onclick: run(async () => { const r = await approveFlow(ctx, rec); return r && { msg: 'اعتُمد' }; }) }, 'اعتماد'),
      h('button', { class: 'bad', disabled: !ctx.canReview, onclick: run(async () => { await rejectRecord(ctx.sb, rec); return { msg: 'رُفض' }; }) }, 'رفض')))
    : h('td', {}, h('span', { class: `tag ${rec.status === 'approved' ? 'ok' : 'bad'}` }, CLAIM_STATUS[rec.status] ?? rec.status));
  return h('tr', {},
    showAdvertiser && h('td', {}, h('a', { href: `#/advertiser/${rec.advertiser_id}` }, advName ?? '—')),
    h('td', {}, h('span', { class: 'tag' }, FIELD[rec.field] ?? rec.field)),
    h('td', {}, describeRecord(rec)),
    h('td', {}, rec.value_json?.source === 'ocr' && h('span', { class: 'tag warn', title: 'استُخرج بالتعرّف على النص من صورة: تحقق من الرقم أو الكلمة' }, 'من صورة'), rec.value_json?.source === 'filename' && h('span', { class: 'tag', title: 'المنطقة مأخوذة من اسم الملف المستورد' }, 'من اسم الملف'), h('div', { class: 'quote' }, rec.quote), h('div', { class: 'mut small' }, [rec.source_ref, fmtDate(rec.source_date)].filter(Boolean).join(' · '))),
    h('td', { class: 'conf' }, `${Math.round(rec.confidence * 100)}%`), acts);
}
