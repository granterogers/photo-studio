-- Learning is two steps: download what it needs (when the internet is good), then learn (no internet).
alter table studio.local_ai
  add column learn_files_status text check (learn_files_status in ('queued', 'downloading', 'paused', 'done', 'failed')),
  add column learn_files_done bigint not null default 0,
  add column learn_files_error text;
alter table studio.local_ai add column learn_files_detail text;
