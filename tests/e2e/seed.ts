// Seeds the e2e workspace through the real API (and SQL only for states the API can't produce on
// demand, such as a job caught mid-flight). Every image is a generated placeholder, never a real photo.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { portraitSvg } from '../../server/engines/stub-art';
import { E2E } from './env';

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const isBuf = Buffer.isBuffer(body);
  const res = await fetch(`${E2E.origin}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': isBuf ? 'application/octet-stream' : 'application/json' } : {}) },
    body: body === undefined ? undefined : isBuf ? new Uint8Array(body as Buffer) : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json as T;
}

export async function sql(text: string, params: unknown[] = []) {
  const c = new pg.Client({ connectionString: E2E.databaseUrl });
  await c.connect();
  try {
    return (await c.query(text, params)).rows;
  } finally {
    await c.end();
  }
}

export async function resetData() {
  await sql(`truncate studio.prompt_history, studio.notifications, studio.spend_ledger, studio.finished_images, studio.candidates, studio.jobs,
    studio.shots, studio.drafts, studio.galleries, studio.photos, studio.api_keys restart identity cascade`);
  await sql(`update studio.app_settings set monthly_cap_usd = null, default_engine = 'stub', ui_state = '{}', guidance_dismissed = false`);
  await sql(`delete from studio.likeness_instructions where version > 1`);
  await sql(`update studio.engine_configs set enabled = (engine_id like 'stub%' or engine_id = 'local')`);
  await sql(`update studio.engine_configs set pricing = jsonb_set(pricing, '{per_image_usd}', '0.01') where engine_id = 'stub'`);
  await sql(`delete from studio.person_models`);
  await sql(`delete from studio.people where id <> '00000000-0000-4000-8000-000000000001'`);
  await sql(`update studio.people set name = 'Me', profile = '{}', profile_auto = '{}', deleted_at = null`);
  await sql(`update studio.local_ai set status = 'not_installed', stage = null, error_message = null, log_tail = '', installed_version = null,
    describe_person_id = null, describe_status = null, describe_result = null, describe_error = null`);
  await rm(join(E2E.dataDir, 'local-ai'), { recursive: true, force: true });
}

/** Wait until `check` returns something truthy (polling the API). */
export async function until<T>(check: () => Promise<T>, timeoutMs = 30_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error('Timed out waiting.');
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** An illustrated head-and-shoulders placeholder of a made-up person, clearly labelled as such. */
export async function placeholder(i: number, w = 1600, h = 2000) {
  const seed = createHash('sha256').update(`placeholder-${i}`).digest();
  seed[0] = i % 7; // each photo in a different setting
  seed[4] = i % 6 === 5 ? 0 : 1; // every sixth one waist-up
  return sharp(Buffer.from(portraitSvg(w, h, seed, { label: `Placeholder ${i + 1}` }))).jpeg({ quality: 88 }).toBuffer();
}

export async function upload(bytes: Buffer, filename: string) {
  const s = await api('POST', '/api/uploads', { filename, size: bytes.length, source: 'upload' });
  for (let i = 0; i < s.chunks; i++) await api('PUT', `/api/uploads/${s.uploadId}/chunks/${i}`, bytes.subarray(i * s.chunkSize, (i + 1) * s.chunkSize));
  return (await api('POST', `/api/uploads/${s.uploadId}/complete`)).photo as { id: string };
}

const TAGS = [['front', 'recent', 'smiling'], ['three-quarter', 'recent'], ['profile'], ['front', 'neutral'], ['three-quarter', 'smiling'], ['full-body'], ['front'], ['three-quarter']];

/** Upload n placeholders; approve the first `approve`, activate the first `active`. */
export async function seedPhotos(n: number, opts: { approve?: number; active?: number; lowRes?: boolean; offset?: number } = {}) {
  const offset = opts.offset ?? 0;
  const approve = opts.approve ?? n;
  const active = opts.active ?? approve;
  const lowRes = opts.lowRes ?? false;
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const p = await upload(await placeholder(i + offset, lowRes && i === n - 1 ? 800 : 1600, lowRes && i === n - 1 ? 1000 : 2000), `IMG_${4100 + i + offset}.jpg`);
    ids.push(p.id);
    if (i < approve) await api('PATCH', `/api/photos/${p.id}`, { status: 'approved' });
    if (i < active) await api('PATCH', `/api/photos/${p.id}`, { active: true, tags: TAGS[i % TAGS.length] });
  }
  return ids;
}

export async function waitForJobs(timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const { jobs } = await api('GET', '/api/jobs');
    if (!jobs.some((j: any) => ['queued', 'sending', 'generating'].includes(j.status))) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Jobs did not finish');
}

let k = 0;
export const clientKey = () => `e2e-${Date.now()}-${k++}`;

/** A gallery from the default template, references set on every portrait shot. */
export async function seedGallery(name: string, photoIds: string[], template = 'default') {
  const tpl = await api('GET', `/api/gallery-template?template=${template}`);
  const { gallery } = await api('POST', '/api/galleries', { name, prompt: tpl.prompt, template });
  const g = await api('GET', `/api/galleries/${gallery.id}`);
  for (const s of g.shots) {
    if (s.kind === 'portrait') await api('PATCH', `/api/shots/${s.id}`, { primary_photo_id: photoIds[0], supporting_photo_ids: photoIds.slice(1, 4), engine_id: 'stub' });
    else await api('PATCH', `/api/shots/${s.id}`, { engine_id: 'stub' });
  }
  return { gallery, shots: (await api('GET', `/api/galleries/${gallery.id}`)).shots as any[] };
}

export async function generate(shotId: string, engineIds = ['stub'], comparison = false) {
  return api('POST', `/api/shots/${shotId}/generate`, { engineIds, clientKey: clientKey(), comparison });
}
