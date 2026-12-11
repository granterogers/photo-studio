-- A language model plans each photo of a gallery made from a prompt before any of them is made
-- (decision 102). While plan_status is set, the gallery's images wait; planned_by says what planned them
-- ('local', 'gemini' or 'rules' when the planner couldn't).
alter table studio.galleries
  add column plan_status text check (plan_status in ('waiting', 'running')),
  add column plan_engine text,
  add column planned_by text,
  add column plan_error text;
