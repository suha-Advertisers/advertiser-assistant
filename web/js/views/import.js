import { h, toast } from '../ui.js';
import { ingestWhatsApp, ingestExcel } from '../ingest.js';
import { readXlsx, readCsv } from '../xlsx-io.js';
import { refreshDuplicates } from '../data.js';

const LIMIT = 50 * 1024 * 1024;
const kindOf = (f) => (/\.txt$/i.test(f.name) ? 'whatsapp' : /\.(xlsx|xlsm)$/i.test(f.name) ? 'excel' : /\.csv$/i.test(f.name) ? 'csv' : /\.zip$/i.test(f.name) ? 'zip' : null);

export async function importView(ctx) {
  const myNames = ctx.settings?.my_names ?? [];
  const list = h('div', {});
  const input = h('input', { type: 'file', id: 'files', multiple: true, accept: '.txt,.xlsx,.xlsm,.csv' });
  const warn = myNames.length ? null : h('div', { class: 'msg warn' }, 'لم تُحدَّد أسماؤك في واتساب بعد. بدونها لا يمكن معرفة اتجاه الرسائل ولن تُستخرج بيانات من محادثات واتساب. حدّدها من ', h('a', { href: '#/settings' }, 'الإعدادات'), '.');
  input.addEventListener('change', async () => { const files = [...input.files]; input.value = ''; for (const f of files) await processFile(ctx, f, list, myNames); });
  return h('div', {}, h('h1', {}, 'الاستيراد'),
    h('div', { class: 'card' }, h('p', {}, 'ملفات واتساب (.txt) وجداول المعلنين (.xlsx / .csv). تُحلَّل داخل متصفحك، ولا يُرفع الملف الأصلي؛ تُحفظ فقط الرسائل (مع حجب البيانات البنكية) والأدلة المستخرجة.'),
      warn, h('label', { for: 'files' }, 'اختر ملفًا أو أكثر'), input,
      h('p', { class: 'mut small' }, 'غير مدعوم بعد: ملف ZIP (استخرج منه ملف .txt) ومحادثات تيك توك (بانتظار عيّنة حقيقية).')), list);
}

async function processFile(ctx, file, list, myNames) {
  const bar = h('progress', { max: 100, value: 0 }); const status = h('div', { class: 'small mut' }, 'في الانتظار…');
  let stop = false; const pause = h('button', { onclick: () => { stop = true; pause.disabled = true; status.textContent = 'سيتوقف بعد الدفعة الحالية…'; } }, 'إيقاف مؤقت');
  const card = h('div', { class: 'card' }, h('div', { class: 'row' }, h('b', {}, file.name), h('span', { class: 'mut small' }, `${(file.size / 1024).toFixed(0)} ك.ب`)), bar, status, h('div', { class: 'row' }, pause));
  list.prepend(card);
  const fail = (t) => { status.className = 'msg bad'; status.textContent = t; pause.remove(); bar.remove(); };
  const kind = kindOf(file);
  if (!kind) return fail('نوع الملف غير مدعوم.');
  if (kind === 'zip') return fail('ملفات ZIP غير مدعومة بعد: استخرج ملف .txt من الأرشيف ثم ارفعه.');
  if (file.size > LIMIT) return fail('الملف أكبر من 50 ميغابايت.');
  if (kind === 'whatsapp' && !myNames.length) return fail('حدّد أسماءك في واتساب من الإعدادات أولًا.');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const onProgress = (p) => { const total = p.phase === 'messages' ? p.messagesTotal : p.recordsTotal; bar.max = Math.max(1, (p.messagesTotal ?? 0) + (p.recordsTotal ?? 0)); bar.value = (p.phase === 'messages' ? p.cursor : p.messagesTotal + p.cursor); status.textContent = `${p.phase === 'messages' ? 'حفظ الرسائل' : 'حفظ الأدلة'}: ${p.cursor} من ${total}`; };
    const common = { name: file.name, bytes, shouldStop: () => stop, onProgress };
    let r;
    if (kind === 'whatsapp') r = await ingestWhatsApp(ctx.sb, { ...common, myNames });
    else { const sheets = kind === 'csv' ? readCsv(bytes, file.name) : await readXlsx(window.ExcelJS, bytes.buffer); r = await ingestExcel(ctx.sb, { ...common, sheets }); }
    pause.remove();
    if (r.status === 'already_imported') { bar.remove(); status.className = 'msg warn'; status.textContent = 'هذا الملف مستورد سابقًا (نفس المحتوى). لم يتغيّر شيء.'; return; }
    if (r.status === 'done') {
      bar.value = bar.max; status.className = 'msg ok';
      const s = r.summary;
      status.textContent = kind === 'whatsapp' ? `اكتمل: ${s.messages} رسالة، ${s.records} دليلًا بانتظار المراجعة.${s.missing.length ? ' ينقص المعلن: ' + s.missing.join('، ') : ''}${s.dateOrderAmbiguous ? ' تنبيه: ترتيب اليوم/الشهر في التواريخ غير محسوم.' : ''}`
        : `اكتمل: ${s.advertisers} معلنًا، ${s.records} دليلًا، ${s.reviewItems} ملاحظة للمراجعة.${s.skipped_sheets.length ? ' أوراق متجاهلة: ' + s.skipped_sheets.map((x) => x.sheet).join('، ') : ''}`;
      refreshDuplicates(ctx.sb).then((d) => d.candidates && toast(`رُصدت ${d.candidates} تكرارات محتملة`)).catch(() => {});
    } else { status.className = r.status === 'paused' ? 'msg warn' : 'msg bad'; status.textContent = r.status === 'paused' ? 'متوقف مؤقتًا. أعد رفع الملف نفسه للاستكمال من حيث توقف.' : `انقطع الحفظ (${r.error ?? 'خطأ'}). المحفوظ آمن؛ أعد رفع الملف نفسه للاستكمال.`; }
  } catch (e) { console.error(e); fail(`تعذّرت المعالجة: ${e.message}`); }
}
