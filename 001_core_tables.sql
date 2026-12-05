create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ===== الحسابات والإعدادات =====
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  role text not null default 'entry' check (role in ('owner','reviewer','entry')),
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.app_settings (
  id boolean primary key default true check (id),
  my_names text[] not null default '{}',
  retention_days integer check (retention_days is null or retention_days > 0),
  export_options jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into public.app_settings default values;

-- ===== المعلنون =====
create table public.advertisers (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (length(btrim(display_name)) > 0),
  status text not null default 'initial' check (status in ('initial','needs_completion','in_review','approved','rejected')),
  merged_into_id uuid references public.advertisers(id),
  deleted_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (merged_into_id is null or merged_into_id <> id)
);

create table public.advertiser_names (
  id uuid primary key default gen_random_uuid(),
  advertiser_id uuid not null references public.advertisers(id) on delete cascade,
  value text not null,
  value_norm text not null,
  kind text not null default 'alias' check (kind in ('primary','alias','commercial','english','nickname')),
  created_at timestamptz not null default now()
);

create table public.advertiser_platforms (
  id uuid primary key default gen_random_uuid(),
  advertiser_id uuid not null references public.advertisers(id) on delete cascade,
  platform text not null,
  handle text,
  handle_norm text,
  url_raw text,
  url_canonical text,
  followers bigint check (followers is null or followers >= 0),
  followers_as_of date,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index advertiser_platforms_handle_uq
  on public.advertiser_platforms (platform, handle_norm)
  where handle_norm is not null and deleted_at is null;

create table public.advertiser_contacts (
  id uuid primary key default gen_random_uuid(),
  advertiser_id uuid not null references public.advertisers(id) on delete cascade,
  kind text not null check (kind in ('phone','whatsapp','email')),
  value text not null,
  value_norm text not null,
  label text,
  created_at timestamptz not null default now()
);

create table public.advertiser_locations (
  id uuid primary key default gen_random_uuid(),
  advertiser_id uuid not null references public.advertisers(id) on delete cascade,
  kind text not null check (kind in ('residence','coverage','accepts_work')),
  region_slug text,
  city text,
  neighborhood text,
  raw_text text,
  created_at timestamptz not null default now()
);

-- ===== المصادر =====
create table public.source_files (
  id uuid primary key default gen_random_uuid(),
  sha256 text not null unique,
  name text not null,
  file_type text not null check (file_type in ('whatsapp_txt','whatsapp_zip','tiktok','excel','csv','pasted')),
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  storage_path text,
  state text not null default 'uploaded' check (state in ('uploaded','queued','processing','paused','done','failed','rejected')),
  uploaded_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.source_conversations (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.source_files(id) on delete cascade,
  title text,
  owner_hint text,
  owner_advertiser_id uuid references public.advertisers(id),
  link_status text not null default 'unlinked' check (link_status in ('confirmed','probable','unlinked')),
  is_group boolean not null default false,
  message_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.extracted_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.source_conversations(id) on delete cascade,
  sent_at timestamptz,
  sender text,
  direction text not null default 'unknown' check (direction in ('from_me','from_advertiser','system','unknown')),
  body text,
  has_attachment boolean not null default false,
  fingerprint text not null,
  created_at timestamptz not null default now(),
  unique (conversation_id, fingerprint)
);

create table public.extraction_runs (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.source_files(id) on delete cascade,
  engine_version text not null,
  method text not null default 'rules',
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table public.extraction_records (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.extraction_runs(id) on delete cascade,
  file_id uuid references public.source_files(id) on delete cascade,
  conversation_id uuid references public.source_conversations(id) on delete cascade,
  message_id uuid references public.extracted_messages(id) on delete set null,
  source_ref text,
  advertiser_id uuid references public.advertisers(id),
  field text not null,
  value_json jsonb not null,
  quote text not null check (length(btrim(quote)) > 0),
  confidence numeric(4,3) not null check (confidence >= 0 and confidence <= 1),
  status text not null default 'pending' check (status in ('pending','approved','rejected','conflict')),
  dedupe_key text not null,
  source_date timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (run_id, dedupe_key)
);

-- ===== العروض والأسعار والترشيحات =====
create table public.advertiser_offers (
  id uuid primary key default gen_random_uuid(),
  advertiser_id uuid not null references public.advertisers(id) on delete cascade,
  platform_id uuid references public.advertiser_platforms(id) on delete set null,
  ad_type text,
  compensation_type text not null default 'unknown' check (compensation_type in ('cash','product','both','unknown')),
  conditions_text text,
  source_claim_id uuid references public.extraction_records(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.advertiser_prices (
  id uuid primary key default gen_random_uuid(),
  advertiser_id uuid not null references public.advertisers(id) on delete cascade,
  platform_id uuid references public.advertiser_platforms(id) on delete set null,
  offer_id uuid references public.advertiser_offers(id) on delete set null,
  price_kind text not null default 'unspecified' check (price_kind in ('base','agreed','promo','unspecified')),
  subject text not null default 'unspecified' check (subject in ('ad_fee','product_price','unspecified')),
  amount numeric(12,2) check (amount is null or amount >= 0),
  currency text not null default 'SAR',
  ad_type text,
  condition_text text,
  discount_reason text,
  price_date date,
  verification text not null default 'inferred' check (verification in ('text_confirmed','inferred','approved','rejected')),
  source_claim_id uuid references public.extraction_records(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.advertiser_price_history (
  id uuid primary key default gen_random_uuid(),
  price_id uuid not null references public.advertiser_prices(id) on delete cascade,
  amount numeric(12,2),
  price_kind text not null,
  effective_at timestamptz not null default now(),
  claim_id uuid references public.extraction_records(id) on delete set null
);

create table public.advertiser_referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid not null references public.advertisers(id) on delete cascade,
  referred_id uuid references public.advertisers(id),
  name_raw text,
  handle text,
  url text,
  platform text,
  price_raw text,
  phone_raw text,
  region_raw text,
  message_id uuid references public.extracted_messages(id) on delete set null,
  referral_date timestamptz,
  created_at timestamptz not null default now()
);

-- ===== المراجعة والتكرارات والمعالجة =====
create table public.review_queue (
  id uuid primary key default gen_random_uuid(),
  item_type text not null,
  item_id uuid not null,
  status text not null default 'open' check (status in ('open','resolved','deferred')),
  reason text,
  resolved_by uuid references auth.users(id),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.field_conflicts (
  id uuid primary key default gen_random_uuid(),
  advertiser_id uuid not null references public.advertisers(id) on delete cascade,
  field text not null,
  claim_a_id uuid not null references public.extraction_records(id) on delete cascade,
  claim_b_id uuid not null references public.extraction_records(id) on delete cascade,
  resolution text not null default 'open' check (resolution in ('open','keep_current','take_new_keep_old','both_valid_contexts','deferred')),
  created_at timestamptz not null default now()
);

create table public.duplicate_candidates (
  id uuid primary key default gen_random_uuid(),
  a_id uuid not null references public.advertisers(id) on delete cascade,
  b_id uuid not null references public.advertisers(id) on delete cascade,
  class text not null check (class in ('confirmed','probable','different')),
  evidence_json jsonb not null default '{}'::jsonb,
  decision text not null default 'pending' check (decision in ('pending','merge','keep_separate')),
  created_at timestamptz not null default now(),
  check (a_id < b_id),
  unique (a_id, b_id)
);

create table public.merge_log (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references public.advertisers(id),
  into_id uuid not null references public.advertisers(id),
  moved jsonb not null default '{}'::jsonb,
  merged_by uuid default auth.uid() references auth.users(id),
  merged_at timestamptz not null default now(),
  undone_at timestamptz
);

create table public.processing_jobs (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null unique references public.source_files(id) on delete cascade,
  state text not null default 'queued' check (state in ('queued','processing','paused','done','failed')),
  cursor jsonb not null default '{}'::jsonb,
  attempts integer not null default 0,
  last_heartbeat timestamptz,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  action text not null,
  table_name text not null,
  record_id uuid,
  changed_fields text[] not null default '{}',
  created_at timestamptz not null default now()
);

-- ===== فهارس =====
create index on public.advertiser_names (advertiser_id);
create index on public.advertiser_names (value_norm);
create index on public.advertiser_platforms (advertiser_id);
create index on public.advertiser_contacts (advertiser_id);
create index on public.advertiser_contacts (value_norm);
create index on public.advertiser_locations (advertiser_id);
create index on public.source_conversations (file_id);
create index on public.source_conversations (owner_advertiser_id);
create index on public.extracted_messages (conversation_id);
create index on public.extraction_runs (file_id);
create index on public.extraction_records (run_id);
create index on public.extraction_records (file_id);
create index on public.extraction_records (conversation_id);
create index on public.extraction_records (message_id);
create index on public.extraction_records (advertiser_id);
create index on public.extraction_records (status);
create index on public.advertiser_offers (advertiser_id);
create index on public.advertiser_offers (platform_id);
create index on public.advertiser_offers (source_claim_id);
create index on public.advertiser_prices (advertiser_id);
create index on public.advertiser_prices (platform_id);
create index on public.advertiser_prices (offer_id);
create index on public.advertiser_prices (source_claim_id);
create index on public.advertiser_price_history (price_id);
create index on public.advertiser_price_history (claim_id);
create index on public.advertiser_referrals (referrer_id);
create index on public.advertiser_referrals (referred_id);
create index on public.advertiser_referrals (message_id);
create index on public.field_conflicts (advertiser_id);
create index on public.field_conflicts (claim_a_id);
create index on public.field_conflicts (claim_b_id);
create index on public.duplicate_candidates (b_id);
create index on public.merge_log (from_id);
create index on public.merge_log (into_id);
create index on public.advertisers (merged_into_id);
create index on public.advertisers (deleted_at);
create index on public.audit_logs (table_name, record_id);
create index on public.audit_logs (actor_id);
create index on public.review_queue (status);
create index on public.review_queue (resolved_by);
create index on public.merge_log (merged_by);
create index on public.advertisers (created_by);
create index on public.source_files (uploaded_by);
