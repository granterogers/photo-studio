-- Images made on this PC cost nothing, so one that fails for a passing reason (the image AI stopped,
-- the graphics card was short of memory) is tried again by itself. This counts the tries.
alter table studio.jobs add column auto_retries int not null default 0;
