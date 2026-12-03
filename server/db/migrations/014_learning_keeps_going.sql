-- Learning a face carries on by itself: after Photo Studio restarts it continues from its last save, and a
-- failed run is tried again a few times before it asks you. `attempts` counts those automatic tries; it goes
-- back to 0 when you start or continue learning yourself.
alter table studio.person_models add column attempts int not null default 0;
