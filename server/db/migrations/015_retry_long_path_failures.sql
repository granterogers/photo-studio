-- Learning that failed because a Windows path was too long ("No such file or directory" while AI Toolkit
-- downloaded a model) is fixed by reaching the AI through a short path. Start the latest such run again by
-- itself (only one model learns at a time): it carries on from its last save.
update studio.person_models
   set status = 'queued', attempts = 0, error_message = null, finished_at = null,
       stage = 'Carrying on from where it left off', updated_at = now()
 where id = (
         select id from studio.person_models
          where status = 'failed' and error_message like '%No such file or directory%'
          order by created_at desc limit 1
       )
   and not exists (select 1 from studio.person_models where status in ('queued', 'training'));
