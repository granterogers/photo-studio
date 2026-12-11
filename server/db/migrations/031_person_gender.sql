-- Whether each person is a man or a woman (decision 105), so photos of them are drawn as one: read from
-- their photos by the AI on this PC when it isn't set by hand (profile.gender).
alter table studio.people
  add column detected_gender text check (detected_gender in ('man', 'woman')),
  add column gender_check text check (gender_check in ('running', 'done', 'failed')),
  add column gender_checked_at timestamptz;
