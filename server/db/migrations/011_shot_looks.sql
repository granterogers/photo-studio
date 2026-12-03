-- Each shot's own look (light, camera, colour, expression, clothes), so a gallery's images don't all share
-- the same warm light, smile and shirt. {"light": ..., "camera": ..., "colour": ..., "expression": ..., "clothes": ...}
-- Empty until first needed; existing shots get one the next time they're made.
alter table studio.shots add column look jsonb;
