// نصوص عربية للعرض + وصف مقروء لسجل الاستخراج
import { REGIONS } from '../../src/engine/regions.mjs';
export const STATUS = { initial: 'أولي', needs_completion: 'يحتاج استكمال', in_review: 'قيد المراجعة', approved: 'معتمد', rejected: 'مرفوض' };
export const STATUS_CLASS = { approved: 'ok', rejected: 'bad', needs_completion: 'warn' };
export const FIELD = { price: 'سعر', account: 'حساب', followers: 'متابعون', location: 'موقع', referral: 'ترشيح', compensation: 'نوع التعاون', contact: 'جوال', analytics: 'إحصاءات', platforms_included: 'منصات الإعلان', internal_note: 'ملاحظة داخلية' };
export const SLOT = { home: 'منزلي', onsite: 'حضوري', note: 'ملاحظة' };
export const NOTE = { first_deal: 'أول تعامل', special: 'سعر خاص' };
export const PLATFORM = { tiktok: 'تيك توك', snapchat: 'سناب شات', instagram: 'إنستغرام', x: 'إكس', youtube: 'يوتيوب', facebook: 'فيسبوك', whatsapp: 'واتساب' };
export const LOC_KIND = { residence: 'سكن', coverage: 'تغطية', accepts_work: 'يقبل العمل في' };
export const COMP = { cash: 'مبلغ مالي', product: 'منتج', both: 'مبلغ ومنتج', unknown: 'غير محدد' };
export const CLAIM_STATUS = { pending: 'بانتظار المراجعة', approved: 'معتمد', rejected: 'مرفوض', conflict: 'تعارض' };
export const MISSING = { contact: 'الجوال', platform: 'حساب', price: 'سعر منزلي/حضوري', location: 'مكان السكن' };
export const ROLE = { owner: 'مالك', reviewer: 'مراجع', entry: 'مُدخِل' };
export const pl = (p) => PLATFORM[p] ?? p ?? 'منصة غير محددة';

export function describeRecord(r) {
  const v = r.value_json ?? {};
  switch (r.field) {
    case 'price': return `${SLOT[v.slot] ?? 'سعر'}${v.note_label ? ` (${NOTE[v.note_label]})` : ''}: ${v.amount ?? (v.discount_percent != null ? `خصم ${v.discount_percent}%` : '؟')} ${v.amount != null ? (v.currency === 'SAR' || !v.currency ? 'ريال' : v.currency) : ''}${v.subject === 'product_price' ? ' — سعر منتج' : ''}`.trim();
    case 'account': return `${pl(v.platform)} ${v.handle ? '@' + v.handle : v.short_link ? '(رابط مختصر)' : ''}${v.ownership === 'unknown' ? ' — لم يُعرف إن كان حسابها' : ''}`.trim();
    case 'followers': return `${pl(v.platform)}: ${new Intl.NumberFormat('ar-SA-u-nu-latn').format(v.count)} متابع`;
    case 'contact': return `جوال ${v.value_norm}`;
    case 'location': return [LOC_KIND[v.kind] ?? 'مكان (النوع غير محدد)', v.city, !v.city && v.region_slug ? REGIONS[v.region_slug] : null, v.neighborhood ? `حي ${v.neighborhood}` : null].filter(Boolean).join(' — ');
    case 'compensation': return COMP[v.type] ?? v.type;
    case 'referral': return `ترشيح: ${v.name_raw ?? 'بلا اسم'}${v.handle ? ' @' + v.handle : ''}${v.phone_norm ? ' ' + v.phone_norm : ''}${v.price_raw ? ` (سعر مذكور ${v.price_raw})` : ''}`;
    case 'platforms_included': return `تشمل: ${(v.platforms ?? []).map(pl).join(' + ')}`;
    case 'analytics': return `${v.kind ?? 'إحصاء'}: ${v.count ?? ''}`;
    case 'internal_note': return v.text ?? '';
    default: return JSON.stringify(v).slice(0, 120);
  }
}
