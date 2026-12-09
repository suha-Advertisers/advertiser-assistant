import { h, toast } from '../ui.js';
import { must } from '../ingest.js';
import { ROLE } from '../labels.js';

export async function settingsView(ctx) {
  const { sb } = ctx; const names = ctx.settings?.my_names ?? [];
  const ta = h('textarea', { id: 'names', rows: 3, cols: 40, disabled: !ctx.isOwner }, names.join('\n'));
  const save = h('button', { class: 'pri', disabled: !ctx.isOwner, onclick: async () => {
    const my = [...new Set(ta.value.split('\n').map((x) => x.trim()).filter(Boolean))];
    const r = await sb.from('app_settings').update({ my_names: my }).eq('id', true);
    if (r.error) return toast(`تعذّر الحفظ: ${r.error.message}`, 6000);
    ctx.settings = { ...ctx.settings, my_names: my }; toast('حُفظت الأسماء');
  } }, 'حفظ');
  const box = h('div', {}, h('h1', {}, 'الإعدادات'),
    h('div', { class: 'card' }, h('h2', { style: 'margin-block-start:0' }, 'أسماؤك في واتساب'), h('p', { class: 'mut' }, 'اكتب اسمك كما يظهر في ملف التصدير، سطرًا لكل اسم (قد يكون رموزًا فقط). يُستخدم لتمييز رسائلك عن رسائل المعلنة.'), h('label', { for: 'names' }, 'الأسماء'), ta, h('div', { style: 'margin-block-start:.75rem' }, save), !ctx.isOwner && h('p', { class: 'mut small' }, 'التعديل للمالك فقط.')));
  if (ctx.isOwner) {
    const people = must(await sb.from('profiles').select('*').order('created_at'), 'profiles');
    const upd = async (p, patch) => { const r = await sb.from('profiles').update(patch).eq('id', p.id); toast(r.error ? `تعذّر: ${r.error.message}` : 'حُدّث'); };
    box.append(h('div', { class: 'card' }, h('h2', { style: 'margin-block-start:0' }, 'المستخدمون'), h('div', { class: 'table-wrap' }, h('table', {}, h('tbody', {}, people.map((p) => {
      const self = p.id === ctx.profile.id;
      return h('tr', {}, h('td', {}, p.display_name ?? p.id.slice(0, 8)),
        h('td', {}, h('select', { 'aria-label': 'الدور', disabled: self, onchange: (e) => upd(p, { role: e.target.value }) }, Object.entries(ROLE).map(([k, v]) => h('option', { value: k, selected: k === p.role }, v)))),
        h('td', {}, h('label', { style: 'margin:0;font-weight:400' }, h('input', { type: 'checkbox', checked: p.is_active, disabled: self, onchange: (e) => upd(p, { is_active: e.target.checked }) }), ' مفعّل')));
    })))), h('p', { class: 'mut small' }, 'الحسابات الجديدة تُنشأ من لوحة Supabase (Authentication) ثم تظهر هنا بعد تفعيل آلية إنشاء الملف الشخصي (ترحيلة 007 المقترحة).')));
  }
  return box;
}
