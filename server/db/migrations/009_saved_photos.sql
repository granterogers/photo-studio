-- A copy of every uploaded photo and every created image goes in the "Saved Photos" folder next to
-- Photo Studio.exe. This records the copy made for each, so each is copied once (and a copy someone has
-- deleted from that folder isn't put back).
alter table studio.photos add column saved_copy text;
alter table studio.candidates add column saved_copy text;
