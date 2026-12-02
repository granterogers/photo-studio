-- Face-and-body profiles fill themselves in from approved photos (with an online engine the user has a
-- key for). This records how that went for each person, so it runs once and the page can say so:
-- {"status": "running" | "done" | "failed" | "skipped", "at": ..., "provider": ..., "photos": n, "cost": usd, "error": ...}
alter table studio.people add column profile_auto jsonb not null default '{}';
