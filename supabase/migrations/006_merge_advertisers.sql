-- دمج معلنين مكرَّرين بقرار بشري، قابل للتراجع. لا يحذف أي صف: ينقل الصفوف التابعة إلى المعلن المُبقى
-- ويضع merged_into_id على المعلن المدموج (يختفي من القوائم)، ويسجّل كل ما نُقل في merge_log لعكسه.
-- التكرارات الدقيقة (اسم/جوال/مكان متطابق) تبقى عند المعلن المدموج ولا تُنقل. سعر معتمد في خانة معتمدة أصلًا عند المُبقى
-- يُخرَج من الاعتماد (inferred) مع سطر في السجل التاريخي. SECURITY INVOKER: سياسات RLS تسري، والدور مُتحقَّق منه صراحة.
create or replace function public.merge_advertisers(p_keep uuid, p_drop uuid)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_moved jsonb := '{}'::jsonb; v_ids uuid[]; v_prim uuid[]; v_log uuid; v_keep public.advertisers; v_drop public.advertisers;
begin
  if not private.can_review() then raise exception 'merge requires reviewer or owner role' using errcode = '42501'; end if;
  if p_keep is null or p_drop is null or p_keep = p_drop then raise exception 'invalid merge pair' using errcode = '22023'; end if;
  perform 1 from public.advertisers where id in (p_keep, p_drop) order by id for update;
  select * into v_keep from public.advertisers where id = p_keep;
  select * into v_drop from public.advertisers where id = p_drop;
  if v_keep.id is null or v_drop.id is null then raise exception 'advertiser not found' using errcode = 'P0002'; end if;
  if v_keep.deleted_at is not null or v_drop.deleted_at is not null or v_keep.merged_into_id is not null or v_drop.merged_into_id is not null then
    raise exception 'advertiser already merged or deleted' using errcode = '55000';
  end if;

  select coalesce(array_agg(n.id), '{}') into v_prim from public.advertiser_names n
   where n.advertiser_id = p_drop and n.kind = 'primary' and not exists (select 1 from public.advertiser_names k where k.advertiser_id = p_keep and k.value_norm = n.value_norm);
  with m as (update public.advertiser_names n set advertiser_id = p_keep, kind = case when n.kind = 'primary' then 'alias' else n.kind end
    where n.advertiser_id = p_drop and not exists (select 1 from public.advertiser_names k where k.advertiser_id = p_keep and k.value_norm = n.value_norm) returning n.id)
  select coalesce(array_agg(id), '{}') into v_ids from m;
  v_moved := v_moved || jsonb_build_object('names', to_jsonb(v_ids), 'names_primary', to_jsonb(v_prim));

  with m as (update public.advertiser_contacts c set advertiser_id = p_keep where c.advertiser_id = p_drop
    and not exists (select 1 from public.advertiser_contacts k where k.advertiser_id = p_keep and k.value_norm = c.value_norm) returning c.id)
  select coalesce(array_agg(id), '{}') into v_ids from m;
  v_moved := v_moved || jsonb_build_object('contacts', to_jsonb(v_ids));

  with m as (update public.advertiser_platforms set advertiser_id = p_keep where advertiser_id = p_drop returning id)
  select coalesce(array_agg(id), '{}') into v_ids from m;
  v_moved := v_moved || jsonb_build_object('platforms', to_jsonb(v_ids));

  with m as (update public.advertiser_locations l set advertiser_id = p_keep where l.advertiser_id = p_drop
    and not exists (select 1 from public.advertiser_locations k where k.advertiser_id = p_keep and k.kind = l.kind
      and k.region_slug is not distinct from l.region_slug and k.city is not distinct from l.city and k.neighborhood is not distinct from l.neighborhood) returning l.id)
  select coalesce(array_agg(id), '{}') into v_ids from m;
  v_moved := v_moved || jsonb_build_object('locations', to_jsonb(v_ids));

  with d as (update public.advertiser_prices p set verification = 'inferred'
    where p.advertiser_id = p_drop and p.verification = 'approved' and p.slot in ('home', 'onsite')
      and exists (select 1 from public.advertiser_prices k where k.advertiser_id = p_keep and k.verification = 'approved' and k.slot = p.slot) returning p.id)
  select coalesce(array_agg(id), '{}') into v_ids from d;
  insert into public.advertiser_price_history (id, price_id, amount, price_kind, claim_id)
    select gen_random_uuid(), p.id, p.amount, p.price_kind, p.source_claim_id from public.advertiser_prices p where p.id = any(v_ids);
  v_moved := v_moved || jsonb_build_object('prices_demoted', to_jsonb(v_ids));
  with m as (update public.advertiser_prices set advertiser_id = p_keep where advertiser_id = p_drop returning id)
  select coalesce(array_agg(id), '{}') into v_ids from m;
  v_moved := v_moved || jsonb_build_object('prices', to_jsonb(v_ids));

  with m as (update public.advertiser_offers set advertiser_id = p_keep where advertiser_id = p_drop returning id)
  select coalesce(array_agg(id), '{}') into v_ids from m; v_moved := v_moved || jsonb_build_object('offers', to_jsonb(v_ids));
  with m as (update public.advertiser_referrals set referrer_id = p_keep where referrer_id = p_drop returning id)
  select coalesce(array_agg(id), '{}') into v_ids from m; v_moved := v_moved || jsonb_build_object('referrals_referrer', to_jsonb(v_ids));
  with m as (update public.advertiser_referrals set referred_id = p_keep where referred_id = p_drop returning id)
  select coalesce(array_agg(id), '{}') into v_ids from m; v_moved := v_moved || jsonb_build_object('referrals_referred', to_jsonb(v_ids));
  with m as (update public.extraction_records set advertiser_id = p_keep where advertiser_id = p_drop returning id)
  select coalesce(array_agg(id), '{}') into v_ids from m; v_moved := v_moved || jsonb_build_object('records', to_jsonb(v_ids));
  with m as (update public.source_conversations set owner_advertiser_id = p_keep where owner_advertiser_id = p_drop returning id)
  select coalesce(array_agg(id), '{}') into v_ids from m; v_moved := v_moved || jsonb_build_object('conversations', to_jsonb(v_ids));
  with m as (update public.field_conflicts set advertiser_id = p_keep where advertiser_id = p_drop returning id)
  select coalesce(array_agg(id), '{}') into v_ids from m; v_moved := v_moved || jsonb_build_object('conflicts', to_jsonb(v_ids));
  with m as (update public.review_queue set item_id = p_keep where item_id = p_drop and item_type = 'excel_issue' returning id)
  select coalesce(array_agg(id), '{}') into v_ids from m; v_moved := v_moved || jsonb_build_object('queue', to_jsonb(v_ids));

  update public.advertisers set merged_into_id = p_keep where id = p_drop;
  insert into public.merge_log (from_id, into_id, moved) values (p_drop, p_keep, v_moved) returning id into v_log;
  update public.duplicate_candidates set decision = 'merge' where a_id = least(p_keep, p_drop) and b_id = greatest(p_keep, p_drop);
  return jsonb_build_object('log_id', v_log, 'moved', v_moved);
end $$;

-- التراجع عن دمج: يعيد كل ما نُقل (بمعرّفاته المسجّلة) إلى المعلن المدموج، ويلغي merged_into_id.
create or replace function public.unmerge_advertisers(p_log uuid)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare v public.merge_log; m jsonb; ids uuid[];
  arr constant text := 'select coalesce(array_agg(x::uuid), ''{}'') from jsonb_array_elements_text($1) x';
begin
  if not private.can_review() then raise exception 'unmerge requires reviewer or owner role' using errcode = '42501'; end if;
  select * into v from public.merge_log where id = p_log for update;
  if v.id is null then raise exception 'merge log not found' using errcode = 'P0002'; end if;
  if v.undone_at is not null then raise exception 'merge already undone' using errcode = '55000'; end if;
  if exists (select 1 from public.advertisers where id = v.into_id and merged_into_id is not null) then
    raise exception 'target advertiser was itself merged; undo that merge first' using errcode = '55000';
  end if;
  m := v.moved;
  execute arr into ids using m->'names';        update public.advertiser_names set advertiser_id = v.from_id where id = any(ids);
  execute arr into ids using m->'names_primary'; update public.advertiser_names set kind = 'primary' where id = any(ids);
  execute arr into ids using m->'contacts';      update public.advertiser_contacts set advertiser_id = v.from_id where id = any(ids);
  execute arr into ids using m->'platforms';     update public.advertiser_platforms set advertiser_id = v.from_id where id = any(ids);
  execute arr into ids using m->'locations';     update public.advertiser_locations set advertiser_id = v.from_id where id = any(ids);
  execute arr into ids using m->'prices';        update public.advertiser_prices set advertiser_id = v.from_id where id = any(ids);
  execute arr into ids using m->'prices_demoted'; update public.advertiser_prices set verification = 'approved' where id = any(ids);
  execute arr into ids using m->'offers';        update public.advertiser_offers set advertiser_id = v.from_id where id = any(ids);
  execute arr into ids using m->'referrals_referrer'; update public.advertiser_referrals set referrer_id = v.from_id where id = any(ids);
  execute arr into ids using m->'referrals_referred'; update public.advertiser_referrals set referred_id = v.from_id where id = any(ids);
  execute arr into ids using m->'records';       update public.extraction_records set advertiser_id = v.from_id where id = any(ids);
  execute arr into ids using m->'conversations'; update public.source_conversations set owner_advertiser_id = v.from_id where id = any(ids);
  execute arr into ids using m->'conflicts';     update public.field_conflicts set advertiser_id = v.from_id where id = any(ids);
  execute arr into ids using m->'queue';         update public.review_queue set item_id = v.from_id where id = any(ids);
  update public.advertisers set merged_into_id = null where id = v.from_id;
  update public.merge_log set undone_at = now() where id = p_log;
  update public.duplicate_candidates set decision = 'pending' where a_id = least(v.from_id, v.into_id) and b_id = greatest(v.from_id, v.into_id);
  return jsonb_build_object('log_id', p_log, 'restored_advertiser', v.from_id);
end $$;

revoke all on function public.merge_advertisers(uuid, uuid), public.unmerge_advertisers(uuid) from public, anon;
grant execute on function public.merge_advertisers(uuid, uuid), public.unmerge_advertisers(uuid) to authenticated;
