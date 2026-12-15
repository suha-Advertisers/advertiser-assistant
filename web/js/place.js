// تعيين المنطقة والمدينة يدويًا (فردي أو جماعي). قرار المراجع نفسه: يُكتب مكانًا معتمدًا مباشرة في advertiser_locations
// (التصنيف في «المعلنون» يقرأ هذا الجدول). الصف الموجود من النوع نفسه يُعدَّل ولا يُحذف (الحذف للمالك فقط)، والجديد بمعرّف حتمي فالإعادة آمنة.
import { detUuid } from './ids.js';
import { must } from './ingest.js';
import { SITE_CITIES } from './areas.js';

export const citiesFor = (slug) => SITE_CITIES[slug] ?? [];
const BATCH = 100;

/**
 * advIds: معلنون. place: {region_slug, city (اختياري: بدونها تظهر «أخرى»), kind='residence', overwrite=true}.
 * overwrite=false: من لديه مكان من النوع نفسه يُترك كما هو. يعيد {set, skipped}.
 */
export async function assignPlace(sb, advIds, { region_slug, city = null, kind = 'residence', overwrite = true, onProgress } = {}) {
  if (!region_slug || !(region_slug in SITE_CITIES)) throw new Error('اختر المنطقة');
  if (city && !citiesFor(region_slug).includes(city)) throw new Error('هذه المدينة ليست من مدن المنطقة المختارة');
  if (!['residence', 'coverage', 'accepts_work'].includes(kind)) throw new Error('نوع المكان غير صالح');
  const ids = [...new Set(advIds)]; const res = { set: 0, skipped: 0 };
  const patch = { region_slug, city: city || null, neighborhood: null, raw_text: 'تعيين يدوي' };
  for (let i = 0; i < ids.length; i += BATCH) {
    const batch = ids.slice(i, i + BATCH);
    const have = must(await sb.from('advertiser_locations').select('id,advertiser_id').in('advertiser_id', batch).eq('kind', kind), 'locations');
    const first = new Map(); for (const l of have) if (!first.has(l.advertiser_id)) first.set(l.advertiser_id, l.id);
    const fresh = [];
    for (const adv of batch) {
      if (first.has(adv)) {
        if (!overwrite) { res.skipped++; continue; }
        must(await sb.from('advertiser_locations').update(patch).eq('id', first.get(adv)), 'update location');
      } else fresh.push({ id: await detUuid(`manualloc:${adv}:${kind}`), advertiser_id: adv, kind, ...patch });
      res.set++;
    }
    if (fresh.length) must(await sb.from('advertiser_locations').upsert(fresh, { onConflict: 'id', ignoreDuplicates: true }), 'insert locations');
    onProgress?.({ i: Math.min(ids.length, i + BATCH), total: ids.length });
  }
  return res;
}
