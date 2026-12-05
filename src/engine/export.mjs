// نموذج التصدير: يبني أوراقًا عربية من بيانات بشكل صفوف قاعدة البيانات. مستقل عن مكتبة الكتابة (SheetJS في المتصفح).
// الافتراضي: المعتمد فقط. لا يُرسل شيء لأي منصة؛ ملف للمراجعة والاستعمال الداخلي.
import { REGIONS } from './regions.mjs';

const STATUS_AR = { initial: 'أولي', needs_completion: 'يحتاج استكمال', in_review: 'قيد المراجعة', approved: 'معتمد', rejected: 'مرفوض' };
const SLOT_AR = { home: 'منزلي', onsite: 'حضوري', note: 'ملاحظة' };
const NOTE_AR = { first_deal: 'أول تعامل', special: 'سعر خاص' };
const PLATFORM_AR = { tiktok: 'تيك توك', snapchat: 'سناب شات', instagram: 'إنستغرام', x: 'إكس', youtube: 'يوتيوب', facebook: 'فيسبوك', whatsapp: 'واتساب' };
const LOC_AR = { residence: 'سكن', coverage: 'تغطية', accepts_work: 'يقبل العمل في' };
const COMP_AR = { cash: 'مبلغ مالي', product: 'منتج', both: 'مبلغ ومنتج', unknown: 'غير محدد' };
const VERIF_AR = { text_confirmed: 'مؤكد بنص', inferred: 'مستنتج', approved: 'معتمد', rejected: 'مرفوض' };
const CLAIM_AR = { pending: 'بانتظار المراجعة', approved: 'معتمد', rejected: 'مرفوض', conflict: 'تعارض' };
const MISSING_AR = { contact: 'جوال/تواصل', platform: 'حساب', price: 'سعر منزلي/حضوري', location: 'مكان السكن' };
const CLASS_AR = { confirmed: 'مؤكد', probable: 'محتمل', different: 'مختلف' };
const DECISION_AR = { pending: 'بانتظار القرار', merge: 'دمج', keep_separate: 'إبقاء منفصلين' };
const FIELD_AR = { price: 'سعر', account: 'حساب', followers: 'متابعون', location: 'موقع', referral: 'ترشيح', compensation: 'نوع التعاون', contact: 'تواصل', analytics: 'إحصاءات', platforms_included: 'منصات الإعلان', internal_note: 'ملاحظة داخلية' };

const pAr = (p) => PLATFORM_AR[p] ?? p ?? '';

/** حماية حقن المعادلات: نص يبدأ بـ = + - @ أو Tab/CR يُسبق بـ '، والأرقام الفعلية تبقى أرقامًا */
export function safeCell(v) {
  if (typeof v !== 'string') return v ?? '';
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

function valueToText(field, v) {
  if (v == null) return '';
  switch (field) {
    case 'price': return `${SLOT_AR[v.slot] ?? ''}${v.note_label ? ` (${NOTE_AR[v.note_label]})` : ''} ${v.amount ?? (v.discount_percent != null ? v.discount_percent + '%' : '')}`.trim();
    case 'account': return `${pAr(v.platform)} ${v.handle ?? (v.short_link ? 'رابط مختصر' : '')}`.trim();
    case 'followers': return `${pAr(v.platform)} ${v.count}`.trim();
    case 'location': return [LOC_AR[v.kind] ?? 'مذكور', v.city, v.region_slug && !v.city ? REGIONS[v.region_slug] : null, v.neighborhood ? `حي ${v.neighborhood}` : null].filter(Boolean).join(' - ');
    case 'compensation': return COMP_AR[v.type] ?? v.type;
    case 'contact': return String(v.value_norm ?? '');
    default: return JSON.stringify(v).slice(0, 120);
  }
}

function pickSummary(types) {
  const t = new Set(types);
  if (t.has('both') || (t.has('cash') && t.has('product'))) return 'both';
  if (t.has('cash')) return 'cash';
  if (t.has('product')) return 'product';
  return types.length ? 'unknown' : null;
}

/**
 * @param {object} data  advertisers, platforms, contacts, locations, prices, offers, referrals, claims, duplicates, missing
 * @param {{includeUnapproved?:boolean, now?:string}} opts
 */
export function buildExportSheets(data, opts = {}) {
  const inc = !!opts.includeUnapproved;
  const advs = (data.advertisers ?? []).filter((a) => !a.deleted_at && !a.merged_into_id && (inc || a.status === 'approved'));
  const ids = new Set(advs.map((a) => a.id));
  const nameOf = new Map((data.advertisers ?? []).map((a) => [a.id, a.display_name]));
  const by = (rows, key) => { const m = new Map(); for (const r of rows ?? []) { if (!ids.has(r[key])) continue; (m.get(r[key]) ?? m.set(r[key], []).get(r[key])).push(r); } return m; };
  const plats = by((data.platforms ?? []).filter((p) => !p.deleted_at), 'advertiser_id');
  const contacts = by(data.contacts, 'advertiser_id');
  const locs = by(data.locations, 'advertiser_id');
  const prices = by((data.prices ?? []).filter((p) => inc ? p.verification !== 'rejected' : p.verification === 'approved'), 'advertiser_id');
  const offers = by(data.offers, 'advertiser_id');
  const claims = by((data.claims ?? []).filter((c) => inc ? c.status !== 'rejected' : c.status === 'approved'), 'advertiser_id');
  const refs = (data.referrals ?? []).filter((r) => ids.has(r.referrer_id));
  const dups = (data.duplicates ?? []).filter((d) => d.decision === 'pending' && ids.has(d.a_id) && ids.has(d.b_id));
  const rowCount = (m) => [...m.values()].reduce((n, x) => n + x.length, 0);

  // ===== المعلنون =====
  const advRows = advs.map((a, i) => {
    const P = plats.get(a.id) ?? [], PR = prices.get(a.id) ?? [], L = locs.get(a.id) ?? [];
    const handleOf = (pl) => { const p = P.find((x) => x.platform === pl); return p ? (p.handle ?? p.url_canonical ?? 'رابط مختصر') : ''; };
    const tk = P.find((x) => x.platform === 'tiktok');
    const slotPrice = (s) => PR.find((p) => p.slot === s)?.amount ?? '';
    const notes = PR.filter((p) => p.slot === 'note').map((p) => `${NOTE_AR[p.note_label] ?? 'ملاحظة'}: ${p.amount}`).join('؛ ');
    const res = L.find((l) => l.kind === 'residence');
    const cov = L.filter((l) => l.kind === 'coverage').map((l) => l.city ?? REGIONS[l.region_slug] ?? '').filter(Boolean).join('، ');
    const comp = pickSummary((offers.get(a.id) ?? []).map((o) => o.compensation_type).filter((t) => t && t !== 'unknown'));
    return [i + 1, a.display_name, STATUS_AR[a.status] ?? a.status, (a.names ?? []).filter((n) => n.value !== a.display_name).map((n) => n.value).join('، '),
      handleOf('tiktok'), handleOf('snapchat'), handleOf('instagram'), tk?.followers ?? '', slotPrice('home'), slotPrice('onsite'), notes,
      comp ? COMP_AR[comp] : '', res?.city ?? '', res?.region_slug ? REGIONS[res.region_slug] : '', cov, (data.missing?.[a.id] ?? []).map((m) => MISSING_AR[m] ?? m).join('، ')];
  });

  const sheets = [
    { name: 'معلومات', headers: ['البند', 'القيمة'], widths: [28, 70], rows: [
      ['تاريخ التصدير', opts.now ?? ''],
      ['المحتوى', inc ? 'يشمل غير المعتمد (للمراجعة)' : 'المعتمد فقط'],
      ['عدد المعلنين', advs.length],
      ['تنبيه', 'ملف للمراجعة والاستعمال الداخلي. لم تُرسل أي بيانات إلى منصة المعلنين القديمة.'],
    ] },
    { name: 'المعلنون', headers: ['#', 'الاسم', 'الحالة', 'أسماء بديلة', 'تيك توك', 'سناب شات', 'إنستغرام', 'متابعو تيك توك', 'سعر منزلي', 'سعر حضوري', 'ملاحظات الأسعار', 'نوع التعاون', 'مدينة السكن', 'منطقة السكن', 'مناطق التغطية', 'ما ينقص'],
      widths: [5, 24, 14, 24, 20, 20, 20, 14, 11, 11, 28, 14, 14, 16, 24, 28], rows: advRows },
    { name: 'الحسابات', headers: ['المعلن', 'المنصة', 'المعرّف', 'الرابط', 'المتابعون', 'تاريخ العدد'], widths: [24, 12, 22, 44, 12, 14],
      rows: advs.flatMap((a) => (plats.get(a.id) ?? []).map((p) => [a.display_name, pAr(p.platform), p.handle ?? '', p.url_canonical ?? p.url_raw ?? '', p.followers ?? '', p.followers_as_of ?? ''])) },
    { name: 'الأسعار', headers: ['المعلن', 'الخانة', 'وسم الملاحظة', 'المبلغ', 'العملة', 'نوع الإعلان', 'السياق', 'سبب الخصم', 'التحقق', 'التاريخ'], widths: [24, 10, 14, 10, 8, 14, 30, 28, 12, 12],
      rows: advs.flatMap((a) => (prices.get(a.id) ?? []).map((p) => [a.display_name, SLOT_AR[p.slot] ?? p.slot, NOTE_AR[p.note_label] ?? '', p.amount ?? '', p.currency ?? '', p.ad_type ?? '', p.condition_text ?? '', p.discount_reason ?? '', VERIF_AR[p.verification] ?? p.verification, p.price_date ?? ''])) },
    { name: 'التواصل', headers: ['المعلن', 'النوع', 'القيمة'], widths: [24, 10, 20],
      rows: advs.flatMap((a) => (contacts.get(a.id) ?? []).map((c) => [a.display_name, c.kind === 'whatsapp' ? 'واتساب' : c.kind === 'email' ? 'بريد' : 'جوال', String(c.value_norm ?? c.value)])) },
    { name: 'المواقع', headers: ['المعلن', 'النوع', 'المنطقة', 'المدينة', 'الحي', 'النص الأصلي'], widths: [24, 14, 16, 14, 16, 40],
      rows: advs.flatMap((a) => (locs.get(a.id) ?? []).map((l) => [a.display_name, LOC_AR[l.kind] ?? l.kind, REGIONS[l.region_slug] ?? '', l.city ?? '', l.neighborhood ?? '', l.raw_text ?? ''])) },
    { name: 'الترشيحات', headers: ['المعلن المُرشِّح', 'الاسم المذكور', 'المعرّف', 'الرابط', 'المنصة', 'سعر مذكور', 'جوال', 'المعلن المطابق', 'التاريخ'], widths: [24, 22, 18, 36, 12, 12, 16, 24, 14],
      rows: refs.map((r) => [nameOf.get(r.referrer_id) ?? '', r.name_raw ?? '', r.handle ?? '', r.url ?? '', pAr(r.platform), r.price_raw ?? '', r.phone_raw ?? '', r.referred_id ? nameOf.get(r.referred_id) ?? '' : '', r.referral_date ?? '']) },
    { name: 'الأدلة', headers: ['المعلن', 'الحقل', 'القيمة', 'الاقتباس', 'المصدر', 'التاريخ', 'الثقة', 'الحالة'], widths: [24, 12, 28, 50, 22, 14, 8, 16],
      rows: advs.flatMap((a) => (claims.get(a.id) ?? []).map((c) => [a.display_name, FIELD_AR[c.field] ?? c.field, valueToText(c.field, c.value_json), c.quote, c.source_ref ?? '', c.source_date ?? '', c.confidence, CLAIM_AR[c.status] ?? c.status])) },
    { name: 'تكرارات محتملة', headers: ['المعلن أ', 'المعلن ب', 'التصنيف', 'الدليل', 'القرار'], widths: [24, 24, 12, 44, 16],
      rows: dups.map((d) => [nameOf.get(d.a_id) ?? '', nameOf.get(d.b_id) ?? '', CLASS_AR[d.class] ?? d.class,
        [(d.evidence_json?.shared_handles?.length ? `حسابات مشتركة: ${d.evidence_json.shared_handles.length}` : ''), (d.evidence_json?.shared_phones?.length ? 'جوال مشترك' : ''), (d.evidence_json?.name_relation ? `الاسم: ${d.evidence_json.name_relation}` : '')].filter(Boolean).join('، '), DECISION_AR[d.decision] ?? d.decision]) },
  ];
  // سلامة: كل خلية نصية تمر على safeCell. الأرقام تبقى أرقامًا.
  return sheets.map((s) => ({ name: s.name, rtl: true, widths: s.widths, headers: s.headers.map(safeCell), rows: s.rows.map((r) => r.map(safeCell)), row_count: s.rows.length }));
}
