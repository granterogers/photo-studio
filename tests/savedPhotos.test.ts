import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../server/config';
import { db } from '../server/db/pool';
import { safeName, syncSavedPhotos } from '../server/library/savedPhotos';
import { api, drain, galleryWithShot, key, reset, setup, testPhoto, upload } from './helpers';

let root = '';

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'photo-studio-saved-'));
  process.env.SAVED_PHOTOS_DIR = root;
  loadConfig();
  await setup();
});
beforeEach(async () => {
  await reset();
  rmSync(root, { recursive: true, force: true });
});
afterAll(() => {
  delete process.env.SAVED_PHOTOS_DIR;
  loadConfig();
});

describe('Saved Photos next to Photo Studio.exe', () => {
  it('copies every uploaded photo and created image once, with readable names', async () => {
    const a = await testPhoto(1);
    const b = await testPhoto(2);
    const pa = (await upload(a, 'IMG_0001.jpg')).json.photo;
    await upload(b, 'IMG_0001.jpg'); // same name, another photo
    const { gallery, shot } = await galleryWithShot({ name: 'Office: portrait?' });
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: pa.id });
    await api('PATCH', `/api/photos/${pa.id}`, { status: 'approved' });
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    await drain();

    expect(await syncSavedPhotos()).toBe(3);
    const uploaded = join(root, 'Uploaded');
    expect(readdirSync(uploaded).sort()).toEqual(['IMG_0001 (2).jpg', 'IMG_0001.jpg']);
    // Exactly as uploaded.
    expect(Buffer.compare(readFileSync(join(uploaded, 'IMG_0001.jpg')), a)).toBe(0);
    const created = join(root, 'Created', safeName(gallery.name));
    expect(readdirSync(created)).toEqual(['Office portrait v1.png']);
    const cand = (await db().query('select blob_key, saved_copy from studio.candidates')).rows[0];
    expect(cand.saved_copy).toBe(join(created, 'Office portrait v1.png'));

    // Once each: nothing more to copy, and a copy deleted by hand isn't put back.
    rmSync(join(uploaded, 'IMG_0001.jpg'));
    expect(await syncSavedPhotos()).toBe(0);
    expect(existsSync(join(uploaded, 'IMG_0001.jpg'))).toBe(false);
  });

  it('never overwrites a file that is already there', async () => {
    const a = await testPhoto(3);
    mkdirSync(join(root, 'Uploaded'), { recursive: true });
    writeFileSync(join(root, 'Uploaded', 'me.jpg'), 'mine');
    await upload(a, 'me.jpg');
    await syncSavedPhotos();
    expect(readFileSync(join(root, 'Uploaded', 'me.jpg'), 'utf8')).toBe('mine');
    expect(Buffer.compare(readFileSync(join(root, 'Uploaded', 'me (2).jpg')), a)).toBe(0);
  });

  it('makes names Windows accepts', () => {
    expect(safeName('a/b\\c:d*e?"f<g>h|i')).toBe('a b c d e f g h i');
    expect(safeName('trailing. ')).toBe('trailing');
    expect(safeName('CON')).toBe('image');
    expect(safeName('   ', 'shot')).toBe('shot');
  });
});
