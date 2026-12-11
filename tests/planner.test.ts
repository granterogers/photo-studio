import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../server/db/pool';
import { claimJob } from '../server/generation/runner';
import { fakeControl } from '../server/localai/fake';
import { drainLocal } from '../server/localai/worker';
import { choosePlanner, drainPlanning, planTick, plannerControl } from '../server/planning/planner';
import { PLAN_SCRIPT } from '../server/localai/toolkit';
import { PLANNER_SYSTEM, parsePlan } from '../shared/planner';
import { api, approvedActivePhotos, drain, key, reset, setup } from './helpers';

beforeAll(setup);
beforeEach(async () => {
  await reset();
  Object.assign(plannerControl, { mode: 'fake', onlineAnswer: null, failOnline: false, asked: [] });
});

const YOGA = '6 photographs of me, each one in a different yoga posture';
const fromPrompt = async (text: string, engineId = 'stub') => (await api('POST', '/api/galleries/from-prompt', { text, engineId })).json.gallery;
const shotsOf = async (id: string) => (await db().query('select * from studio.shots where gallery_id = $1 and deleted_at is null order by position, created_at', [id])).rows;
const galleryRow = async (id: string) => (await db().query('select * from studio.galleries where id = $1', [id])).rows[0];

describe("reading the planner's answer", () => {
  const photo = (i: number) => ({ name: `Pose ${i}`, description: `The person stands in pose ${i} on a beach, whole body from head to feet in the frame.` });
  it('takes the JSON even with a note after it or a code fence around it', () => {
    const json = JSON.stringify({ name: 'Yoga', photos: [photo(1), photo(2)] });
    expect(parsePlan(`${json}\n\nNote: The above response contains 2 photos.`, 2)?.photos.map((p) => p.name)).toEqual(['Pose 1', 'Pose 2']);
    expect(parsePlan('```json\n' + json + '\n```', 2)?.name).toBe('Yoga');
  });

  it('takes out sentences about the set, which the image AI would draw', () => {
    const p = parsePlan(JSON.stringify({ photos: [{ name: 'Tree', description: 'The person stands in tree pose on one foot. It is one of a series of six. Soft morning light.' }] }), 1);
    expect(p?.photos[0].description).toBe('The person stands in tree pose on one foot. Soft morning light.');
  });

  it("isn't a plan when it's not JSON, or has fewer than half the photos", () => {
    expect(parsePlan('Sure! Here are your photos: tree pose, warrior pose.', 2)).toBeNull();
    expect(parsePlan(JSON.stringify({ photos: [photo(1)] }), 6)).toBeNull();
    expect(parsePlan(JSON.stringify({ photos: [photo(1), photo(2), photo(3), photo(4)] }), 6)?.photos).toHaveLength(4);
  });

  it('on this PC: offline before anything is imported, text only, answer written to a file', () => {
    expect(PLAN_SCRIPT.indexOf('HF_HUB_OFFLINE')).toBeLessThan(PLAN_SCRIPT.indexOf('import torch'));
    expect(PLAN_SCRIPT).toContain('AutoModelForImageTextToText');
    expect(PLAN_SCRIPT).not.toMatch(/"type": "image"/);
    expect(PLAN_SCRIPT).toContain('job["out"]');
  });

  it('asks in positive words for one photo at a time', () => {
    expect(PLANNER_SYSTEM).toMatch(/one photograph at a time/);
    expect(PLANNER_SYSTEM).toMatch(/whole body from head to feet/);
  });
});

describe('planning each photo before it is made', () => {
  it('online engines: Gemini plans the photos; the images wait for it, then are made from the plan', async () => {
    await approvedActivePhotos(3);
    const g = await fromPrompt(YOGA);
    expect(g).toMatchObject({ plan_status: 'waiting', plan_engine: 'gemini' });
    const gen = await api('POST', `/api/galleries/${g.id}/generate-missing`, { clientKey: key(), confirm: true });
    expect(gen.json.jobs).toHaveLength(6);
    // Held while planning.
    expect(await claimJob()).toBeNull();
    await drainPlanning();
    expect(plannerControl.asked[0]).toMatchObject({ planner: 'gemini' });
    expect(plannerControl.asked[0].user).toContain('Number of photos: 6');
    expect(plannerControl.asked[0].user).toContain(YOGA);
    const shots = await shotsOf(g.id);
    expect(shots.map((s) => s.name)).toEqual([1, 2, 3, 4, 5, 6].map((i) => `Online pose ${i}`));
    expect(await galleryRow(g.id)).toMatchObject({ plan_status: null, planned_by: 'gemini', plan_error: null });
    // The waiting requests were rebuilt from the plan.
    await drain();
    const cands = (await db().query('select final_prompt from studio.candidates c join studio.shots s on s.id = c.shot_id where s.gallery_id = $1', [g.id])).rows;
    expect(cands).toHaveLength(6);
    for (const c of cands) expect(c.final_prompt).toMatch(/The person holds online pose \d in a sunny park/);
    const shown = (await api('GET', `/api/galleries/${g.id}`)).json.gallery;
    expect(shown).toMatchObject({ planned_by: 'gemini', plan_status: null });
  });

  it("when the planner can't, the photos keep their simple descriptions, are made anyway, and it's reported", async () => {
    plannerControl.failOnline = true;
    await approvedActivePhotos(3);
    const g = await fromPrompt(YOGA);
    expect((await api('POST', `/api/galleries/${g.id}/generate-missing`, { clientKey: key(), confirm: true })).json.jobs).toHaveLength(6);
    expect(await claimJob()).toBeNull();
    await drainPlanning();
    expect(await galleryRow(g.id)).toMatchObject({ plan_status: null, planned_by: 'rules' });
    expect((await galleryRow(g.id)).plan_error).toMatch(/overloaded/);
    expect((await shotsOf(g.id))[0].prompt).toMatch(/tree pose/);
    await drain();
    expect((await db().query(`select count(*)::int as n from studio.candidates`)).rows[0].n).toBe(6);
    expect((await db().query(`select kind from studio.error_reports`)).rows.map((r) => r.kind)).toContain('planning');
  });

  it('an answer that is not a plan falls back the same way', async () => {
    plannerControl.onlineAnswer = 'I cannot help with that.';
    const g = await fromPrompt(YOGA);
    await drainPlanning();
    expect(await galleryRow(g.id)).toMatchObject({ planned_by: 'rules' });
  });

  it('a numbered list is already one description per photo: not planned', async () => {
    const g = await fromPrompt('1. Me on a beach at sunset\n2. Me in a cafe reading');
    expect(g.plan_status).toBeNull();
    expect((await galleryRow(g.id)).plan_status).toBeNull();
  });

  it('remaking with the prompt saved again plans it again', async () => {
    const g = await fromPrompt(YOGA);
    await drainPlanning();
    expect((await shotsOf(g.id))[0].name).toBe('Online pose 1');
    expect((await api('POST', `/api/galleries/${g.id}/reprompt`, { text: YOGA })).status).toBe(200);
    expect(await galleryRow(g.id)).toMatchObject({ plan_status: 'waiting', plan_engine: 'gemini' });
    await drainPlanning();
    expect(plannerControl.asked).toHaveLength(2);
    expect((await shotsOf(g.id))[0].name).toBe('Online pose 1');
  });

  it('without a Gemini key and nothing on this PC, the simple rules plan them', async () => {
    plannerControl.mode = 'auto';
    expect(await choosePlanner('stub')).toBeNull();
    const g = await fromPrompt(YOGA);
    expect(await galleryRow(g.id)).toMatchObject({ plan_status: null, planned_by: 'rules' });
  });

  it('images made on this PC: the AI on this PC plans them, in turn with its other work', async () => {
    expect(await choosePlanner('local')).toBe('gemini'); // not set up yet: online instead
    expect((await api('POST', '/api/local-ai/install')).status).toBe(200);
    await drainLocal();
    expect(await choosePlanner('local')).toBe('local');
    const g = await fromPrompt(YOGA, 'local');
    expect(g).toMatchObject({ plan_status: 'waiting', plan_engine: 'local' });
    await drainPlanning(); // the online planner leaves it alone
    expect((await galleryRow(g.id)).plan_status).toBe('waiting');
    await drainLocal();
    expect(fakeControl.planned).toHaveLength(1);
    expect(fakeControl.planned[0].system).toBe(PLANNER_SYSTEM);
    expect(fakeControl.planned[0].maxTokens).toBeGreaterThan(1000);
    expect((await shotsOf(g.id)).map((s) => s.name)).toEqual([1, 2, 3, 4, 5, 6].map((i) => `Planned pose ${i}`));
    expect(await galleryRow(g.id)).toMatchObject({ plan_status: null, planned_by: 'local' });

    // Removed while a gallery waits for it: that gallery isn't stuck, it gets the simple descriptions.
    const g2 = await fromPrompt(YOGA, 'local');
    await db().query(`update studio.local_ai set status = 'failed' where id`);
    await planTick();
    expect(await galleryRow(g2.id)).toMatchObject({ plan_status: null, planned_by: 'rules' });
  });
});
