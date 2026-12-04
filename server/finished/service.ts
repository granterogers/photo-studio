import { ZipArchive } from 'archiver';
import type { Writable } from 'node:stream';
import { REJECT_REASONS } from '../../shared/constants';
import { db, many, maybe, one, tx } from '../db/pool';
import { AppError, badRequest, conflict, notFound } from '../lib/errors';
import { sha256 } from '../library/images';
import { blobs } from '../storage';

const extOf = (mime: string) => (mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg');

/** <gallery-slug>_<shot-slug>_v<version>_<engine>_<shortId>.<ext> — stable, readable and collision-free. */
export function finishedFilename(p: { gallerySlug: string; shotSlug: string; version: number; engineId: string; candidateId: string; mime: string }) {
  const short = p.candidateId.replace(/-/g, '').slice(0, 8);
  return `${p.gallerySlug}_${p.shotSlug}_v${p.version}_${p.engineId}_${short}.${extOf(p.mime)}`;
}

/**
 * Approve likeness: copies the exact candidate bytes into the `finished` bucket and verifies the hash.
 * Nothing is re-encoded. Only ever called from an explicit click.
 */
export async function approveCandidate(candidateId: string) {
  const c = await maybe(
    db(),
    `select c.*, g.slug as gallery_slug, s.slug as shot_slug from studio.candidates c
     join studio.galleries g on g.id = c.gallery_id join studio.shots s on s.id = c.shot_id
     where c.id = $1 and c.deleted_at is null`,
    [candidateId],
  );
  if (!c) throw notFound('That image no longer exists.');
  const existing = await maybe(db(), 'select * from studio.finished_images where candidate_id = $1', [candidateId]);
  if (existing && !existing.deleted_at) return { candidate: c, finished: existing };

  const filename = finishedFilename({
    gallerySlug: c.gallery_slug,
    shotSlug: c.shot_slug,
    version: c.version,
    engineId: c.engine_id,
    candidateId: c.id,
    mime: c.mime,
  });
  const key = `finished/${c.gallery_id}/${filename}`;
  const store = blobs();
  if (!existing) {
    const src = await store.get('candidates', c.blob_key).catch(() => {
      throw new AppError(500, 'MISSING_SOURCE', "The stored image file is missing, so it can't be approved. Generate another version.");
    });
    if (sha256(src) !== c.sha256) throw new AppError(500, 'HASH_MISMATCH', 'The stored image does not match its record. It was not approved.');
    if (!(await store.exists('finished', key))) await store.copy({ bucket: 'candidates', key: c.blob_key }, { bucket: 'finished', key }, c.mime);
    const copied = await store.get('finished', key);
    if (sha256(copied) !== c.sha256) {
      await store.delete('finished', key);
      throw new AppError(500, 'COPY_VERIFY_FAILED', 'The copy to the finished library did not verify. Nothing was changed; try again.');
    }
  }
  return tx(async (q) => {
    const cand = await one(q, `update studio.candidates set status = 'approved', reject_reasons = '{}', decided_at = now() where id = $1 returning *`, [c.id]);
    const finished = existing
      ? await one(q, `update studio.finished_images set deleted_at = null where id = $1 returning *`, [existing.id])
      : await one(
          q,
          `insert into studio.finished_images (candidate_id, gallery_id, shot_id, blob_key, sha256, bytes, mime, filename)
           values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
          [c.id, c.gallery_id, c.shot_id, key, c.sha256, c.bytes, c.mime, filename],
        );
    return { candidate: cand, finished };
  });
}

/**
 * Every image made is kept: copied (verified) into the finished library as it arrives. Kept as a
 * separate step so a failed copy never loses the image; anything left uncopied is kept at the next start.
 */
export async function keepImage(candidateId: string) {
  try {
    return await approveCandidate(candidateId);
  } catch {
    return null; // stays in the gallery; keepAll() tries again at the next start
  }
}

/** Keeps every image still waiting from before there was no review step (and any whose copy failed). */
export async function keepAll() {
  const rows = await many(db(), `select id from studio.candidates where status = 'pending' and deleted_at is null order by created_at`);
  let kept = 0;
  for (const r of rows) if (await keepImage(r.id)) kept++;
  return kept;
}

/**
 * Delete: the image leaves the gallery and the finished library, into the trash for 30 days (restorable).
 * A published one is unpublished first; with keepPublished (Replace) a published one is left alone.
 */
export async function deleteImage(candidateId: string, o: { keepPublished?: boolean } = {}) {
  const c = await maybe(db(), 'select * from studio.candidates where id = $1 and deleted_at is null', [candidateId]);
  if (!c) throw notFound('That image is already deleted.');
  const fin = await maybe(db(), 'select * from studio.finished_images where candidate_id = $1 and deleted_at is null', [candidateId]);
  if (fin?.published_at) {
    if (o.keepPublished) return { deleted: false };
    await unpublish(fin.id);
  }
  await tx(async (q) => {
    if (fin) await q.query('update studio.finished_images set deleted_at = now() where id = $1', [fin.id]);
    await q.query('update studio.candidates set deleted_at = now() where id = $1', [candidateId]);
  });
  return { deleted: true };
}

/** Undo a delete (from the trash, within 30 days). */
export async function restoreImage(candidateId: string) {
  const c = await maybe(db(), 'select * from studio.candidates where id = $1 and purged_at is null', [candidateId]);
  if (!c) throw notFound('That image has been removed for good.');
  return tx(async (q) => {
    await q.query('update studio.finished_images set deleted_at = null where candidate_id = $1 and purged_at is null', [candidateId]);
    return one(q, 'update studio.candidates set deleted_at = null where id = $1 returning *', [candidateId]);
  });
}

export async function rejectCandidate(candidateId: string, reasons: string[]) {
  const known = new Set(REJECT_REASONS.map((r) => r.id as string));
  const clean = [...new Set(reasons ?? [])].filter((r) => known.has(r));
  const fin = await maybe(db(), 'select id from studio.finished_images where candidate_id = $1 and deleted_at is null', [candidateId]);
  if (fin) throw conflict('IN_FINISHED', 'This image is in the finished library. Remove it there first.');
  const r = await maybe(
    db(),
    `update studio.candidates set status = 'rejected', reject_reasons = $2, decided_at = now() where id = $1 and deleted_at is null returning *`,
    [candidateId, clean],
  );
  if (!r) throw notFound('That image no longer exists.');
  return r;
}

/** Undo for swipe/approve/reject: return a decision to pending. */
export async function undoDecision(candidateId: string) {
  const c = await maybe(db(), 'select * from studio.candidates where id = $1', [candidateId]);
  if (!c) throw notFound();
  if (c.status === 'approved') {
    const fin = await maybe(db(), 'select * from studio.finished_images where candidate_id = $1 and deleted_at is null', [candidateId]);
    if (fin?.published_at) throw conflict('PUBLISHED', 'This image is published. Unpublish it before undoing the approval.');
    if (fin) await db().query('update studio.finished_images set deleted_at = now() where id = $1', [fin.id]);
  }
  return one(db(), `update studio.candidates set status = 'pending', reject_reasons = '{}', decided_at = null where id = $1 returning *`, [candidateId]);
}

export async function listFinished(f: { galleryId?: string; shotId?: string; engineId?: string; from?: string; to?: string }) {
  const where = ['f.deleted_at is null', 'g.deleted_at is null'];
  const params: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.galleryId) add('f.gallery_id = ?', f.galleryId);
  if (f.shotId) add('f.shot_id = ?', f.shotId);
  if (f.engineId) add('c.engine_id = ?', f.engineId);
  if (f.from) add('f.created_at >= ?', f.from);
  if (f.to) add(`f.created_at < (?::date + 1)`, f.to);
  const rows = await many(
    db(),
    `select f.*, g.name as gallery_name, s.name as shot_name, c.engine_id, c.model_id, c.version, c.width, c.height, c.cost_usd, c.primary_photo_id
     from studio.finished_images f join studio.candidates c on c.id = f.candidate_id
     join studio.galleries g on g.id = f.gallery_id join studio.shots s on s.id = f.shot_id
     where ${where.join(' and ')} order by g.name, s.position, c.version`,
    params,
  );
  const urls = await blobs().signedUrls('finished', rows.map((r) => r.blob_key), 3600);
  return rows.map((r) => ({ ...r, url: urls[r.blob_key] }));
}

export async function finishedCount() {
  const r = await one(
    db(),
    `select count(*)::int as n from studio.finished_images f join studio.galleries g on g.id = f.gallery_id where f.deleted_at is null and g.deleted_at is null`,
  );
  return r.n as number;
}

export async function downloadUrl(finishedId: string) {
  const f = await maybe(db(), 'select * from studio.finished_images where id = $1 and deleted_at is null', [finishedId]);
  if (!f) throw notFound();
  return blobs().signedUrl('finished', f.blob_key, 300, { download: f.filename });
}

/** Copy link: a time-limited signed URL (default 7 days). */
export async function shareLink(finishedId: string, days = 7) {
  const f = await maybe(db(), 'select * from studio.finished_images where id = $1 and deleted_at is null', [finishedId]);
  if (!f) throw notFound();
  const secs = Math.min(Math.max(1, days), 7) * 24 * 3600;
  return { url: await blobs().signedUrl('finished', f.blob_key, secs, { absolute: true }), expiresAt: new Date(Date.now() + secs * 1000).toISOString() };
}

/** Stream a ZIP (store, no recompression) of finished images, byte-identical to the stored files. */
export async function streamZip(out: Writable, galleryId?: string) {
  const rows = await many(
    db(),
    `select f.*, g.slug as gallery_slug from studio.finished_images f join studio.galleries g on g.id = f.gallery_id
     where f.deleted_at is null and g.deleted_at is null ${galleryId ? 'and f.gallery_id = $1' : ''} order by f.filename`,
    galleryId ? [galleryId] : [],
  );
  const zip = new ZipArchive({ store: true });
  zip.pipe(out);
  for (const r of rows) {
    const name = galleryId ? r.filename : `${r.gallery_slug}/${r.filename}`;
    zip.append(await blobs().stream('finished', r.blob_key), { name });
  }
  await zip.finalize();
  return rows.length;
}

export async function publish(finishedId: string) {
  const f = await maybe(db(), 'select * from studio.finished_images where id = $1 and deleted_at is null', [finishedId]);
  if (!f) throw notFound();
  if (f.published_at) return f;
  const key = `${f.id.slice(0, 8)}/${f.filename}`;
  const store = blobs();
  await store.copy({ bucket: 'finished', key: f.blob_key }, { bucket: 'public-website', key }, f.mime);
  if (sha256(await store.get('public-website', key)) !== f.sha256) {
    await store.delete('public-website', key);
    throw new AppError(500, 'COPY_VERIFY_FAILED', 'The public copy did not verify, so nothing was published. Try again.');
  }
  return one(
    db(),
    `update studio.finished_images set public_key = $2, public_url = $3, published_at = now() where id = $1 returning *`,
    [f.id, key, store.publicUrl('public-website', key)],
  );
}

export async function unpublish(finishedId: string) {
  const f = await maybe(db(), 'select * from studio.finished_images where id = $1', [finishedId]);
  if (!f) throw notFound();
  if (f.public_key) await blobs().delete('public-website', f.public_key);
  return one(db(), `update studio.finished_images set public_key = null, public_url = null, published_at = null where id = $1 returning *`, [f.id]);
}

export function assertReasonList(r: unknown): string[] {
  if (r === undefined) return [];
  if (!Array.isArray(r)) throw badRequest('REASONS', 'Reject reasons must be a list.');
  return r.map(String);
}
