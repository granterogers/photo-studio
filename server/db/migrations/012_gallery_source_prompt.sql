-- The prompt a gallery was made from, exactly as it was typed or pasted. A gallery made from a prompt splits it
-- into a gallery prompt and one prompt per shot; this keeps the original so it can always be seen again.
-- Empty for galleries made shot by shot, and for galleries made before this was kept.
alter table studio.galleries add column source_prompt text not null default '';
