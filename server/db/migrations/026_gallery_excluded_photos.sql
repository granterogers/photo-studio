-- Reference photos switched off for one gallery: never chosen for, or sent with, its photos. The photo
-- itself stays approved and is still used by other galleries.
alter table studio.galleries add column excluded_photo_ids uuid[] not null default '{}';
