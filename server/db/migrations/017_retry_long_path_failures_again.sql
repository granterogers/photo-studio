-- Learning that failed on Windows' path limit even after v1.4.65 (huggingface_hub followed the short
-- junction back to the long folder). Photo Studio now keeps the free AI's folder somewhere short, so the
-- latest such run starts again by itself, from where it got to, if nothing else is learning.
update studio.person_models
   set status = 'queued', attempts = 0, error_message = null, finished_at = null,
       stage = 'Carrying on from where it left off', updated_at = now()
 where id = (select id from studio.person_models where status = 'failed' and error_message like '%No such file or directory%' order by created_at desc limit 1)
   and not exists (select 1 from studio.person_models where status in ('queued', 'training'));
