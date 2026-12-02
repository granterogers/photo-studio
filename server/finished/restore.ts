// Restore a workspace export into a fresh deployment. See scripts/restore.ts and the README.
import { createHash } from 'node:crypto';
import yauzl from 'yauzl';
import { migrate } from '../db/migrate';
import { db, many, one, tx } from '../db/pool';
import { deriveCopies, sniff } from '../library/images';
import { blobs } from '../storage';
import type { Bucket } from '../storage/blobstore';
import { SELF_PERSON_ID } from '../../shared/people';
import { EXPORT_TABLES } from './export';

function openZip(path: string) {
  return new Promise<yauzl.ZipFile>((res, rej) => yauzl.open(path, { lazyEntries: true, autoClose: false }, (e, z) => (e ? rej(e) : res(z!))));
}
function readEntry(zip: yauzl.ZipFile, entry: yauzl.Entry) {
  return new Promise<Buffer>((res, rej) =>
    zip.openReadStream(entry, (e, s) => {
      if (e) return rej(e);
      const parts: Buffer[] = [];
      s!.on('data', (c: Buffer) => parts.push(c));
      s!.on('end', () => res(Buffer.concat(parts)));
      s!.on('error', rej);
    }),
  );
}
async function entries(zip: yauzl.ZipFile) {
  const list: yauzl.Entry[] = [];
  await new Promise<void>((res, rej) => {
    zip.on('entry', (e: yauzl.Entry) => {
      list.push(e);
      zip.readEntry();
    });
    zip.on('end', () => res());
    zip.on('error', rej);
    zip.readEntry();
  });
  return list;
}
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Restore a workspace export ZIP. Safe by construction: in-flight jobs come back cancelled. */
export async function restoreWorkspace(file: string, { force = false } = {}) {
  await migrate();
  const existing = await one(db(), 'select count(*)::int as n from studio.photos');
  if (existing.n > 0 && !force) throw new Error('This deployment already has photos. Restore into a fresh database, or pass --force to add to it.');

  const zip = await openZip(file).catch(() => {
    throw new Error("That file isn't a ZIP file, or it's incomplete. Use the ZIP from Settings → Storage & backup → Export workspace.");
  });
  const all = await entries(zip);
  const dbEntry = all.find((e) => e.fileName === 'db.json');
  if (!dbEntry) throw new Error('db.json is missing: this is not a Photo Studio export.');
  const dump = JSON.parse((await readEntry(zip, dbEntry)).toString('utf8'));
  if (dump.app !== 'photo-studio') throw new Error('This is not a Photo Studio export.');
  const tables = dump.tables as Record<string, any[]>;

  // Never restore work in flight: that could send a paid request.
  for (const j of tables.jobs ?? []) {
    if (['queued', 'sending', 'generating'].includes(j.status)) {
      j.status = 'cancelled';
      j.error_code = 'RESTORED';
      j.error_message = 'Cancelled when the workspace was restored.';
    }
  }

  // 1. Files first, each verified against its recorded hash.
  const store = blobs();
  await store.ensureBuckets();
  const put = async (bucket: Bucket, key: string, bytes: Buffer, mime: string) => {
    if (await store.exists(bucket, key)) return;
    await store.put(bucket, key, bytes, { contentType: mime, noOverwrite: true });
  };
  const byName = new Map(all.map((e) => [e.fileName, e]));
  let files = 0;
  for (const p of tables.photos ?? []) {
    if (p.purged_at) continue;
    const e = byName.get(`originals/${p.original_key}`);
    if (!e) throw new Error(`Missing original for ${p.original_filename} in the export.`);
    const bytes = await readEntry(zip, e);
    if (sha(bytes) !== p.sha256) throw new Error(`The original for ${p.original_filename} doesn't match its recorded hash.`);
    await put('originals', p.original_key, bytes, p.mime);
    const mime = await sniff(bytes);
    if (!mime) throw new Error(`Unrecognised image format for ${p.original_filename}.`);
    const d = await deriveCopies(bytes, mime);
    if (p.working_key && d.working) await put('working', p.working_key, d.working, 'image/jpeg');
    await put('working', p.thumb_key, d.thumb, 'image/webp');
    await put('working', p.preview_key, d.preview, 'image/jpeg');
    files++;
  }
  const candidates = new Map((tables.candidates ?? []).map((c) => [c.id, c]));
  for (const f of tables.finished_images ?? []) {
    if (f.purged_at) continue;
    const e = byName.get(`finished/${f.blob_key}`);
    if (!e) throw new Error(`Missing finished image ${f.filename} in the export.`);
    const bytes = await readEntry(zip, e);
    if (sha(bytes) !== f.sha256) throw new Error(`${f.filename} doesn't match its recorded hash.`);
    await put('finished', f.blob_key, bytes, f.mime);
    // The approved candidate is the same bytes; restore it so the loupe still shows it.
    const c = candidates.get(f.candidate_id);
    if (c && c.sha256 === f.sha256) await put('candidates', c.blob_key, bytes, c.mime);
    // Published images are re-published at this deployment's public address.
    if (f.published_at && f.public_key) {
      await put('public-website', f.public_key, bytes, f.mime);
      f.public_url = store.publicUrl('public-website', f.public_key);
    }
    files++;
  }
  for (const e of all.filter((x) => x.fileName.startsWith('candidates/'))) {
    const key = e.fileName.slice('candidates/'.length);
    await put('candidates', key, await readEntry(zip, e), key.endsWith('.png') ? 'image/png' : key.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
    files++;
  }
  zip.close();

  // 2. Rows, in foreign-key order, in one transaction. Seeded defaults are replaced by the export.
  await tx(async (q) => {
    await q.query('delete from studio.engine_configs');
    await q.query('delete from studio.likeness_instructions where not exists (select 1 from studio.candidates c where c.likeness_instruction_id = likeness_instructions.id)');
    for (const t of EXPORT_TABLES) {
      if (t === 'owner') continue; // not used since sign-in was removed
      const rows = tables[t] ?? [];
      if (!rows.length) continue;
      if (t === 'people') {
        // "Me" already exists in a fresh library: take the exported name, profile and trigger word.
        for (const r of rows) {
          await q.query(
            `insert into studio.people (id, name, trigger_word, profile, created_at, updated_at, deleted_at) values ($1,$2,$3,$4,$5,$6,$7)
             on conflict (id) do update set name = excluded.name, trigger_word = excluded.trigger_word, profile = excluded.profile`,
            [r.id, r.name, r.trigger_word, JSON.stringify(r.profile ?? {}), r.created_at, r.updated_at, r.deleted_at],
          );
        }
        continue;
      }
      if (t === 'app_settings') {
        const s = rows[0];
        await q.query(
          `update studio.app_settings set default_engine = $1, monthly_cap_usd = $2, ui_state = $3, guidance_dismissed = $4 where id`,
          [s.default_engine, s.monthly_cap_usd, JSON.stringify(s.ui_state ?? {}), !!s.guidance_dismissed],
        );
        continue;
      }
      // Exports from before people existed: everything belongs to "Me".
      const fixed =
        t === 'photos' || t === 'shots'
          ? rows.map((r) => ({ ...r, person_id: r.person_id ?? SELF_PERSON_ID, ...(t === 'shots' ? { framing: r.framing ?? 'auto' } : {}) }))
          : rows;
      for (let i = 0; i < fixed.length; i += 500) {
        await q.query(`insert into studio.${t} select * from json_populate_recordset(null::studio.${t}, $1::json) on conflict do nothing`, [
          JSON.stringify(fixed.slice(i, i + 500)),
        ]);
      }
    }
  });
  const counts = await many(
    db(),
    `select 'photos' as t, count(*)::int as n from studio.photos union all select 'galleries', count(*) from studio.galleries
     union all select 'finished images', count(*) from studio.finished_images`,
  );
  return { files, counts: Object.fromEntries(counts.map((c) => [c.t, c.n])) as Record<string, number> };
}

