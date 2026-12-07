-- Error reports: each error Photo Studio hits is written up (secrets and the Windows user name taken out)
-- and, when a GitHub token is saved, uploaded to the error-reports branch of the project's repository,
-- where they are picked up and analysed.
create table studio.error_reports (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  title text not null,
  body text not null,
  fingerprint text not null,
  created_at timestamptz not null default now(),
  uploaded_at timestamptz,
  path text,
  upload_error text,
  attempts integer not null default 0
);
create index error_reports_pending_idx on studio.error_reports (created_at) where uploaded_at is null;
create index error_reports_fingerprint_idx on studio.error_reports (fingerprint, created_at desc);

alter table studio.error_reports enable row level security;
alter table studio.error_reports force row level security;
create policy owner_all on studio.error_reports for all to public
  using ((select studio.is_owner())) with check ((select studio.is_owner()));
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on studio.error_reports to service_role';
  end if;
end $$;

-- The GitHub token for uploading them is kept with the other keys (encrypted).
alter table studio.api_keys drop constraint if exists api_keys_provider_check;
alter table studio.api_keys add constraint api_keys_provider_check check (provider in ('openai', 'gemini', 'bfl', 'fal', 'github'));
-- Reports are on by default once a token is saved; this pauses them.
alter table studio.app_settings add column error_reports_paused boolean not null default false;
