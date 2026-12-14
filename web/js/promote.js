// اعتماد/رفض سجل استخراج: يحوّل الدليل المعتمد إلى بيانات المعلن الفعلية (أسعار، حسابات، جوالات...).
// الترتيب: ننشئ الصف الفعلي أولًا (بمعرّف حتمي من معرّف السجل) ثم نضع حالة السجل «معتمد».
// إن انقطع الاتصال بين الخطوتين فإعادة الاعتماد آمنة: لا تكرار.
import { normalizeHandle } from '../../src/engine/normalize.mjs';
import { detUuid } from './ids.js';
import { must } from './ingest.js';

const SLOT_UNIQUE = ['home', 'onsite'];
const day = (ts) => (ts ? String(ts).slice(0, 10) : null);

/** نتيجة: {ok:true} | {need:'platform'|'kind'} | {conflict:'price_slot'|'handle_taken', ...} | {blocked:'product_price'} */
export async function approveRecord(sb, rec, { overrides = {}, replace = false } = {}) {
  const v = { ...(rec.value_json ?? {}), ...overrides };
  const adv = rec.advertiser_id;
  const mark = async () => { const patch = Object.keys(overrides).length ? { status: 'approved', value_json: { ...(rec.value_json ?? {}), ...overrides, user_edited: true } } : { status: 'approved' }; must(await sb.from('extraction_records').update(patch).eq('id', rec.id), 'approve'); return { ok: true }; };
  if (!adv && ['price', 'account', 'followers', 'contact', 'location', 'compensation', 'referral'].includes(rec.field)) return { blocked: 'no_advertiser' };

  switch (rec.field) {
    case 'price': {
      if (v.amount == null) return mark();                      // مثل نسبة خصم: دليل فقط
      if (v.subject === 'product_price') return { blocked: 'product_price' };   // سعر منتج لا يُعتمد كأجر إعلان
      const slot = ['home', 'onsite', 'note'].includes(v.slot) ? v.slot : 'note';
      const id = await detUuid(`price:${rec.id}`);
      const mine = must(await sb.from('advertiser_prices').select('id').eq('id', id).maybeSingle(), 'price lookup');
      if (!mine) {
        if (SLOT_UNIQUE.includes(slot)) {
          const old = must(await sb.from('advertiser_prices').select('*').eq('advertiser_id', adv).eq('slot', slot).eq('verification', 'approved'), 'price slot');
          if (old.length && !replace) return { conflict: 'price_slot', slot, existing: old[0] };
          for (const o of old) {                                // اعتماد الجديد يتطلب إخراج القديم أولًا؛ يبقى في السجل التاريخي
            must(await sb.from('advertiser_price_history').upsert({ id: await detUuid(`hist:old:${o.id}`), price_id: o.id, amount: o.amount, price_kind: o.price_kind, claim_id: o.source_claim_id }, { onConflict: 'id', ignoreDuplicates: true }), 'history old');
            must(await sb.from('advertiser_prices').update({ verification: 'inferred' }).eq('id', o.id), 'demote old price');
          }
        }
        must(await sb.from('advertiser_prices').insert({ id, advertiser_id: adv, price_kind: v.price_kind ?? 'unspecified', subject: v.subject ?? 'unspecified', amount: v.amount, currency: v.currency ?? 'SAR', ad_type: v.ad_type ?? null, condition_text: v.condition_text ?? null, discount_reason: v.discount_reason ?? null, price_date: day(rec.source_date), verification: 'approved', source_claim_id: rec.id, slot, note_label: slot === 'note' ? (v.note_label ?? null) : null }), 'insert price');
        must(await sb.from('advertiser_price_history').upsert({ id: await detUuid(`hist:${id}`), price_id: id, amount: v.amount, price_kind: v.price_kind ?? 'unspecified', claim_id: rec.id }, { onConflict: 'id', ignoreDuplicates: true }), 'history');
      }
      return mark();
    }
    case 'account': {
      if (!v.platform) return { need: 'platform' };
      const handle = normalizeHandle(v.handle);
      if (handle) {
        const hit = must(await sb.from('advertiser_platforms').select('id,advertiser_id').eq('platform', v.platform).eq('handle_norm', handle).is('deleted_at', null), 'handle lookup');
        if (hit.some((h) => h.advertiser_id !== adv)) return { conflict: 'handle_taken', advertiser_id: hit.find((h) => h.advertiser_id !== adv).advertiser_id };
        if (!hit.length) must(await sb.from('advertiser_platforms').insert({ id: await detUuid(`plat:${rec.id}`), advertiser_id: adv, platform: v.platform, handle, handle_norm: handle, url_raw: rec.quote, url_canonical: v.url_canonical ?? null }), 'insert platform');
      } else {
        must(await sb.from('advertiser_platforms').upsert({ id: await detUuid(`plat:${rec.id}`), advertiser_id: adv, platform: v.platform, url_raw: rec.quote, url_canonical: v.url_canonical ?? null }, { onConflict: 'id', ignoreDuplicates: true }), 'insert platform');
      }
      return mark();
    }
    case 'followers': {
      if (!v.platform) return { need: 'platform' };
      const rows = must(await sb.from('advertiser_platforms').select('id').eq('advertiser_id', adv).eq('platform', v.platform).is('deleted_at', null).order('created_at'), 'platform lookup');
      const patch = { followers: v.count, followers_as_of: day(rec.source_date) };
      if (rows.length) must(await sb.from('advertiser_platforms').update(patch).eq('id', rows[0].id), 'followers');
      else must(await sb.from('advertiser_platforms').upsert({ id: await detUuid(`plat:${rec.id}`), advertiser_id: adv, platform: v.platform, ...patch }, { onConflict: 'id', ignoreDuplicates: true }), 'followers insert');
      return mark();
    }
    case 'contact': {
      const have = must(await sb.from('advertiser_contacts').select('id').eq('advertiser_id', adv).eq('value_norm', v.value_norm), 'contact lookup');
      if (!have.length) must(await sb.from('advertiser_contacts').upsert({ id: await detUuid(`contact:${rec.id}`), advertiser_id: adv, kind: v.kind ?? 'phone', value: v.value_norm, value_norm: v.value_norm }, { onConflict: 'id', ignoreDuplicates: true }), 'insert contact');
      return mark();
    }
    case 'location': {
      if (!v.kind) return { need: 'kind' };
      must(await sb.from('advertiser_locations').upsert({ id: await detUuid(`loc:${rec.id}`), advertiser_id: adv, kind: v.kind, region_slug: v.region_slug ?? null, city: v.city ?? null, neighborhood: v.neighborhood ?? null, raw_text: rec.quote }, { onConflict: 'id', ignoreDuplicates: true }), 'insert location');
      return mark();
    }
    case 'compensation': {
      must(await sb.from('advertiser_offers').upsert({ id: await detUuid(`offer:${rec.id}`), advertiser_id: adv, compensation_type: v.type ?? 'unknown', conditions_text: rec.quote, source_claim_id: rec.id }, { onConflict: 'id', ignoreDuplicates: true }), 'insert offer');
      return mark();
    }
    case 'referral': {
      must(await sb.from('advertiser_referrals').upsert({ id: await detUuid(`ref:${rec.id}`), referrer_id: adv, name_raw: v.name_raw ?? null, handle: v.handle ?? null, url: v.url_canonical ?? null, platform: v.platform ?? null, price_raw: v.price_raw ?? null, phone_raw: v.phone_norm ?? null, message_id: rec.message_id ?? null, referral_date: rec.source_date ?? null }, { onConflict: 'id', ignoreDuplicates: true }), 'insert referral');
      return mark();
    }
    default: return mark();                                       // analytics / platforms_included / internal_note: دليل فقط
  }
}

export async function rejectRecord(sb, rec) {
  must(await sb.from('extraction_records').update({ status: 'rejected' }).eq('id', rec.id), 'reject');
  return { ok: true };
}
