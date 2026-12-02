import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../server/db/pool';
import { blobs } from '../server/storage';
import { api, approvedActivePhotos, drain, galleryWithShot, key, reset, setup, upload } from './helpers';

beforeAll(setup);
beforeEach(reset);

const SECRET = 'sk-test-SECRETKEYabcdefghijklmnop1234';

describe('keys and secrets (acceptance 11)', () => {
  it('saves keys by manual entry and by file; never returns, logs or stores them in plaintext', async () => {
    const logs: string[] = [];
    const orig = process.stdout.write.bind(process.stdout);
    (process.stdout as any).write = (c: any, ...rest: any[]) => {
      logs.push(String(c));
      return orig(c, ...rest);
    };
    try {
      const manual = await api('POST', '/api/keys/openai', { key: SECRET });
      expect(manual.status).toBe(200);
      const viaEnv = await api('POST', '/api/keys/fal', { fileContent: `# keys\nOTHER=1\nFAL_KEY="${SECRET}-fal"\n` });
      expect(viaEnv.status).toBe(200);
      const viaJson = await api('POST', '/api/keys/gemini', { fileContent: JSON.stringify({ GEMINI_API_KEY: `${SECRET}-gem` }) });
      expect(viaJson.status).toBe(200);
      const viaText = await api('POST', '/api/keys/bfl', { fileContent: `${SECRET}-bfl\n` });
      expect(viaText.status).toBe(200);
      const bad = await api('POST', '/api/keys/openai', { fileContent: 'SOMETHING_ELSE=abc' });
      expect(bad.status).toBe(400);
      expect(bad.json.message).toMatch(/No OPENAI_API_KEY entry/);

      const status = await api('GET', '/api/keys');
      const text = JSON.stringify(status.json);
      expect(text).not.toContain(SECRET);
      const openai = status.json.keys.find((k: any) => k.provider === 'openai');
      expect(openai).toMatchObject({ configured: true, last4: '1234' });
      expect(status.json.keys.find((k: any) => k.provider === 'fal').last4).toBe('-fal');

      // Every API response that could plausibly include settings is free of the key.
      for (const url of ['/api/bootstrap', '/api/engines', '/api/settings']) {
        expect(JSON.stringify((await api('GET', url)).json)).not.toContain('SECRETKEY');
      }
      // Database: no plaintext anywhere in the row.
      const row = (await db().query(`select * from studio.api_keys where provider = 'openai'`)).rows[0];
      expect(Buffer.from(row.ciphertext).toString('utf8')).not.toContain('SECRETKEY');
      expect(JSON.stringify(row)).not.toContain('SECRETKEY');
      const dump = (await db().query(`select string_agg(t::text, '') as s from studio.api_keys t`)).rows[0].s;
      expect(dump).not.toContain('SECRETKEY');
    } finally {
      (process.stdout as any).write = orig;
    }
    expect(logs.join('')).not.toContain('SECRETKEY');
  });

  it('key file parser handles .env export lines and alternate names', async () => {
    const r = await api('POST', '/api/keys/gemini', { fileContent: `export GOOGLE_API_KEY=AIzaSyTESTTESTTESTTESTTEST12` });
    expect(r.json.keys.find((k: any) => k.provider === 'gemini').last4).toBe('ST12');
  });

  it('log scrubbing removes keys, bearer tokens and signed URL signatures', async () => {
    const { scrub } = await import('../server/lib/log');
    const s = scrub(`call with sk-abcdefghijklmnopqrstuv and https://x/blob/a.png?exp=1&sig=abcdef and eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl`);
    expect(s).not.toContain('sk-abcdefghijkl');
    expect(s).not.toContain('sig=abcdef');
    expect(s).not.toContain('eyJzdWIiOiIx');
  });
});

describe('access control: this computer only (acceptance 12)', () => {
  it('there is no sign-in: requests to localhost work, with no cookie or token', async () => {
    for (const host of ['localhost:8080', '127.0.0.1:8080', '[::1]:8080']) {
      expect((await api('GET', '/api/photos', undefined, { host })).status, host).toBe(200);
    }
    const { config } = await import('../server/config');
    expect(config().HOST).toBe('127.0.0.1');
  });

  it('refuses any other host name (a website pointing its own domain at this computer: DNS rebinding)', async () => {
    for (const host of ['evil.example:8080', 'photo-studio.example', '192.168.1.10:8080', 'localhost.evil.example']) {
      const r = await api('GET', '/api/photos', undefined, { host });
      expect(r.status, host).toBe(403);
      expect(r.json.code).toBe('NOT_LOCAL');
    }
    expect((await api('GET', '/api/health', undefined, { host: 'evil.example' })).status).toBe(403);
  });

  it('refuses changes sent by another site open in the same browser', async () => {
    const evil = await api('POST', '/api/galleries', { name: 'x' }, { host: 'localhost:8080', origin: 'https://evil.example' });
    expect(evil.status).toBe(403);
    expect(evil.json.code).toBe('BAD_ORIGIN');
    const otherPort = await api('POST', '/api/galleries', { name: 'x' }, { host: 'localhost:8080', origin: 'http://localhost:3000' });
    expect(otherPort.json.code).toBe('BAD_ORIGIN');
    const same = await api('POST', '/api/galleries', { name: 'Own page', template: 'default' }, { host: 'localhost:8080', origin: 'http://localhost:8080' });
    expect(same.status).toBe(200);
  });

  it('storage objects are only reachable through signed URLs that expire', async () => {
    const [p1] = await approvedActivePhotos(1);
    const p = (await db().query('select * from studio.photos where id = $1', [p1])).rows[0];
    const { buildApp } = await import('../server/app');
    const app = await buildApp({ logger: false });
    // Unsigned and tampered
    expect((await app.inject({ url: `/blob/originals/${p.original_key}` })).statusCode).toBe(403);
    const good = await blobs().signedUrl('originals', p.original_key, 60);
    const path = good.replace('http://localhost:8080', '');
    expect((await app.inject({ url: path })).statusCode).toBe(200);
    expect((await app.inject({ url: path.replace(/sig=[^&]+/, 'sig=AAAA') })).statusCode).toBe(403);
    const expired = (await blobs().signedUrl('originals', p.original_key, -1)).replace('http://localhost:8080', '');
    expect((await app.inject({ url: expired })).statusCode).toBe(403);
    // Download tickets for ZIPs expire too.
    expect((await app.inject({ url: '/dl/abc.def' })).statusCode).toBe(403);
    await app.close();
  });

  it('row-level security denies every table to a non-owner or aal1 Postgres session', async () => {
    const c = await db().connect();
    try {
      await c.query('begin');
      await c.query(`insert into studio.owner (id, email) values (true, 'owner@example.test') on conflict (id) do update set email = excluded.email`);
      await c.query(`grant usage on schema studio to authenticated; grant select on all tables in schema studio to authenticated`);
      await c.query(`insert into studio.galleries (name, slug) values ('x', 'x')`);
      await c.query('set local role authenticated');
      await c.query(`select set_config('request.jwt.claims', '{"email":"someone@else.test","aal":"aal2"}', true)`);
      expect((await c.query('select count(*)::int n from studio.galleries')).rows[0].n).toBe(0);
      await c.query(`select set_config('request.jwt.claims', '{"email":"owner@example.test","aal":"aal1"}', true)`);
      expect((await c.query('select count(*)::int n from studio.galleries')).rows[0].n).toBe(0);
      await c.query(`select set_config('request.jwt.claims', '{"email":"owner@example.test","aal":"aal2"}', true)`);
      expect((await c.query('select count(*)::int n from studio.galleries')).rows[0].n).toBe(1);
    } finally {
      await c.query('rollback');
      c.release();
    }
    const noRls = await db().query(
      `select relname from pg_class where relnamespace = 'studio'::regnamespace and relkind = 'r' and not relrowsecurity`,
    );
    expect(noRls.rows).toEqual([]);
  });
});

describe('generated images never become likeness references (acceptance 15)', () => {
  it('blocks every path: re-upload, shot reference, database insert', async () => {
    const [p1] = await approvedActivePhotos(1);
    const { shot } = await galleryWithShot();
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1 });
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    await drain();
    const cand = (await db().query('select * from studio.candidates')).rows[0];
    await api('POST', `/api/candidates/${cand.id}/approve`);
    const bytes = await blobs().get('candidates', cand.blob_key);

    // 1. Uploading a generated image as a "real photo" is refused.
    const re = await upload(bytes, 'looks-real.png');
    expect(re.status).toBe(400);
    expect(re.json.code).toBe('GENERATED_IMAGE');
    // 2. A candidate or finished id can't be a shot reference (FK + guard trigger).
    const fin = (await db().query('select * from studio.finished_images')).rows[0];
    for (const id of [cand.id, fin.id]) {
      const r = await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: id });
      expect(r.status).not.toBe(200);
      const r2 = await api('PATCH', `/api/shots/${shot.id}`, { supporting_photo_ids: [id] });
      expect(r2.status).not.toBe(200);
    }
    // 3. Even a direct database insert of a generated image into photos is refused.
    await expect(
      db().query(
        `insert into studio.photos (sha256, original_filename, mime, bytes, width, height, original_key, thumb_key, preview_key)
         values ($1, 'x.png', 'image/png', 1, 1, 1, 'originals/x.png', 't', 'p')`,
        [cand.sha256],
      ),
    ).rejects.toThrow(/GENERATED_IMAGE/);
    // A photo row can only point into the originals bucket.
    await expect(
      db().query(
        `insert into studio.photos (sha256, original_filename, mime, bytes, width, height, original_key, thumb_key, preview_key)
         values ($1, 'x.png', 'image/png', 1, 1, 1, $2, 't', 'p')`,
        ['a'.repeat(64), cand.blob_key],
      ),
    ).rejects.toThrow(/check constraint/);
    // 4. The only code that inserts into studio.photos is the upload ingest path.
    const files = await listTs(join(process.cwd(), 'server'));
    const writers: string[] = [];
    for (const f of files) if (/insert into studio\.photos/.test(await readFile(f, 'utf8'))) writers.push(f.replace(process.cwd() + '/', ''));
    expect(writers).toEqual(['server/library/service.ts']);
  });
});

async function listTs(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listTs(p)));
    else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}
