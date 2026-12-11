import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../server/db/pool';
import { progressFor } from '../server/generation/progress';
import { aboutTime } from '../shared/progress';
import { api, galleryWithShot, key, reset, setup } from './helpers';

beforeAll(setup);
beforeEach(reset);

const T0 = Date.parse('2026-12-11T12:00:00Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

async function job(shotId: string, status: string, started?: number, finished?: number, created = started ?? 0) {
  const r = await db().query(
    `insert into studio.jobs (shot_id, engine_id, model_id, client_key, request_hash, request_snapshot, status, started_at, finished_at, created_at)
     values ($1, 'stub', 'stub', $2, $2, '{}', $3, $4, $5, $6) returning id`,
    [shotId, key(), status, started == null ? null : at(started), finished == null ? null : at(finished), at(created)],
  );
  return r.rows[0].id as string;
}

describe('progress of images being made', () => {
  it('works out % done and time left from how long recent images took, and plays the queue forward', async () => {
    const { gallery, shot } = await galleryWithShot();
    const before = (await db().query(`select max_concurrency from studio.engine_configs where engine_id = 'stub'`)).rows[0]?.max_concurrency;
    await db().query(`update studio.engine_configs set max_concurrency = 1 where engine_id = 'stub'`);
    try {
      // History: a cold first image (100 s), then warm ones back to back (20 s each).
      await job(shot.id, 'done', 0, 100);
      await job(shot.id, 'done', 101, 121);
      await job(shot.id, 'done', 122, 142);
      await job(shot.id, 'done', 143, 163);
      // Now: one being made for 10 s, two waiting behind it.
      const more = async () => (await api('POST', `/api/galleries/${gallery.id}/shots`, { name: 'Another', prompt: 'p' })).json.shot.id as string;
      const making = await job(shot.id, 'generating', 170, undefined, 165);
      const second = await job(await more(), 'queued', undefined, undefined, 166);
      const third = await job(await more(), 'queued', undefined, undefined, 167);
      const p = await progressFor(['stub'], T0 + 180_000);
      expect(p[making]).toMatchObject({ state: 'making', percent: 50, etaSeconds: 10, slow: false });
      expect(p[second]).toMatchObject({ state: 'waiting', ahead: 1, etaSeconds: 30 });
      expect(p[third]).toMatchObject({ state: 'waiting', ahead: 2, etaSeconds: 50 });
      // Never 100% before it's done; says when it's slow.
      const late = await progressFor(['stub'], T0 + 400_000);
      expect(late[making]).toMatchObject({ percent: 95, slow: true });
    } finally {
      await db().query(`update studio.engine_configs set max_concurrency = $1 where engine_id = 'stub'`, [before ?? 2]);
    }
  });

  it('is sent with each image being made in a gallery', async () => {
    const { gallery, shot } = await galleryWithShot();
    await job(shot.id, 'queued', undefined, undefined, 0);
    const g = (await api('GET', `/api/galleries/${gallery.id}`)).json;
    expect(g.shots[0].jobs[0].progress).toMatchObject({ state: 'waiting', ahead: 0 });
    expect(g.shots[0].jobs[0].progress.etaSeconds).toBeGreaterThan(0);
  });

  it('says times roughly', () => {
    expect(aboutTime(12)).toBe('about 10 s');
    expect(aboutTime(170)).toBe('about 3 min');
    expect(aboutTime(4200)).toBe('about 1 h 10 min');
  });
});
