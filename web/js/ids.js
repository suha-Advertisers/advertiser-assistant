// معرّفات حتمية: نفس الملف => نفس المعرّفات دائمًا، فيصبح الحفظ بالكامل idempotent
// (إعادة المحاولة أو الاستكمال بعد انقطاع لا تكرر معلنًا ولا سجلًا).
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(bytes) {
  return toHex(await crypto.subtle.digest('SHA-256', bytes));
}

/** UUID بصيغة v5 مشتق من نص (SHA-256 مقتطع). مفيد كمعرّف ثابت لصف يُنشأ من ملف. */
export async function detUuid(seed) {
  const h = toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed)));
  const variant = '89ab'[parseInt(h[16], 16) % 4];
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
