import { h, toast } from '../ui.js';
import { loadExportData } from '../data.js';
import { buildExportSheets } from '../../../src/engine/export.mjs';
import { writeXlsx } from '../xlsx-io.js';

export async function exportView(ctx) {
  const out = h('div', {}); const sel = h('select', { id: 'mode' }, h('option', { value: 'approved' }, 'المعتمد فقط (الافتراضي)'), h('option', { value: 'all' }, 'يشمل غير المعتمد — للمراجعة الداخلية'));
  const btn = h('button', { class: 'pri', onclick: async () => {
    btn.disabled = true; out.replaceChildren(h('p', { class: 'mut' }, 'جارٍ التجهيز…'));
    try {
      const now = new Date().toISOString().slice(0, 10);
      const sheets = buildExportSheets(await loadExportData(ctx.sb), { includeUnapproved: sel.value === 'all', now });
      const buf = await writeXlsx(window.ExcelJS, sheets);
      const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = h('a', { href: url, download: `advertisers-${now}${sel.value === 'all' ? '-with-unapproved' : ''}.xlsx` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
      out.replaceChildren(h('div', { class: 'msg ok' }, 'تم إنشاء الملف.'), h('ul', {}, sheets.map((s) => h('li', {}, `${s.name}: ${s.row_count} صفًا`))));
    } catch (e) { console.error(e); out.replaceChildren(h('div', { class: 'msg bad', role: 'alert' }, `تعذّر التصدير: ${e.message}`)); toast('فشل التصدير'); }
    finally { btn.disabled = false; }
  } }, 'تنزيل ملف Excel');
  return h('div', {}, h('h1', {}, 'التصدير'), h('div', { class: 'card' }, h('p', {}, 'ملف Excel عربي من 9 أوراق (من اليمين لليسار). هو للمراجعة والاستعمال الداخلي فقط: لا يُرسَل شيء إلى أي منصة.'), h('label', { for: 'mode' }, 'المحتوى'), sel, h('div', { style: 'margin-block-start:1rem' }, btn)), out);
}
