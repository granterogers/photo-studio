-- Approved photos are used for making images without a separate switch. Approving now also switches a
-- photo on (up to 16 per person); this turns on the most recent approved photos of anyone who has
-- approved photos but none switched on, so their galleries work straight away.
update studio.photos p set active = true
from (
  select id, row_number() over (partition by person_id order by created_at desc) as n
  from studio.photos
  where status = 'approved' and deleted_at is null and not active
    and person_id not in (select person_id from studio.photos where active and deleted_at is null)
) r
where p.id = r.id and r.n <= 16;
