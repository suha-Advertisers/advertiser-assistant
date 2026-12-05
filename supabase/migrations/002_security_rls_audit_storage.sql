-- ===== دوال التفويض (في مخطط غير مكشوف عبر API) =====
create function private.current_role_name() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = (select auth.uid()) and is_active
$$;
create function private.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.current_role_name() is not null
$$;
create function private.can_review() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.current_role_name() in ('owner','reviewer'), false)
$$;
create function private.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.current_role_name() = 'owner', false)
$$;
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;

-- ===== أول مستخدم = مالك؛ البقية غير مفعّلين حتى يفعّلهم المالك =====
-- ملاحظة: هذا المشغّل حُذف لاحقًا في الترحيلة 004 (انظر README)
create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles) then
    insert into public.profiles (id, display_name, role, is_active)
    values (new.id, coalesce(new.raw_user_meta_data->>'display_name', new.email), 'owner', true);
  else
    insert into public.profiles (id, display_name, role, is_active)
    values (new.id, coalesce(new.raw_user_meta_data->>'display_name', new.email), 'entry', false);
  end if;
  return new;
end $$;
revoke execute on function private.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- ===== تحديث updated_at =====
create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
revoke execute on function private.touch_updated_at() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['profiles','app_settings','advertisers','advertiser_platforms','source_files',
    'source_conversations','extraction_records','processing_jobs'] loop
    execute format('create trigger touch_%1$s before update on public.%1$I for each row execute function private.touch_updated_at()', t);
  end loop;
end $$;

-- ===== منع الاعتماد/الرفض لغير المراجعين =====
create function private.guard_approval() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status in ('approved','rejected') and not private.can_review() then
      raise exception 'approval requires reviewer or owner role' using errcode = '42501';
    end if;
  elsif new.status is distinct from old.status and new.status in ('approved','rejected') then
    if not private.can_review() then
      raise exception 'approval requires reviewer or owner role' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke execute on function private.guard_approval() from public, anon, authenticated;
create trigger guard_advertisers_approval before insert or update on public.advertisers
  for each row execute function private.guard_approval();
create trigger guard_records_approval before insert or update on public.extraction_records
  for each row execute function private.guard_approval();

-- ===== حماية الملف الشخصي: لا يغيّر أحد دوره أو تفعيله إلا المالك =====
create function private.guard_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.role is distinct from old.role or new.is_active is distinct from old.is_active) and not private.is_owner() then
    raise exception 'only owner may change role or activation' using errcode = '42501';
  end if;
  if old.role = 'owner' and old.id = (select auth.uid()) and (new.role <> 'owner' or not new.is_active) then
    raise exception 'owner cannot demote or deactivate self' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function private.guard_profile() from public, anon, authenticated;
create trigger guard_profile_change before update on public.profiles
  for each row execute function private.guard_profile();

-- ===== سجل التدقيق: أسماء الحقول فقط، لا قيم شخصية =====
create function private.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_old jsonb; v_new jsonb; v_id uuid; v_fields text[];
begin
  if tg_op = 'INSERT' then
    v_new := to_jsonb(new); v_id := (v_new->>'id')::uuid; v_fields := array['(insert)'];
  elsif tg_op = 'DELETE' then
    v_old := to_jsonb(old); v_id := (v_old->>'id')::uuid; v_fields := array['(delete)'];
  else
    v_old := to_jsonb(old); v_new := to_jsonb(new); v_id := (v_new->>'id')::uuid;
    select coalesce(array_agg(k order by k), '{}') into v_fields
      from jsonb_object_keys(v_new) k
      where k <> 'updated_at' and (v_new->k) is distinct from (v_old->k);
    if array_length(v_fields,1) is null then return new; end if;
  end if;
  insert into public.audit_logs (actor_id, action, table_name, record_id, changed_fields)
  values ((select auth.uid()), lower(tg_op), tg_table_name, v_id, v_fields);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke execute on function private.audit_row() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['advertisers','advertiser_prices','advertiser_platforms','advertiser_contacts',
    'advertiser_locations','advertiser_offers','advertiser_referrals','duplicate_candidates','merge_log',
    'field_conflicts','source_files','source_conversations','profiles'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I for each row execute function private.audit_row()', t);
  end loop;
end $$;
create trigger audit_extraction_records after update or delete on public.extraction_records
  for each row execute function private.audit_row();

-- ===== RLS: مفعّل على كل جدول، وسياسة لكل أمر =====
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- جداول البيانات العادية: قراءة/إدخال/تعديل للأعضاء، حذف نهائي للمالك فقط
do $$
declare t text;
begin
  foreach t in array array['advertisers','advertiser_names','advertiser_platforms','advertiser_contacts',
    'advertiser_locations','advertiser_offers','advertiser_prices','advertiser_referrals','source_files',
    'source_conversations','extracted_messages','extraction_runs','extraction_records','processing_jobs'] loop
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using ((select private.is_member()))', t);
    execute format('create policy %1$s_insert on public.%1$I for insert to authenticated with check ((select private.is_member()))', t);
    execute format('create policy %1$s_update on public.%1$I for update to authenticated using ((select private.is_member())) with check ((select private.is_member()))', t);
    execute format('create policy %1$s_delete on public.%1$I for delete to authenticated using ((select private.is_owner()))', t);
  end loop;
end $$;

-- سجل الأسعار: إضافة وقراءة فقط (لا تعديل ولا حذف)
create policy price_history_select on public.advertiser_price_history for select to authenticated using ((select private.is_member()));
create policy price_history_insert on public.advertiser_price_history for insert to authenticated with check ((select private.is_member()));

-- جداول المراجعة: الإدخال للأعضاء، التعديل للمراجعين، الحذف للمالك
do $$
declare t text;
begin
  foreach t in array array['review_queue','field_conflicts','duplicate_candidates','merge_log'] loop
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using ((select private.is_member()))', t);
    execute format('create policy %1$s_insert on public.%1$I for insert to authenticated with check ((select private.is_member()))', t);
    execute format('create policy %1$s_update on public.%1$I for update to authenticated using ((select private.can_review())) with check ((select private.can_review()))', t);
    execute format('create policy %1$s_delete on public.%1$I for delete to authenticated using ((select private.is_owner()))', t);
  end loop;
end $$;

-- الملفات الشخصية
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_owner()));
create policy profiles_update on public.profiles for update to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

-- الإعدادات
create policy settings_select on public.app_settings for select to authenticated using ((select private.is_member()));
create policy settings_update on public.app_settings for update to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

-- سجل التدقيق: قراءة للمالك فقط؛ الكتابة عبر المشغّلات فقط
create policy audit_select on public.audit_logs for select to authenticated using ((select private.is_owner()));

-- ===== صلاحيات الجداول: لا شيء للزائر anon =====
revoke all on all tables in schema public from anon;
revoke all on all tables in schema public from authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke insert, update, delete on public.audit_logs from authenticated;
revoke insert, delete on public.profiles from authenticated;
revoke insert, delete on public.app_settings from authenticated;
revoke update, delete on public.advertiser_price_history from authenticated;

-- ===== تخزين خاص =====
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('source-files', 'source-files', false, 52428800,
  array['text/plain','application/zip','application/x-zip-compressed','text/csv','application/json',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel'])
on conflict (id) do nothing;

create policy source_files_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'source-files' and (select private.is_member()));
create policy source_files_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'source-files' and (select private.is_member()));
create policy source_files_obj_update on storage.objects for update to authenticated
  using (bucket_id = 'source-files' and (select private.is_member()))
  with check (bucket_id = 'source-files' and (select private.is_member()));
create policy source_files_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'source-files' and (select private.is_owner()));
