-- Detailed progress for the free AI: what it's doing right now (a download's size and speed, a step count),
-- the last lines of its output, and a heartbeat from the worker so a wait can say what it's waiting for.
alter table studio.local_ai
  add column worker_seen_at timestamptz,
  add column worker_activity text,
  add column detail text;

alter table studio.person_models
  add column detail text,
  add column log_tail text not null default '';
