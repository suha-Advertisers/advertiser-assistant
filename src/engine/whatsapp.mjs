// محلل تصدير واتساب (نصي). صُمّم على صيغة عيّنة حقيقية:
//   «٣٠‏/٨‏/٢٠٢٦، ١٢:٠٩ ص - الاسم: النص» مع أرقام هندية وعلامات اتجاه خفية وCRLF.
import { toAsciiDigits, normalizeArabic } from './normalize.mjs';

const INVISIBLE = /[\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;
const clean = (l) => toAsciiDigits(l).replace(INVISIBLE, '');

// ترويسة: [اختياري] D/M/YYYY، h:mm(:ss) [ص|م|AM|PM] [-]
const HEADER = /^\[?(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})[,،]?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([صمAaPp])?\.?[Mm]?\]?\s*(?:[-–—]\s*)?/;

export function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

/** اسم المحادثة من اسم الملف: «_دردشة_في_واتساب_مع_X.txt» أو «WhatsApp Chat with X.txt» */
export function titleFromFilename(name) {
  let s = String(name ?? '').replace(/\.[A-Za-z0-9]{2,5}$/, '').replace(/_/g, ' ').trim();
  s = s.replace(/^(?:دردشة\s+(?:في\s+)?واتساب\s+مع|محادثة\s+واتساب\s+مع|whatsapp\s+chat\s+with)\s*/i, '');
  s = s.replace(/\s*\(\d+\)\s*$/, '').trim();
  return s || null;
}

const MEDIA_OMITTED = /^<\s*(?:تم استبعاد الوسائط|Media omitted|attached:[^>]*)\s*>\s*$/i;
const FILE_ATTACHED = /^(.+?\.[A-Za-z0-9]{2,5})\s*\((?:الملف مرفق|file attached)\)\s*$/i;
const EDITED_MARK = /\s*<\s*(?:تم تعديل هذه الرسالة|This message was edited)\s*>\s*/gi;
const DELETED_MSG = /^\s*(?:تم حذف هذه الرسالة|You deleted this message|This message was deleted|🚫\s*(?:تم حذف هذه الرسالة|This message was deleted))\s*\.?\s*$/i;
const BARE_FILENAME = /^[A-Za-z0-9_\-]{3,40}(?:\.[A-Za-z0-9]{2,5})?$/;

function parseAttachments(body) {
  const lines = body.split('\n');
  const attachments = [];
  const keep = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (MEDIA_OMITTED.test(t)) {
      const next = (lines[i + 1] ?? '').trim();
      const att = { kind: 'omitted', name: null };
      if (next && BARE_FILENAME.test(next) && /\d/.test(next)) { att.name = next; i++; }
      attachments.push(att);
      continue;
    }
    const fm = t.match(FILE_ATTACHED);
    if (fm) { attachments.push({ kind: 'file', name: fm[1] }); continue; }
    keep.push(lines[i]);
  }
  return { attachments, text: keep.join('\n').trim() };
}

function to24h(h, ap) {
  if (!ap) return h;
  const pm = /[مPp]/.test(ap);
  if (pm) return h === 12 ? 12 : h + 12;
  return h === 12 ? 0 : h;
}
const pad = (n) => String(n).padStart(2, '0');

/**
 * @param {string} raw نص الملف
 * @param {{myNames?: string[], fileName?: string}} opts
 * myNames: أسماؤك كما تظهر في واتساب (قد تكون رموزًا فقط). فارغة => الاتجاه unknown (لا تخمين).
 */
export function parseWhatsAppExport(raw, opts = {}) {
  const myNames = (opts.myNames ?? []).map((n) => normalizeArabic(n)).filter(Boolean);
  const lines = String(raw ?? '').replace(/\r\n?/g, '\n').split('\n');
  const heads = [];
  let cur = null;
  for (const line of lines) {
    const c = clean(line);
    const m = c.match(HEADER);
    if (m) {
      cur = { a: +m[1], b: +m[2], y: +m[3], hh: +m[4], mm: +m[5], ap: m[7] || null, rest: c.slice(m[0].length), rawFirst: line };
      heads.push(cur);
    } else if (cur) {
      cur.rest += '\n' + c;
    }
  }

  const maxA = Math.max(0, ...heads.map((h) => h.a));
  const maxB = Math.max(0, ...heads.map((h) => h.b));
  let dateOrder = 'dmy', dateOrderAmbiguous = false;
  if (maxA > 12) dateOrder = 'dmy';
  else if (maxB > 12) dateOrder = 'mdy';
  else dateOrderAmbiguous = heads.length > 0;

  const dupCount = new Map();
  const messages = heads.map((h, i) => {
    const day = dateOrder === 'dmy' ? h.a : h.b;
    const month = dateOrder === 'dmy' ? h.b : h.a;
    const year = h.y < 100 ? 2000 + h.y : h.y;
    const hour = to24h(h.hh, h.ap);
    const valid = month >= 1 && month <= 12 && day >= 1 && day <= 31 && hour <= 23 && h.mm <= 59;
    const sentAt = valid ? `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(h.mm)}:00` : null;

    const firstLine = h.rest.split('\n')[0];
    const ix = firstLine.indexOf(': ');
    let sender = null, body = h.rest, isSystem = true;
    if (ix > 0 && ix <= 80) { sender = firstLine.slice(0, ix).trim(); body = h.rest.slice(ix + 2); isSystem = false; }
    body = body.replace(/\s+$/g, '');

    let direction = 'system';
    if (!isSystem) {
      if (!myNames.length) direction = 'unknown';
      else direction = myNames.includes(normalizeArabic(sender)) ? 'from_me' : 'from_advertiser';
    }
    const parsed = isSystem ? { attachments: [], text: body } : parseAttachments(body);
    const attachments = parsed.attachments;
    const edited = !isSystem && EDITED_MARK.test(parsed.text);
    EDITED_MARK.lastIndex = 0;
    const deleted = !isSystem && DELETED_MSG.test(parsed.text.trim());
    const text = edited ? parsed.text.replace(EDITED_MARK, ' ').trim() : parsed.text;
    EDITED_MARK.lastIndex = 0;
    const base = `${sentAt}|${sender}|${cyrb53(body)}`;
    const k = (dupCount.get(base) ?? 0) + 1;
    dupCount.set(base, k);
    return { ordinal: i, sentAt, sender, direction, isSystem, body, text, edited, deleted, attachments, hasAttachment: attachments.length > 0, fingerprint: `${base}|${k}`, dateValid: valid };
  });

  const senders = [...new Set(messages.filter((m) => !m.isSystem).map((m) => m.sender))];
  return {
    format: 'whatsapp_txt',
    title: titleFromFilename(opts.fileName),
    dateOrder, dateOrderAmbiguous,
    senders,
    messages,
    stats: {
      total: messages.length,
      system: messages.filter((m) => m.isSystem).length,
      withAttachments: messages.filter((m) => m.hasAttachment).length,
      invalidDates: messages.filter((m) => !m.dateValid).length,
      unknownDirection: messages.filter((m) => m.direction === 'unknown').length,
    },
  };
}
