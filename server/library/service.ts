import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { MAX_ACTIVE_PHOTOS, MIN_RECOMMENDED_EDGE, PHOTO_TAGS } from '../../shared/constants';
import { config } from '../config';
import { db, many, maybe, one, tx } from '../db/pool';
import { AppError, badRequest, conflict, fromDbError, notFound } from '../lib/errors';
import { blobs } from '../storage';
import { deriveCopies, extFor, sha256, sniff } from './images';

export const CHUNK_SIZE = 4 * 1024 * 1024;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const SOURCES = ['upload', 'folder', 'camera-roll', 'drag-drop'] as const;

interface UploadMeta {
  id: string;
  filename: string;
  size: number;
  source: (typeof SOURCES)[number];
  chunks: number;
  createdAt: number;
}

const tmpDir = () => resolve(config().UPLOAD_TMP_DIR);
const uploadDir = (id: string) => {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound('That upload has expired. Add the file again.');
  return join(tmpDir(), id);
};

export async function startUpload(input: { filename: string; size: number; source?: string }) {
  if (!input.filename || !Number.isFinite(input.size) || input.size <= 0)
    throw badRequest('INVALID_UPLOAD', 'This file is empty or unreadable.');
  if (input.size > MAX_FILE_BYTES)
    throw badRequest('FILE_TOO_LARGE', `${input.filename} is larger than 50 MB. Export a smaller JPG and try again.`);
  const id = randomUUID();
  const meta: UploadMeta = {
    id,
    filename: input.filename.slice(0, 255),
    size: input.size,
    source: (SOURCES as readonly string[]).includes(input.source ?? '') ? (input.source as UploadMeta['source']) : 'upload',
    chunks: Math.ceil(input.size / CHUNK_SIZE),
    createdAt: Date.now(),
  };
  await mkdir(uploadDir(id), { recursive: true });
  await writeFile(join(uploadDir(id), 'meta.json'), JSON.stringify(meta));
  return { uploadId: id, chunkSize: CHUNK_SIZE, chunks: meta.chunks, received: [] as number[] };
}

async function readMeta(id: string): Promise<UploadMeta> {
  try {
    return JSON.parse(await readFile(join(uploadDir(id), 'meta.json'), 'utf8'));
  } catch {
    throw notFound('That upload has expired. Add the file again.');
  }
}

async function receivedChunks(id: string): Promise<number[]> {
  const files = await readdir(uploadDir(id));
  return files.filter((f) => f.startsWith('chunk-')).map((f) => Number(f.slice(6))).sort((a, b) => a - b);
}

export async function uploadStatus(id: string) {
  const meta = await readMeta(id);
  return { uploadId: id, chunkSize: CHUNK_SIZE, chunks: meta.chunks, received: await receivedChunks(id) };
}

export async function putChunk(id: string, index: number, body: Buffer) {
  const meta = await readMeta(id);
  if (!Number.isInteger(index) || index < 0 || index >= meta.chunks) throw badRequest('BAD_CHUNK', 'Unexpected chunk.');
  const expected = index === meta.chunks - 1 ? meta.size - CHUNK_SIZE * (meta.chunks - 1) : CHUNK_SIZE;
  if (body.length !== expected) throw badRequest('BAD_CHUNK', 'Part of the file arrived incomplete. Retrying usually fixes this.');
  await writeFile(join(uploadDir(id), `chunk-${index}`), body);
  return { received: await receivedChunks(id) };
}

export async function completeUpload(id: string) {
  const meta = await readMeta(id);
  const got = await receivedChunks(id);
  if (got.length !== meta.chunks) throw badRequest('INCOMPLETE_UPLOAD', 'Some parts of the file are missing. Retry the upload.');
  const parts: Buffer[] = [];
  for (let i = 0; i < meta.chunks; i++) parts.push(await readFile(join(uploadDir(id), `chunk-${i}`)));
  const bytes = Buffer.concat(parts);
  try {
    return await ingestPhoto(bytes, meta.filename, meta.source);
  } finally {
    await rm(uploadDir(id), { recursive: true, force: true });
  }
}

/** Store a real photo byte-for-byte, keyed by its hash, plus derived working copies. */
export async function ingestPhoto(bytes: Buffer, filename: string, source: string) {
  const mime = sniff(bytes);
  if (!mime) throw badRequest('UNSUPPORTED_TYPE', `${filename} isn't a JPG, PNG, WebP or HEIC photo.`);
  const hash = sha256(bytes);

  const existing = await maybe(db(), 'select * from studio.photos where sha256 = $1', [hash]);
  if (existing) {
    if (existing.deleted_at) {
      await db().query('update studio.photos set deleted_at = null where id = $1', [existing.id]);
      existing.deleted_at = null;
    }
    return { photo: existing, duplicate: true, warnings: [] as string[] };
  }
  const generated = await maybe(
    db(),
    `select 1 from studio.candidates where sha256 = $1 union all select 1 from studio.finished_images where sha256 = $1 limit 1`,
    [hash],
  );
  if (generated) throw badRequest('GENERATED_IMAGE', `${filename} is an image Photo Studio generated. Only real photos can be references.`);

  let derived;
  try {
    derived = await deriveCopies(bytes, mime);
  } catch {
    throw badRequest('UNREADABLE', `${filename} couldn't be read. It may be damaged; export it again and retry.`);
  }
  const ext = extFor(mime);
  const originalKey = `originals/${hash}.${ext}`;
  const thumbKey = `thumbs/${hash}.webp`;
  const previewKey = `previews/${hash}.jpg`;
  const workingKey = derived.working ? `heic/${hash}.jpg` : null;
  const store = blobs();
  try {
    if (!(await store.exists('originals', originalKey)))
      await store.put('originals', originalKey, bytes, { contentType: mime, noOverwrite: true });
    await store.put('working', thumbKey, derived.thumb, { contentType: 'image/webp' });
    await store.put('working', previewKey, derived.preview, { contentType: 'image/jpeg' });
    if (workingKey && derived.working) await store.put('working', workingKey, derived.working, { contentType: 'image/jpeg' });
  } catch (e) {
    throw new AppError(503, 'STORAGE_FAILED', `Couldn't save ${filename} to storage. Check your connection and retry.`);
  }
  // Verify the stored original is byte-identical before recording it.
  const stored = await store.get('originals', originalKey);
  if (sha256(stored) !== hash) throw new AppError(500, 'STORAGE_VERIFY_FAILED', `Storage returned different bytes for ${filename}. Retry the upload.`);

  const low = Math.min(derived.width, derived.height) < MIN_RECOMMENDED_EDGE;
  const photo = await one(
    db(),
    `insert into studio.photos (sha256, original_filename, mime, bytes, width, height, source, original_key, working_key, thumb_key, preview_key, low_resolution)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     on conflict (sha256) do update set sha256 = excluded.sha256 returning *`,
    [hash, filename, mime, bytes.length, derived.width, derived.height, source, originalKey, workingKey, thumbKey, previewKey, low],
  ).catch((e) => {
    throw fromDbError(e) ?? e;
  });
  // Every photo you add is used: there's no separate checking step. You delete the ones you don't want.
  const used =
    photo.status === 'uploaded'
      ? await one(db(), `update studio.photos set status = 'approved', approved_at = now() where id = $1 returning *`, [photo.id])
      : photo;
  const warnings = low
    ? [`${filename} is ${derived.width}×${derived.height}. Photos with a short edge under ${MIN_RECOMMENDED_EDGE} px give engines less facial detail.`]
    : [];
  return { photo: used, duplicate: false, warnings };
}

export async function listPhotos() {
  const rows = await many(db(), `select * from studio.photos where deleted_at is null order by created_at desc`);
  return withUrls(rows);
}

export async function withUrls(rows: any[]) {
  const store = blobs();
  const keys = rows.flatMap((r) => [r.thumb_key, r.preview_key]);
  const urls = await store.signedUrls('working', keys, 3600);
  return rows.map((r) => ({ ...r, thumb_url: urls[r.thumb_key], preview_url: urls[r.preview_key] }));
}

export async function setStatus(id: string, status: 'approved' | 'rejected' | 'uploaded') {
  return tx(async (c) => {
    const p = await one(c, 'select * from studio.photos where id = $1 and deleted_at is null for update', [id]);
    if (status !== 'approved' && p.status === 'approved') {
      // No longer used: take it out of any shot's reference photos (images already made keep their record).
      // A shot left without a main photo gets new ones picked when it's next made.
      await c.query(
        `update studio.shots set
           primary_photo_id = case when primary_photo_id = $1 then null else primary_photo_id end,
           supporting_photo_ids = array_remove(supporting_photo_ids, $1),
           updated_at = now()
         where primary_photo_id = $1 or $1 = any(supporting_photo_ids)`,
        [id],
      );
    }
    // Approving a photo also makes it available for making images (active), while there's room.
    return one(
      c,
      `update studio.photos p set status = $2,
         active = case when $2 <> 'approved' then false
                       when p.active then true
                       else (select count(*) from studio.photos o where o.active and o.deleted_at is null and o.person_id = p.person_id) < $3 end,
         approved_at = case when $2 = 'approved' then now() else null end
       where id = $1 returning *`,
      [id, status, MAX_ACTIVE_PHOTOS],
    );
  });
}

export async function setActive(id: string, active: boolean) {
  const p = await maybe(db(), 'select * from studio.photos where id = $1 and deleted_at is null', [id]);
  if (!p) throw notFound();
  if (active && p.status !== 'approved') throw badRequest('NOT_APPROVED', 'Approve this photo before making it active.');
  if (active && !p.active) {
    const { n } = await one(db(), `select count(*)::int as n from studio.photos where active and deleted_at is null and person_id = $1`, [p.person_id]);
    if (n >= MAX_ACTIVE_PHOTOS)
      throw conflict('ACTIVE_LIMIT', `${MAX_ACTIVE_PHOTOS} of ${MAX_ACTIVE_PHOTOS} photos are in use for making images. Turn one off to make room.`);
  }
  try {
    return await one(db(), 'update studio.photos set active = $2 where id = $1 returning *', [id, active]);
  } catch (e) {
    throw fromDbError(e) ?? e;
  }
}

export async function setTags(id: string, tags: string[]) {
  const known = new Set(PHOTO_TAGS.map((t) => t.id as string));
  const clean = [...new Set(tags)].filter((t) => known.has(t));
  return one(db(), 'update studio.photos set tags = $2 where id = $1 and deleted_at is null returning *', [id, clean]);
}

/** Suggest a primary photo for a portrait from manual tags: front + neutral first, most recent. */
export function suggestPrimary(photos: { id: string; tags: string[]; active: boolean; created_at: string }[]) {
  const score = (p: { tags: string[] }) =>
    (p.tags.includes('front') ? 4 : p.tags.includes('three-quarter') ? 2 : 0) +
    (p.tags.includes('neutral') ? 1 : 0) +
    (p.tags.includes('natural-smile') ? 1 : 0);
  const active = photos.filter((p) => p.active);
  return [...active].sort((a, b) => score(b) - score(a) || +new Date(b.created_at) - +new Date(a.created_at))[0]?.id ?? null;
}

export async function cleanupStaleUploads(maxAgeMs = 24 * 3600 * 1000) {
  try {
    for (const d of await readdir(tmpDir())) {
      const s = await stat(join(tmpDir(), d));
      if (Date.now() - s.mtimeMs > maxAgeMs) await rm(join(tmpDir(), d), { recursive: true, force: true });
    }
  } catch {
    /* nothing to clean */
  }
}
