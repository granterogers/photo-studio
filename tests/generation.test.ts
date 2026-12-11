import { createHash } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_LIKENESS_INSTRUCTION, REFERENCE_LABELS } from '../shared/constants';
import { ONE_OF_YOU_ALONE, REALISM, lookText } from '../shared/looks';
import { db } from '../server/db/pool';
import { stubCalls, stubControl } from '../server/engines/stub';
import { claimJob, processJob, recoverInterrupted } from '../server/generation/runner';
import { blobs } from '../server/storage';
import { api, approvedActivePhotos, drain, galleryWithShot, key, reset, setup, testPhoto, upload } from './helpers';

beforeAll(setup);
beforeEach(reset);

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function photoHash(id: string) {
  const p = (await db().query('select * from studio.photos where id = $1', [id])).rows[0];
  return sha(await blobs().get('originals', p.original_key));
}

describe('generation with the stub engine', () => {
  it('never asks for a primary photo: saying yes to photos is enough, and each shot picks its own', async () => {
    // A gallery made before any photos were approved: its shot has no reference photos yet.
    const { shot } = await galleryWithShot({ prompt: 'Head and shoulders, smiling at the camera.' });
    expect(shot.primary_photo_id).toBeNull();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await upload(await testPhoto(40 + i), `yes${i}.jpg`);
      const ok = await api('PATCH', `/api/photos/${r.json.photo.id}`, { status: 'approved' });
      // Approving switches the photo on for making images.
      expect(ok.json.photo.active).toBe(true);
      ids.push(r.json.photo.id);
    }
    const g = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    expect(g.status).toBe(200);
    await drain();
    expect(stubCalls).toHaveLength(1);
    expect(stubCalls[0].images.length).toBeGreaterThan(0);
    expect(ids).toContain(stubCalls[0].images[0].photoId);
    const s = (await db().query('select primary_photo_id from studio.shots where id = $1', [shot.id])).rows[0];
    expect(ids).toContain(s.primary_photo_id);

    // Approved photos that were never switched on (before this change) are still used.
    await db().query('update studio.photos set active = false');
    await db().query('update studio.shots set primary_photo_id = null, supporting_photo_ids = $2 where id = $1', [shot.id, []]);
    const plan = await api('POST', `/api/shots/${shot.id}/plan`, { engineIds: ['stub'] });
    expect(plan.json.plans[0].errors ?? []).toEqual([]);
    expect(plan.json.plans[0].references[0].role).toBe('primary');

    // Saying no to a photo later takes it out of the shot instead of refusing.
    const primary = (await db().query('select primary_photo_id from studio.shots where id = $1', [shot.id])).rows[0].primary_photo_id;
    const no = await api('PATCH', `/api/photos/${primary}`, { status: 'rejected' });
    expect(no.status).toBe(200);
    const after = (await db().query('select primary_photo_id, supporting_photo_ids from studio.shots where id = $1', [shot.id])).rows[0];
    expect(after.primary_photo_id).toBeNull();
    expect(after.supporting_photo_ids).not.toContain(primary);
  });

  it('acceptance 4: sends actual photo bytes, primary first and once, then supporting, with exact prompts', async () => {
    const [p1, p2, p3] = await approvedActivePhotos(3);
    const { shot } = await galleryWithShot({ prompt: 'Coaching at a laptop.' });
    // Primary is also listed as supporting: it must still be sent once.
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p2, supporting_photo_ids: [p2, p3, p1] });
    const plan = await api('POST', `/api/shots/${shot.id}/plan`, { engineIds: ['stub'] });
    expect(plan.json.plans[0].references.map((r: any) => [r.id, r.role])).toEqual([
      [p2, 'primary'],
      [p3, 'supporting'],
      [p1, 'supporting'],
    ]);
    const g = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    expect(g.status).toBe(200);
    await drain();
    expect(stubCalls).toHaveLength(1);
    const call = stubCalls[0];
    expect(call.images.map((i) => i.photoId)).toEqual([p2, p3, p1]);
    expect(call.images.map((i) => i.role)).toEqual(['primary', 'supporting', 'supporting']);
    expect(call.images[0].sha256).toBe(await photoHash(p2));
    expect(call.images[1].sha256).toBe(await photoHash(p3));
    expect(call.images[2].sha256).toBe(await photoHash(p1));
    // The shot's own look follows the shot prompt, then the real-photo cues; before your words, one photo with them in it once and nobody else.
    const look = (await db().query('select look from studio.shots where id = $1', [shot.id])).rows[0].look;
    expect(look).toMatchObject({ light: expect.any(String), camera: expect.any(String), colour: expect.any(String), expression: expect.any(String), clothes: expect.any(String) });
    const expected = [REFERENCE_LABELS, DEFAULT_LIKENESS_INSTRUCTION, ONE_OF_YOU_ALONE, 'Gallery prompt.', 'Coaching at a laptop.', lookText(look, { gallery: 'Gallery prompt.', shot: 'Coaching at a laptop.' }), REALISM].join('\n\n');
    expect(call.prompt).toBe(expected);
    // The candidate stores the exact final prompt and reference order.
    const c = (await db().query('select * from studio.candidates where shot_id = $1', [shot.id])).rows[0];
    expect(c.final_prompt).toBe(expected);
    expect(c.reference_photo_ids).toEqual([p2, p3, p1]);
    expect(c.primary_photo_id).toBe(p2);
    expect(c.likeness_instruction_version).toBe(1);
  });

  it('acceptance 5: a No person shot sends zero likeness photos', async () => {
    const [p1] = await approvedActivePhotos(1);
    const { shot } = await galleryWithShot({ kind: 'no_person', prompt: 'A yoga mat in daylight.' });
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1, supporting_photo_ids: [p1] });
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    await drain();
    expect(stubCalls[0].images).toHaveLength(0);
    expect(stubCalls[0].prompt).not.toContain(REFERENCE_LABELS);
    expect(stubCalls[0].prompt).not.toContain('beard shape');
  });

  it('acceptance 6: every image made is kept, byte-identical; Replace takes its place; Delete goes to the trash and can be undone', async () => {
    const [p1] = await approvedActivePhotos(1);
    const { shot } = await galleryWithShot();
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1 });
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    await drain();
    const first = (await db().query('select * from studio.candidates where shot_id = $1', [shot.id])).rows[0];
    // No review step: it's kept straight away, an exact copy in the finished library.
    expect(first.status).toBe('approved');
    let fin = await api('GET', '/api/finished');
    expect(fin.json.images).toHaveLength(1);
    expect((await blobs().get('finished', fin.json.images[0].blob_key)).equals(await blobs().get('candidates', first.blob_key))).toBe(true);
    expect(fin.json.images[0].filename).toMatch(/^gallery-[a-z0-9]+_shot-one_v1_stub_[0-9a-f]{8}\.png$/);

    // Replace: a new version, and the old one goes once it's ready.
    expect((await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key(), replaces: '00000000-0000-4000-8000-00000000abcd' })).status).toBe(400);
    await api('PATCH', `/api/shots/${shot.id}`, { prompt: 'Try again with a different light.' });
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key(), replaces: first.id });
    expect((await db().query('select deleted_at from studio.candidates where id = $1', [first.id])).rows[0].deleted_at).toBeNull(); // not until the new one is there
    await drain();
    const second = (await db().query('select * from studio.candidates where shot_id = $1 and version = 2', [shot.id])).rows[0];
    expect(second.status).toBe('approved');
    expect((await db().query('select deleted_at from studio.candidates where id = $1', [first.id])).rows[0].deleted_at).not.toBeNull();
    fin = await api('GET', '/api/finished');
    expect(fin.json.images.map((i: any) => i.candidate_id)).toEqual([second.id]);

    // Delete, then undo.
    expect((await api('DELETE', `/api/candidates/${second.id}`)).status).toBe(200);
    expect((await api('GET', '/api/finished')).json.images).toHaveLength(0);
    expect((await api('GET', '/api/trash')).json.items.some((i: any) => i.id === second.id)).toBe(true);
    expect((await api('POST', `/api/candidates/${second.id}/restore`)).status).toBe(200);
    expect((await api('GET', '/api/finished')).json.images.map((i: any) => i.candidate_id)).toEqual([second.id]);
  });

  it('acceptance 7: comparison across 3 stub engines; the lower-limit engine is flagged before sending, not trimmed', async () => {
    const ids = await approvedActivePhotos(6);
    const { shot } = await galleryWithShot();
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: ids[0], supporting_photo_ids: ids.slice(1) });
    const plan = await api('POST', `/api/shots/${shot.id}/plan`, { engineIds: ['stub', 'stub-b', 'stub-compact'] });
    const compact = plan.json.plans.find((p: any) => p.engineId === 'stub-compact');
    expect(compact.errors[0].message).toBe('Stub compact accepts up to 4 photos of a person. Remove 2, or choose another engine.');
    const blocked = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub', 'stub-b', 'stub-compact'], comparison: true, clientKey: key() });
    expect(blocked.status).toBe(400);
    expect(stubCalls).toHaveLength(0);
    expect((await db().query('select count(*)::int n from studio.jobs')).rows[0].n).toBe(0);

    await api('PATCH', `/api/shots/${shot.id}`, { supporting_photo_ids: ids.slice(1, 4) });
    const ok = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub', 'stub-b', 'stub-compact'], comparison: true, clientKey: key() });
    expect(ok.json.jobs).toHaveLength(3);
    await drain();
    expect(stubCalls.map((c) => c.engineId).sort()).toEqual(['stub', 'stub-b', 'stub-compact']);
    for (const c of stubCalls) expect(c.images.map((i) => i.photoId)).toEqual(ids.slice(0, 4));
    const cands = (await db().query('select * from studio.candidates where shot_id = $1', [shot.id])).rows;
    expect(new Set(cands.map((c) => c.comparison_group_id)).size).toBe(1);
    const detail = await api('GET', `/api/candidates/${cands[0].id}`);
    expect(detail.json.siblings.map((s: any) => s.engine_label).sort()).toEqual(['Stub compact', 'Stub engine', 'Stub engine B']);
    const n = await api('GET', '/api/notifications');
    expect(n.json.notifications[0].message).toMatch(/Engine comparison finished: 3 ready/);
  });

  it('acceptance 8: another version keeps all earlier versions and their original prompts', async () => {
    const [p1] = await approvedActivePhotos(1);
    const { shot } = await galleryWithShot({ prompt: 'First prompt.' });
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1 });
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    await drain();
    await api('PATCH', `/api/shots/${shot.id}`, { prompt: 'Second prompt.' });
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    await drain();
    // Same inputs again: a fresh click is allowed once the first job is done.
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    await drain();
    const h = await api('GET', `/api/shots/${shot.id}/history`);
    expect(h.json.candidates.map((c: any) => c.version)).toEqual([3, 2, 1]);
    expect(h.json.candidates[2].shot_prompt_snapshot).toBe('First prompt.');
    expect(h.json.candidates[1].shot_prompt_snapshot).toBe('Second prompt.');
    for (const c of h.json.candidates) expect(await blobs().exists('candidates', c.blob_key)).toBe(true);
  });

  it('acceptance 9: a worker killed mid-job never resends a possibly-paid request', async () => {
    const [p1] = await approvedActivePhotos(1);
    const { shot } = await galleryWithShot();
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1 });
    const g1 = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    // Simulate: the job had reached the engine when the worker died.
    await db().query(`update studio.jobs set status = 'generating' where id = $1`, [g1.json.jobs[0].id]);
    // A second queued job that was only being prepared ('sending') when the worker died.
    const { shot: s2 } = await galleryWithShot();
    await api('PATCH', `/api/shots/${s2.id}`, { primary_photo_id: p1 });
    const g2 = await api('POST', `/api/shots/${s2.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    await db().query(`update studio.jobs set status = 'sending' where id = $1`, [g2.json.jobs[0].id]);

    const r = await recoverInterrupted();
    expect(r.unknown).toEqual([g1.json.jobs[0].id]);
    expect(r.requeued).toEqual([g2.json.jobs[0].id]);
    await drain();
    expect(stubCalls.map((c) => c.idempotencyKey)).toEqual([g2.json.jobs[0].id]);
    const j1 = (await db().query('select status from studio.jobs where id = $1', [g1.json.jobs[0].id])).rows[0];
    expect(j1.status).toBe('unknown');
    // Generating again is blocked until the person explicitly accepts a possible double charge.
    const again = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    expect(again.status).toBe(409);
    expect(again.json.code).toBe('STATUS_UNKNOWN');
  });

  it('acceptance 10: double-click creates one job; a timeout needs explicit confirmation to resend', async () => {
    const [p1] = await approvedActivePhotos(1);
    const { shot } = await galleryWithShot();
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1 });
    const k = key();
    const [a, b] = await Promise.all([
      api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: k }),
      api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: k }),
    ]);
    // A second tab (different click key) with identical inputs also gets the in-flight job.
    const c = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    const ids = new Set([a, b, c].filter((r) => r.status === 200).flatMap((r) => r.json.jobs.map((j: any) => j.id)));
    expect(ids.size).toBe(1);
    expect((await db().query('select count(*)::int n from studio.jobs')).rows[0].n).toBe(1);

    stubControl.hang = true;
    await drain();
    stubControl.hang = false;
    const job = (await db().query('select * from studio.jobs')).rows[0];
    expect(job.status).toBe('unknown');
    expect(stubCalls).toHaveLength(1);
    // Nothing retries automatically.
    await drain();
    expect(stubCalls).toHaveLength(1);
    const noConfirm = await api('POST', `/api/jobs/${job.id}/resend`, { clientKey: key() });
    expect(noConfirm.status).toBe(400);
    const resend = await api('POST', `/api/jobs/${job.id}/resend`, { confirm: 'SEND_AGAIN', clientKey: key() });
    expect(resend.status).toBe(200);
    expect(resend.json.job.resend_of).toBe(job.id);
    await drain();
    expect(stubCalls).toHaveLength(2);
    // The possibly-charged first attempt is still counted.
    const ledger = (await db().query('select * from studio.spend_ledger order by created_at')).rows;
    expect(ledger.map((l) => l.is_estimate)).toEqual([true, false]);
  });

  it('failures keep completed work and offer a retry; spend cap blocks paid requests', async () => {
    const [p1] = await approvedActivePhotos(1);
    const { gallery, shot } = await galleryWithShot();
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1 });
    const s2 = await api('POST', `/api/galleries/${gallery.id}/shots`, { name: 'Two', engine_id: 'stub' });
    await api('PATCH', `/api/shots/${s2.json.shot.id}`, { primary_photo_id: p1 });
    const plan = await api('GET', `/api/galleries/${gallery.id}/missing`);
    expect(plan.json.shots).toHaveLength(2);
    expect(plan.json.totalUsd).toBeCloseTo(0.02);
    const noConfirm = await api('POST', `/api/galleries/${gallery.id}/generate-missing`, { clientKey: key() });
    expect(noConfirm.status).toBe(400);
    stubControl.failNext = { code: 'CONTENT_REFUSED', message: 'Stub declined this request under its content rules.' };
    const batch = await api('POST', `/api/galleries/${gallery.id}/generate-missing`, { clientKey: key(), confirm: true });
    expect(batch.json.jobs).toHaveLength(2);
    await drain();
    const detail = await api('GET', `/api/galleries/${gallery.id}`);
    const statuses = detail.json.shots.map((s: any) => s.status).sort();
    expect(statuses).toEqual(['approved', 'failed']);
    const failed = detail.json.shots.find((s: any) => s.status === 'failed');
    expect(failed.jobs[0].error_message).toMatch(/content rules/);
    const retry = await api('POST', `/api/jobs/${failed.jobs[0].id}/retry`, { clientKey: key() });
    expect(retry.status).toBe(200);
    await drain();

    await api('PATCH', '/api/settings', { monthly_cap_usd: 0.02 });
    const capped = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    expect(capped.status).toBe(402);
    expect(capped.json.code).toBe('SPEND_CAP_REACHED');
  });

  it('blocks a request whose reference photo was deleted (never sends without it)', async () => {
    const [p1, p2] = await approvedActivePhotos(2);
    const { shot } = await galleryWithShot();
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1, supporting_photo_ids: [p2] });
    // Gone without the shot being told (deleting through the app takes it out of the shot first).
    await db().query('update studio.photos set deleted_at = now() where id = $1', [p2]);
    const r = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    expect(r.status).toBe(400);
    expect(r.json.code).toBe('MISSING_SOURCE');
    expect(stubCalls).toHaveLength(0);
  });

  it('a photo you delete is taken out of the shots that used it; they pick others when next made', async () => {
    const [p1, p2, p3] = await approvedActivePhotos(3);
    const { shot } = await galleryWithShot({ prompt: 'Head and shoulders, smiling.' });
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1, supporting_photo_ids: [p2] });
    const d = await api('DELETE', `/api/items/photo/${p1}`);
    expect(d.status).toBe(200);
    const s = (await db().query('select * from studio.shots where id = $1', [shot.id])).rows[0];
    expect(s.primary_photo_id).toBeNull();
    expect(s.supporting_photo_ids).toEqual([p2]);
    const r = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    expect(r.status).toBe(200);
    await drain();
    const sent = (await db().query('select request_snapshot from studio.jobs')).rows[0].request_snapshot;
    expect(JSON.stringify(sent)).not.toContain(p1);
    expect(JSON.stringify(sent)).toMatch(new RegExp(`${p2}|${p3}`));
  });

  it('respects per-engine concurrency', async () => {
    const [p1] = await approvedActivePhotos(1);
    await db().query(`update studio.engine_configs set max_concurrency = 1 where engine_id = 'stub'`);
    const a = await galleryWithShot();
    const b = await galleryWithShot();
    for (const s of [a.shot, b.shot]) {
      await api('PATCH', `/api/shots/${s.id}`, { primary_photo_id: p1 });
      await api('POST', `/api/shots/${s.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    }
    const first = await claimJob();
    expect(first).not.toBeNull();
    expect(await claimJob()).toBeNull();
    await processJob(first);
    expect(await claimJob()).not.toBeNull();
  });
});
