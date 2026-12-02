import { ZipArchive } from 'archiver';
import type { Writable } from 'node:stream';
import { APP_VERSION } from '../../shared/constants';
import { db, many } from '../db/pool';
import { blobs } from '../storage';

/** Tables in foreign-key order. API keys are excluded: re-enter them after a restore. */
export const EXPORT_TABLES = [
  'owner',
  'app_settings',
  'engine_configs',
  'likeness_instructions',
  'people',
  'photos',
  'galleries',
  'drafts',
  'shots',
  'jobs',
  'candidates',
  'finished_images',
  'spend_ledger',
  'notifications',
] as const;

/**
 * Export workspace: db.json + originals/ + finished/ (+ candidates/ when asked). Streamed, never
 * buffered whole in memory; files are stored without recompression, byte-identical.
 */
export async function streamExport(out: Writable, opts: { includeCandidates?: boolean } = {}) {
  const zip = new ZipArchive({ store: true });
  zip.pipe(out);
  const data: Record<string, unknown[]> = {};
  for (const t of EXPORT_TABLES) data[t] = await many(db(), `select * from studio.${t}`);
  zip.append(
    JSON.stringify({ app: 'photo-studio', version: APP_VERSION, exportedAt: new Date().toISOString(), includesCandidates: !!opts.includeCandidates, tables: data }, null, 1),
    { name: 'db.json' },
  );
  const store = blobs();
  for (const p of await many(db(), 'select original_key from studio.photos where purged_at is null')) {
    zip.append(await store.stream('originals', p.original_key), { name: `originals/${p.original_key}` });
  }
  for (const f of await many(db(), 'select blob_key from studio.finished_images where purged_at is null')) {
    zip.append(await store.stream('finished', f.blob_key), { name: `finished/${f.blob_key}` });
  }
  if (opts.includeCandidates) {
    for (const c of await many(db(), 'select blob_key, raw_blob_key from studio.candidates where purged_at is null')) {
      zip.append(await store.stream('candidates', c.blob_key), { name: `candidates/${c.blob_key}` });
      if (c.raw_blob_key) zip.append(await store.stream('candidates', c.raw_blob_key), { name: `candidates/${c.raw_blob_key}` });
    }
  }
  await zip.finalize();
}
