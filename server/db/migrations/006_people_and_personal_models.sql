-- Learning a face and body.
--
-- * people: who appears in photos. "Me" always exists (fixed id) so every existing photo and shot
--   belongs to someone. Each person has a written physical profile (face and body) that goes into
--   every prompt, and a rare trigger word their personal model is trained on.
-- * person_models: a personal model (LoRA) learned from that person's approved real photos, on this
--   PC's graphics card. Only approved real photos can be training material.
-- * local_ai: the state of the free on-this-PC image AI (installed or not, current setup step).

create table studio.people (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  trigger_word text not null unique check (trigger_word ~ '^[a-z][a-z0-9]{4,23}$'),
  profile jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

insert into studio.people (id, name, trigger_word)
values ('00000000-0000-4000-8000-000000000001', 'Me', 'zx' || substr(md5(random()::text), 1, 6));

alter table studio.photos
  add column person_id uuid not null default '00000000-0000-4000-8000-000000000001' references studio.people (id);
create index photos_person_idx on studio.photos (person_id) where deleted_at is null;

alter table studio.shots
  add column person_id uuid not null default '00000000-0000-4000-8000-000000000001' references studio.people (id),
  add column framing text not null default 'auto' check (framing in ('auto', 'close-up', 'half-body', 'full-body'));
create index shots_person_idx on studio.shots (person_id);

-- Framing tags let Photo Studio pick reference photos that show the body as well as the face.
alter table studio.photos drop constraint photos_tags_known;
alter table studio.photos add constraint photos_tags_known check (tags <@ array[
  'front','three-quarter','profile','natural-smile','neutral','indoor-light','outdoor-light',
  'close-up','half-body','full-body']::text[]);

-- The 16-active-photo limit now applies per person.
create or replace function studio.enforce_active_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.active and (tg_op = 'INSERT' or not old.active or new.person_id <> old.person_id) then
    perform pg_advisory_xact_lock(hashtext('studio.photos.active'));
    if (select count(*) from studio.photos
        where active and deleted_at is null and id <> new.id and person_id = new.person_id) >= 16 then
      raise exception 'ACTIVE_LIMIT: 16 active photos is the maximum' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
drop trigger photos_active_limit on studio.photos;
create trigger photos_active_limit before insert or update of active, person_id on studio.photos
  for each row execute function studio.enforce_active_limit();

-- A shot's reference photos must be approved real photos of the person the shot is of.
create or replace function studio.check_shot_references() returns trigger
language plpgsql set search_path = '' as $$
declare missing integer;
begin
  select count(*) into missing
  from unnest(new.supporting_photo_ids) as s(id)
  where not exists (select 1 from studio.photos p where p.id = s.id and p.status = 'approved' and p.person_id = new.person_id);
  if missing > 0 then
    raise exception 'REFERENCE_NOT_REAL_PHOTO: supporting references must be approved real photos of this person' using errcode = 'P0001';
  end if;
  if new.primary_photo_id is not null and not exists (
    select 1 from studio.photos p where p.id = new.primary_photo_id and p.status = 'approved' and p.person_id = new.person_id) then
    raise exception 'REFERENCE_NOT_REAL_PHOTO: the primary reference must be an approved real photo of this person' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger shots_reference_guard on studio.shots;
create trigger shots_reference_guard before insert or update of primary_photo_id, supporting_photo_ids, person_id on studio.shots
  for each row execute function studio.check_shot_references();

create table studio.person_models (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references studio.people (id),
  base_model text not null,
  trigger_word text not null,
  status text not null default 'queued'
    check (status in ('queued', 'training', 'ready', 'failed', 'cancelled', 'interrupted')),
  -- Approved real photos only (checked below); the training set is frozen when learning starts.
  photo_ids uuid[] not null check (cardinality(photo_ids) between 1 and 60),
  steps integer not null check (steps between 50 and 10000),
  progress_step integer not null default 0,
  stage text,
  error_message text,
  -- The learned weights live on this PC only, in the local AI folder.
  lora_file text,
  in_use boolean not null default false,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint person_models_in_use_ready check (not in_use or status = 'ready')
);
create index person_models_person_idx on studio.person_models (person_id, created_at desc);
create unique index person_models_one_in_use on studio.person_models (person_id) where in_use;
-- One graphics card: only one model learns at a time.
create unique index person_models_one_active on studio.person_models ((true)) where status in ('queued', 'training');

create function studio.check_training_photos() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from unnest(new.photo_ids) as s(id)
    where not exists (select 1 from studio.photos p where p.id = s.id and p.status = 'approved'
                      and p.person_id = new.person_id and p.deleted_at is null)) then
    raise exception 'TRAINING_NOT_REAL_PHOTO: a personal model can only learn from approved real photos of that person' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger person_models_training_photos before insert or update of photo_ids, person_id on studio.person_models
  for each row execute function studio.check_training_photos();

create table studio.local_ai (
  id boolean primary key default true check (id),
  status text not null default 'not_installed'
    check (status in ('not_installed', 'queued', 'installing', 'ready', 'failed', 'cancelled')),
  stage text,
  error_message text,
  log_tail text not null default '',
  installed_version text,
  -- A request to describe a person from their photos (free, runs on this PC).
  describe_person_id uuid references studio.people (id),
  describe_status text check (describe_status in ('queued', 'running', 'done', 'failed')),
  describe_result jsonb,
  describe_error text,
  updated_at timestamptz not null default now()
);
insert into studio.local_ai (id) values (true);

-- Jobs for the free on-this-PC engine are never paid.
create index jobs_engine_status_idx on studio.jobs (engine_id, status);

-- Row-level security, as on every other table (defence in depth).
do $$
declare t text;
begin
  foreach t in array array['people', 'person_models', 'local_ai'] loop
    execute format('alter table studio.%I enable row level security', t);
    execute format('alter table studio.%I force row level security', t);
    execute format(
      'create policy owner_all on studio.%I for all to public using ((select studio.is_owner())) with check ((select studio.is_owner()))',
      t);
  end loop;
end $$;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on studio.people, studio.person_models, studio.local_ai to service_role';
  end if;
end $$;
