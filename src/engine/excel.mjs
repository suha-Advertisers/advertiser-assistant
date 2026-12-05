// قارئ جداول المعلنين (Excel/CSV). مستقل عن مكتبة القراءة: يستقبل خلايا {v, link} فقط،
// فيغذّيه SheetJS في المتصفح. الروابط التشعبية المخفية خلف النص تُقرأ من link.
import { normalizeArabic, canonicalizeUrl } from './normalize.mjs';
import { parseFollowers, detectPlatform, extractCountsWithKind } from './followers.mjs';
import { pricesFromExcelRow } from './prices.mjs';

export function classifyHeader(h) {
  const n = normalizeArabic(h);
  if (!n) return { role: 'empty' };
  if (/ترتيب/.test(n)) return { role: 'ignore' };
  if (/متابع/.test(n)) return { role: 'followers' };
  if (/سعر/.test(n)) return { role: 'price', slot: /منزلي/.test(n) ? 'home' : /حضوري/.test(n) ? 'onsite' : 'single' };
  if (/منصات/.test(n)) return { role: 'platforms_included' };
  if (/احصائيات/.test(n)) return { role: 'analytics' };
  if (/ملاحظات/.test(n)) return { role: 'notes' };
  if (/تقييم/.test(n)) return { role: 'rating' };
  const platform = detectPlatform(n);
  if (platform || /رابط/.test(n)) return { role: 'link', platform };
  if (/معلن|^الاسم$|^اسم/.test(n)) return { role: 'name' };
  return { role: 'unknown' };
}

// غياب صريح للحساب: ليس خطأً ولا يحتاج مراجعة
const ABSENT = new Set(['غير متوفر', 'غير متوفره', 'لا يوجد', 'لايوجد', 'بدون', '-', '—', 'n/a', 'na', 'x']);
const isAbsent = (t) => ABSENT.has(normalizeArabic(t));
const cellText = (c) => (c == null ? '' : String(c.v ?? '').trim());
const looksUrl = (t) => /^(?:https?:\/\/|www\.)\S+$/i.test(t) || /^(?:instagram|tiktok|snapchat|x|twitter|youtube)\.com\/\S+$/i.test(t);

function accountFromCell(cell, platform) {
  const target = cell?.link ?? (looksUrl(cellText(cell)) ? cellText(cell) : null);
  if (!target) return { issue: cellText(cell) && !isAbsent(cellText(cell)) ? 'label_without_url' : null };
  const c = canonicalizeUrl(target);
  if (!c) return { issue: 'invalid_url' };
  return { account: { platform: c.platform ?? platform, handle: c.handle, url_canonical: c.url_canonical, short_link: !!c.short_link, label: cellText(cell) } };
}

/**
 * @param {{name:string, headers:string[], rows:{v:any,link?:string}[][]}} sheet  rows[i] هو سطر إكسل رقم i+2
 * @param {{defaultFollowersPlatform?:string, singlePriceCondition?:string}} opts
 */
export function parseSheet(sheet, opts = {}) {
  const cols = sheet.headers.map((h) => ({ h, ...classifyHeader(h) }));
  const nameCol = cols.findIndex((c) => c.role === 'name');
  if (nameCol < 0) return { sheet: sheet.name, kind: 'skipped', reason: 'no_name_column', advertisers: [], unmapped_headers: [] };
  const unmapped = cols.filter((c) => c.role === 'unknown').map((c) => c.h);
  const hasData = cols.some((c) => ['price', 'followers', 'analytics', 'notes', 'platforms_included'].includes(c.role));
  const advertisers = [];
  sheet.rows.forEach((row, i) => {
    const name = cellText(row[nameCol]);
    if (!name) return;
    const a = { source_ref: `${sheet.name}!${i + 2}`, name, accounts: [], followers: [], prices: [], issues: [], platforms_included: [], analytics: [], notes: null, rating: null, raw: {} };
    const priceCells = {};
    cols.forEach((c, ci) => {
      const cell = row[ci]; const t = cellText(cell);
      if (!t && !cell?.link) return;
      switch (c.role) {
        case 'followers': a.followers.push(...parseFollowers(t, { defaultPlatform: opts.defaultFollowersPlatform ?? null }).map((f) => ({ ...f, source_cell: c.h }))); break;
        case 'link': { const r = accountFromCell(cell, c.platform); if (r.account) a.accounts.push(r.account); else if (r.issue) a.issues.push({ column: c.h, issue: r.issue, raw: t }); break; }
        case 'price': priceCells[c.slot] = cell?.v ?? t; break;
        case 'platforms_included': a.platforms_included = t.split(/[+،,/|]+/).map((x) => detectPlatform(x)).filter(Boolean); break;
        case 'analytics': a.analytics = extractCountsWithKind(t); a.raw.analytics = t; break;
        case 'notes': a.notes = t; break;
        case 'rating': a.rating = t; break;
        default: break;
      }
    });
    if (Object.keys(priceCells).length) {
      const pr = pricesFromExcelRow({ home: priceCells.home, onsite: priceCells.onsite, single: priceCells.single }, { condition: opts.singlePriceCondition ?? null });
      a.prices = pr.prices;
      pr.issues.forEach((x) => a.issues.push({ column: x.column, issue: x.issue, raw: x.raw, candidates: x.candidates }));
    }
    advertisers.push(a);
  });
  return { sheet: sheet.name, kind: hasData ? 'advertisers' : 'links_only', advertisers, unmapped_headers: unmapped };
}

/** يدمج أوراق المصنف: الورقة المساعدة (روابط فقط) تُدمج بالاسم المطابق تمامًا إن كان فريدًا في الورقة الرئيسية */
export function parseWorkbook(sheets, opts = {}) {
  const parsed = sheets.map((s) => parseSheet(s, opts));
  const mains = parsed.filter((p) => p.kind === 'advertisers');
  const out = mains.flatMap((p) => p.advertisers.map((a) => ({ ...a, source_refs: [a.source_ref] })));
  const issues = [];
  const byName = new Map();
  for (const a of out) { const k = normalizeArabic(a.name); byName.set(k, [...(byName.get(k) ?? []), a]); }
  for (const p of parsed.filter((x) => x.kind === 'links_only')) {
    for (const c of p.advertisers) {
      const matches = byName.get(normalizeArabic(c.name)) ?? [];
      if (matches.length === 1) {
        const m = matches[0];
        const has = new Set(m.accounts.map((x) => `${x.platform}:${x.handle ?? x.url_canonical}`));
        for (const acc of c.accounts) if (!has.has(`${acc.platform}:${acc.handle ?? acc.url_canonical}`)) m.accounts.push(acc);
        m.source_refs.push(c.source_ref);
        m.issues.push(...c.issues);
      } else {
        out.push({ ...c, source_refs: [c.source_ref] });
        issues.push({ sheet: p.sheet, name_present: true, issue: matches.length ? 'ambiguous_name_in_companion_sheet' : 'no_match_in_main_sheet', source_ref: c.source_ref });
      }
    }
  }
  return {
    advertisers: out, issues,
    skipped_sheets: parsed.filter((p) => p.kind === 'skipped').map((p) => ({ sheet: p.sheet, reason: p.reason })),
    unmapped_headers: [...new Set(parsed.flatMap((p) => p.unmapped_headers))],
  };
}

/** سجلات استخراج (بنفس شكل واتساب) من معلن الإكسل. المقتبَس = نص الخلية الأصلي. */
export function advertiserToRecords(a) {
  const R = [];
  const rec = (field, value, quote, confidence, tag) => R.push({ field, source_ref: a.source_ref, value, quote: String(quote).slice(0, 200) || a.name, confidence, dedupe_key: `xl|${a.source_ref}|${field}|${tag}` });
  for (const acc of a.accounts) rec('account', { platform: acc.platform, handle: acc.handle, url_canonical: acc.url_canonical, short_link: acc.short_link, ownership: 'own' }, `${acc.label} → ${acc.url_canonical ?? 'رابط مختصر'}`, acc.short_link ? 0.5 : 0.9, `${acc.platform}:${acc.handle ?? acc.url_canonical ?? acc.label}`);
  for (const f of a.followers) if (f.count != null) rec('followers', { platform: f.platform, platform_source: f.platform_source, count: f.count }, f.raw, f.platform_source === 'label' ? 0.9 : 0.75, `${f.platform}:${f.count}`);
  for (const p of a.prices) rec('price', { ...p }, `${p.source_column}: ${p.amount}`, 0.85, `${p.slot}:${p.amount}`);
  for (const c of a.analytics) rec('analytics', c, c.raw, 0.8, `${c.kind}:${c.count}`);
  if (a.platforms_included.length) rec('platforms_included', { platforms: a.platforms_included }, a.platforms_included.join(' + '), 0.8, a.platforms_included.join(','));
  if (a.notes) rec('internal_note', { text: a.notes, rating: a.rating }, a.notes, 1, 'note');
  return R;
}
