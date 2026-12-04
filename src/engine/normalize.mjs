// نواة التوحيد: لا تعتمد على أي مكتبة ولا شبكة. كل دالة نقية (pure).

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const EXT_ARABIC_INDIC = '۰۱۲۳۴۵۶۷۸۹';

/** يحوّل الأرقام الهندية/الفارسية إلى لاتينية */
export function toAsciiDigits(s) {
  return String(s ?? '').replace(/[٠-٩۰-۹]/g, (ch) => {
    const i = ARABIC_INDIC.indexOf(ch);
    return String(i >= 0 ? i : EXT_ARABIC_INDIC.indexOf(ch));
  });
}

/** توحيد النص العربي للمطابقة فقط (لا يُعرض للمستخدم) */
export function normalizeArabic(s) {
  return toAsciiDigits(s)
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '') // التشكيل
    .replace(/\u0640/g, '')                              // التطويل
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '') // علامات الاتجاه
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** يوحّد رقم الجوال. يعيد null إن لم يكن رقمًا صالحًا (لا تخمين). */
export function normalizePhone(raw) {
  const ascii = toAsciiDigits(raw);
  const hadPlus = /^\s*\+/.test(ascii);
  let d = ascii.replace(/\D/g, '');
  if (!d) return null;
  const hadZeroZero = d.startsWith('00');
  if (hadZeroZero) d = d.slice(2);

  if (/^05\d{8}$/.test(d)) return { value_norm: '966' + d.slice(1), kind: 'saudi_mobile' };
  if (/^5\d{8}$/.test(d)) return { value_norm: '966' + d, kind: 'saudi_mobile' };
  if (/^9665\d{8}$/.test(d)) return { value_norm: d, kind: 'saudi_mobile' };
  if (/^96605\d{8}$/.test(d)) return { value_norm: '966' + d.slice(4), kind: 'saudi_mobile' };

  // رقم دولي غير سعودي: نقبله فقط إن كُتب برمز دولة صريح (+ أو 00)
  if ((hadPlus || hadZeroZero) && d.length >= 8 && d.length <= 15 && !d.startsWith('966')) {
    return { value_norm: d, kind: 'international' };
  }
  return null;
}

/** يستخرج أرقام الجوال من نص حر دون تكرار */
export function extractPhones(text) {
  const src = toAsciiDigits(text);
  const out = [];
  const seen = new Set();
  // حدود صارمة: لا يبدأ داخل سلسلة أرقام/حروف ولا ينتهي داخل رقم (لمنع التقاط جزء من آيبان أو رمز)
  const re = /(?<![\dA-Za-z])(?:\+|00)?\d[\d\s\-().]{7,17}\d(?![\dA-Za-z])/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const n = normalizePhone(m[0]);
    if (n && !seen.has(n.value_norm)) {
      seen.add(n.value_norm);
      out.push({ raw: m[0].trim(), ...n, index: m.index });
    }
  }
  return out;
}

export function normalizeHandle(raw) {
  if (raw == null) return null;
  const h = String(raw).trim().replace(/^@+/, '').replace(/[\s.,،؛;:!؟?)\]]+$/g, '').toLowerCase();
  return h || null;
}

const SHORT_HOSTS = new Set(['vm.tiktok.com', 'vt.tiktok.com', 't.co', 'bit.ly', 'tinyurl.com', 'snp.ac', 'youtu.be']);
const IG_RESERVED = new Set(['p', 'reel', 'reels', 'explore', 'stories', 'tv', 'accounts', 'direct']);
const X_RESERVED = new Set(['i', 'home', 'search', 'intent', 'share', 'hashtag', 'explore', 'settings']);

function hostOf(u) {
  return u.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '');
}

/**
 * يوحّد رابط حساب. الروابط المختصرة لا تُحلّ (لا اتصال خارجي) بل تُعلَّم للمراجعة.
 * يعيد { platform, handle, url_canonical, short_link }
 */
export function canonicalizeUrl(raw) {
  if (!raw) return null;
  let s = String(raw).trim().replace(/[)\]»،.,;!؟?]+$/g, '');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = hostOf(u);

  if (SHORT_HOSTS.has(host)) {
    return { platform: host.includes('tiktok') ? 'tiktok' : null, handle: null, url_canonical: null, short_link: true };
  }
  const segs = u.pathname.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  const clean = (p) => 'https://' + host + (p ? '/' + p : '');

  if (host === 'instagram.com') {
    let h = null;
    if (segs[0] === 'stories' && segs[1]) h = segs[1];
    else if (segs[0] && !IG_RESERVED.has(segs[0].toLowerCase())) h = segs[0];
    h = normalizeHandle(h);
    return { platform: 'instagram', handle: h, url_canonical: h ? `https://instagram.com/${h}` : clean(segs.join('/')), short_link: false };
  }
  if (host === 'tiktok.com') {
    const at = segs.find((x) => x.startsWith('@'));
    const h = normalizeHandle(at);
    return { platform: 'tiktok', handle: h, url_canonical: h ? `https://tiktok.com/@${h}` : clean(segs.join('/')), short_link: false };
  }
  if (host === 'snapchat.com') {
    // روابط المشاركة /t/<رمز> مختصرة: لا تكشف المعرّف دون فتحها، ولا نفتحها (لا اتصال خارجي)
    if (segs[0] === 't') return { platform: 'snapchat', handle: null, url_canonical: clean(segs.join('/')), short_link: true };
    const h = segs[0] === 'add' ? normalizeHandle(segs[1]) : null;
    return { platform: 'snapchat', handle: h, url_canonical: h ? `https://snapchat.com/add/${h}` : clean(segs.join('/')), short_link: false };
  }
  if (host === 'x.com' || host === 'twitter.com') {
    const h = segs[0] && !X_RESERVED.has(segs[0].toLowerCase()) ? normalizeHandle(segs[0]) : null;
    return { platform: 'x', handle: h, url_canonical: h ? `https://x.com/${h}` : clean(segs.join('/')), short_link: false };
  }
  if (host === 'youtube.com') {
    const at = segs.find((x) => x.startsWith('@'));
    const h = normalizeHandle(at);
    return { platform: 'youtube', handle: h, url_canonical: h ? `https://youtube.com/@${h}` : clean(segs.join('/')), short_link: false };
  }
  if (host === 'facebook.com' || host === 'fb.com') {
    return { platform: 'facebook', handle: null, url_canonical: clean(segs.join('/')), short_link: false };
  }
  return { platform: null, handle: null, url_canonical: clean(segs.join('/')), short_link: false };
}

/** يستخرج الروابط من نص حر */
export function extractUrls(text) {
  const re = /(?:https?:\/\/|(?:www\.)?(?:instagram\.com|tiktok\.com|vm\.tiktok\.com|snapchat\.com|x\.com|twitter\.com|youtube\.com|facebook\.com)\/)[^\s<>"'،]+/gi;
  const out = [];
  for (const m of String(text ?? '').matchAll(re)) {
    const c = canonicalizeUrl(m[0]);
    if (c) out.push({ raw: m[0], ...c, index: m.index });
  }
  return out;
}
