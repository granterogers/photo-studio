-- No approve/reject step: every image made goes into the gallery (and the finished library) as it
-- arrives. Replace makes a new version that takes the old one's place once it's ready.
alter table studio.jobs add column replaces_candidate_id uuid references studio.candidates(id) on delete set null;
