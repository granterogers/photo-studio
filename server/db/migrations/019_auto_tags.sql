-- Photos are tagged automatically by the vision model on this PC (framing, angle, expression, light).
alter table studio.photos add column auto_tagged_at timestamptz;
alter table studio.local_ai
  add column tag_status text check (tag_status in ('running', 'failed')),
  add column tag_error text,
  add column tag_failed_at timestamptz;
