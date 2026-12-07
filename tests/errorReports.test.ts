import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../server/db/pool';
import { stubControl } from '../server/engines/stub';
import { fingerprint, redact, reportError, reportPath, uploadPending } from '../server/reports/service';
import { api, approvedActivePhotos, drain, galleryWithShot, key, reset, setup } from './helpers';

// A pretend GitHub: records what Photo Studio sends and answers like the real API.
const TOKEN = `github_pat_${'A1b2C3d4E5'.repeat(4)}`;
interface Call { method: string; path: string; auth: string; body: any }
const gh = { calls: [] as Call[], hasBranch: false, putStatus: 201, repoStatus: 200, push: true };
let server: Server;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const path = (req.url ?? '').replace(/\?.*$/, '');
      gh.calls.push({ method: req.method!, path, auth: String(req.headers.authorization ?? ''), body: raw ? JSON.parse(raw) : null });
      const send = (status: number, json: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { message: 'Bad credentials' });
      if (path === '/repos/owner/repo') return gh.repoStatus === 200 ? send(200, { default_branch: 'main', permissions: { push: gh.push } }) : send(gh.repoStatus, { message: 'Not Found' });
      if (path === '/repos/owner/repo/git/ref/heads/error-reports') return gh.hasBranch ? send(200, { object: { sha: 'b'.repeat(40) } }) : send(404, { message: 'Not Found' });
      if (path === '/repos/owner/repo/git/ref/heads/main') return send(200, { object: { sha: 'a'.repeat(40) } });
      if (path === '/repos/owner/repo/git/refs' && req.method === 'POST') {
        gh.hasBranch = true;
        return send(201, {});
      }
      if (path.startsWith('/repos/owner/repo/contents/reports/') && req.method === 'PUT') return send(gh.putStatus, gh.putStatus === 201 ? { content: {} } : { message: 'nope' });
      send(404, { message: 'Not Found' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.PHOTO_STUDIO_GITHUB_API = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.PHOTO_STUDIO_REPORT_REPO = 'owner/repo';
  await setup();
});
afterAll(async () => {
  delete process.env.PHOTO_STUDIO_GITHUB_API;
  delete process.env.PHOTO_STUDIO_REPORT_REPO;
  await new Promise((r) => server.close(r));
});
beforeEach(async () => {
  await reset();
  Object.assign(gh, { calls: [], hasBranch: false, putStatus: 201, repoStatus: 200, push: true });
});

const reports = async () => (await db().query('select * from studio.error_reports order by created_at')).rows;

describe('error reports', () => {
  it('takes out keys and the Windows user name, and treats the same error with new numbers as the same', () => {
    const t = redact(`Failed at C:\\Users\\jane.doe\\AppData\\Local\\x.py with key sk-ant-api03-${'x'.repeat(40)} and ${TOKEN}`);
    expect(t).toContain('C:\\Users\\<you>\\AppData');
    expect(t).not.toContain('jane.doe');
    expect(t).not.toContain('sk-ant-api03');
    expect(t).not.toContain(TOKEN);
    expect(fingerprint('learning', 'Step 120 failed in C:\\Users\\a\\b.py')).toBe(fingerprint('learning', 'Step 930 failed in C:\\Users\\c\\d.py'));
    expect(fingerprint('learning', 'Out of memory')).not.toBe(fingerprint('setup', 'Out of memory'));
    expect(reportPath({ id: '12345678-aaaa', kind: 'learning', created_at: '2026-12-07T20:09:29.000Z' })).toBe('reports/2026-12-07/200929-learning-12345678.md');
  });

  it('records each failure once, with the log, and never more than 25 a day', async () => {
    await reportError({ kind: 'learning', message: 'RuntimeError: CUDA out of memory at step 12', log: 'line 1\nline 2', context: { model: 'm1', steps: 3000 } });
    await reportError({ kind: 'learning', message: 'RuntimeError: CUDA out of memory at step 40' });
    let rows = await reports();
    expect(rows).toHaveLength(1);
    expect(rows[0].body).toContain('## Last lines of the log');
    expect(rows[0].body).toContain('- **steps:** 3000');
    for (let i = 0; i < 40; i++) await reportError({ kind: 'server', message: `Different problem ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}` });
    rows = await reports();
    expect(rows).toHaveLength(25);
  });

  it('reports a failed image', async () => {
    const [p1] = await approvedActivePhotos(1);
    const { shot } = await galleryWithShot();
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1 });
    stubControl.failNext = { code: 'CONTENT_REFUSED', message: 'Stub declined this request under its content rules.' };
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    await drain();
    await new Promise((r) => setTimeout(r, 100));
    const rows = await reports();
    expect(rows.map((r) => r.kind)).toEqual(['image']);
    expect(rows[0].body).toContain('CONTENT_REFUSED');
  });

  it('keeps reports here until a token is saved, then uploads them to the error-reports branch', async () => {
    await reportError({ kind: 'setup', message: 'Setup failed: pip could not install torch' });
    expect(await uploadPending()).toBe(0);
    expect(gh.calls).toHaveLength(0);

    expect((await api('PUT', '/api/error-reports/token', { token: 'hello' })).status).toBe(400);
    const saved = await api('PUT', '/api/error-reports/token', { token: TOKEN });
    expect(saved.status).toBe(200);
    expect(saved.json.token.last4).toBe(TOKEN.slice(-4));
    expect(JSON.stringify(saved.json)).not.toContain(TOKEN.slice(0, 20));

    const test = await api('POST', '/api/error-reports/test');
    expect(test.json.ok).toBe(true);

    expect(await uploadPending()).toBe(1);
    const made = gh.calls.find((c) => c.path === '/repos/owner/repo/git/refs');
    expect(made?.body).toEqual({ ref: 'refs/heads/error-reports', sha: 'a'.repeat(40) });
    const put = gh.calls.find((c) => c.method === 'PUT')!;
    expect(put.path).toMatch(/^\/repos\/owner\/repo\/contents\/reports\/\d{4}-\d{2}-\d{2}\/\d{6}-setup-[0-9a-f]{8}\.md$/);
    expect(put.body.branch).toBe('error-reports');
    expect(Buffer.from(put.body.content, 'base64').toString()).toContain('pip could not install torch');

    const status = await api('GET', '/api/error-reports');
    expect(status.json.reports[0].url).toMatch(/^https:\/\/github\.com\/owner\/repo\/blob\/error-reports\/reports\//);
    expect(await uploadPending()).toBe(0);
  });

  it('explains a token that cannot write, retries later, and can be paused', async () => {
    await api('PUT', '/api/error-reports/token', { token: TOKEN });
    gh.push = false;
    const test = await api('POST', '/api/error-reports/test');
    expect(test.status).toBe(400);
    expect(test.json.message).toMatch(/Contents: Read and write/);

    gh.hasBranch = true;
    gh.putStatus = 403;
    await reportError({ kind: 'tagging', message: 'Tagging failed' });
    expect(await uploadPending()).toBe(0);
    let [r] = await reports();
    expect(r.upload_error).toMatch(/Contents: Read and write/);
    expect(r.attempts).toBe(1);

    await api('PATCH', '/api/error-reports', { paused: true });
    gh.putStatus = 201;
    expect(await uploadPending()).toBe(0);
    await api('PATCH', '/api/error-reports', { paused: false });
    expect(await uploadPending()).toBe(1);
    [r] = await reports();
    expect(r.upload_error).toBeNull();

    await api('DELETE', '/api/error-reports/token');
    expect((await api('GET', '/api/error-reports')).json.token).toBeNull();
  });
});
