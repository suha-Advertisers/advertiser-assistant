// حسابات وروابط ذكرتها المعلنة، والترشيحات (معلنون آخرون تذكرهم). من رسائل المعلنة فقط.
import { normalizeArabic, extractUrls, extractPhones } from './normalize.mjs';
import { redactSensitive } from './sensitive.mjs';

const OWN = /(?:حسابي|يوزري|سنابي|انستاي|انستقرامي|تيك توكي|حساباتي)/;
const THEIRS = /(?:يوزركم|حسابكم|حساب الشركه|حسابك\b|يوزرك\b|حسابنا)/;
const HANDLE = /(?<![\w.\/])@([A-Za-z][A-Za-z0-9._]{2,29})/g;

/** حسابات/روابط المعلنة. «يوزركم/حسابكم» = حساب الشركة فيُستبعد. بلا قرينة: ownership=unknown للمراجعة. */
export function extractAccountMentions(messages) {
  const out = [];
  for (const msg of messages) {
    if (msg.direction !== 'from_advertiser' || msg.isSystem || msg.deleted || !msg.text) continue;
    const text = redactSensitive(msg.text).text;
    const n = normalizeArabic(text);
    const ownership = THEIRS.test(n) ? 'theirs' : OWN.test(n) ? 'own' : 'unknown';
    if (ownership === 'theirs') continue;
    for (const u of extractUrls(text)) {
      if (!u.handle && !u.short_link) continue;
      out.push({
        field: 'account', message_ordinal: msg.ordinal, message_fingerprint: msg.fingerprint,
        value: { platform: u.platform, handle: u.handle, url_canonical: u.url_canonical, short_link: !!u.short_link, ownership },
        quote: u.raw.slice(0, 200), confidence: ownership === 'own' ? 0.85 : 0.5,
        dedupe_key: `acct|${msg.fingerprint}|${u.platform}|${u.handle ?? u.raw}`,
      });
    }
    const bare = text.replace(/https?:\/\/\S+/g, ' ');
    for (const m of bare.matchAll(HANDLE)) {
      out.push({
        field: 'account', message_ordinal: msg.ordinal, message_fingerprint: msg.fingerprint,
        value: { platform: null, handle: m[1].toLowerCase(), url_canonical: null, short_link: false, ownership },
        quote: m[0], confidence: ownership === 'own' ? 0.8 : 0.45,
        dedupe_key: `acct|${msg.fingerprint}|bare|${m[1].toLowerCase()}`,
      });
    }
  }
  return out;
}

// حدّ كلمة قبل العبارة وبعد «مع»: «حبيت أتواصل معكم» (تواصل معي أنا) ليست ترشيحًا، و«تواصلي مع سارة» ترشيح
const AR_L = '\\u0621-\\u064A';
const REFERRAL_CUE = new RegExp(`(?<![${AR_L}])(?:انصح(?:ك|كم)?|ارشح(?:ك|لك|لكم)?|اقترح(?:ك|لك)?|تعامل(?:ي|وا)? مع(?![${AR_L}])|تواصل(?:ي|وا)? مع(?![${AR_L}])|اعرف (?:معلنه|اعلانيه|مشهوره|بنت|وحده|شخص)|زميلتي|صديقتي|اختي|معلنه ثانيه|فيه وحده|فيه معلنه|عندي صديقه)`);

/** ترشيحات: لا تُسجَّل إلا بوجود عبارة ترشيح صريحة. الحسابات بلا عبارة ترشيح ليست ترشيحًا. */
export function extractReferrals(messages) {
  const out = [];
  for (const msg of messages) {
    if (msg.direction !== 'from_advertiser' || msg.isSystem || msg.deleted || !msg.text) continue;
    const text = redactSensitive(msg.text).text;
    const n = normalizeArabic(text);
    const cue = n.match(REFERRAL_CUE);
    if (!cue) continue;
    const urls = extractUrls(text).filter((u) => u.handle || u.short_link);
    const bare = [...text.replace(/https?:\/\/\S+/g, ' ').matchAll(HANDLE)].map((m) => m[1].toLowerCase());
    const phones = extractPhones(text);
    const priceM = n.match(/(?<!\d)(\d{3,5})(?!\d)/);
    // الاسم بعد عبارة الترشيح حتى نهاية السطر (بلا روابط/أرقام)، مقصوص ومنقّى
    const after = text.split('\n').map((l) => l.trim()).find((l) => REFERRAL_CUE.test(normalizeArabic(l))) ?? '';
    const cueEnd = normalizeArabic(after).search(REFERRAL_CUE);
    let nameRaw = after.slice(cueEnd >= 0 ? Math.min(after.length, cueEnd) : 0)
      .replace(/https?:\/\/\S+|@\S+|[\d+]+/g, ' ')
      .replace(/^(?:\S+\s){0,2}?(?:معلنه|معلنة|اسمها|اسمه|يسمونها)\s+/u, '')
      .replace(/\s+/g, ' ').trim();
    nameRaw = nameRaw.split(/\s+/).slice(0, 4).join(' ');
    const base = { field: 'referral', message_ordinal: msg.ordinal, message_fingerprint: msg.fingerprint };
    const common = { price_raw: priceM ? priceM[1] : null };
    const identities = [
      ...urls.map((u) => ({ platform: u.platform, handle: u.handle, url_canonical: u.url_canonical })),
      ...bare.map((h) => ({ platform: null, handle: h, url_canonical: null })),
      ...phones.map((p) => ({ platform: null, handle: null, url_canonical: null, phone_norm: p.value_norm })),
    ];
    if (!identities.length) identities.push({ platform: null, handle: null, url_canonical: null });
    identities.forEach((id, k) => out.push({
      ...base, value: { name_raw: nameRaw || null, ...id, ...common },
      quote: text.slice(0, 200),
      confidence: (id.handle || id.url_canonical || id.phone_norm) ? 0.65 : 0.3,
      dedupe_key: `ref|${msg.fingerprint}|${k}|${id.handle ?? id.phone_norm ?? nameRaw ?? ''}`,
    }));
  }
  return out;
}
