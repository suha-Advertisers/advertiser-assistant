import { h, toast } from '../ui.js';
import { loadExportData } from '../data.js';
import { buildExportSheets } from '../../../src/engine/export.mjs';
import { writeXlsx } from '../xlsx-io.js';
import { buildSiteCsv, buildFullCsv } from '../site-export.js';
import { clear, ask } from '../ui.js';
import { siteLink, siteLogin, planSitePush, executeSitePush } from '../site-push.js';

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
  return h('div', {}, h('h1', {}, 'التصدير'), fullCsvCard(ctx), pushCard(ctx), siteCard(ctx), h('div', { class: 'card' }, h('h2', { style: 'margin-block-start:0' }, 'ملف Excel'), h('p', {}, 'ملف Excel عربي من 9 أوراق (من اليمين لليسار). هو للمراجعة والاستعمال الداخلي فقط: لا يُرسَل شيء إلى أي منصة.'), h('label', { for: 'mode' }, 'المحتوى'), sel, h('div', { style: 'margin-block-start:1rem' }, btn)), out);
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
  return h('div', { class: 'card' }, h('h2', { style: 'margin-block-start:0' }, 'بديل: ملف CSV لاستيراده يدويًا في الموقع'),
    h('p', {}, 'ينتج ملفًا بصيغة استيراد موقعك نفسها، يُرفع من صفحة «الاستيراد» في الموقع. الموقع يعرض معاينة (جديد / تحديث / متخطّى) قبل أي حفظ، ويطبّق صلاحياته وفروعه وسجل تدقيقه، ويتعرف على المعلن الموجود من رابط حسابه فلا يكرره.'),
    h('ol', { class: 'small' }, h('li', {}, 'نزّل الملف من هنا.'), h('li', {}, 'في الموقع: الاستيراد، ثم اختر الملف.'), h('li', {}, 'راجع المعاينة ثم أكّد.')),
    h('label', { for: 'site-mode' }, 'من يُصدَّر'), mode,
    h('label', { style: 'font-weight:400' }, phones, ' تضمين أرقام الجوال (حساسة: الملف يُحفظ على جهازك فقط)'),
    h('div', { style: 'margin-block-start:1rem' }, btn), out);
}


/** الإرسال المباشر إلى الموقع بصلاحيات حسابك فيه: معاينة ثم تأكيد. لا استبدال لأي قيمة موجودة. */
function pushCard(ctx) {
  const link = siteLink(); const out = h('div', {});
  const mode = h('select', { id: 'push-mode' }, h('option', { value: 'approved' }, 'المعلنون المعتمدون فقط (الموصى به)'), h('option', { value: 'all' }, 'يشمل غير المعتمد'));
  const phones = h('input', { type: 'checkbox', id: 'push-phones', checked: true });
  const card = h('div', { class: 'card' }, h('h2', { style: 'margin-block-start:0' }, 'إرسال المعلنين إلى موقع دليل المعلنين'));
  if (!link?.key) { card.append(h('div', { class: 'msg warn' }, 'لم يُربط الموقع بعد. أدخل عنوانه ومفتاحه القابل للنشر من ', h('a', { href: '#/settings' }, 'الإعدادات'), ' (مرة واحدة).')); return card; }
  const btn = h('button', { class: 'pri', onclick: async () => {
    const cred = await ask({ title: 'الدخول إلى الموقع', body: 'بريد حسابك في موقع دليل المعلنين وكلمة مروره. لا تُحفظ، وتُطبَّق عليك صلاحياتك هناك (advertisers.edit).', fields: [{ name: 'email', label: 'البريد', type: 'email', dir: 'ltr', autocomplete: 'username', required: true }, { name: 'pw', label: 'كلمة المرور', type: 'password', dir: 'ltr', autocomplete: 'current-password', required: true }], ok: 'معاينة' });
    if (!cred?.email || !cred.pw) return;
    btn.disabled = true; clear(out).append(h('p', { class: 'mut' }, 'جارٍ الدخول وتجهيز المعاينة…'));
    try {
      const site = await siteLogin(window.supabase.createClient, link, cred.email.trim(), cred.pw);
      const opts = { includeUnapproved: mode.value === 'all', includePhones: phones.checked };
      const plan = await planSitePush(site, await loadExportData(ctx.sb), opts); showPlan(site, plan);
    } catch (e) { clear(out).append(h('div', { class: 'msg bad', role: 'alert' }, e.message)); }
    finally { btn.disabled = false; }
  } }, 'معاينة الإرسال');
  function showPlan(site, plan) {
    const r = plan.report; const names = (a, n = 8) => a.slice(0, n).join('، ') + (a.length > n ? ` … (+${a.length - n})` : '');
    const total = plan.inserts.length + plan.updates.length;
    const send = h('button', { class: 'pri', disabled: !total, onclick: async () => {
      send.disabled = true; cancel.disabled = true; const bar = h('progress', { max: Math.max(1, total), value: 0 }); clear(out).append(bar);
      try {
        const res = await executeSitePush(site, plan, { canPhones: plan.canPhones, onProgress: (p) => { bar.value = p.step; } });
        await site.auth.signOut();
        clear(out).append(h('div', { class: res.errors.length ? 'msg bad' : 'msg ok', role: 'status' }, `تم: أُضيف ${res.inserted} إلى الموقع، وأُكملت بيانات ${res.updated}، وحُفظ ${res.phonesSaved} جوالًا${res.phonesKept ? ` (وتُرك ${res.phonesKept} لأن للموقع جوالًا أصلًا)` : ''}.${res.errors.length ? ' أخطاء: ' + res.errors.slice(0, 3).join(' | ') : ''}`), h('p', { class: 'mut small' }, 'لم يُستبدل أي شيء موجود في الموقع. يمكنك الإرسال مجددًا بأمان: لن يتكرر شيء.'));
      } catch (e) { clear(out).append(h('div', { class: 'msg bad', role: 'alert' }, e.message)); }
    } }, `إرسال الآن (${total})`);
    const cancel = h('button', { onclick: async () => { await site.auth.signOut(); clear(out); } }, 'إلغاء');
    clear(out).append(
      h('div', { class: 'msg ok' }, h('b', {}, 'المعاينة (لم يُكتب شيء بعد): '), `سيُضاف ${plan.inserts.length} جديدًا، ويُكمَل ${plan.updates.length} موجودًا (خانات فارغة فقط)، وبلا تغيير ${plan.unchanged}.`),
      plan.inserts.length ? h('p', { class: 'small' }, h('b', {}, 'جديد: '), names(plan.inserts.map((i) => i.name))) : null,
      plan.conflicts.length ? h('div', { class: 'msg warn' }, h('b', {}, `${plan.conflicts.length} معلنًا قيمهم مختلفة عن الموقع (لن تُستبدل): `), plan.conflicts.slice(0, 6).map((c) => `${c.name} [${c.fields.map((f) => `${f.field}: الموقع ${f.site} / المساعد ${f.assistant}`).join('، ')}]`).join(' — '), plan.conflicts.length > 6 ? ' …' : '') : null,
      plan.skipped.length ? h('div', { class: 'msg warn' }, `متخطّى ${plan.skipped.length}: `, names(plan.skipped.map((s) => `${s.name} (${s.reason})`))) : null,
      plan.regionsMissing.length ? h('div', { class: 'msg warn' }, 'منطقة غير موجودة في الموقع: ', names(plan.regionsMissing.map((x) => `${x.name} (${x.region})`))) : null,
      r.skippedNoRegion.length ? h('div', { class: 'msg warn' }, h('b', {}, `${r.skippedNoRegion.length} بلا منطقة معتمدة (لن يُرسلوا): `), names(r.skippedNoRegion), '. اعتمد مكانهم من المراجعة. ', h('a', { href: '#/advertisers' }, 'عرضهم')) : null,
      r.skippedAccounts.length ? h('div', { class: 'msg warn' }, `${r.skippedAccounts.length} حسابًا لا يدعمه الموقع أو بلا رابط: `, names(r.skippedAccounts.map((x) => `${x.name} (${x.platform})`))) : null,
      !plan.canPhones ? h('div', { class: 'msg warn' }, 'حسابك في الموقع لا يملك صلاحية الجوالات: لن تُرسل الأرقام.') : null,
      h('div', { class: 'row' }, send, cancel));
  }
  card.append(h('p', {}, 'ينقل المعتمدين مباشرة إلى جدول المعلنين في موقعك بحسابك أنت: تصنيفهم بالمنطقة والمدينة والحسابات والأسعار والجوال. تراجع معاينة أولًا، ولا يُستبدل أي شيء موجود عندك (يُكمَل الفارغ فقط وتُعرض الاختلافات).'),
    h('label', { for: 'push-mode' }, 'من يُرسَل'), mode, h('label', { style: 'font-weight:400' }, phones, ' إرسال أرقام الجوال'), h('div', { style: 'margin-block-start:1rem' }, btn), out);
  return card;
}

/** CSV شامل: صف لكل معلن بكل ما استُخرج (اسم، منطقة، مدينة، جوال، رابط كل منصة، الأسعار) دون تخطّي أحد */
function fullCsvCard(ctx) {
  const mode = h('select', { id: 'full-mode' }, h('option', { value: 'all' }, 'كل المعلنين (عدا المرفوض)'), h('option', { value: 'approved' }, 'المعتمدون فقط'));
  const out = h('div', {});
  const btn = h('button', { class: 'pri', onclick: async () => {
    btn.disabled = true; clear(out).append(h('p', { class: 'mut' }, 'جارٍ التجهيز…'));
    try {
      const now = new Date().toISOString().slice(0, 10);
      const { csv, report: r } = buildFullCsv(await loadExportData(ctx.sb), { includeUnapproved: mode.value === 'all' });
      download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `المعلنون-شامل-${now}.csv`);
      clear(out).append(h('div', { class: 'msg ok' }, `تم إنشاء الملف: ${r.exported} معلنًا.`), h('p', { class: 'mut small' }, `بلا منطقة: ${r.withoutRegion} · بلا جوال: ${r.withoutPhone} · بلا سعر: ${r.withoutPrice} (الخانة تبقى فارغة).`));
    } catch (e) { console.error(e); clear(out).append(h('div', { class: 'msg bad', role: 'alert' }, `تعذّر التصدير: ${e.message}`)); }
    finally { btn.disabled = false; }
  } }, 'تنزيل CSV الشامل');
  return h('div', { class: 'card' }, h('h2', { style: 'margin-block-start:0' }, 'ملف CSV شامل (صف لكل معلن)'),
    h('p', {}, 'الاسم، المنطقة والمدينة/الجهة (شرق/غرب…)، الحي، رقم التواصل، رابط كل منصة في عمود مستقل، سعر الحضور وسعر المنزل. المعلن بلا منطقة أو جوال أو سعر يُصدَّر أيضًا والخانة فارغة.'),
    h('label', { for: 'full-mode' }, 'من يُصدَّر'), mode, h('div', { style: 'margin-block-start:1rem' }, btn), out);
}
