import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { ZipArchive } from 'archiver';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_VERSION } from '../shared/constants';
import { loadConfig } from '../server/config';
import { db } from '../server/db/pool';
import { checkForUpdates, installUpdate, isNewer, parseVersion, resetUpdates, updateStatus, whatsNew } from '../server/updates';
import { api, reset, setup } from './helpers';

const FEED = 'https://api.github.test/releases/latest';
const realFetch = globalThis.fetch;
const realSend = process.send;
const env = { UPDATE_FEED: process.env.UPDATE_FEED, UPDATE_DIR: process.env.UPDATE_DIR, APP_INSTALL_DIR: process.env.APP_INSTALL_DIR };

/** A ZIP shaped like the Windows build: a "Photo Studio" folder with the app in it. */
async function appZip(withExe = true) {
  const zip = new ZipArchive({ store: true });
  const out = new PassThrough();
  const chunks: Buffer[] = [];
  out.on('data', (c) => chunks.push(c));
  zip.pipe(out);
  const ended = new Promise((r) => out.on('end', r));
  zip.append('not really an exe', { name: withExe ? 'Photo Studio/Photo Studio.exe' : 'Photo Studio/readme.txt' });
  await zip.finalize();
  await ended;
  return Buffer.concat(chunks);
}

function release(tag: string, zip: Buffer | null) {
  return {
    tag_name: tag,
    html_url: `https://github.com/granterogers/photo-studio/releases/tag/${tag}`,
    published_at: '2026-12-02T18:00:00Z',
    body: "## What's changed\n\nSettings opens as a pop-up (#8)\n\n## Download and run\n\npowershell …",
    assets: zip ? [{ name: `Photo-Studio-Windows-${tag}.zip`, size: zip.length, browser_download_url: `https://downloads.test/${tag}.zip` }] : [],
  };
}

/** GitHub, as far as the update check can tell. */
function mockGitHub(latest: ReturnType<typeof release> | null, zip?: Buffer, status = 200) {
  const calls: string[] = [];
  globalThis.fetch = vi.fn(async (url: any) => {
    calls.push(String(url));
    if (String(url) === FEED) return latest ? new Response(JSON.stringify(latest), { status }) : new Response('{}', { status: 404 });
    if (zip && String(url).startsWith('https://downloads.test/')) return new Response(new Uint8Array(zip), { status: 200 });
    return new Response('nope', { status: 500 });
  }) as any;
  return calls;
}

async function settle() {
  for (let i = 0; i < 100 && ['checking', 'downloading'].includes(updateStatus().status); i++) await new Promise((r) => setTimeout(r, 20));
}

function configure(canInstall: boolean) {
  process.env.UPDATE_FEED = FEED;
  process.env.UPDATE_DIR = mkdtempSync(join(tmpdir(), 'photo-studio-updates-'));
  process.env.APP_INSTALL_DIR = canInstall ? 'C:\\Users\\someone\\Photo Studio' : '';
  process.send = canInstall ? (vi.fn(() => true) as any) : undefined;
  loadConfig();
  resetUpdates();
}

beforeAll(setup);
beforeEach(reset);
afterEach(() => {
  globalThis.fetch = realFetch;
  process.send = realSend;
});
afterAll(() => {
  for (const [k, v] of Object.entries(env)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  loadConfig();
  resetUpdates();
});

describe('updates', () => {
  it('compares versions', () => {
    expect(parseVersion('v1.4.27')).toEqual([1, 4, 27]);
    expect(parseVersion('nightly')).toBeNull();
    expect(isNewer('v1.4.27', '1.4.0')).toBe(true);
    expect(isNewer('v1.10.0', '1.9.99')).toBe(true);
    expect(isNewer('v1.4.0', '1.4.0')).toBe(false);
    expect(isNewer('v1.3.99', '1.4.0')).toBe(false);
    expect(isNewer('nightly', '1.4.0')).toBe(false);
    expect(whatsNew("## What's changed\n\nA thing (#8)\n\n## Download and run\n\nstuff")).toBe('A thing (#8)');
  });

  it('says when this is the newest version, and when nothing is published yet', async () => {
    configure(false);
    mockGitHub(release(`v${APP_VERSION}`, null));
    expect(await checkForUpdates()).toMatchObject({ status: 'up-to-date', available: false, current: APP_VERSION });
    mockGitHub(null);
    expect(await checkForUpdates()).toMatchObject({ status: 'up-to-date', available: false, latest: null });
  });

  it('explains a failed check plainly', async () => {
    configure(false);
    mockGitHub(release('v99.0.0', null), undefined, 403);
    const s = await checkForUpdates();
    expect(s.status).toBe('failed');
    expect(s.error).toMatch(/GitHub is limiting requests/);
  });

  it('outside the Windows app, reports a newer version but never downloads or installs it', async () => {
    configure(false);
    const calls = mockGitHub(release('v99.0.0', await appZip()));
    const r = await api('POST', '/api/updates/check');
    expect(r.json).toMatchObject({ available: true, latest: 'v99.0.0', canInstall: false, notes: 'Settings opens as a pop-up (#8)' });
    await settle();
    expect(updateStatus().status).toBe('idle');
    expect(calls.some((c) => c.startsWith('https://downloads.test/'))).toBe(false);
    const install = await api('POST', '/api/updates/install');
    expect(install.status).toBe(409);
    expect(install.json.message).toMatch(/only in the Windows app/);
  });

  it('in the Windows app, downloads in the background, then installs only when asked and nothing is running', async () => {
    configure(true);
    const zip = await appZip();
    mockGitHub(release('v99.0.0', zip), zip);
    // Not downloaded yet.
    expect((await api('POST', '/api/updates/install')).json.code).toBe('UPDATE_NOT_READY');
    await checkForUpdates();
    await settle();
    expect(updateStatus()).toMatchObject({ status: 'ready', latest: 'v99.0.0', downloadedBytes: zip.length, totalBytes: zip.length });
    expect(process.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'update-ready', tag: 'v99.0.0' }));
    const n = await db().query(`select message from studio.notifications where kind = 'update'`);
    expect(n.rows[0].message).toMatch(/v99\.0\.0 is ready/);
    // Checking again doesn't download it twice or notify twice.
    await checkForUpdates();
    await settle();
    expect(updateStatus().status).toBe('ready');
    expect((await db().query(`select 1 from studio.notifications where kind = 'update'`)).rowCount).toBe(1);

    // An image being made: wait.
    const { gallery } = (await api('POST', '/api/galleries', { name: 'Busy', template: 'empty' })).json;
    const shot = (await api('POST', `/api/galleries/${gallery.id}/shots`, { name: 'S', prompt: 'p', engine_id: 'stub' })).json.shot;
    await db().query(
      `insert into studio.jobs (shot_id, engine_id, model_id, client_key, request_hash, request_snapshot, status)
       values ($1, 'stub', 'stub-1', 'k', 'h', '{}', 'generating')`,
      [shot.id],
    );
    const busy = await api('POST', '/api/updates/install');
    expect(busy.status).toBe(409);
    expect(busy.json.message).toMatch(/still being made/);
    await db().query(`delete from studio.jobs`);

    const ok = await api('POST', '/api/updates/install');
    expect(ok.status).toBe(200);
    expect(ok.json.status).toBe('installing');
    expect(process.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'install-update', tag: 'v99.0.0', zip: expect.stringMatching(/Photo-Studio-Windows-v99\.0\.0\.zip$/) }));
  });

  it('rejects a download that is not Photo Studio', async () => {
    configure(true);
    mockGitHub(release('v99.0.0', await appZip(false)), await appZip(false));
    await checkForUpdates();
    await settle();
    expect(updateStatus().status).toBe('failed');
    expect(updateStatus().error).toMatch(/doesn't contain Photo Studio/);
  });
});
