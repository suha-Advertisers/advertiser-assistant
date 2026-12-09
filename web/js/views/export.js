import { h, toast } from '../ui.js';
import { loadExportData } from '../data.js';
import { buildExportSheets } from '../../../src/engine/export.mjs';
import { writeXlsx } from '../xlsx-io.js';
import { buildSiteCsv } from '../site-export.js';
import { clear } from '../ui.js';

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
  return h('div', {}, h('h1', {}, 'التصدير'), siteCard(ctx), h('div', { class: 'card' }, h('h2', { style: 'margin-block-start:0' }, 'ملف Excel'), h('p', {}, 'ملف Excel عربي من 9 أوراق (من اليمين لليسار). هو للمراجعة والاستعمال الداخلي فقط: لا يُرسَل شيء إلى أي منصة.'), h('label', { for: 'mode' }, 'المحتوى'), sel, h('div', { style: 'margin-block-start:1rem' }, btn)), out);
}

function download(blob, name) { const url = URL.createObjectURL(blob); const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000); }

/** ربط المساعد بموقع «دليل المعلنين»: ملف CSV بصيغة استيراد الموقع نفسه (لا كتابة مباشرة في قاعدته) */
function siteCard(ctx) {
  const mode = h('select', { id: 'site-mode' }, h('option', { value: 'approved' }, 'المعلنون المعتمدون فقط (الموصى به)'), h('option', { value: 'all' }, 'يشمل غير المعتمد'));
  const phones = h('input', { type: 'checkbox', id: 'site-phones', checked: true });
  const out = h('div', {});
  const btn = h('button', { class: 'pri', onclick: async () => {
    btn.disabled = true; clear(out).append(h('p', { class: 'mut' }, 'جارٍ التجهيز…'));
    try {
      const now = new Date().toISOString().slice(0, 10);
      const { csv, report: r } = buildSiteCsv(await loadExportData(ctx.sb), { includeUnapproved: mode.value === 'all', includePhones: phones.checked });
      download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `معلنين_${now}.csv`);       // اسم الملف بلا كلمات تُفسَّر عند الموقع كمنطقة
      const list = (arr, n = 8) => arr.slice(0, n).join('، ') + (arr.length > n ? ` … (+${arr.length - n})` : '');
      clear(out).append(
        h('div', { class: 'msg ok' }, `تم إنشاء الملف: ${r.exported} معلنًا في ${r.rows} صفًا (صف لكل حساب).`),
        r.skippedNoRegion.length ? h('div', { class: 'msg warn' }, h('b', {}, `${r.skippedNoRegion.length} معلنًا لم يُصدَّروا لأنهم بلا منطقة معتمدة`), ' (الموقع يتخطى من لا منطقة له): ', list(r.skippedNoRegion), '. اعتمد مكان السكن أو التغطية لهم من «المراجعة» ثم أعد التصدير. ', h('a', { href: '#/advertisers' }, 'عرض غير المصنّفين')) : null,
        r.withoutAccount.length ? h('div', { class: 'msg warn' }, `${r.withoutAccount.length} معلنًا بلا حساب معتمد في منصة يدعمها الموقع صُدّروا بدون حساب: `, list(r.withoutAccount)) : null,
        r.skippedAccounts.length ? h('div', { class: 'msg warn' }, `${r.skippedAccounts.length} حسابًا لم يُصدَّر (منصة لا يدعمها الموقع أو بلا رابط): `, list(r.skippedAccounts.map((x) => `${x.name} (${x.platform})`))) : null,
        r.withoutPrice ? h('p', { class: 'mut small' }, `${r.withoutPrice} معلنًا بلا سعر معتمد.`) : null, phones.checked && r.withoutPhone ? h('p', { class: 'mut small' }, `${r.withoutPhone} معلنًا بلا جوال معتمد.`) : null);
    } catch (e) { console.error(e); clear(out).append(h('div', { class: 'msg bad', role: 'alert' }, `تعذّر التصدير: ${e.message}`)); }
    finally { btn.disabled = false; }
  } }, 'تنزيل CSV للموقع');
  return h('div', { class: 'card' }, h('h2', { style: 'margin-block-start:0' }, 'تصدير إلى موقع دليل المعلنين'),
    h('p', {}, 'ينتج ملفًا بصيغة استيراد موقعك نفسها، يُرفع من صفحة «الاستيراد» في الموقع. الموقع يعرض معاينة (جديد / تحديث / متخطّى) قبل أي حفظ، ويطبّق صلاحياته وفروعه وسجل تدقيقه، ويتعرف على المعلن الموجود من رابط حسابه فلا يكرره.'),
    h('ol', { class: 'small' }, h('li', {}, 'نزّل الملف من هنا.'), h('li', {}, 'في الموقع: الاستيراد، ثم اختر الملف.'), h('li', {}, 'راجع المعاينة ثم أكّد.')),
    h('label', { for: 'site-mode' }, 'من يُصدَّر'), mode,
    h('label', { style: 'font-weight:400' }, phones, ' تضمين أرقام الجوال (حساسة: الملف يُحفظ على جهازك فقط)'),
    h('div', { style: 'margin-block-start:1rem' }, btn), out);
}
