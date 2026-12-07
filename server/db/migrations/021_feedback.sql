-- Feedback on images made: what's wrong with one ("Too young", "Skin too smooth", a note...). Each piece
-- of feedback is also a lesson: while it's switched on, its corrections go into every later prompt for
-- that person, so the same mistake isn't made again. Replace uses the replaced image's feedback too.
create table studio.feedback (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references studio.people (id),
  candidate_id uuid references studio.candidates (id) on delete set null,
  reasons text[] not null default '{}',
  note text not null default '' check (length(note) <= 300),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint feedback_says_something check (cardinality(reasons) > 0 or length(trim(note)) > 0)
);
create index feedback_person_idx on studio.feedback (person_id, created_at desc) where deleted_at is null;
create index feedback_candidate_idx on studio.feedback (candidate_id) where deleted_at is null;

-- Row-level security, as on every other table (defence in depth).
alter table studio.feedback enable row level security;
alter table studio.feedback force row level security;
create policy owner_all on studio.feedback for all to public
  using ((select studio.is_owner())) with check ((select studio.is_owner()));
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on studio.feedback to service_role';
  end if;
end $$;
