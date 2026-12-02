// Seeds the e2e workspace through the real API (and SQL only for states the API can't produce on
// demand, such as a job caught mid-flight). Every image is a generated placeholder, never a real photo.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import sharp from 'sharp';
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
  await sql(`truncate studio.notifications, studio.spend_ledger, studio.finished_images, studio.candidates, studio.jobs,
    studio.shots, studio.drafts, studio.galleries, studio.photos, studio.api_keys restart identity cascade`);
  await sql(`update studio.app_settings set monthly_cap_usd = null, default_engine = 'stub', ui_state = '{}', guidance_dismissed = false`);
  await sql(`delete from studio.likeness_instructions where version > 1`);
  await sql(`update studio.engine_configs set enabled = (engine_id like 'stub%' or engine_id = 'local')`);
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

const TONES = [
  ['#5b6470', '#c2a58c'], ['#4d5a52', '#b89a82'], ['#6a5f58', '#c7ab93'], ['#55606d', '#b39684'],
  ['#5e6658', '#c1a48b'], ['#615a66', '#bfa28e'], ['#4f5b63', '#c5a990'], ['#675d52', '#b79b85'],
];

/** A neutral head-and-shoulders placeholder, clearly labelled as such. */
export async function placeholder(i: number, w = 1600, h = 2000) {
  const [bg, skin] = TONES[i % TONES.length];
  const tilt = ((i % 5) - 2) * 3;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <rect width="100%" height="100%" fill="${bg}"/>
    <rect y="${h * 0.62}" width="100%" height="${h * 0.38}" fill="#3e4247" opacity="0.35"/>
    <g transform="rotate(${tilt} ${w / 2} ${h * 0.45})">
      <rect x="${w * 0.46}" y="${h * 0.5}" width="${w * 0.08}" height="${h * 0.12}" fill="${skin}"/>
      <ellipse cx="${w / 2}" cy="${h * 0.4}" rx="${w * 0.15}" ry="${h * 0.15}" fill="${skin}"/>
      <path d="M ${w * 0.35} ${h * 0.37} Q ${w / 2} ${h * 0.17} ${w * 0.65} ${h * 0.37} Q ${w * 0.6} ${h * 0.27} ${w / 2} ${h * 0.27} Q ${w * 0.4} ${h * 0.27} ${w * 0.35} ${h * 0.37}" fill="#3b3430"/>
    </g>
    <path d="M ${w * 0.18} ${h} Q ${w * 0.2} ${h * 0.62} ${w / 2} ${h * 0.6} Q ${w * 0.8} ${h * 0.62} ${w * 0.82} ${h} Z" fill="#2f3338"/>
    <text x="${w * 0.05}" y="${h * 0.06}" font-family="sans-serif" font-size="${w * 0.035}" fill="#ffffff" opacity="0.55">Placeholder ${i + 1}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toBuffer();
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
