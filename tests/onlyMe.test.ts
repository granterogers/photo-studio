import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../server/db/pool';
import { assemblePrompt } from '../server/generation/builder';
import { plannerControl } from '../server/planning/planner';
import { ALONE_AGAIN, ONE_OF_YOU, ONE_OF_YOU_ALONE, onlyMeByDefault } from '../shared/looks';
import { ALONE_REQUEST, parsePlan, plannerRequest } from '../shared/planner';
import { api, approvedActivePhotos, reset, setup } from './helpers';

beforeAll(setup);
beforeEach(async () => {
  await reset();
  Object.assign(plannerControl, { mode: 'off' });
});

const base = { kind: 'portrait' as const, mode: 'new_scene' as const, likeness: null, galleryPrompt: '', adapter: '', referenceCount: 0, triggerWord: 'zxq' };

describe('"Only me in the photos"', () => {
  it('ticked: you alone, said near the start and again near the end', () => {
    const p = assemblePrompt({ ...base, shotPrompt: 'The person stands in tree pose, palms together.', alone: true }).split('\n\n');
    expect(p[1]).toBe(ONE_OF_YOU_ALONE);
    expect(p[p.length - 1]).toBe(ALONE_AGAIN);
  });

  it('unticked: other people may be in it, as strangers', () => {
    const p = assemblePrompt({ ...base, shotPrompt: 'Me on a beach.', alone: false });
    expect(p).toContain(ONE_OF_YOU);
    expect(p).not.toContain(ALONE_AGAIN);
  });

  it('starts ticked unless your words bring other people in; "palms together" is not other people', () => {
    expect(onlyMeByDefault('6 photos of me, each one in a different yoga posture')).toBe(true);
    expect(onlyMeByDefault('Me with my friends at a cafe')).toBe(false);
    expect(onlyMeByDefault('Me leading a yoga class')).toBe(false);
    // The planner calls you "the person": that's you, not someone else.
    expect(assemblePrompt({ ...base, shotPrompt: 'The person sits on a rock.' })).toContain(ONE_OF_YOU_ALONE);
    expect(assemblePrompt({ ...base, shotPrompt: 'The person stands with palms together.' })).toContain(ONE_OF_YOU_ALONE);
  });

  it('the planner is told, and anything it adds about other people is taken out', () => {
    expect(plannerRequest('Yoga', 6, true)).toContain(ALONE_REQUEST);
    expect(plannerRequest('Yoga', 6, false)).not.toContain(ALONE_REQUEST);
    const answer = JSON.stringify({ photos: [{ name: 'Tree', description: 'The person stands in tree pose with palms together. A yoga class watches from behind. Soft light on a stone terrace.' }] });
    expect(parsePlan(answer, 1, true)?.photos[0].description).toBe('The person stands in tree pose with palms together. Soft light on a stone terrace.');
    expect(parsePlan(answer, 1, false)?.photos[0].description).toContain('A yoga class');
  });

  it('is kept with the gallery, from New gallery and Update gallery, and used for every photo', async () => {
    await approvedActivePhotos(2);
    const make = async (body: object) => {
      const r = await api('POST', '/api/galleries/from-prompt', { engineId: 'stub', ...body });
      expect(r.json).toHaveProperty('gallery');
      return r.json.gallery;
    };
    const g = await make({ text: '2 photos of me doing yoga' });
    expect(g.only_me).toBe(true);
    expect((await make({ text: 'Me with my friends at a cafe' })).only_me).toBe(false);
    expect((await make({ text: 'Me at a cafe', onlyMe: false })).only_me).toBe(false);
    const shot = (await db().query('select id from studio.shots where gallery_id = $1 order by position limit 1', [g.id])).rows[0];
    const plan = async () => (await api('POST', `/api/shots/${shot.id}/plan`, { engineIds: ['stub'] })).json.plans[0].finalPrompt as string;
    expect(await plan()).toContain(ALONE_AGAIN);
    expect((await api('POST', `/api/galleries/${g.id}/reprompt`, { text: '2 photos of me doing yoga', onlyMe: false })).status).toBe(200);
    expect((await db().query('select only_me from studio.galleries where id = $1', [g.id])).rows[0].only_me).toBe(false);
    expect(await plan()).toContain(ONE_OF_YOU);
  });
});
