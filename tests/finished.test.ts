import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import yauzl from 'yauzl';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../server/db/pool';
import { blobs } from '../server/storage';
import { api, approvedActivePhotos, drain, galleryWithShot, key, reset, setup } from './helpers';

beforeAll(setup);
beforeEach(reset);

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

function unzip(buf: Buffer): Promise<Record<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buf, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err);
      const out: Record<string, Buffer> = {};
      zip.readEntry();
      zip.on('entry', (e) => {
        zip.openReadStream(e, (er, s) => {
          if (er || !s) return reject(er);
          const parts: Buffer[] = [];
          s.on('data', (d) => parts.push(d));
          s.on('end', () => {
            out[e.fileName] = Buffer.concat(parts);
            zip.readEntry();
          });
        });
      });
      zip.on('end', () => resolve(out));
    });
  });
}

async function approvedImages(n: number) {
  const [p1] = await approvedActivePhotos(1);
  const { gallery, shot } = await galleryWithShot();
  await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1 });
  for (let i = 0; i < n; i++) {
    await api('PATCH', `/api/shots/${shot.id}`, { prompt: `Variation ${i}` });
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    await drain();
  }
  const cands = (await db().query('select * from studio.candidates order by version')).rows;
  for (const c of cands) await api('POST', `/api/candidates/${c.id}/approve`);
  return { gallery, shot, cands };
}

describe('finished library', () => {
  it('acceptance 13: Download everything is a ZIP byte-identical to the stored finished images', async () => {
    const { gallery } = await approvedImages(2);
    const t = await api('POST', '/api/downloads/ticket', { kind: 'all' });
    const { buildApp } = await import('../server/app');
    const app = await buildApp({ logger: false });
    const res = await app.inject({ url: t.json.url });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    const files = await unzip(res.rawPayload);
    const fin = (await db().query('select * from studio.finished_images')).rows;
    expect(Object.keys(files)).toHaveLength(2);
    for (const f of fin) {
      const stored = await blobs().get('finished', f.blob_key);
      expect(sha(files[`${gallery.slug}/${f.filename}`])).toBe(sha(stored));
      expect(sha(stored)).toBe(f.sha256);
    }
    // Gallery ZIP
    const tg = await api('POST', '/api/downloads/ticket', { kind: 'gallery', galleryId: gallery.id });
    const resG = await app.inject({ url: tg.json.url });
    expect(Object.keys(await unzip(resG.rawPayload)).sort()).toEqual(fin.map((f) => f.filename).sort());
    await app.close();
  });

  it('renaming a gallery never renames or duplicates finished files', async () => {
    const { gallery } = await approvedImages(1);
    const before = (await db().query('select filename, blob_key from studio.finished_images')).rows;
    await api('PATCH', `/api/galleries/${gallery.id}`, { name: 'A completely new name' });
    const after = (await db().query('select filename, blob_key from studio.finished_images')).rows;
    expect(after).toEqual(before);
  });

  it('copy link is time-limited; publish is explicit and reversible', async () => {
    await approvedImages(1);
    const f = (await db().query('select * from studio.finished_images')).rows[0];
    const link = await api('POST', `/api/finished/${f.id}/link`, { days: 30 });
    expect(new Date(link.json.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(7 * 24 * 3600 * 1000 + 5000);
    const pub = await api('POST', `/api/finished/${f.id}/publish`);
    expect(pub.json.image.public_url).toContain('/public/public-website/');
    expect(sha(await blobs().get('public-website', pub.json.image.public_key))).toBe(f.sha256);
    const del = await api('DELETE', `/api/items/finished/${f.id}`);
    expect(del.json.code).toBe('PUBLISHED');
    const un = await api('DELETE', `/api/finished/${f.id}/publish`);
    expect(un.json.image.public_url).toBeNull();
    expect(await blobs().exists('public-website', pub.json.image.public_key)).toBe(false);
  });

  it('delete goes to a 30-day trash and can be restored; removing a gallery keeps finished images', async () => {
    const { gallery } = await approvedImages(1);
    const f = (await db().query('select * from studio.finished_images')).rows[0];
    await api('DELETE', `/api/items/finished/${f.id}`);
    expect((await api('GET', '/api/finished')).json.images).toHaveLength(0);
    const trash = await api('GET', '/api/trash');
    expect(trash.json.items[0]).toMatchObject({ kind: 'finished', id: f.id });
    await api('POST', `/api/trash/finished/${f.id}/restore`);
    expect((await api('GET', '/api/finished')).json.images).toHaveLength(1);
    await api('DELETE', `/api/galleries/${gallery.id}`);
    // The gallery is gone from the list, but its finished file is still stored and listed in trash for the gallery only.
    expect((await api('GET', '/api/galleries')).json.galleries).toHaveLength(0);
    expect(await blobs().exists('finished', f.blob_key)).toBe(true);
    await api('POST', `/api/trash/gallery/${gallery.id}/restore`);
    expect((await api('GET', '/api/finished')).json.images).toHaveLength(1);
  });

  it('empty trash removes everything in it for good, galleries with their versions', async () => {
    const { gallery } = await approvedImages(1);
    const f = (await db().query('select * from studio.finished_images')).rows[0];
    await api('DELETE', `/api/galleries/${gallery.id}?deleteFinished=1`);
    expect((await api('GET', '/api/trash')).json.items.length).toBeGreaterThanOrEqual(2);
    const r = await api('DELETE', '/api/trash');
    expect(r.json.removed).toBeGreaterThanOrEqual(2);
    expect((await api('GET', '/api/trash')).json.items).toHaveLength(0);
    expect(await blobs().exists('finished', f.blob_key)).toBe(false);
    expect((await api('POST', `/api/trash/gallery/${gallery.id}/restore`)).status).toBe(404);
  });

  it('undo returns an approval to pending and removes it from the finished library', async () => {
    const { cands } = await approvedImages(1);
    await api('POST', `/api/candidates/${cands[0].id}/undo`);
    expect((await api('GET', '/api/finished')).json.images).toHaveLength(0);
    const again = await api('POST', `/api/candidates/${cands[0].id}/approve`);
    expect(again.status).toBe(200);
    expect((await api('GET', '/api/finished')).json.images).toHaveLength(1);
  });

  it('workspace export contains db.json, originals and finished images', async () => {
    await approvedImages(1);
    const t = await api('POST', '/api/downloads/ticket', { kind: 'export' });
    const { buildApp } = await import('../server/app');
    const app = await buildApp({ logger: false });
    const res = await app.inject({ url: t.json.url });
    const files = await unzip(res.rawPayload);
    const dbJson = JSON.parse(files['db.json'].toString());
    expect(dbJson.tables.photos).toHaveLength(1);
    expect(dbJson.tables.api_keys).toBeUndefined();
    expect(Object.keys(files).some((f) => f.startsWith('originals/originals/'))).toBe(true);
    expect(Object.keys(files).some((f) => f.startsWith('finished/finished/'))).toBe(true);
    await app.close();
  });

  it('restores an export into a fresh deployment, byte for byte, with in-flight jobs cancelled', async () => {
    await approvedImages(1);
    const before = (await api('GET', '/api/finished')).json.images[0];
    const original = await blobs().get('finished', before.blob_key);
    // a queued job must not come back as queued (that could send a paid request)
    const { shot } = await galleryWithShot();
    await db().query(`insert into studio.jobs (shot_id, engine_id, model_id, client_key, request_hash, request_snapshot, status, estimated_cost_usd)
      values ($1, 'stub', 'stub-1', 'restore-test-key', 'hash-restore', '{}', 'queued', 0.01)`, [shot.id]);
    const t = await api('POST', '/api/downloads/ticket', { kind: 'export' });
    const res = await (await import('../server/app')).buildApp({ logger: false }).then((a) => a.inject({ url: t.json.url }));
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = await mkdtemp(join(tmpdir(), 'ps-restore-'));
    await writeFile(join(dir, 'export.zip'), res.rawPayload);

    // fresh deployment: empty database rows and an empty blob store
    await reset();
    const { LocalBlobStore } = await import('../server/storage/local');
    const { setBlobStore } = await import('../server/storage');
    const prev = blobs();
    setBlobStore(new LocalBlobStore(join(dir, 'blobs'), 'http://localhost', 'x'.repeat(32)));
    try {
      const { restoreWorkspace } = await import('../server/finished/restore');
      const r = await restoreWorkspace(join(dir, 'export.zip'));
      expect(r.counts['finished images']).toBe(1);
      const after = (await api('GET', '/api/finished')).json.images[0];
      expect(after.filename).toBe(before.filename);
      expect(sha(await blobs().get('finished', after.blob_key))).toBe(sha(original));
      const photo = (await api('GET', '/api/photos')).json.photos[0];
      expect(await blobs().exists('working', photo.thumb_key)).toBe(true);
      const job = await db().query(`select status from studio.jobs where client_key = 'restore-test-key'`);
      expect(job.rows[0].status).toBe('cancelled');
    } finally {
      setBlobStore(prev);
    }
  });

  it('scorecard reports approval rates without selecting anything', async () => {
    await approvedImages(2);
    const s = await api('GET', '/api/scorecard');
    expect(s.json.engines[0]).toMatchObject({ engine_id: 'stub', approved: 2, approvalRate: 1 });
  });
});
