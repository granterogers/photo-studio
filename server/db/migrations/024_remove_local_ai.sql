-- Removing the free image AI from this PC (Settings → Virtual model → Remove): the worker does it, as it
-- may have the image server running. remove_models says whether the virtual models go too.
alter table studio.local_ai drop constraint if exists local_ai_status_check;
alter table studio.local_ai add constraint local_ai_status_check
  check (status in ('not_installed', 'queued', 'installing', 'ready', 'failed', 'cancelled', 'removing'));
alter table studio.local_ai add column remove_models boolean not null default false;
