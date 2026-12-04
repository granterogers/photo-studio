import sharp from 'sharp';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../server/db/pool';
import { api, approvedActivePhotos, drain, galleryWithShot, key, reset, setup, testPhoto } from './helpers';

let app: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  app = await setup();
});
beforeEach(reset);

const made = (seed: number) =>
  sharp({ create: { width: 1024, height: 1280, channels: 3, background: { r: seed, g: 120, b: 200 } } }).png().toBuffer();
const handBack = (jobId: string, bytes: Buffer, type = 'image/png') =>
  app.inject({ method: 'POST', url: `/api/jobs/${jobId}/image`, payload: bytes, headers: { 'content-type': type } });

async function waitingJob(engine = 'web-chatgpt') {
  const ids = await approvedActivePhotos(2);
  const { shot } = await galleryWithShot({ engine_id: engine, aspect: 'portrait' });
  const r = await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: [engine], clientKey: key() });
  expect(r.status).toBe(200);
  await drain();
  const job = (await db().query('select * from studio.jobs where shot_id = $1', [shot.id])).rows[0];
  return { ids, shot, job };
}

describe('making an image on a website with your own account', () => {
  it('lists the websites as free engines that need no key', async () => {
    const r = await api('GET', '/api/engines');
    const web = r.json.engines.filter((e: any) => e.provider === 'website');
    expect(web.map((e: any) => e.id)).toEqual(['web-chatgpt', 'web-gemini', 'web-aistudio', 'web-copilot', 'web-grok', 'web-meta', 'web-other']);
    expect(web.every((e: any) => e.keyConfigured)).toBe(true);
    const { shot } = await galleryWithShot({ engine_id: 'web-gemini' });
    await approvedActivePhotos(1);
    const plan = await api('POST', `/api/shots/${shot.id}/plan`, { engineIds: ['web-gemini'] });
    expect(plan.json.plans[0]).toMatchObject({ estimateUsd: 0, paid: false, errors: [] });
  });

  it('waits for you with the prompt and photos ready, then takes the image back as a free new version', async () => {
    const { ids, shot, job } = await waitingJob();
    expect(job.status).toBe('waiting');
    expect(job.paid).toBe(false);
    expect(job.handoff).toMatchObject({ site: 'chatgpt', url: 'https://chatgpt.com/', photoIds: expect.arrayContaining(ids) });
    expect(job.handoff.prompt).toMatch(/^Create a new photograph \(generate the image itself, don't describe it\), using the 2 photos I've attached/);
    expect(job.handoff.prompt).toContain('tall portrait image');
    // The shot shows it's waiting for you, and Generate all missing leaves it alone.
    const g = await api('GET', `/api/galleries/${shot.gallery_id}`);
    expect(g.json.shots[0].status).toBe('waiting');
    expect(g.json.shots[0].jobs[0].handoff.site).toBe('chatgpt');

    // The photos can be copied as PNG.
    const png = await app.inject({ url: `/api/photos/${ids[0]}/png` });
    expect(png.headers['content-type']).toBe('image/png');

    // Your own photo isn't the result.
    const own = (await db().query('select original_key from studio.photos where id = $1', [ids[0]])).rows[0];
    const { blobs } = await import('../server/storage');
    expect((await handBack(job.id, await blobs().get('originals', own.original_key), 'image/jpeg')).json().code).toBe('IS_A_PHOTO');
    expect((await handBack(job.id, await sharp({ create: { width: 120, height: 120, channels: 3, background: '#888' } }).png().toBuffer())).json().code).toBe('TOO_SMALL');

    const image = await made(10);
    const r = await handBack(job.id, image);
    expect(r.statusCode).toBe(200);
    const c = (await db().query('select * from studio.candidates where job_id = $1', [job.id])).rows[0];
    expect(c).toMatchObject({ version: 1, status: 'approved', cost_usd: 0, engine_id: 'web-chatgpt', mime: 'image/png' });
    expect(c.final_prompt).toBe(job.handoff.prompt);
    expect(Buffer.compare(await blobs().get('candidates', c.blob_key), image)).toBe(0); // exactly as made
    expect((await db().query(`select status from studio.jobs where id = $1`, [job.id])).rows[0].status).toBe('done');
    const spend = (await db().query(`select coalesce(sum(cost_usd), 0)::float as v from studio.spend_ledger`)).rows[0].v;
    expect(spend).toBe(0);
    // Only once.
    expect((await handBack(job.id, await made(20))).statusCode).toBe(409);
  });

  it('can be cancelled while it waits', async () => {
    const { job } = await waitingJob('web-other');
    expect(job.handoff).toMatchObject({ site: 'other', url: '' });
    const r = await api('POST', `/api/jobs/${job.id}/cancel`);
    expect(r.json.job.status).toBe('cancelled');
    expect((await handBack(job.id, await made(30))).statusCode).toBe(409);
  });

  it('only takes images', async () => {
    const { job } = await waitingJob();
    const r = await app.inject({ method: 'POST', url: `/api/jobs/${job.id}/image`, payload: Buffer.from('not an image at all'), headers: { 'content-type': 'application/octet-stream' } });
    expect(r.json().code).toBe('UNSUPPORTED_TYPE');
    void testPhoto;
  });
});
