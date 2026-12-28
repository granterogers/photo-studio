import { db, many, maybe } from '../db/pool';
import { badRequest, conflict, notFound } from '../lib/errors';
import { blobs } from '../storage';

export const TRASH_DAYS = 30;
const KINDS = ['photo', 'gallery', 'candidate', 'finished'] as const;
type Kind = (typeof KINDS)[number];

const TABLE: Record<Kind, string> = { photo: 'photos', gallery: 'galleries', candidate: 'candidates', finished: 'finished_images' };

export async function listTrash() {
  return many(
    db(),
    `select 'photo' as kind, id, original_filename as label, deleted_at, bytes from studio.photos where deleted_at is not null and purged_at is null
     union all select 'gallery', id, name, deleted_at, null from studio.galleries where deleted_at is not null and purged_at is null
     union all select 'candidate', c.id, s.name || ' — v' || c.version, c.deleted_at, c.bytes from studio.candidates c join studio.shots s on s.id = c.shot_id
       where c.deleted_at is not null and c.purged_at is null
     union all select 'finished', id, filename, deleted_at, bytes from studio.finished_images where deleted_at is not null and purged_at is null
     order by deleted_at desc`,
  );
}

function kind(k: string): Kind {
  if (!(KINDS as readonly string[]).includes(k)) throw badRequest('KIND', 'Unknown item type.');
  return k as Kind;
}

/** Move an item to the 30-day trash. */
export async function trashItem(k: string, id: string) {
  const t = TABLE[kind(k)];
  if (k === 'photo') {
    const used = await maybe(
      db(),
      `select name from studio.shots where deleted_at is null and edit_source_photo_id = $1 limit 1`,
      [id],
    );
    if (used) throw conflict('PHOTO_IN_USE', `“${used.name}” is an edit of this photo. Choose another photo to edit there first.`);
    // Deleting is how you stop using a photo: shots that used it pick others when they're next made.
    await db().query(
      `update studio.shots set
         primary_photo_id = case when primary_photo_id = $1 then null else primary_photo_id end,
         supporting_photo_ids = array_remove(supporting_photo_ids, $1),
         updated_at = now()
       where primary_photo_id = $1 or $1 = any(supporting_photo_ids)`,
      [id],
    );
    await db().query('update studio.photos set active = false where id = $1', [id]);
  }
  if (k === 'finished') {
    const f = await maybe(db(), 'select published_at from studio.finished_images where id = $1', [id]);
    if (f?.published_at) throw conflict('PUBLISHED', 'This image is published. Unpublish it before deleting it.');
  }
  if (k === 'candidate') {
    const f = await maybe(db(), 'select 1 from studio.finished_images where candidate_id = $1 and deleted_at is null', [id]);
    if (f) throw conflict('IN_FINISHED', 'This image is in the finished library. Remove it there first.');
  }
  const r = await db().query(`update studio.${t} set deleted_at = now() where id = $1 and deleted_at is null`, [id]);
  if (!r.rowCount) throw notFound();
  return { trashed: true };
}

/** Bulk-delete rejected candidates (to trash). Optionally limited to a gallery. */
export async function trashRejected(galleryId?: string) {
  const r = await db().query(
    `update studio.candidates set deleted_at = now() where status = 'rejected' and deleted_at is null ${galleryId ? 'and gallery_id = $1' : ''}`,
    galleryId ? [galleryId] : [],
  );
  return { trashed: r.rowCount ?? 0 };
}

export async function restoreItem(k: string, id: string) {
  const t = TABLE[kind(k)];
  const r = await db().query(`update studio.${t} set deleted_at = null where id = $1 and purged_at is null`, [id]);
  if (!r.rowCount) throw notFound('This item was already removed permanently.');
  if (k === 'gallery') await db().query('update studio.finished_images set deleted_at = null where gallery_id = $1 and purged_at is null and deleted_at >= (select now() - interval \'1 minute\')', [id]);
  return { restored: true };
}

/** Permanently remove the stored files. Rows stay as tombstones so history and filenames stay unique. */
export async function purgeItem(k: string, id: string) {
  const store = blobs();
  const kk = kind(k);
  if (kk === 'photo') {
    const p = await maybe(db(), 'select * from studio.photos where id = $1 and deleted_at is not null and purged_at is null', [id]);
    if (!p) throw notFound();
    await store.delete('originals', p.original_key);
    for (const key of [p.thumb_key, p.preview_key, p.working_key].filter(Boolean)) await store.delete('working', key);
    await db().query('update studio.photos set purged_at = now() where id = $1', [id]);
  } else if (kk === 'candidate') {
    const c = await maybe(db(), 'select * from studio.candidates where id = $1 and deleted_at is not null and purged_at is null', [id]);
    if (!c) throw notFound();
    await store.delete('candidates', c.blob_key);
    if (c.raw_blob_key) await store.delete('candidates', c.raw_blob_key);
    await db().query('update studio.candidates set purged_at = now() where id = $1', [id]);
  } else if (kk === 'finished') {
    const f = await maybe(db(), 'select * from studio.finished_images where id = $1 and deleted_at is not null and purged_at is null', [id]);
    if (!f) throw notFound();
    await store.delete('finished', f.blob_key);
    await db().query('update studio.finished_images set purged_at = now() where id = $1', [id]);
  } else {
    const g = await maybe(db(), 'select * from studio.galleries where id = $1 and deleted_at is not null and purged_at is null', [id]);
    if (!g) throw notFound();
    const cands = await many(db(), `select * from studio.candidates where gallery_id = $1 and purged_at is null`, [id]);
    const kept = new Set(
      (await many(db(), 'select candidate_id from studio.finished_images where gallery_id = $1 and deleted_at is null', [id])).map((r) => r.candidate_id),
    );
    for (const c of cands) {
      if (kept.has(c.id)) continue; // finished images stay in the finished library
      await store.delete('candidates', c.blob_key);
      if (c.raw_blob_key) await store.delete('candidates', c.raw_blob_key);
      await db().query('update studio.candidates set purged_at = now(), deleted_at = coalesce(deleted_at, now()) where id = $1', [c.id]);
    }
    await db().query('update studio.galleries set purged_at = now() where id = $1', [id]);
  }
  return { purged: true };
}

export async function purgeExpired() {
  const items = await many(db(), `select * from (${'' /* reuse list */}
    select 'photo' as kind, id, deleted_at from studio.photos where deleted_at is not null and purged_at is null
    union all select 'gallery', id, deleted_at from studio.galleries where deleted_at is not null and purged_at is null
    union all select 'candidate', id, deleted_at from studio.candidates where deleted_at is not null and purged_at is null
    union all select 'finished', id, deleted_at from studio.finished_images where deleted_at is not null and purged_at is null) t
    where deleted_at < now() - make_interval(days => $1)`, [TRASH_DAYS]);
  let n = 0;
  for (const i of items) {
    await purgeItem(i.kind, i.id).then(() => n++).catch(() => {});
  }
  return n;
}

/** Empty the trash: everything in it is removed for good now, instead of after 30 days. */
export async function emptyTrash() {
  const items = await listTrash();
  // Galleries first: removing one takes its versions with it.
  items.sort((a, b) => Number(b.kind === 'gallery') - Number(a.kind === 'gallery'));
  let removed = 0;
  let bytes = 0;
  for (const i of items) {
    await purgeItem(i.kind, i.id)
      .then(() => {
        removed++;
        bytes += Number(i.bytes ?? 0);
      })
      .catch(() => {}); // already gone with its gallery
  }
  return { removed, bytes };
}
