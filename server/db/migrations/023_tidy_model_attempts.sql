-- Old attempts at building a virtual model that failed or were stopped are of no use once a newer attempt
-- exists: only the newest unfinished one can be resumed. Clear the rest (their errors went to error reports).
delete from studio.person_models m
where m.status in ('failed', 'cancelled', 'interrupted')
  and exists (
    select 1 from studio.person_models n
    where n.person_id = m.person_id and n.id <> m.id and n.created_at > m.created_at
  );
