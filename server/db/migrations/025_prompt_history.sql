-- Every prompt a gallery was made from, so New gallery can offer them again (most recent first). Kept even
-- when the gallery is deleted; the same text is one entry, its count and time updated each use.
create table studio.prompt_history (
  id uuid primary key default gen_random_uuid(),
  text text not null check (length(btrim(text)) > 0 and length(text) <= 20000),
  text_hash text generated always as (md5(text)) stored,
  style text,
  gallery_name text not null default '',
  used_count integer not null default 1 check (used_count > 0),
  last_used_at timestamptz not null default now(),
  constraint prompt_history_text_unique unique (text_hash)
);
create index prompt_history_recent_idx on studio.prompt_history (last_used_at desc);

alter table studio.prompt_history enable row level security;
alter table studio.prompt_history force row level security;
create policy owner_all on studio.prompt_history for all to public
  using ((select studio.is_owner())) with check ((select studio.is_owner()));
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on studio.prompt_history to service_role';
  end if;
end $$;

-- The prompts of galleries made so far.
insert into studio.prompt_history (text, gallery_name, used_count, last_used_at)
select distinct on (md5(source_prompt)) source_prompt, name,
       count(*) over (partition by md5(source_prompt)), max(created_at) over (partition by md5(source_prompt))
from studio.galleries
where btrim(source_prompt) <> '' and length(source_prompt) <= 20000
order by md5(source_prompt), created_at desc;
