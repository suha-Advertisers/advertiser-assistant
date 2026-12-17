import { h, toast } from '../ui.js';
import { ingestWhatsApp, ingestExcel, ingestScreenshot, must } from '../ingest.js';
import { ocrImage, refineProfileHeader, cleanOcrLines, redactLines } from '../screenshot.js';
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
      h('p', { class: 'mut small' }, 'غير مدعوم بعد: ملف ZIP (استخرج منه ملف .txt) ومحادثات تيك توك (بانتظار عيّنة حقيقية).')),
    await screenshotSection(ctx), list);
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
        : `اكتمل: ${s.advertisers} معلنًا، ${s.records} دليلًا، ${s.reviewItems} ملاحظة للمراجعة. ${s.area ? `صُنّفوا في «${s.area.label}» من اسم الملف (بانتظار اعتمادك، وتكفيك «اعتماد الكل»).` : 'لم تُفهم المنطقة من اسم الملف: سمّه مثل «بلوقرز غرب الرياض» ليُصنَّف تلقائيًا.'}${s.skipped_sheets.length ? ' أوراق متجاهلة: ' + s.skipped_sheets.map((x) => x.sheet).join('، ') : ''}`;
      refreshDuplicates(ctx.sb).then((d) => d.candidates && toast(`رُصدت ${d.candidates} تكرارات محتملة`)).catch(() => {});
    } else { status.className = r.status === 'paused' ? 'msg warn' : 'msg bad'; status.textContent = r.status === 'paused' ? 'متوقف مؤقتًا. أعد رفع الملف نفسه للاستكمال من حيث توقف.' : `انقطع الحفظ (${r.error ?? 'خطأ'}). المحفوظ آمن؛ أعد رفع الملف نفسه للاستكمال.`; }
  } catch (e) { console.error(e); fail(`تعذّرت المعالجة: ${e.message}`); }
}


// ---------- لقطات الشاشة (صور) ----------
async function screenshotSection(ctx) {
  const { sb } = ctx;
  const advs = must(await sb.from('advertisers').select('id,display_name').is('deleted_at', null).is('merged_into_id', null).order('display_name').limit(1000), 'advertisers');
  const files = h('input', { type: 'file', id: 'shots', multiple: true, accept: 'image/png,image/jpeg,image/webp' });
  const target = h('select', { id: 'shot-target' }, h('option', { value: '' }, '— تلقائي: يحدد النظام المعلن من الصورة —'), h('option', { value: '__new__' }, '— معلن جديد (أكتب الاسم) —'), advs.map((a) => h('option', { value: a.id }, a.display_name)));
  const newName = h('input', { id: 'shot-new', placeholder: 'اسم المعلن الجديد', hidden: true });
  const side = h('select', { id: 'shot-side' }, h('option', { value: 'all' }, 'كل ما في الصورة'), h('option', { value: 'left' }, 'الفقاعات على اليسار فقط'), h('option', { value: 'right' }, 'الفقاعات على اليمين فقط'));
  const out = h('div', {});
  target.addEventListener('change', () => { newName.hidden = target.value !== '__new__'; });
  files.addEventListener('change', async () => { const list = [...files.files]; files.value = ''; for (const f of list) await shotCard(ctx, f, out, { target, newName, side }); });
  return h('div', { class: 'card' }, h('h2', { style: 'margin-block-start:0' }, 'لقطات الشاشة (صور)'),
    h('p', {}, 'يُقرأ النص من الصورة داخل متصفحك (مجانًا، ولا تُرسل الصورة لأي جهة، ولا تُحفظ). تراجع النص وتصحّحه، ثم تُستخرج الأدلة وتنتظر مراجعتك.'),
    h('div', { class: 'msg warn' }, 'الصورة لا تُعرّفنا بمن كتب كل سطر، فيُعامل النص كأنه من المعلنة. إن كانت الصورة فيها رسائلك أيضًا فاختر «الجانب» الصحيح أو احذف سطورك من النص قبل الحفظ. القراءة من الصور أقل دقة من النص المنسوخ، خصوصًا في الأرقام: راجع الجوال والسعر بعينك.'),
    h('label', { for: 'shots' }, 'اختر صورة أو أكثر'), files,
    h('label', { for: 'shot-target' }, 'لأي معلن؟ (اتركه «تلقائي» ليتعرّف عليه النظام)'), h('div', { class: 'row' }, target, newName),
    h('p', { class: 'mut small' }, 'في الوضع التلقائي: إن وُجد في الصورة حساب أو اسم معلن مسجّل تُدمج المعلومات الجديدة فقط في سجله، وإلا يُسجَّل معلن جديد ويُستخرج منه كل ما أمكن (المنطقة، المدينة، الجوال، السعر، الحسابات…).'),
    h('label', { for: 'shot-side' }, 'الجانب المقروء'), side, out);
}

async function shotCard(ctx, file, out, { target, newName, side }) {
  const advertiserId = target.value && target.value !== '__new__' ? target.value : null; const newAdvertiserName = target.value === '__new__' ? newName.value.trim() : '';
  const status = h('div', { class: 'small mut' }, 'جارٍ قراءة النص من الصورة…'); const bar = h('progress', { max: 1, value: 0 });
  const card = h('div', { class: 'card' }, h('div', { class: 'row' }, h('b', {}, file.name)), bar, status); out.prepend(card);
  const fail = (t) => { clear2(card, [h('b', {}, file.name), h('div', { class: 'msg bad', role: 'alert' }, t)]); };
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return fail('نوع الصورة غير مدعوم (PNG أو JPG أو WebP).');
  if (file.size > 15 * 1024 * 1024) return fail('الصورة أكبر من 15 ميغابايت.');
  if (target.value === '__new__' && !newAdvertiserName) return fail('اكتب اسم المعلن الجديد، أو اختر «تلقائي».');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const first = await ocrImage(file, { onProgress: (p) => { bar.value = p; } });
    status.textContent = 'جارٍ قراءة اسم المعلن من عنوان الصورة…';
    const { lines, headerName } = await refineProfileHeader(file, first);   // لقطة ملف شخصي: يعيد قراءة الاسم بدقة أعلى
    const kept = cleanOcrLines(lines, { side: side.value });
    const red = redactLines(kept.map((l) => l.text));
    const confByText = new Map(kept.map((l) => [l.text, l.conf]));
    if (!red.lines.length) return fail('لم يُقرأ نص مفيد من الصورة. جرّب صورة أوضح أو غيّر «الجانب المقروء».');
    const nameIn = h('input', { id: 'shot-name-' + Math.random().toString(36).slice(2, 7), value: headerName ?? '', placeholder: 'اسم المعلن (اختياري: يُستخرج من الصورة إن أمكن)', 'aria-label': 'اسم المعلن المقروء من الصورة', style: 'inline-size:100%' });
    const ta = h('textarea', { rows: Math.min(14, red.lines.length + 2), style: 'inline-size:100%', 'aria-label': 'النص المقروء من الصورة', value: red.lines.join('\n') });
    const save = h('button', { class: 'pri', onclick: async () => {
      save.disabled = true; status.className = 'small mut'; status.textContent = 'جارٍ الحفظ…';
      try {
        const r = await ingestScreenshot(ctx.sb, { name: file.name, bytes, lines: ta.value.split('\n').map((x) => x.trim()).filter(Boolean), confByText, advertiserId, newAdvertiserName, detectedName: nameIn.value.trim(), onProgress: () => {} });
        if (r.status === 'already_imported') { status.className = 'msg warn'; status.textContent = 'هذه الصورة مستوردة سابقًا (نفس المحتوى).'; return; }
        if (r.status !== 'done') { status.className = 'msg bad'; status.textContent = `تعذّر الحفظ (${r.error ?? r.status}). أعد المحاولة بنفس الصورة.`; save.disabled = false; return; }
        if (r.status === 'empty') { status.className = 'msg warn'; status.textContent = 'لم يُستخرج من هذه الصورة اسم ولا معلومة موثوقة (القراءة طلاسم أو الصورة غير واضحة)، فلم يُسجَّل شيء. جرّب صورة أوضح أو بدقة أعلى.'; return; }
        const who = r.createdAdvertiser ? `سُجّل معلن جديد «${r.advertiserName}»${r.matchedBy === 'new_placeholder' ? ' (باسم مؤقت: لم يظهر اسمه في الصورة، غيّره من صفحة المعلن)' : r.matchedBy === 'new_header' ? ' (الاسم مقروء من عنوان الصورة)' : r.matchedBy === 'new_guess' ? ' (الاسم مأخوذ من أول سطر في الصورة، تأكد منه)' : ''}` : `أُضيفت إلى المعلن الموجود «${r.advertiserName}»${r.matchedBy === 'handle' ? ' (بمعرّف حسابه)' : r.matchedBy === 'name' ? ' (باسمه في الصورة)' : ''}`;
        status.className = 'msg ok'; status.textContent = `اكتمل: ${who}. ${r.summary.records} دليلًا جديدًا بانتظار المراجعة${r.summary.skippedKnown ? `، وتُجوهل ${r.summary.skippedKnown} معروفًا عنده أصلًا` : ''}${r.summary.records ? '' : ' (لم يُعثر على معلومة جديدة في هذا النص)'}.`; save.remove(); ta.disabled = true;
      } catch (e) { status.className = 'msg bad'; status.textContent = e.message; save.disabled = false; }
    } }, 'استخراج الأدلة');
    const img = h('img', { alt: 'الصورة المرفوعة', src: URL.createObjectURL(file), style: 'max-inline-size:160px;max-block-size:240px;border-radius:8px;border:1px solid var(--line)', onload: (e) => URL.revokeObjectURL(e.target.src) });
    clear2(card, [h('div', { class: 'row' }, h('b', {}, file.name), h('span', { class: 'mut small' }, `${kept.length} سطرًا مقروءًا`)),
      red.findings.length ? h('div', { class: 'msg warn' }, 'حُجبت بيانات بنكية من النص (وقد يُحجب معها ما يليها من أسطر).') : null,
      h('div', { class: 'row', style: 'align-items:flex-start' }, img, h('div', { style: 'flex:1;min-inline-size:240px' }, advertiserId || newAdvertiserName ? null : [h('label', { for: nameIn.id }, headerName ? 'اسم المعلن (قُرئ من الصورة، صحّحه إن لزم)' : 'اسم المعلن (لم يُقرأ من الصورة، اكتبه أو اتركه ليُسمّى مؤقتًا)'), nameIn], h('label', { for: undefined }, 'راجع النص وصحّح الأخطاء (خصوصًا الأرقام) ثم احفظ'), ta)),
      status, h('div', { class: 'row' }, save)]);
    status.textContent = '';
  } catch (e) { console.error(e); fail(`تعذّرت القراءة: ${e.message}`); }
}
function clear2(el, kids) { while (el.firstChild) el.removeChild(el.firstChild); el.append(...kids.filter(Boolean)); }
