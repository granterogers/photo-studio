-- Policies call studio.is_owner(); roles subject to RLS must be able to execute it.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'grant execute on function studio.is_owner() to authenticated';
  end if;
end $$;
