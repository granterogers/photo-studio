import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { blobs } from '../server/storage';
import { api, approvedActivePhotos, reset, setup, testPhoto, upload } from './helpers';

beforeAll(setup);
beforeEach(reset);

describe('core photographs', () => {
  it('stores originals byte-for-byte keyed by hash, with metadata', async () => {
    const bytes = await testPhoto(1);
    const r = await upload(bytes, 'IMG_0001.jpg', 'folder');
    expect(r.status).toBe(200);
    const p = r.json.photo;
    const hash = createHash('sha256').update(bytes).digest('hex');
    expect(p.sha256).toBe(hash);
    expect(p.original_key).toBe(`originals/${hash}.jpg`);
    expect(p.original_filename).toBe('IMG_0001.jpg');
    expect(p.source).toBe('folder');
    expect(p.width).toBe(1600);
    // Used straight away: there's no checking step.
    expect(p.status).toBe('approved');
    const stored = await blobs().get('originals', p.original_key);
    expect(stored.equals(bytes)).toBe(true);
  });

  it('detects duplicates by SHA-256', async () => {
    const bytes = await testPhoto(2);
    const a = await upload(bytes, 'a.jpg');
    const b = await upload(bytes, 'copy-of-a.jpg');
    expect(b.json.duplicate).toBe(true);
    expect(b.json.photo.id).toBe(a.json.photo.id);
  });

  it('warns about small photos but accepts them, and rejects non-images', async () => {
    const small = await upload(await testPhoto(3, { width: 800, height: 900 }), 'small.jpg');
    expect(small.status).toBe(200);
    expect(small.json.warnings[0]).toMatch(/under 1024 px/);
    const bad = await upload(Buffer.from('not an image at all, just text'), 'notes.jpg');
    expect(bad.status).toBe(400);
    expect(bad.json.code).toBe('UNSUPPORTED_TYPE');
  });

  it('acceptance 1: only approved real photos can be selected for likeness', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await upload(await testPhoto(10 + i), `p${i}.jpg`)).json.photo.id);
    // A photo you chose not to use (from before photos were used as soon as they're added).
    await api('PATCH', `/api/photos/${ids[1]}`, { status: 'rejected' });
    // Unapproved photos can't be activated…
    const act = await api('PATCH', `/api/photos/${ids[1]}`, { active: true });
    expect(act.status).toBe(400);
    expect(act.json.code).toBe('NOT_APPROVED');
    // …or used as a shot reference.
    const g = await api('POST', '/api/galleries', { name: 'G', prompt: '', template: 'empty' });
    const s = await api('POST', `/api/galleries/${g.json.gallery.id}/shots`, { name: 'S', engine_id: 'stub' });
    const bad = await api('PATCH', `/api/shots/${s.json.shot.id}`, { primary_photo_id: ids[1] });
    expect(bad.status).toBe(400);
    expect(bad.json.code).toBe('REFERENCE_NOT_REAL_PHOTO');
    const ok = await api('PATCH', `/api/shots/${s.json.shot.id}`, { primary_photo_id: ids[0] });
    expect(ok.status).toBe(200);
  });

  it('acceptance 2: 16 active max; a 17th explains the limit; deactivating frees a slot', async () => {
    const ids = await approvedActivePhotos(16);
    const extra = (await upload(await testPhoto(99), 'extra.jpg')).json.photo.id;
    await api('PATCH', `/api/photos/${extra}`, { status: 'approved' });
    const r = await api('PATCH', `/api/photos/${extra}`, { active: true });
    expect(r.status).toBe(409);
    expect(r.json.code).toBe('ACTIVE_LIMIT');
    expect(r.json.message).toMatch(/Turn one off to make room/);
    await api('PATCH', `/api/photos/${ids[0]}`, { active: false });
    const r2 = await api('PATCH', `/api/photos/${extra}`, { active: true });
    expect(r2.status).toBe(200);
    expect(r2.json.photo.active).toBe(true);
  }, 60_000);

  it('tags are manual and limited to the known list', async () => {
    const id = (await upload(await testPhoto(20))).json.photo.id;
    const r = await api('PATCH', `/api/photos/${id}`, { tags: ['front', 'neutral', 'made-up'] });
    expect(r.json.photo.tags).toEqual(['front', 'neutral']);
  });

  it('resumable upload reports received chunks', async () => {
    const s = await api('POST', '/api/uploads', { filename: 'big.png', size: 10_000_000 });
    expect(s.json.chunks).toBe(3);
    const st = await api('GET', `/api/uploads/${s.json.uploadId}`);
    expect(st.json.received).toEqual([]);
    const part = Buffer.alloc(s.json.chunkSize, 1);
    const r = await api('PUT', `/api/uploads/${s.json.uploadId}/chunks/1`, part);
    expect(r.json.received).toEqual([1]);
    const incomplete = await api('POST', `/api/uploads/${s.json.uploadId}/complete`);
    expect(incomplete.json.code).toBe('INCOMPLETE_UPLOAD');
  });

  it('rejects files over 50 MB before any bytes are sent', async () => {
    const s = await api('POST', '/api/uploads', { filename: 'huge.jpg', size: 60 * 1024 * 1024 });
    expect(s.json.code).toBe('FILE_TOO_LARGE');
  });
});
