-- Photos are used as soon as they're added: the "check them" step and the "in use" switch are gone (you
-- delete the photos you don't want). Photos still waiting to be checked are approved now. Photos you said
-- no to earlier stay unused until you delete them or choose Use it again.
update studio.photos
set status = 'approved', approved_at = now()
where status = 'uploaded' and deleted_at is null;
