-- Photo Studio schema. All application tables live in the `studio` schema, which is NOT exposed
-- through the Supabase Data API. The server connects with a privileged role; the browser never
-- talks to Postgres directly. RLS is still enabled on every table as defence in depth.

create schema if not exists studio;

-- ---------------------------------------------------------------------------------------------
-- Owner (the single allow-listed account). Written by the migration runner from ALLOWED_EMAIL.
-- ---------------------------------------------------------------------------------------------
create table studio.owner (
  id boolean primary key default true check (id),
  email text not null
);

-- ---------------------------------------------------------------------------------------------
-- Real photographs: the ONLY source of likeness evidence.
-- ---------------------------------------------------------------------------------------------
create table studio.photos (
  id uuid primary key default gen_random_uuid(),
  sha256 text not null unique check (sha256 ~ '^[0-9a-f]{64}$'),
  original_filename text not null,
  mime text not null,
  bytes bigint not null check (bytes > 0),
  width integer not null,
  height integer not null,
  source text not null default 'upload' check (source in ('upload', 'folder', 'camera-roll', 'drag-drop', 'restore')),
  status text not null default 'uploaded' check (status in ('uploaded', 'approved', 'rejected')),
  active boolean not null default false,
  tags text[] not null default '{}',
  -- Keys inside the `originals` bucket (byte-for-byte) and `working` bucket (derived copies).
  original_key text not null check (original_key like 'originals/%'),
  working_key text,      -- JPEG working copy for HEIC originals
  thumb_key text not null,
  preview_key text not null,
  low_resolution boolean not null default false,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  deleted_at timestamptz,
  purged_at timestamptz,
  constraint photos_active_requires_approved check (not active or status = 'approved'),
  constraint photos_tags_known check (tags <@ array['front','three-quarter','profile','natural-smile','neutral','indoor-light','outdoor-light']::text[])
);
create index photos_active_idx on studio.photos (active) where active and deleted_at is null;

-- At most 16 active references, enforced in the database as well as in the API.
create function studio.enforce_active_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.active and (tg_op = 'INSERT' or not old.active) then
    perform pg_advisory_xact_lock(hashtext('studio.photos.active'));
    if (select count(*) from studio.photos where active and deleted_at is null and id <> new.id) >= 16 then
      raise exception 'ACTIVE_LIMIT: 16 active photos is the maximum' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger photos_active_limit before insert or update of active on studio.photos
  for each row execute function studio.enforce_active_limit();

-- ---------------------------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------------------------
create table studio.app_settings (
  id boolean primary key default true check (id),
  default_engine text not null default 'openai',
  monthly_cap_usd numeric(10, 2),
  ui_state jsonb not null default '{}',
  guidance_dismissed boolean not null default false,
  updated_at timestamptz not null default now()
);

create table studio.api_keys (
  provider text primary key check (provider in ('openai', 'gemini', 'bfl', 'fal')),
  ciphertext bytea not null,
  iv bytea not null,
  auth_tag bytea not null,
  last4 text not null,
  updated_at timestamptz not null default now()
);

create table studio.engine_configs (
  engine_id text primary key,
  enabled boolean not null default true,
  model_id text not null,
  draft_model_id text,
  default_aspect text not null default 'portrait' check (default_aspect in ('square', 'portrait', 'landscape')),
  default_quality text not null default 'high',
  prompt_adapter text not null default '',
  max_concurrency integer not null default 2 check (max_concurrency between 1 and 8),
  -- Editable pricing used for estimates (actual costs come from the provider's usage data).
  pricing jsonb not null default '{}',
  -- Engine-specific settings (e.g. a trained LoRA's weights URL).
  extra jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

create table studio.likeness_instructions (
  id uuid primary key default gen_random_uuid(),
  version integer not null unique,
  body text not null,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------
-- Galleries and shots
-- ---------------------------------------------------------------------------------------------
create table studio.galleries (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  -- Slug is frozen at creation so renaming never changes finished filenames.
  slug text not null,
  prompt text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  purged_at timestamptz
);

create table studio.drafts (
  key text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table studio.shots (
  id uuid primary key default gen_random_uuid(),
  gallery_id uuid not null references studio.galleries (id),
  position integer not null default 0,
  name text not null,
  slug text not null,
  prompt text not null default '',
  kind text not null default 'portrait' check (kind in ('portrait', 'no_person')),
  mode text not null default 'new_scene' check (mode in ('new_scene', 'edit_photo')),
  aspect text not null default 'portrait' check (aspect in ('square', 'portrait', 'landscape')),
  quality text not null default 'high',
  engine_id text not null default 'openai',
  primary_photo_id uuid references studio.photos (id),
  supporting_photo_ids uuid[] not null default '{}',
  edit_source_photo_id uuid references studio.photos (id),
  -- Protected rectangles in source-pixel coordinates: [{x,y,w,h}]
  protect_regions jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  purged_at timestamptz
);
create index shots_gallery_idx on studio.shots (gallery_id, position);
create index shots_primary_idx on studio.shots (primary_photo_id);
create index shots_edit_source_idx on studio.shots (edit_source_photo_id);

-- ---------------------------------------------------------------------------------------------
-- Generation jobs (durable queue; the worker claims rows with FOR UPDATE SKIP LOCKED)
-- ---------------------------------------------------------------------------------------------
create table studio.jobs (
  id uuid primary key default gen_random_uuid(),
  shot_id uuid not null references studio.shots (id),
  engine_id text not null,
  model_id text not null,
  client_key text not null unique,              -- idempotency key from the browser click
  request_hash text not null,
  request_snapshot jsonb not null,              -- prompts, reference ids, settings at click time
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'generating', 'done', 'failed', 'unknown', 'superseded', 'cancelled')),
  error_code text,
  error_message text,
  estimated_cost_usd numeric(10, 4) not null default 0,
  paid boolean not null default true,
  comparison_group_id uuid,
  batch_id uuid,
  resend_of uuid references studio.jobs (id),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now()
);
-- A second identical request cannot exist while one is in flight or its outcome is unknown.
create unique index jobs_inflight_unique on studio.jobs (request_hash)
  where status in ('queued', 'sending', 'generating', 'unknown');
create index jobs_queue_idx on studio.jobs (created_at) where status = 'queued';
create index jobs_shot_idx on studio.jobs (shot_id, created_at desc);
create index jobs_resend_idx on studio.jobs (resend_of);
create index jobs_group_idx on studio.jobs (comparison_group_id) where comparison_group_id is not null;

-- ---------------------------------------------------------------------------------------------
-- Candidates (generated images). Separate table + separate bucket from photos, forever.
-- ---------------------------------------------------------------------------------------------
create table studio.candidates (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null unique references studio.jobs (id),
  shot_id uuid not null references studio.shots (id),
  gallery_id uuid not null references studio.galleries (id),
  version integer not null,
  engine_id text not null,
  model_id text not null,
  mode text not null,
  gallery_prompt_snapshot text not null,
  shot_prompt_snapshot text not null,
  final_prompt text not null,
  likeness_instruction_id uuid references studio.likeness_instructions (id),
  likeness_instruction_version integer,
  quality text not null,
  aspect text not null,
  requested_size text not null,
  width integer not null,
  height integer not null,
  format text not null,
  mime text not null,
  bytes bigint not null,
  sha256 text not null,
  reference_photo_ids uuid[] not null default '{}',
  primary_photo_id uuid references studio.photos (id),
  references_downscaled jsonb not null default '[]',
  usage jsonb not null default '{}',
  cost_usd numeric(10, 4) not null default 0,
  cost_is_estimate boolean not null default true,
  request_hash text not null,
  comparison_group_id uuid,
  blob_key text not null check (blob_key like 'candidates/%'),
  raw_blob_key text check (raw_blob_key like 'candidates/%'),
  protected_verified boolean,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reject_reasons text[] not null default '{}',
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  deleted_at timestamptz,
  purged_at timestamptz,
  unique (shot_id, version)
);
create index candidates_shot_idx on studio.candidates (shot_id, version desc);
create index candidates_gallery_idx on studio.candidates (gallery_id);
create index candidates_pending_idx on studio.candidates (created_at) where status = 'pending' and deleted_at is null;
create index candidates_group_idx on studio.candidates (comparison_group_id) where comparison_group_id is not null;
create index candidates_primary_idx on studio.candidates (primary_photo_id);
create index candidates_likeness_idx on studio.candidates (likeness_instruction_id);

create table studio.finished_images (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null unique references studio.candidates (id),
  gallery_id uuid not null references studio.galleries (id),
  shot_id uuid not null references studio.shots (id),
  blob_key text not null check (blob_key like 'finished/%'),
  sha256 text not null,
  bytes bigint not null,
  mime text not null,
  filename text not null unique,
  public_key text,
  public_url text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  purged_at timestamptz
);
create index finished_gallery_idx on studio.finished_images (gallery_id);
create index finished_shot_idx on studio.finished_images (shot_id);

-- ---------------------------------------------------------------------------------------------
-- Spending ledger (actual usage)
-- ---------------------------------------------------------------------------------------------
create table studio.spend_ledger (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references studio.jobs (id),
  engine_id text not null,
  model_id text not null,
  cost_usd numeric(10, 4) not null,
  is_estimate boolean not null default false,
  usage jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index spend_created_idx on studio.spend_ledger (created_at);
create index spend_job_idx on studio.spend_ledger (job_id);

-- ---------------------------------------------------------------------------------------------
-- In-app notifications (e.g. "batch finished")
-- ---------------------------------------------------------------------------------------------
create table studio.notifications (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  message text not null,
  data jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_unread_idx on studio.notifications (created_at) where read_at is null;

-- ---------------------------------------------------------------------------------------------
-- Guard rail: a likeness reference may only point at a real photo. Shots reference studio.photos
-- by foreign key; this trigger also refuses supporting ids that are not approved real photos.
-- ---------------------------------------------------------------------------------------------
create function studio.check_shot_references() returns trigger
language plpgsql set search_path = '' as $$
declare missing integer;
begin
  select count(*) into missing
  from unnest(new.supporting_photo_ids) as s(id)
  where not exists (select 1 from studio.photos p where p.id = s.id and p.status = 'approved');
  if missing > 0 then
    raise exception 'REFERENCE_NOT_REAL_PHOTO: supporting references must be approved real photos' using errcode = 'P0001';
  end if;
  if new.primary_photo_id is not null and not exists (
    select 1 from studio.photos p where p.id = new.primary_photo_id and p.status = 'approved') then
    raise exception 'REFERENCE_NOT_REAL_PHOTO: the primary reference must be an approved real photo' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger shots_reference_guard before insert or update of primary_photo_id, supporting_photo_ids on studio.shots
  for each row execute function studio.check_shot_references();

-- A photo's original must live in the originals bucket; candidates can never be inserted here.
create function studio.forbid_generated_photo() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from studio.candidates c where c.sha256 = new.sha256)
     or exists (select 1 from studio.finished_images f where f.sha256 = new.sha256) then
    raise exception 'GENERATED_IMAGE: generated images cannot be used as real photos' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger photos_forbid_generated before insert or update of sha256 on studio.photos
  for each row execute function studio.forbid_generated_photo();
create index candidates_sha_idx on studio.candidates (sha256);
create index finished_sha_idx on studio.finished_images (sha256);
