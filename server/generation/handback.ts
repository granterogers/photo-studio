// Images made on a website and brought back by the user (pasted, dropped, chosen, or downloaded in
// Photo Studio's website window). They become the shot's next version like any engine's result.
import sharp from 'sharp';
import { websiteFor } from '../../shared/websites';
import { db, maybe } from '../db/pool';
import { badRequest, conflict, notFound } from '../lib/errors';
import { sha256, sniff } from '../library/images';
import { blobs } from '../storage';
import type { RequestSnapshot } from './builder';
import { storeCandidate } from './runner';

export async function handBack(jobId: string, bytes: Buffer) {
  const job = await maybe(db(), 'select * from studio.jobs where id = $1', [jobId]);
  if (!job) throw notFound();
  if (job.status !== 'waiting') throw conflict('NOT_WAITING', 'This image has already been brought back, or the request was cancelled.');
  const mime = sniff(bytes);
  if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp') {
    throw badRequest('UNSUPPORTED_TYPE', "That isn't a PNG, JPG or WebP image. Save the image from the website and try again.");
  }
  let meta;
  try {
    meta = await sharp(bytes).metadata();
  } catch {
    throw badRequest('UNREADABLE', "That image couldn't be read. Save it from the website again.");
  }
  if ((meta.width ?? 0) < 256 || (meta.height ?? 0) < 256) {
    throw badRequest('TOO_SMALL', `That image is only ${meta.width}×${meta.height}: probably a thumbnail. Open the full image on the website and save that.`);
  }
  const hash = sha256(bytes);
  if (await maybe(db(), 'select 1 from studio.photos where sha256 = $1', [hash])) {
    throw badRequest('IS_A_PHOTO', "That's one of your own photos, not the image the website made.");
  }
  if (await maybe(db(), 'select 1 from studio.candidates where sha256 = $1', [hash])) {
    throw badRequest('ALREADY_HERE', 'That image is already in Photo Studio.');
  }
  // Only one hand-back per request, even with two at once.
  const claimed = await db().query(`update studio.jobs set status = 'sending', updated_at = now() where id = $1 and status = 'waiting'`, [jobId]);
  if (claimed.rowCount !== 1) throw conflict('NOT_WAITING', 'This image has already been brought back, or the request was cancelled.');
  const snap = job.request_snapshot as RequestSnapshot;
  try {
    const site = websiteFor(job.engine_id);
    await storeCandidate(
      job,
      snap,
      job.handoff?.prompt ?? snap.finalPrompt,
      { bytes, mime, usage: { website: site?.name ?? 'website', handed_back: true }, costUsd: 0, costIsEstimate: false },
      null,
      [],
    );
  } catch (e) {
    await db().query(`update studio.jobs set status = 'waiting', updated_at = now() where id = $1 and status = 'sending'`, [jobId]);
    throw e;
  }
  return maybe(db(), 'select id, shot_id, version, status from studio.candidates where job_id = $1', [jobId]);
}

/** A photo as PNG, for copying to the clipboard (browsers only copy PNG images). Long edge up to 2048 px. */
export async function photoPng(photoId: string) {
  const p = await maybe(db(), 'select * from studio.photos where id = $1 and deleted_at is null', [photoId]);
  if (!p) throw notFound();
  const bytes = p.working_key ? await blobs().get('working', p.working_key) : await blobs().get('originals', p.original_key);
  return sharp(bytes).rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
}
