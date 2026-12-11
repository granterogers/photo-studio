-- "Only me in the photos" (decision 104): true, only the person; false, other people may be in them;
-- null (galleries from before), decided from the prompt's words as before.
alter table studio.galleries add column only_me boolean;
