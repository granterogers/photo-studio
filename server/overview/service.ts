// The home screen: my photos, my likeness and my galleries at a glance.
import { db, many, one } from '../db/pool';
import { withUrls } from '../library/service';
import { blobs } from '../storage';

/** Photos shown on the My photos card, and images on each gallery's cover. */
const PHOTO_STRIP = 6;
const COVER = 4;

export async function overview() {
  const counts = await one(
    db(),
    `select count(*)::int as total,
       count(*) filter (where status = 'approved')::int as approved,
       count(*) filter (where status = 'uploaded')::int as to_check,
       count(*) filter (where active)::int as active
     from studio.photos where deleted_at is null`,
  );
  // Approved photos first (the ones images are made from), newest first.
  const strip = await withUrls(
    await many(
      db(),
      `select id, thumb_key, preview_key, status from studio.photos where deleted_at is null and status <> 'rejected'
       order by (status = 'approved') desc, active desc, created_at desc limit $1`,
      [PHOTO_STRIP],
    ),
  );

  const people = await many(
    db(),
    `select p.id, p.name, (p.id = '00000000-0000-4000-8000-000000000001') as is_self,
       (select count(*) from studio.photos f where f.person_id = p.id and f.deleted_at is null and f.status = 'approved')::int as approved_count,
       (select count(*) from studio.feedback b where b.person_id = p.id and b.deleted_at is null and b.active)::int as lessons
     from studio.people p where p.deleted_at is null order by is_self desc, p.created_at`,
  );
  // One line per person: what's learning, else the model in use, else the latest attempt.
  const models = await many(
    db(),
    `select distinct on (person_id) id, person_id, status, stage, in_use, steps, progress_step, error_message, created_at, finished_at
     from studio.person_models where status <> 'cancelled'
     order by person_id, (status in ('queued','training')) desc, in_use desc, created_at desc`,
  );

  const galleries = await many(
    db(),
    `select g.id, g.name, g.created_at,
       (select count(*) from studio.shots s where s.gallery_id = g.id and s.deleted_at is null)::int as shot_count,
       (select count(*) from studio.shots s where s.gallery_id = g.id and s.deleted_at is null
          and exists (select 1 from studio.candidates c where c.shot_id = s.id and c.status <> 'rejected' and c.deleted_at is null))::int as made_count,
       (select count(*) from studio.candidates c where c.gallery_id = g.id and c.status = 'pending' and c.deleted_at is null)::int as to_review,
       (select count(*) from studio.jobs j join studio.shots s on s.id = j.shot_id
          where s.gallery_id = g.id and j.status in ('queued','sending','generating'))::int as being_made,
       greatest(g.created_at, (select max(c.created_at) from studio.candidates c where c.gallery_id = g.id)) as last_activity
     from studio.galleries g where g.deleted_at is null order by last_activity desc`,
  );
  const covers = galleries.length
    ? await many(
        db(),
        `select * from (
           select c.id, c.gallery_id, c.blob_key,
                  row_number() over (partition by c.gallery_id order by (c.status = 'approved') desc, c.created_at desc) as n
           from studio.candidates c
           where c.deleted_at is null and c.purged_at is null and c.status <> 'rejected' and c.gallery_id = any($1)) x
         where n <= $2 order by gallery_id, n`,
        [galleries.map((g) => g.id), COVER],
      )
    : [];
  const urls = await blobs().signedUrls('candidates', covers.map((c) => c.blob_key), 3600);

  const local = await one(db(), 'select status from studio.local_ai where id');
  return {
    // The virtual model is only for building one on this PC: shown once that's set up or one exists.
    show_model: local.status === 'ready' || models.length > 0,
    photos: { ...counts, recent: strip.map((p) => ({ id: p.id, url: p.thumb_url, status: p.status })) },
    people: people.map((p) => {
      const m = models.find((x) => x.person_id === p.id);
      return { ...p, model: m ?? null };
    }),
    galleries: galleries.map((g) => ({
      ...g,
      covers: covers.filter((c) => c.gallery_id === g.id).map((c) => ({ id: c.id, url: urls[c.blob_key] })),
    })),
  };
}
