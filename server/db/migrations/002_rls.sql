-- Row-level security on every table. Only the allow-listed owner, signed in with MFA (aal2),
-- may read or write rows through any Postgres role subject to RLS. The schema is not exposed via
-- the Data API and anon/authenticated have no privileges on it, so this is a second wall.

revoke all on schema studio from public;
revoke all on all tables in schema studio from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema studio from anon';
    execute 'revoke all on all tables in schema studio from anon';
  end if;
end $$;

create function studio.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select (auth.jwt() ->> 'email') = o.email and (auth.jwt() ->> 'aal') = 'aal2' from studio.owner o),
    false)
$$;
revoke execute on function studio.is_owner() from public;

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'studio' loop
    execute format('alter table studio.%I enable row level security', t);
    execute format('alter table studio.%I force row level security', t);
    execute format(
      'create policy owner_all on studio.%I for all to public using ((select studio.is_owner())) with check ((select studio.is_owner()))',
      t);
  end loop;
end $$;

-- The app's own server role bypasses RLS explicitly (it verifies the owner's token first).
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant usage on schema studio to service_role';
    execute 'grant all on all tables in schema studio to service_role';
  end if;
end $$;
