// The main screen's galleries: each with a cover of its latest images and how far it is.
import { db, many } from '../db/pool';
import { blobs } from '../storage';

/** Images on each gallery's cover. */
const COVER = 4;

export async function overview() {
  const galleries = await many(
    db(),
    `select g.id, g.name, g.created_at,
       (select count(*) from studio.shots s where s.gallery_id = g.id and s.deleted_at is null)::int as shot_count,
       (select count(*) from studio.shots s where s.gallery_id = g.id and s.deleted_at is null
          and exists (select 1 from studio.candidates c where c.shot_id = s.id and c.status <> 'rejected' and c.deleted_at is null))::int as made_count,
       (select count(*) from studio.candidates c join studio.shots s on s.id = c.shot_id
          where c.gallery_id = g.id and c.status = 'pending' and c.deleted_at is null and s.deleted_at is null)::int as to_review,
       (select count(*) from studio.jobs j join studio.shots s on s.id = j.shot_id
          where s.gallery_id = g.id and s.deleted_at is null and j.status in ('queued','sending','generating'))::int as being_made,
       greatest(g.created_at, (select max(c.created_at) from studio.candidates c where c.gallery_id = g.id)) as last_activity
     from studio.galleries g where g.deleted_at is null order by last_activity desc`,
  );
  // The cover is the gallery as it is now: each photo still in it (its newest version, not deleted or
  // rejected), in the gallery's order. Photos taken out of the gallery, and replaced versions, never show.
  const covers = galleries.length
    ? await many(
        db(),
        `select * from (
           select x.*, row_number() over (partition by x.gallery_id order by x.position, x.created_at) as n
           from (
             select distinct on (s.id) c.id, s.gallery_id, c.blob_key, s.position, s.created_at
             from studio.shots s join studio.candidates c on c.shot_id = s.id
             where s.gallery_id = any($1) and s.deleted_at is null
               and c.deleted_at is null and c.purged_at is null and c.status <> 'rejected'
             order by s.id, c.version desc, c.created_at desc) x) y
         where n <= $2 order by gallery_id, n`,
        [galleries.map((g) => g.id), COVER],
      )
    : [];
  const urls = await blobs().signedUrls('candidates', covers.map((c) => c.blob_key), 3600);

  return {
    galleries: galleries.map((g) => ({
      ...g,
      covers: covers.filter((c) => c.gallery_id === g.id).map((c) => ({ id: c.id, url: urls[c.blob_key] })),
    })),
  };
}
