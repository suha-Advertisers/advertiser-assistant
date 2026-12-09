import { h, toast } from '../ui.js';
import { must } from '../ingest.js';
import { ROLE } from '../labels.js';
import { siteLink, saveSiteLink } from '../site-push.js';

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
  const link = siteLink() ?? { url: 'https://bzwimjyrfrrxddmgpois.supabase.co', key: '' };
  const urlIn = h('input', { id: 'site-url', value: link.url, dir: 'ltr', style: 'inline-size:100%' }); const keyIn = h('input', { id: 'site-key', value: link.key, dir: 'ltr', style: 'inline-size:100%', placeholder: 'sb_publishable_… أو eyJ…' });
  box.append(h('div', { class: 'card' }, h('h2', { style: 'margin-block-start:0' }, 'ربط موقع دليل المعلنين'),
    h('p', { class: 'mut' }, 'عنوان قاعدة الموقع ومفتاحه القابل للنشر (Publishable/anon؛ ليس سرًّا ولا تضع مفتاح service_role أبدًا). يُحفظ في هذا المتصفح فقط. عند الإرسال تدخل ببريد الموقع وكلمة مروره (لا تُحفظ) فتُطبَّق صلاحياتك هناك.'),
    h('label', { for: 'site-url' }, 'عنوان مشروع الموقع (Supabase URL)'), urlIn, h('label', { for: 'site-key' }, 'المفتاح القابل للنشر'), keyIn,
    h('div', { style: 'margin-block-start:.75rem' }, h('button', { class: 'pri', onclick: () => {
      const url = urlIn.value.trim().replace(/\/+$/, ''), key = keyIn.value.trim();
      if (!/^(https:\/\/[a-z0-9-]+\.supabase\.co|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?)$/.test(url)) return toast('عنوان غير صحيح: يجب أن يكون https://xxxx.supabase.co');
      if (/service_role/i.test(key) || key.length < 20) return toast('مفتاح غير صالح، أو هو مفتاح خدمة (ممنوع).', 6000);
      try { if (JSON.parse(atob(key.split('.')[1] ?? '')).role === 'service_role') return toast('هذا مفتاح service_role: لا تضعه هنا أبدًا.', 7000); } catch { /* ليس JWT (مفتاح sb_publishable): مقبول */ }
      saveSiteLink({ url, key }); toast('حُفظ ربط الموقع');
    } }, 'حفظ'))));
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
