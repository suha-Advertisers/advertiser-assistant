-- مقترح (غير مطبّق على Supabase): آلية إنشاء الملف الشخصي بعد أول دخول، بديلًا عن مشغّل auth.users المحذوف في 004.
-- الفكرة: المستخدم الذي أنشأه المالك من لوحة Supabase (Authentication) يستدعي هذه الدالة بعد دخوله،
-- فيُنشأ له ملف بدور «مُدخِل» وغير مفعّل؛ ثم يفعّله المالك من شاشة الإعدادات.
-- لا تمنح صلاحيات: التفعيل والدور يبقيان بيد المالك (سياسات profiles القائمة).
-- حالة الاختبار: تُجُمِّعت وفُحص مسار «الملف موجود» فقط؛ مسار الإنشاء لم يُختبر بعد. لا تُطبَّق قبل اختباره.
create or replace function public.ensure_my_profile()
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare p public.profiles;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select * into p from public.profiles where id = auth.uid();
  if found then return p; end if;
  insert into public.profiles (id, display_name, role, is_active)
  values (auth.uid(), nullif(auth.jwt() ->> 'email', ''), 'entry', false)
  returning * into p;
  return p;
end $$;
revoke all on function public.ensure_my_profile() from public, anon;
grant execute on function public.ensure_my_profile() to authenticated;
