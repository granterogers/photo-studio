// The "Saved Photos" folder next to Photo Studio.exe: a plain copy of every photo uploaded and every image
// created, so they can be found, opened and backed up without Photo Studio. Photo Studio's own library
// (in Photo Studio Data) stays the original; these are copies, made once each, and nothing in this folder
// is ever overwritten, moved or deleted by Photo Studio.
//
//   Saved Photos\Uploaded\<the photo's own file name>
//   Saved Photos\Created\<gallery>\<shot> v<version>.<png|jpg|webp>
import { mkdir, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { config } from '../config';
import { db, many } from '../db/pool';
import { blobs } from '../storage';

export const UPLOADED = 'Uploaded';
export const CREATED = 'Created';

/** A file or folder name Windows accepts. */
export function safeName(name: string, fallback = 'image') {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 120);
  return !cleaned || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned) ? fallback : cleaned;
}

/** Writes `bytes` as `dir\name`, or `name (2)`, `name (3)`... when that's taken. Returns the path written. */
async function writeNew(dir: string, name: string, bytes: Buffer) {
  await mkdir(dir, { recursive: true });
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 1; n < 10_000; n++) {
    const file = join(dir, n === 1 ? name : `${stem} (${n})${ext}`);
    try {
      await writeFile(file, bytes, { flag: 'wx' });
      return file;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  throw new Error(`Too many files called ${name}`);
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif' };

let running: Promise<number> | null = null;
let again = false;

/** Copies whatever hasn't been copied yet. Safe to call often: calls while it runs fold into one more pass. */
export function syncSavedPhotos(): Promise<number> {
  if (!config().SAVED_PHOTOS_DIR) return Promise.resolve(0);
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    let total = 0;
    do {
      again = false;
      total += await pass();
    } while (again);
    return total;
  })().finally(() => {
    running = null;
  });
  return running;
}

async function pass() {
  const root = config().SAVED_PHOTOS_DIR;
  const store = blobs();
  let copied = 0;
  const photos = await many(
    db(),
    `select id, original_filename, original_key, mime from studio.photos where saved_copy is null and deleted_at is null order by created_at limit 200`,
  );
  for (const p of photos) {
    const bytes = await store.get('originals', p.original_key);
    let name = safeName(p.original_filename, 'photo');
    if (!extname(name)) name += `.${EXT[p.mime] ?? 'jpg'}`;
    const file = await writeNew(join(root, UPLOADED), name, bytes);
    await db().query('update studio.photos set saved_copy = $2 where id = $1', [p.id, file]);
    copied++;
  }
  const made = await many(
    db(),
    `select c.id, c.blob_key, c.mime, c.version, s.name as shot, g.name as gallery
       from studio.candidates c join studio.shots s on s.id = c.shot_id join studio.galleries g on g.id = c.gallery_id
      where c.saved_copy is null and c.deleted_at is null order by c.created_at limit 200`,
  );
  for (const c of made) {
    const bytes = await store.get('candidates', c.blob_key);
    const name = `${safeName(c.shot, 'shot')} v${c.version}.${EXT[c.mime] ?? 'png'}`;
    const file = await writeNew(join(root, CREATED, safeName(c.gallery, 'gallery')), name, bytes);
    await db().query('update studio.candidates set saved_copy = $2 where id = $1', [c.id, file]);
    copied++;
  }
  // A full batch: there may be more.
  if (photos.length === 200 || made.length === 200) again = true;
  return copied;
}

/** Keeps the folder up to date: now, then every few seconds (images are made by the worker). */
export function startSavedPhotos(log: { warn: (o: object, m: string) => void }) {
  if (!config().SAVED_PHOTOS_DIR) return;
  void mkdir(config().SAVED_PHOTOS_DIR, { recursive: true }).catch(() => {});
  const tick = () => syncSavedPhotos().catch((e) => log.warn({ err: (e as Error).message }, "couldn't copy to Saved Photos"));
  void tick();
  setInterval(tick, 5_000).unref();
}
