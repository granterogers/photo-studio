import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../server/db/pool';
import { blobs } from '../server/storage';
import { api, approvedActivePhotos, drain, ensureAccount, galleryWithShot, key, OWNER_PASSWORD, reset, setup, token, upload } from './helpers';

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
      for (const url of ['/api/bootstrap', '/api/engines', '/api/settings', '/api/security']) {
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

describe('access control (acceptance 12)', () => {
  it('rejects no session, unknown or forged tokens, expired sessions and aal1 on every API route', async () => {
    const routes = [
      ['GET', '/api/photos'],
      ['GET', '/api/galleries'],
      ['GET', '/api/finished'],
      ['GET', '/api/keys'],
      ['GET', '/api/bootstrap'],
      ['POST', '/api/uploads'],
      ['POST', '/api/downloads/ticket'],
      ['GET', '/api/trash'],
    ];
    const tokens = {
      none: null,
      forged: 'x'.repeat(43),
      expired: await token({ expSec: -60 }),
      noMfa: await token({ aal: 'aal1' }),
    };
    for (const [m, u] of routes) {
      for (const [name, t] of Object.entries(tokens)) {
        const r = await api(m, u, m === 'POST' ? {} : undefined, t as any);
        expect([401, 403], `${name} ${m} ${u}`).toContain(r.status);
      }
    }
    expect((await api('GET', '/api/photos', undefined, tokens.noMfa)).json.code).toBe('MFA_REQUIRED');
    expect((await api('GET', '/api/photos')).status).toBe(200);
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

describe('built-in sign-in (password + authenticator app)', () => {
  const login = (email: string, password: string, headers: Record<string, string> = {}) =>
    app().inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email, password }, headers });
  const cookieOf = (res: any) => String(res.headers['set-cookie'] ?? '').split(';')[0];
  const app = () => (globalThis as any).__app;

  beforeAll(async () => {
    (globalThis as any).__app = await setup();
  });
  beforeEach(async () => {
    await db().query('delete from studio.auth_account');
    await db().query('delete from studio.auth_sessions');
    await ensureAccount();
  });

  it('password, then authenticator enrolment, then a full session; codes cannot be replayed', async () => {
    const { codeAt, currentStep } = await import('../server/auth/totp');
    expect((await app().inject({ url: '/api/auth/state' })).json()).toMatchObject({ stage: 'signed-out', setupNeeded: false });

    const r = await login('OWNER@example.test', OWNER_PASSWORD);
    expect(r.statusCode).toBe(200);
    expect(r.json().stage).toBe('mfa-enroll');
    const setCookie = String(r.headers['set-cookie']);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Strict/);
    const aal1 = cookieOf(r);
    // An aal1 session can't use the API.
    expect((await app().inject({ url: '/api/photos', headers: { cookie: aal1 } })).json().code).toBe('MFA_REQUIRED');

    const enr = await app().inject({ method: 'POST', url: '/api/auth/authenticator', payload: {}, headers: { cookie: aal1 } });
    expect(enr.json().qr).toMatch(/^data:image\/png;base64,/);
    const secret = enr.json().secret as string;
    expect((await app().inject({ method: 'POST', url: '/api/auth/verify', payload: { code: '000000' }, headers: { cookie: aal1 } })).statusCode).toBe(401);
    const code = codeAt(secret, currentStep());
    const ok = await app().inject({ method: 'POST', url: '/api/auth/verify', payload: { code }, headers: { cookie: aal1 } });
    expect(ok.statusCode).toBe(200);
    const full = cookieOf(ok);
    expect(full).not.toBe(aal1);
    expect((await app().inject({ url: '/api/photos', headers: { cookie: full } })).statusCode).toBe(200);
    // The aal1 session was replaced.
    expect((await app().inject({ url: '/api/auth/state', headers: { cookie: aal1 } })).json().stage).toBe('signed-out');

    // Next sign-in: verify, not enrol; the same code can't be used twice; enrolment can't be restarted.
    const r2 = await login('owner@example.test', OWNER_PASSWORD);
    expect(r2.json().stage).toBe('mfa-verify');
    const second = cookieOf(r2);
    expect((await app().inject({ method: 'POST', url: '/api/auth/authenticator', payload: {}, headers: { cookie: second } })).statusCode).toBe(409);
    expect((await app().inject({ method: 'POST', url: '/api/auth/verify', payload: { code }, headers: { cookie: second } })).statusCode).toBe(401);

    // Sign out ends just this session.
    await app().inject({ method: 'POST', url: '/api/auth/sign-out', payload: {}, headers: { cookie: full } });
    expect((await app().inject({ url: '/api/photos', headers: { cookie: full } })).statusCode).toBe(401);
  });

  it('wrong passwords and other emails are refused the same way, and five failures lock sign-in', async () => {
    const a = await login('someone@else.test', OWNER_PASSWORD);
    const b = await login('owner@example.test', 'wrong password!!');
    expect(a.statusCode).toBe(401);
    expect(b.statusCode).toBe(401);
    expect(a.json().message).toBe(b.json().message);
    for (let i = 0; i < 4; i++) await login('owner@example.test', 'wrong password!!');
    const locked = await login('owner@example.test', OWNER_PASSWORD);
    expect(locked.statusCode).toBe(429);
    expect(locked.json().code).toBe('LOCKED');
  });

  it('sign out everywhere ends every session; changing ALLOWED_EMAIL locks the old account out', async () => {
    const t1 = await token();
    const t2 = await token();
    expect((await api('POST', '/api/security/sign-out-everywhere', {}, t1)).status).toBe(200);
    expect((await api('GET', '/api/photos', undefined, t2)).status).toBe(401);
    const t3 = await token();
    const { config } = await import('../server/config');
    const prev = config().ALLOWED_EMAIL;
    (config() as any).ALLOWED_EMAIL = 'new@example.test';
    try {
      expect((await api('GET', '/api/photos', undefined, t3)).status).toBe(403);
    } finally {
      (config() as any).ALLOWED_EMAIL = prev;
    }
  });

  it('refuses state-changing requests from another origin', async () => {
    const t = await token();
    const r = await app().inject({ method: 'POST', url: '/api/galleries', payload: { name: 'x' }, headers: { authorization: `Bearer ${t}`, origin: 'https://evil.example', host: 'localhost:8080' } });
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('BAD_ORIGIN');
  });

  it('desktop app: the account is created and reset only with the app window’s set-up token', async () => {
    const { config } = await import('../server/config');
    const cfg = config() as any;
    const prev = { ALLOWED_EMAIL: cfg.ALLOWED_EMAIL, SETUP_TOKEN: cfg.SETUP_TOKEN };
    const setupToken = 'desktop-window-token-0123456789abcdef';
    const post = (url: string, payload: unknown) => app().inject({ method: 'POST', url, payload });
    try {
      // A server install (no set-up token) never offers set-up from a browser.
      cfg.SETUP_TOKEN = '';
      await db().query('delete from studio.auth_account');
      expect((await app().inject({ url: '/api/auth/state' })).json()).toMatchObject({ setupNeeded: true, setupInApp: false });
      expect((await post('/api/auth/setup', { setupToken: '', email: 'me@example.test', password: OWNER_PASSWORD })).statusCode).toBe(403);

      // Desktop app: no ALLOWED_EMAIL; the window carries the token.
      cfg.ALLOWED_EMAIL = '';
      cfg.SETUP_TOKEN = setupToken;
      expect((await app().inject({ url: '/api/auth/state' })).json()).toMatchObject({ setupNeeded: true, setupInApp: true });
      expect((await post('/api/auth/setup', { setupToken: 'guess', email: 'me@example.test', password: OWNER_PASSWORD })).json().code).toBe('SETUP_NOT_ALLOWED');
      expect((await post('/api/auth/setup', { setupToken, email: 'me@example.test', password: 'short' })).json().code).toBe('WEAK_PASSWORD');
      expect((await post('/api/auth/setup', { setupToken, email: 'not an email', password: OWNER_PASSWORD })).json().code).toBe('BAD_EMAIL');
      const made = await post('/api/auth/setup', { setupToken, email: 'Me@Example.test', password: OWNER_PASSWORD });
      expect(made.statusCode).toBe(200);
      expect(made.json().stage).toBe('mfa-enroll');
      expect(String(made.headers['set-cookie'])).toMatch(/HttpOnly/);
      // Only once.
      expect((await post('/api/auth/setup', { setupToken, email: 'other@example.test', password: OWNER_PASSWORD })).statusCode).toBe(409);
      // The address chosen in the window is the account; others are refused.
      expect((await login('me@example.test', OWNER_PASSWORD)).json().stage).toBe('mfa-enroll');
      expect((await login('owner@example.test', OWNER_PASSWORD)).statusCode).toBe(401);
      expect((await db().query('select email from studio.owner')).rows[0].email).toBe('me@example.test');

      // Reset sign-in (tray): needs the token; removes the account and every session, keeps everything else.
      const t = await token();
      await approvedActivePhotos(1);
      const photos = (await db().query('select count(*)::int as n from studio.photos')).rows[0].n;
      expect((await post('/api/auth/reset', { setupToken: 'guess' })).statusCode).toBe(403);
      expect((await api('GET', '/api/photos', undefined, t)).status).toBe(200);
      expect((await post('/api/auth/reset', { setupToken })).statusCode).toBe(200);
      expect((await api('GET', '/api/photos', undefined, t)).status).toBe(401);
      expect((await app().inject({ url: '/api/auth/state' })).json().setupNeeded).toBe(true);
      expect((await db().query('select count(*)::int as n from studio.photos')).rows[0].n).toBe(photos);
    } finally {
      Object.assign(cfg, prev);
    }
  });

  it('TOTP matches the RFC 6238 test vector', async () => {
    const { codeAt, base32Encode } = await import('../server/auth/totp');
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(codeAt(secret, Math.floor(59 / 30))).toBe('287082');
    expect(codeAt(secret, Math.floor(1111111109 / 30))).toBe('081804');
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
