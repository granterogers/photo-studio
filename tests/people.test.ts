import { readFile } from 'node:fs/promises';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SELF_PERSON_ID, inferFraming } from '../shared/people';
import { GENDER_LINE } from '../shared/looks';
import { db } from '../server/db/pool';
import { fakeControl } from '../server/localai/fake';
import { drainLocal } from '../server/localai/worker';
import { chooseReferences } from '../server/library/references';
import { api, approvedActivePhotos, drain, galleryWithShot, key, reset, setup, testPhoto, upload } from './helpers';

beforeAll(setup);
beforeEach(reset);

const PROFILE = {
  gender: 'man',
  age: 'late 40s',
  height: 'about 183 cm (6 ft)',
  build: 'lean, athletic build',
  face: 'oval face, strong jaw',
  hair: 'short dark-brown hair, receding at the temples',
  facialHair: 'short salt-and-pepper beard',
  unknownField: 'dropped',
};

async function tag(id: string, tags: string[]) {
  const r = await api('PATCH', `/api/photos/${id}`, { tags });
  expect(r.status).toBe(200);
}

/** Approved photos of a person, tagged like a sensible upload: close-ups, waist-up and full-body. */
async function taggedPhotos(n: number, personId?: string, offset = 100) {
  const ids = await approvedActivePhotos(n, offset);
  const kinds = [['front', 'close-up'], ['three-quarter', 'close-up'], ['front', 'half-body'], ['front', 'full-body'], ['profile', 'close-up'], ['three-quarter', 'full-body']];
  for (const [i, id] of ids.entries()) {
    if (personId) expect((await api('PATCH', `/api/photos/${id}`, { person_id: personId })).status).toBe(200);
    if (personId) await api('PATCH', `/api/photos/${id}`, { active: true });
    await tag(id, kinds[i % kinds.length]);
  }
  return ids;
}

describe('people and their face-and-body profile', () => {
  it('"Me" always exists and owns every photo by default', async () => {
    const r = await api('GET', '/api/people');
    expect(r.json.people[0]).toMatchObject({ id: SELF_PERSON_ID, name: 'Me', is_self: true });
    expect(r.json.people[0].trigger_word).toMatch(/^[a-z][a-z0-9]{4,23}$/);
    const [p] = await approvedActivePhotos(1);
    expect((await db().query('select person_id from studio.photos where id = $1', [p])).rows[0].person_id).toBe(SELF_PERSON_ID);
    expect((await api('DELETE', `/api/people/${SELF_PERSON_ID}`)).status).toBe(400);
  });

  it('never writes a description of the person into prompts: the photos alone show who they are', async () => {
    // A profile saved by an earlier version stays in the database but isn't sent.
    expect((await api('PATCH', `/api/people/${SELF_PERSON_ID}`, { profile: PROFILE })).status).toBe(200);
    const [p1] = await approvedActivePhotos(1);
    const { shot } = await galleryWithShot();
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1 });
    const prompt: string = (await api('POST', `/api/shots/${shot.id}/plan`, { engineIds: ['stub'] })).json.plans[0].finalPrompt;
    expect(prompt).not.toContain('About this person');
    expect(prompt).not.toContain('late 40s');
    expect(prompt.indexOf('Image 1 is the primary reference')).toBeLessThan(prompt.indexOf('Gallery prompt.'));
    expect((await api('POST', `/api/people/${SELF_PERSON_ID}/auto-profile`)).status).toBe(404);
  });

  it('keeps each person to their own photos (shots, references, active limit)', async () => {
    const anna = (await api('POST', '/api/people', { name: 'Anna' })).json.person;
    expect(anna.trigger_word).toMatch(/^zx[a-z]{6}$/);
    const mine = await approvedActivePhotos(2);
    const hers = await taggedPhotos(2, anna.id);
    const { shot } = await galleryWithShot();
    // My shot can't use Anna's photo, even by a direct database update.
    expect((await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: hers[0] })).status).toBe(400);
    await expect(db().query('update studio.shots set supporting_photo_ids = $2 where id = $1', [shot.id, [hers[1]]])).rejects.toThrow(/REFERENCE_NOT_REAL_PHOTO/);
    // Switching the shot to Anna picks her photos automatically.
    const switched = await api('PATCH', `/api/shots/${shot.id}`, { person_id: anna.id });
    expect(switched.status).toBe(200);
    expect([switched.json.shot.primary_photo_id, ...switched.json.shot.supporting_photo_ids].sort()).toEqual([...hers].sort());
    expect(mine).not.toContain(switched.json.shot.primary_photo_id);
    // People with photos or shots can't be removed.
    expect((await api('DELETE', `/api/people/${anna.id}`)).json.code).toBe('IN_USE');
  });
});

describe('automatic reference photos (framing)', () => {
  it('works out framing from the prompt', () => {
    expect(inferFraming('Clear head-and-shoulders portrait, facing the camera')).toBe('close-up');
    expect(inferFraming('Candid walk along a coastal path, mid-stride')).toBe('full-body');
    expect(inferFraming('Listening during a call at a laptop on a wooden table')).toBe('half-body');
    expect(inferFraming('Candid walk along a coastal path', 'close-up')).toBe('close-up');
  });

  it('chooses face photos for close-ups and adds body photos for full-body shots', () => {
    const photos = [
      { id: 'front-close', tags: ['front', 'close-up', 'neutral'], created_at: '2026-01-01' },
      { id: 'tq-close', tags: ['three-quarter', 'close-up'], created_at: '2026-01-02' },
      { id: 'profile-close', tags: ['profile', 'close-up'], created_at: '2026-01-03' },
      { id: 'front-full', tags: ['front', 'full-body'], created_at: '2026-01-04' },
      { id: 'tq-half', tags: ['three-quarter', 'half-body'], created_at: '2026-01-05' },
      { id: 'blurry', tags: ['front', 'close-up'], created_at: '2026-01-06', low_resolution: true },
    ];
    const close = chooseReferences(photos, 'close-up', 3);
    expect(close.primary).toBe('front-close');
    expect(close.supporting).toHaveLength(2);
    expect(close.supporting).toEqual(expect.arrayContaining(['tq-close']));
    const full = chooseReferences(photos, 'full-body', 4);
    expect([full.primary, ...full.supporting]).toEqual(expect.arrayContaining(['front-full', 'tq-half']));
    expect(full.reasons[0]).toMatch(/^Main photo:/);
    expect(chooseReferences(photos, 'close-up', 1).supporting).toEqual([]);
    expect(chooseReferences([], 'close-up', 4).primary).toBeNull();
  });

  it('new shots start with suitable photos, within the engine limit, and "Pick again" re-picks', async () => {
    await taggedPhotos(6);
    const { gallery } = await galleryWithShot();
    const walk = await api('POST', `/api/galleries/${gallery.id}/shots`, { name: 'Walk', prompt: 'Candid coastal walk, mid-stride.', engine_id: 'stub' });
    const refs = [walk.json.shot.primary_photo_id, ...walk.json.shot.supporting_photo_ids];
    const tags = (await db().query('select id, tags from studio.photos where id = any($1)', [refs])).rows.flatMap((r) => r.tags);
    expect(tags).toContain('full-body');
    expect(refs.length).toBeLessThanOrEqual(6);
    // stub-compact accepts at most 4 photos of a person.
    await api('PATCH', `/api/shots/${walk.json.shot.id}`, { engine_id: 'stub-compact' });
    const again = await api('POST', `/api/shots/${walk.json.shot.id}/choose-photos`);
    expect(again.status).toBe(200);
    expect(1 + again.json.shot.supporting_photo_ids.length).toBeLessThanOrEqual(4);
    expect(again.json.framing).toBe('full-body');
    expect(again.json.reasons.join(' ')).toMatch(/Main photo/);
  });
});

describe('free image AI on this PC (simulated)', () => {
  async function install() {
    const r = await api('POST', '/api/local-ai/install');
    expect(r.status).toBe(200);
    await drainLocal();
    const s = await api('GET', '/api/local-ai');
    expect(s.json.status).toBe('ready');
    return s.json;
  }

  it('checks the graphics card before setting up', async () => {
    fakeControl.gpu = { name: 'NVIDIA RTX PRO 2000 Blackwell Laptop', memoryMb: 8188, driver: null };
    const r = await api('POST', '/api/local-ai/install');
    expect(r.status).toBe(409);
    expect(r.json.message).toMatch(/16 GB is recommended.*try anyway/);
    const status = await api('GET', '/api/local-ai');
    expect(status.json.gpuCheck).toMatchObject({ ok: false, canTry: true });
    // The user chose "Try anyway": allowed, in low-memory mode.
    const anyway = await api('POST', '/api/local-ai/install', { anyway: true });
    expect(anyway.status).toBe(200);
    expect(anyway.json.status).toBe('queued');
    await api('POST', '/api/local-ai/cancel');
    await drainLocal();
    // No NVIDIA card: no way to try.
    fakeControl.gpu = null;
    const none = await api('POST', '/api/local-ai/install', { anyway: true });
    expect(none.status).toBe(409);
    expect(none.json.message).toMatch(/No NVIDIA graphics card/);
    fakeControl.gpu = { name: 'NVIDIA RTX PRO 2000 Blackwell (simulated)', memoryMb: 16303, driver: '590.00' };
  });

  it('sets up, reports failures plainly, and can be retried', async () => {
    fakeControl.failInstall = true;
    await api('POST', '/api/local-ai/install');
    await drainLocal();
    const failed = await api('GET', '/api/local-ai');
    expect(failed.json).toMatchObject({ status: 'failed', available: true, simulated: true });
    expect(failed.json.error_message).toMatch(/Simulated install failure/);
    expect(failed.json.log_tail).toContain('[simulated]');
    fakeControl.failInstall = false;
    const ok = await install();
    expect(ok.gpuCheck.ok).toBe(true);
  });

  it('tags approved photos automatically on this PC, keeping tags you chose', async () => {
    const ids = await approvedActivePhotos(6, 300);
    // Before the free AI is set up, nothing tags them (and the advice says to tag them yourself).
    let plan = await api('GET', `/api/people/${SELF_PERSON_ID}/learn`);
    expect(plan.json.tagging).toMatchObject({ auto: false, waiting: 0 });
    expect(plan.json.tips.join(' ')).toMatch(/and tag them/);
    await tag(ids[0], ['half-body']); // yours
    await install(); // tags them straight after setup
    expect(fakeControl.tagged).toBe(6);
    const rows = (await db().query('select id, tags, auto_tagged_at from studio.photos where id = any($1) order by created_at', [ids])).rows;
    expect(rows.every((r) => r.auto_tagged_at)).toBe(true);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r.tags]));
    // The simulated model calls the first a close-up: your "waist up" stays, the rest is added.
    expect(byId[ids[0]]).toContain('half-body');
    expect(byId[ids[0]]).not.toContain('close-up');
    expect(Object.values(byId).flat()).toEqual(expect.arrayContaining(['close-up', 'half-body', 'full-body', 'front', 'three-quarter']));
    plan = await api('GET', `/api/people/${SELF_PERSON_ID}/learn`);
    expect(plan.json).toMatchObject({ tagging: { waiting: 0 } });
    expect(plan.json.closeUps + plan.json.body).toBe(6);

    // Done once: a second pass doesn't ask again. A newly approved photo is tagged next time.
    await drainLocal();
    expect(fakeControl.tagged).toBe(6);
    const [extra] = await approvedActivePhotos(1, 400);
    plan = await api('GET', `/api/people/${SELF_PERSON_ID}/learn`);
    expect(plan.json.tagging).toMatchObject({ auto: true, waiting: 1 });
    expect(plan.json.tips.join(' ')).not.toMatch(/head-and-shoulders|waist-up/); // counts aren't final yet
    // One graphics card: while an image is waiting to be made on this PC, tagging waits for it.
    const { shot } = await galleryWithShot();
    const waiting = await db().query(
      `insert into studio.jobs (shot_id, engine_id, model_id, client_key, request_hash, request_snapshot, paid) values ($1, 'local', 'local', $2, 'h', '{}', false) returning id`,
      [shot.id, key()],
    );
    await drainLocal();
    expect(fakeControl.tagged).toBe(6);
    await db().query(`update studio.jobs set status = 'cancelled' where id = $1`, [waiting.rows[0].id]);
    await drainLocal();
    expect(fakeControl.tagged).toBe(7);
    expect((await db().query('select tags from studio.photos where id = $1', [extra])).rows[0].tags.length).toBeGreaterThan(0);
  });

  it('a tagging failure is reported and not retried at once', async () => {
    await install();
    fakeControl.failTag = true;
    await approvedActivePhotos(2, 500);
    await drainLocal();
    const plan = await api('GET', `/api/people/${SELF_PERSON_ID}/learn`);
    expect(plan.json.tagging).toMatchObject({ waiting: 2, failed: 'Simulated tagging failure.' });
    fakeControl.failTag = false;
    await drainLocal();
    expect(fakeControl.tagged).toBe(0); // waits half an hour before trying again
    await db().query(`update studio.local_ai set tag_failed_at = now() - interval '31 minutes'`);
    await drainLocal();
    expect(fakeControl.tagged).toBe(2);
  });

  it('downloads what learning needs on its own first, and learns without the internet', async () => {
    const ids = await taggedPhotos(9);
    await install();
    // Set up before the download was a separate step: learning refuses until it is downloaded.
    const { localRuntime } = await import('../server/localai/runtime');
    const { dirs } = await import('../server/localai/toolkit');
    const { rm } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { config } = await import('../server/config');
    await rm(join(dirs(config().LOCAL_AI_DIR).root, 'learning-files.simulated'), { force: true });
    expect((await (await localRuntime())!.learningFiles()).ready).toBe(false);
    const refused = await api('POST', `/api/people/${SELF_PERSON_ID}/learn`);
    expect(refused.json).toMatchObject({ code: 'NEEDS_DOWNLOAD' });
    expect(refused.json.message).toMatch(/download first.*without the internet/);
    let s = await api('GET', '/api/local-ai');
    expect(s.json.learnFiles).toMatchObject({ ready: false, done: 0, status: null });

    // The download fails (no internet): it says why, and Download carries on.
    fakeControl.failDownload = 'The download keeps failing (fetch failed).';
    expect((await api('POST', '/api/local-ai/learning-files')).json.learnFiles.status).toBe('queued');
    await drainLocal();
    s = await api('GET', '/api/local-ai');
    expect(s.json.learnFiles).toMatchObject({ ready: false, status: 'failed', error: 'The download keeps failing (fetch failed).' });

    // Paused part-way, then carried on from where it got to.
    fakeControl.failDownload = null;
    fakeControl.downloadSteps = 300;
    fakeControl.stepDelayMs = 20;
    await api('POST', '/api/local-ai/learning-files');
    const { localTick } = await import('../server/localai/worker');
    await new Promise((r) => setTimeout(r, 1600)); // the worker looks every 1.5 s
    await localTick();
    await new Promise((r) => setTimeout(r, 200));
    expect((await api('POST', '/api/local-ai/learning-files/pause')).json.learnFiles.status).toBe('paused');
    await new Promise((r) => setTimeout(r, 1600));
    await localTick(); // notices the pause
    await drainLocal();
    s = await api('GET', '/api/local-ai');
    expect(s.json.learnFiles.status).toBe('paused');
    const part = s.json.learnFiles.done;
    expect(part).toBeGreaterThan(0);
    expect(part).toBeLessThan(s.json.learnFiles.total);
    fakeControl.stepDelayMs = 2;
    await api('POST', '/api/local-ai/learning-files');
    await drainLocal();
    s = await api('GET', '/api/local-ai');
    expect(s.json.learnFiles).toMatchObject({ ready: true, status: 'done' });
    expect(s.json.learnFiles.done).toBe(s.json.learnFiles.total);
    expect((await api('GET', '/api/notifications')).json.notifications.some((n: any) => /download for learning is done/.test(n.message))).toBe(true);

    // Now learning starts.
    expect((await api('POST', `/api/people/${SELF_PERSON_ID}/learn`, { steps: 500 })).status).toBe(200);
    await drainLocal();
    expect(fakeControl.trained).toHaveLength(1);
    expect(ids.length).toBe(9);
  });

  it('learns a face and body only from approved real photos, then makes free images with it', async () => {
    await api('PATCH', `/api/people/${SELF_PERSON_ID}`, { profile: PROFILE });
    const ids = await taggedPhotos(9);
    // Not set up yet.
    expect((await api('POST', `/api/people/${SELF_PERSON_ID}/learn`)).json.code).toBe('LOCAL_NOT_READY');
    await install();
    // An unapproved photo is never learned from.
    const extra = await upload(await testPhoto(999), 'unapproved.jpg');
    await api('PATCH', `/api/photos/${extra.json.photo.id}`, { status: 'rejected' });
    const plan = await api('GET', `/api/people/${SELF_PERSON_ID}/learn`);
    expect(plan.json).toMatchObject({ photos: 9, canStart: true });
    const started = await api('POST', `/api/people/${SELF_PERSON_ID}/learn`, { steps: 800 });
    expect(started.status).toBe(200);
    expect(started.json.model.photo_ids).not.toContain(extra.json.photo.id);
    expect(started.json.model).not.toHaveProperty('lora_file');
    // One at a time.
    expect((await api('POST', `/api/people/${SELF_PERSON_ID}/learn`)).json.code).toBe('ALREADY_LEARNING');
    await expect(
      db().query(`insert into studio.person_models (person_id, base_model, trigger_word, photo_ids, steps) values ($1,'x','zxabcdef',$2,100)`, [
        SELF_PERSON_ID,
        [extra.json.photo.id],
      ]),
    ).rejects.toThrow(/TRAINING_NOT_REAL_PHOTO/);

    await drainLocal();
    const model = (await db().query('select * from studio.person_models')).rows[0];
    expect(model).toMatchObject({ status: 'ready', in_use: true, progress_step: 800 });
    expect(fakeControl.trained[0]).toMatchObject({ photos: 9, steps: 800 });
    expect(await readFile(model.lora_file, 'utf8')).toContain(model.trigger_word);
    expect((await api('GET', '/api/notifications')).json.notifications.some((n: any) => /Your virtual model is ready/.test(n.message))).toBe(true);

    // Make an image with it: free, no photos sent, the person named by the trigger word plus the profile.
    const { shot } = await galleryWithShot({ engine_id: 'local', prompt: 'Walking on a coastal path.' });
    const planned = await api('POST', `/api/shots/${shot.id}/plan`, { engineIds: ['local'] });
    expect(planned.json.plans[0].errors).toEqual([]);
    expect(planned.json.plans[0].estimateUsd).toBe(0);
    expect(planned.json.plans[0].references).toEqual([]);
    const gen = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['local'], clientKey: key() });
    expect(gen.status).toBe(200);
    expect(gen.json.jobs[0].paid).toBe(false);
    await drain();
    const cand = (await db().query('select * from studio.candidates')).rows[0];
    expect(cand).toMatchObject({ engine_id: 'local', reference_photo_ids: [] });
    expect(Number(cand.cost_usd)).toBe(0);
    // The profile says a man (decision 105), so he's drawn as one.
    expect(cand.final_prompt.startsWith(`A real, unretouched photograph of ${model.trigger_word}, a man.\n\n${GENDER_LINE.man}`)).toBe(true);
    expect(cand.final_prompt).not.toContain('late 40s');
    expect(cand.final_prompt).toContain('Walking on a coastal path.');
    expect(fakeControl.generated[0]).toMatchObject({ loraFile: model.lora_file, width: 832, height: 1216 });
    expect(ids).toHaveLength(9);

    // A passing failure (the image AI stopped) is tried again by itself, twice; it's free.
    fakeControl.failGenerate = 2;
    const again = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['local'], clientKey: key() });
    await drain();
    await drain();
    await drain();
    const job = (await db().query('select * from studio.jobs where id = $1', [again.json.jobs[0].id])).rows[0];
    expect(job).toMatchObject({ status: 'done', auto_retries: 2, error_message: null });
    // After that it's shown as failed, with the reason in plain words, and reported.
    fakeControl.failGenerate = 3;
    const third = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['local'], clientKey: key() });
    await drain();
    await drain();
    await drain();
    const failed = (await db().query('select * from studio.jobs where id = $1', [third.json.jobs[0].id])).rows[0];
    expect(failed.status).toBe('failed');
    expect(failed.error_message).toMatch(/ran out of memory/);
    expect(failed.error_message).not.toMatch(/^fetch failed$/);
    const reports = (await db().query(`select * from studio.error_reports where kind = 'image'`)).rows;
    expect(reports.some((r) => /ran out of memory/.test(r.body))).toBe(true);
  });

  it('refuses the personal-model engine until a model is learned, and never marks it "status unknown"', async () => {
    await install();
    const { shot } = await galleryWithShot({ engine_id: 'local' });
    const plan = await api('POST', `/api/shots/${shot.id}/plan`, { engineIds: ['local'] });
    expect(plan.json.plans[0].errors[0].code).toBe('NO_PERSONAL_MODEL');
    expect(plan.json.plans[0].errors[0].message).toMatch(/learned your face and body/);
    // A free job interrupted mid-generation is simply failed (nothing could have been charged).
    const { recoverInterrupted } = await import('../server/generation/runner');
    await db().query(`insert into studio.jobs (shot_id, engine_id, model_id, client_key, request_hash, request_snapshot, status, paid)
      values ($1, 'local', 'z-image-turbo', $2, 'h1', '{}', 'generating', false)`, [shot.id, key()]);
    await recoverInterrupted();
    expect((await db().query(`select status from studio.jobs where engine_id = 'local'`)).rows[0].status).toBe('failed');
  });

  it('stops, continues and removes personal models', async () => {
    await install();
    await taggedPhotos(8);
    const m = (await api('POST', `/api/people/${SELF_PERSON_ID}/learn`)).json.model;
    expect((await api('POST', `/api/models/${m.id}/cancel`)).json.model.status).toBe('cancelled');
    await drainLocal();
    expect(fakeControl.trained).toHaveLength(0);
    // Photo Studio closed mid-way: at the next start it carries on by itself, nothing to press.
    const m2 = (await api('POST', `/api/people/${SELF_PERSON_ID}/learn`)).json.model;
    await db().query(`update studio.person_models set status = 'training' where id = $1`, [m2.id]);
    const { recoverLocal } = await import('../server/localai/worker');
    await recoverLocal();
    expect((await db().query('select status, stage from studio.person_models where id = $1', [m2.id])).rows[0]).toEqual({ status: 'queued', stage: 'Carrying on from where it left off' });
    await drainLocal();
    expect((await db().query('select status from studio.person_models where id = $1', [m2.id])).rows[0].status).toBe('ready');
    // A failure is tried again by itself (after a minute), three times, before it stops and waits for you.
    fakeControl.failTrain = true;
    const m3 = (await api('POST', `/api/people/${SELF_PERSON_ID}/learn`)).json.model;
    await drainLocal();
    let row = (await db().query('select * from studio.person_models where id = $1', [m3.id])).rows[0];
    expect(row).toMatchObject({ status: 'queued', attempts: 1 });
    expect(row.stage).toMatch(/trying again in a minute \(try 1 of 3\)/);
    await drainLocal();
    expect((await db().query('select attempts from studio.person_models where id = $1', [m3.id])).rows[0].attempts).toBe(1); // waits its minute
    for (let i = 0; i < 3; i++) {
      await db().query(`update studio.person_models set updated_at = now() - interval '2 minutes' where id = $1`, [m3.id]);
      await drainLocal();
    }
    const failed = (await db().query('select * from studio.person_models where id = $1', [m3.id])).rows[0];
    expect(failed.status).toBe('failed');
    expect(failed.attempts).toBe(3);
    expect(failed.error_message).toMatch(/Simulated training failure/);
    expect((await db().query(`select kind from studio.error_reports`)).rows.map((r) => r.kind)).toContain('learning');
    // Learning afresh clears the failed and stopped attempts from the list; finished models stay.
    fakeControl.failTrain = false;
    const m4 = (await api('POST', `/api/people/${SELF_PERSON_ID}/learn`)).json.model;
    const left = (await db().query('select id from studio.person_models order by created_at')).rows.map((r) => r.id);
    expect(left).toEqual([m2.id, m4.id]);
    await drainLocal();
    expect((await api('DELETE', `/api/models/${m2.id}`)).status).toBe(200);
  });
});

describe('home overview', () => {
  it('lists each gallery with its cover and how far it is', async () => {
    const photos = await approvedActivePhotos(2);
    const { gallery, shot } = await galleryWithShot();
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: photos[0] });
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    await drain();
    const o = (await api('GET', '/api/overview')).json;
    expect(Object.keys(o)).toEqual(['galleries']);
    expect(o.galleries).toHaveLength(1);
    expect(o.galleries[0]).toMatchObject({ id: gallery.id, shot_count: 1, made_count: 1, being_made: 0 });
    expect(o.galleries[0].covers).toHaveLength(1);
  });

  it('shows on the cover only the photos still in the gallery', async () => {
    const photos = await approvedActivePhotos(2);
    const { gallery, shot } = await galleryWithShot();
    const shot2 = (await api('POST', `/api/galleries/${gallery.id}/shots`, { name: 'Two', prompt: 'p', engine_id: 'stub' })).json.shot;
    const shot3 = (await api('POST', `/api/galleries/${gallery.id}/shots`, { name: 'Three', prompt: 'p', engine_id: 'stub' })).json.shot;
    for (const s of [shot, shot2, shot3]) {
      await api('PATCH', `/api/shots/${s.id}`, { primary_photo_id: photos[0] });
      await api('POST', `/api/shots/${s.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    }
    await drain();
    const cover = async () => (await api('GET', '/api/overview')).json.galleries[0].covers.map((c: any) => c.id);
    const current = async (id: string) => (await api('GET', `/api/galleries/${gallery.id}`)).json.shots.find((s: any) => s.id === id).candidates[0].id;
    const [a, b, c] = [await current(shot.id), await current(shot2.id), await current(shot3.id)];
    expect(await cover()).toEqual([a, b, c]);
    // A photo taken out of the gallery (its shot removed) and a deleted image both leave the cover.
    await api('DELETE', `/api/shots/${shot2.id}`);
    await api('DELETE', `/api/candidates/${c}`);
    expect(await cover()).toEqual([a]);
    expect((await api('GET', '/api/overview')).json.galleries[0]).toMatchObject({ shot_count: 2, made_count: 1 });
  });

  it('removes the free AI from this PC, keeping the virtual model unless asked', async () => {
    await api('POST', '/api/local-ai/install');
    await drainLocal();
    expect((await api('GET', '/api/local-ai')).json.status).toBe('ready');
    expect((await api('GET', '/api/local-ai/disk')).json).toMatchObject({ bytes: expect.any(Number), modelsBytes: expect.any(Number) });
    await db().query(
      `insert into studio.person_models (person_id, base_model, trigger_word, photo_ids, steps, status)
       select id, 'm', trigger_word, $2::uuid[], 100, 'ready' from studio.people where id = $1`,
      [SELF_PERSON_ID, await approvedActivePhotos(1)],
    );
    expect((await api('POST', '/api/local-ai/remove', {})).json.status).toBe('removing');
    expect((await api('POST', '/api/local-ai/remove', {})).status).toBe(409);
    await drainLocal();
    expect((await api('GET', '/api/local-ai')).json.status).toBe('not_installed');
    expect((await db().query('select count(*)::int as n from studio.person_models')).rows[0].n).toBe(1);

    await api('POST', '/api/local-ai/install');
    await drainLocal();
    await api('POST', '/api/local-ai/remove', { models: true });
    await drainLocal();
    expect((await db().query('select count(*)::int as n from studio.person_models')).rows[0].n).toBe(0);
  });
});
