// الاستخراج من لقطات الشاشة: صورة -> نص (OCR محلي في المتصفح، مجاني، لا تُرسل الصورة لأي خادم) -> سطور -> المحرك نفسه.
// الدالتان النقيتان (cleanOcrLines, planScreenshot) تُختبران في Node؛ التعرّف نفسه يحتاج متصفحًا.
import { extractAll } from '../../src/engine/pipeline.mjs';
import { redactSensitive } from '../../src/engine/sensitive.mjs';

const OCR_BASE = new URL('../vendor/ocr/', import.meta.url).href;
const TIME_ONLY = /^[\s\d٠-٩:٫.،,]*\s*[صم]?\s*$/;          // «9:06 م» أو ما يشبهه (يقرؤه OCR أحيانًا «6م»)
const MIN_CONF = 35;                                          // سطر ثقته أقل من هذا يُهمل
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

/** يقرأ صورة ويعيد سطورًا [{text, conf, cx}] حيث cx موضع منتصف السطر نسبةً لعرض الصورة (0=يسار، 1=يمين) */
export async function ocrImage(blob, { onProgress } = {}) {
  onProgressRef = onProgress;
  const w = await getWorker();
  const r = await w.recognize(await preprocessImage(blob), {}, { blocks: true });
  const blocks = r.data.blocks ?? [];
  const width = Math.max(1, ...blocks.map((b) => b.bbox.x1));
  const lines = blocks.flatMap((b) => b.paragraphs.flatMap((p) => p.lines.map((l) => ({ text: l.text.trim(), conf: Math.round(l.confidence), cx: (l.bbox.x0 + l.bbox.x1) / 2 / width }))));
  return { lines, imageWidth: width };
}

/** تنظيف: إسقاط الفارغ وسطور الوقت والمشوّش، ثم تصفية الجانب (الرسائل على اليمين/اليسار) */
export function cleanOcrLines(lines, { side = 'all' } = {}) {
  return lines.filter((l) => l.text && !TIME_ONLY.test(l.text) && l.conf >= MIN_CONF && (/\d/.test(l.text) || l.text.replace(/\s/g, '').length >= 3))
    .filter((l) => side === 'all' || (side === 'left' ? l.cx < 0.5 : l.cx >= 0.5));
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
