// الاستخراج من لقطات الشاشة: صورة -> نص (OCR محلي في المتصفح، مجاني، لا تُرسل الصورة لأي خادم) -> سطور -> المحرك نفسه.
// الدالتان النقيتان (cleanOcrLines, planScreenshot) تُختبران في Node؛ التعرّف نفسه يحتاج متصفحًا.
import { extractAll } from '../../src/engine/pipeline.mjs';
import { redactSensitive } from '../../src/engine/sensitive.mjs';

const OCR_BASE = new URL('../vendor/ocr/', import.meta.url).href;
const TIME_ONLY = /^[\s\d٠-٩:٫.،,]*\s*[صم]?\s*$/;          // «9:06 م» أو ما يشبهه (يقرؤه OCR أحيانًا «6م»)
const MIN_CONF = 55;                                          // سطر ثقته أقل من هذا يُهمل (ما دون ذلك طلاسم غالبًا: 24–49% في الصور الرديئة)
const SOFT_CONF = 75;                                         // بين الحدين: يُهمل إن بدا مشوّشًا (رموز/حروف مفردة/تكرار حرف)
const MIN_OK_WIDTH = 900;                                     // أصغر عرض نقرأ منه بلا تكبير
const OCR_FACTOR = 0.9;                                       // سقف: ما يأتي من صورة أقل يقينًا من نص منسوخ

/** يحمّل Tesseract عند أول استعمال فقط (الملفات ~13MB فلا تُحمَّل مع الصفحة) */
let loading;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  return (loading ??= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = `${OCR_BASE}tesseract.min.js`;
    s.onload = () => res(window.Tesseract); s.onerror = () => { loading = null; rej(new Error('تعذّر تحميل مكتبة التعرّف على النص (تحقق من الاتصال)')); };
    document.head.append(s);
  }));
}

let workerP; let onProgressRef = null;
async function getWorker() {
  const T = await loadTesseract();
  return (workerP ??= T.createWorker('ara', 1, {
    workerPath: `${OCR_BASE}worker.min.js`, corePath: OCR_BASE, langPath: OCR_BASE, gzip: true, workerBlobURL: false,
    logger: (m) => { if (m.status === 'recognizing text') onProgressRef?.(m.progress); },
  }).catch((e) => { workerP = null; throw e; }));
}

async function isDark(bmp) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0, 64, 64);
  const d = x.getImageData(0, 0, 64, 64).data; let sum = 0; for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return sum / (d.length / 4) < 110;
}

/**
 * تهيئة الصورة قبل التعرّف: تكبير الصور الصغيرة (الدقة تحدد الدقة)، تدرّج رمادي، عكس الوضع الداكن، وتمديد التباين.
 * تعيد Blob جديدًا؛ الصورة الأصلية لا تُمسّ.
 */
export async function preprocessImage(blob, { targetWidth = 1600, maxScale = 3 } = {}) {
  const bmp = await createImageBitmap(blob);
  const dark = await isDark(bmp);
  if (!dark && bmp.width >= MIN_OK_WIDTH) { bmp.close?.(); return blob; }  // لقطة نظيفة وكبيرة: التهيئة قد تضرّ (جُرّب)، فنتركها كما هي
  const scale = Math.min(maxScale, Math.max(1, targetWidth / bmp.width));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  const img = ctx.getImageData(0, 0, c.width, c.height); const d = img.data; const n = d.length / 4; const gray = new Uint8ClampedArray(n);
  let sum = 0; for (let i = 0; i < n; i++) { const g = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; gray[i] = g; sum += g; }
  const invert = sum / n < 110;                                            // خلفية داكنة => نعكس ليصير النص داكنًا على فاتح
  const hist = new Uint32Array(256); for (let i = 0; i < n; i++) { if (invert) gray[i] = 255 - gray[i]; hist[gray[i]]++; }
  let lo = 0, hi = 255, acc = 0; for (; lo < 255 && acc + hist[lo] < n * 0.01; lo++) acc += hist[lo]; acc = 0; for (; hi > 0 && acc + hist[hi] < n * 0.01; hi--) acc += hist[hi];
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < n; i++) { const v = Math.max(0, Math.min(255, ((gray[i] - lo) * 255) / span)); d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  return new Promise((res) => c.toBlob(res, 'image/png'));
}

async function readBlocks(w, pre) {
  const r = await w.recognize(pre, {}, { blocks: true });
  const blocks = r.data.blocks ?? [];
  const width = Math.max(1, ...blocks.map((b) => b.bbox.x1));
  const lines = blocks.flatMap((b) => b.paragraphs.flatMap((p) => p.lines.map((l) => ({ text: l.text.trim(), conf: Math.round(l.confidence), cx: (l.bbox.x0 + l.bbox.x1) / 2 / width, y0: l.bbox.y0, y1: l.bbox.y1 }))));
  return { lines, width };
}

/** يقرأ صورة ويعيد سطورًا [{text, conf, cx, y0, y1}] حيث cx موضع منتصف السطر نسبةً لعرض الصورة (0=يسار، 1=يمين) وy بكسلات الصورة المهيّأة (pageW/pageH أبعادها) */
export async function ocrImage(blob, { onProgress } = {}) {
  onProgressRef = onProgress;
  const w = await getWorker();
  const pre = await preprocessImage(blob);
  const { lines, width } = await readBlocks(w, pre);
  const bm = await createImageBitmap(pre); const pageW = bm.width, pageH = bm.height; bm.close?.();
  return { lines, imageWidth: width, pageW, pageH };
}

// ---------- عنوان الملف الشخصي (اسم المعلن) ----------
// القراءة الكاملة للصورة تشوّه الخط الكبير للاسم («تغطيا ت | لشرق»)؛ إعادة قراءة شريط العنوان وحده بعد قصّه وتكبيره تعطي الاسم سليمًا (جُرّب على لقطة ملف تيك توك حقيقية).
const STATS_LABEL = /(?:متابعين|المتابعون|تسجيلات الإعجاب|تسجيلات الاعجاب|أتابعه|اتابعه)/;
const AR_CH = /[\u0621-\u064A]/g;
const HANDLE_LINE = /^@?[A-Za-z0-9._]{3,}$/;

/** شريط العنوان: من تحت شريط الحالة إلى فوق صف أرقام المتابعين. يُعاد null إن لم تكن لقطة ملف شخصي (لا صف «متابعين/أتابعه»). */
export function profileHeaderBand({ lines, pageH }) {
  if (!pageH) return null;
  const label = lines.find((l) => l.y0 != null && STATS_LABEL.test(l.text)); if (!label) return null;
  const nums = lines.filter((l) => l.y1 != null && l !== label && l.y1 <= label.y0 + 6 && label.y0 - l.y1 < pageH * 0.05 && /\d/.test(l.text)).sort((a, b) => b.y1 - a.y1)[0];
  const bottom = (nums?.y0 ?? label.y0 - pageH * 0.04) - pageH * 0.005; const top = pageH * 0.06;
  return bottom - top >= pageH * 0.05 ? { top, bottom } : null;
}

/** تنظيف اسم مقروء: يُزال الفاصل | والرموز والزخارف التي يقرؤها OCR كـ ++ و ©، ويبقى النص */
export function cleanHeaderName(t) {
  const toks = String(t ?? '').replace(/[^\u0621-\u064A\u0660-\u0669A-Za-z0-9\s.]/g, ' ').split(/\s+/).filter(Boolean);
  // حرف منفرد (عدا «و») أو رقم من خانة/خانتين هو غالبًا زخرفة قرأها OCR حرفًا (✨ تُقرأ «ض» أو «ا»)
  return toks.filter((x) => !(x.length === 1 && x !== 'و') && !/^\d{1,2}$/.test(x)).join(' ').slice(0, 60);
}

/** يختار سطور الاسم من قراءة الشريط: أسطر عربية واضحة متقاربة رأسيًا (الاسم قد يلتف على سطرين)، تتوقف عند معرّف الحساب. */
export function pickHeaderName(lines) {
  const ok = lines.filter((l) => l.conf >= 60 && (l.text.match(AR_CH) ?? []).length >= 3 && !STATS_LABEL.test(l.text) && !HANDLE_LINE.test(l.text.trim())).sort((a, b) => a.y0 - b.y0);
  const picked = [];
  for (const l of ok) { const prev = picked.at(-1); if (prev && l.y0 - prev.y1 > 1.2 * (prev.y1 - prev.y0)) break; if (picked.length < 3) picked.push(l); }
  const name = cleanHeaderName(picked.map((l) => l.text).join(' '));
  return (name.match(AR_CH) ?? []).length >= 4 ? { name, lines: picked } : null;
}

/** لقطة ملف شخصي: يعيد قراءة شريط العنوان ويستبدل به السطور المشوّهة. يعيد {lines, headerName}. أي فشل = القراءة الأصلية كما هي. */
export async function refineProfileHeader(blob, res) {
  try {
    const band = profileHeaderBand(res); if (!band) return { lines: res.lines, headerName: null };
    const bmp = await createImageBitmap(blob); const sy = bmp.height / res.pageH; const y = Math.round(band.top * sy), h = Math.round((band.bottom - band.top) * sy);
    const scale = Math.max(1, Math.min(3, 1400 / bmp.width)); const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(h * scale);
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, y, bmp.width, h, 0, 0, c.width, c.height); bmp.close?.();
    const crop = await new Promise((r) => c.toBlob(r, 'image/png'));
    const { lines: hl } = await readBlocks(await getWorker(), await preprocessImage(crop));
    const picked = pickHeaderName(hl); if (!picked) return { lines: res.lines, headerName: null };
    const inBand = (l) => l.y0 != null && l.y0 >= band.top - 6 && l.y1 <= band.bottom + 6;
    const header = picked.lines.map((l) => ({ text: cleanHeaderName(l.text), conf: l.conf, cx: 0.5, header: true })).filter((l) => l.text);
    return { lines: [...header, ...res.lines.filter((l) => !inBand(l))], headerName: picked.name };
  } catch (e) { console.warn('profile header pass failed', e); return { lines: res.lines, headerName: null }; }
}

/** هل يبدو السطر طلاسم؟ (حروف مفردة كثيرة، تكرار حرف 3+ مرات، رموز كثيرة، أو لا كلمة بـ3 حروف فأكثر) */
export function looksGarbled(text) {
  const t = String(text ?? '').trim(); if (!t) return true;
  const letters = (t.match(/[\u0621-\u064A\u066E-\u06D3A-Za-z]/g) ?? []).length;
  const digits = (t.match(/[\d\u0660-\u0669]/g) ?? []).length;
  const symbols = t.replace(/[\s\u0621-\u064A\u066E-\u06D3A-Za-z\d\u0660-\u0669.,:،؛؟?!@#_\-\/%()]/g, '').length;
  if (symbols / t.length > 0.12) return true;
  if (letters === 0) return digits === 0;                          // أرقام فقط تبقى (مبلغ/جوال)، الرموز وحدها طلاسم
  const toks = t.split(/\s+/).filter((x) => /[\u0621-\u064A\u066E-\u06D3A-Za-z]/.test(x));
  if (/([\u0621-\u064A])\1{2,}/.test(t)) return true;             // «بمجدووواة»
  if (toks.length >= 4 && toks.filter((x) => x.replace(/[^\u0621-\u064A\u066E-\u06D3A-Za-z]/g, '').length <= 2).length / toks.length >= 0.6) return true;
  return !toks.some((x) => x.replace(/[^\u0621-\u064A\u066E-\u06D3A-Za-z]/g, '').length >= 3) && digits === 0;
}

/** تنظيف: إسقاط الفارغ وسطور الوقت والطلاسم (ثقة منخفضة، أو متوسطة ومشوّشة)، ثم تصفية الجانب (الرسائل على اليمين/اليسار) */
export function cleanOcrLines(lines, { side = 'all' } = {}) {
  return lines.filter((l) => l.text && !TIME_ONLY.test(l.text) && l.conf >= MIN_CONF && (l.conf >= SOFT_CONF || l.header || !looksGarbled(l.text)) && (/\d/.test(l.text) || l.text.replace(/\s/g, '').length >= 3))
    .filter((l) => l.header || side === 'all' || (side === 'left' ? l.cx < 0.5 : l.cx >= 0.5));
}

/** يحجب البيانات البنكية على النص كاملًا (السياق يلزم لكشف الكتلة) ويعيد {lines, findings}. قد ينقص عدد الأسطر عمدًا. */
export function redactLines(texts) {
  const r = redactSensitive(texts.join('\n'));
  return { lines: r.text.split('\n').map((t) => t.trim()).filter(Boolean), findings: r.findings };
}

/**
 * أسطر نصية -> رسائل افتراضية + سجلات. الافتراض المعلن: كل سطر من المعلنة (الصورة لا تعرّفنا بالمرسل)،
 * لذا تُخفَّض الثقة ويُوسَم كل سجل value.source='ocr'. كل شيء يبقى «بانتظار المراجعة».
 * confByText: خريطة نص السطر -> ثقة OCR (0..100)، والمجهول يأخذ 80.
 */
export function planScreenshot({ lines, sha, confByText = new Map() }) {
  const messages = lines.map((text, i) => ({ ordinal: i, sentAt: null, sender: null, direction: 'from_advertiser', isSystem: false, body: text, text, edited: false, deleted: false, attachments: [], hasAttachment: false, fingerprint: `ocr|${sha.slice(0, 12)}|${i}`, dateValid: false }));
  const records = extractAll(messages).map((r) => {
    const lineConf = (confByText.get(messages[r.message_ordinal]?.text) ?? 80) / 100;
    const confidence = Math.round(Math.min(1, r.confidence * Math.max(0.5, lineConf) * OCR_FACTOR) * 1000) / 1000;
    return { ...r, confidence, value: { ...r.value, source: 'ocr', ocr_confidence: Math.round(lineConf * 100) } };
  });
  return { messages, records };
}
