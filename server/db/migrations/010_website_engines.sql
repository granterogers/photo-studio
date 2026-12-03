-- Images made on a website with the user's own account (ChatGPT, Gemini, Copilot...): Photo Studio
-- prepares the prompt and photos, the user makes the image there, and hands it back. Until then the job
-- is 'waiting' (for the user, not for an engine), and `handoff` holds what to give the website.
alter table studio.jobs drop constraint jobs_status_check;
alter table studio.jobs add constraint jobs_status_check
  check (status in ('queued', 'sending', 'generating', 'waiting', 'done', 'failed', 'unknown', 'superseded', 'cancelled'));
alter table studio.jobs add column handoff jsonb;
drop index studio.jobs_inflight_unique;
create unique index jobs_inflight_unique on studio.jobs (request_hash)
  where status in ('queued', 'sending', 'generating', 'waiting', 'unknown');
