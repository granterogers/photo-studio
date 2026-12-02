import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { buildApp } from '../server/app';
import { loadConfig } from '../server/config';
import { migrate } from '../server/db/migrate';
import { db } from '../server/db/pool';
import { stubCalls, stubControl } from '../server/engines/stub';
import { claimJob, processJob } from '../server/generation/runner';
import { blobs } from '../server/storage';

let app: FastifyInstance | null = null;

export async function setup() {
  loadConfig();
  await migrate();
  await blobs().ensureBuckets();
  app ??= await buildApp({ logger: false });
  return app;
}

export async function reset() {
  await db().query(`truncate studio.notifications, studio.spend_ledger, studio.finished_images, studio.candidates, studio.jobs,
    studio.shots, studio.drafts, studio.galleries, studio.photos, studio.api_keys restart identity cascade`);
  await db().query(`update studio.app_settings set monthly_cap_usd = null, default_engine = 'stub', ui_state = '{}'`);
  await db().query(`delete from studio.likeness_instructions where version > 1`);
  await db().query(`update studio.engine_configs set enabled = true, max_concurrency = 2 where engine_id like 'stub%'`);
  stubCalls.length = 0;
  Object.assign(stubControl, { delayMs: 0, failNext: null, hang: false });
}

/** A session token for the owner account (created on first use), at the given assurance level. */
export async function token(opts: { aal?: 'aal1' | 'aal2'; expSec?: number } = {}) {
  const { createHash, randomBytes } = await import('node:crypto');
  await ensureAccount();
  const t = randomBytes(32).toString('base64url');
  await db().query(
    `insert into studio.auth_sessions (token_hash, aal, expires_at) values ($1, $2, now() + make_interval(secs => $3))`,
    [createHash('sha256').update(t).digest('hex'), opts.aal ?? 'aal2', opts.expSec ?? 3600],
  );
  return t;
}

export const OWNER_PASSWORD = 'correct horse battery staple';
let accountReady = false;
export async function ensureAccount() {
  if (accountReady && (await db().query('select 1 from studio.auth_account')).rowCount) return;
  const { setPassword } = await import('../server/auth/account');
  await setPassword(OWNER_PASSWORD);
  accountReady = true;
}

export async function api(method: string, url: string, payload?: unknown, tok?: string | null) {
  const t = tok === null ? undefined : (tok ?? (await token()));
  const headers: Record<string, string> = t ? { authorization: `Bearer ${t}` } : {};
  if (Buffer.isBuffer(payload)) headers['content-type'] = 'application/octet-stream';
  const res = await app!.inject({ method: method as any, url, payload: payload as any, headers });
  let json: any = null;
  try {
    json = res.json();
  } catch {
    /* not json */
  }
  return { status: res.statusCode, json, res };
}

/** A unique, realistic-sized test photo (never a real person). */
export async function testPhoto(seed: number, opts: { width?: number; height?: number; format?: 'jpeg' | 'png' } = {}) {
  const w = opts.width ?? 1600;
  const h = opts.height ?? 2000;
  const img = sharp({ create: { width: w, height: h, channels: 3, background: { r: (seed * 37) % 255, g: (seed * 91) % 255, b: (seed * 53) % 255 } } })
    .composite([{ input: Buffer.from(`<svg width="${w}" height="${h}"><circle cx="${w / 2}" cy="${h / 2.5}" r="${w / 5}" fill="#${(seed * 99991).toString(16).padStart(6, '0').slice(0, 6)}"/></svg>`) }]);
  return opts.format === 'png' ? img.png().toBuffer() : img.jpeg({ quality: 92 }).toBuffer();
}

export async function upload(bytes: Buffer, filename = 'photo.jpg', source = 'upload') {
  const s = await api('POST', '/api/uploads', { filename, size: bytes.length, source });
  if (s.status !== 200) throw new Error(JSON.stringify(s.json));
  const { uploadId, chunkSize, chunks } = s.json;
  const t = await token();
  for (let i = 0; i < chunks; i++) {
    const part = bytes.subarray(i * chunkSize, (i + 1) * chunkSize);
    const r = await app!.inject({
      method: 'PUT',
      url: `/api/uploads/${uploadId}/chunks/${i}`,
      payload: part,
      headers: { authorization: `Bearer ${t}`, 'content-type': 'application/octet-stream' },
    });
    if (r.statusCode !== 200) throw new Error(r.body);
  }
  return api('POST', `/api/uploads/${uploadId}/complete`);
}

export async function approvedActivePhotos(n: number, offset = 0) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = await upload(await testPhoto(i + 1 + offset), `p${i + offset}.jpg`);
    const id = r.json.photo.id;
    await api('PATCH', `/api/photos/${id}`, { status: 'approved' });
    await api('PATCH', `/api/photos/${id}`, { active: true });
    ids.push(id);
  }
  return ids;
}

export async function galleryWithShot(shot: Record<string, unknown> = {}) {
  const g = await api('POST', '/api/galleries', { name: `Gallery ${randomUUID().slice(0, 6)}`, prompt: 'Gallery prompt.', template: 'empty' });
  const s = await api('POST', `/api/galleries/${g.json.gallery.id}/shots`, { name: 'Shot one', prompt: 'Shot prompt.', engine_id: 'stub', ...shot });
  return { gallery: g.json.gallery, shot: s.json.shot };
}

/** Run the worker until the queue is empty. */
export async function drain() {
  for (;;) {
    const job = await claimJob();
    if (!job) return;
    await processJob(job);
  }
}

export const key = () => randomUUID();
