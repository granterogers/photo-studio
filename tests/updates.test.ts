import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_VERSION } from '../shared/constants';
import { loadConfig } from '../server/config';
import { db } from '../server/db/pool';
import { STARTUP_CHECK_MS, autoInstall, checkForUpdates, installUpdate, startUpdateChecks, isNewer, parseVersion, resetUpdates, updateStatus, whatsNew } from '../server/updates';
import { SELF_PERSON_ID } from '../shared/people';
import { api, approvedActivePhotos, reset, setup } from './helpers';

const FEED = 'https://api.github.test/releases/latest';
const LIST = 'https://api.github.test/releases?per_page=30';
const realFetch = globalThis.fetch;
const realSend = process.send;
const env = { UPDATE_FEED: process.env.UPDATE_FEED, UPDATE_DIR: process.env.UPDATE_DIR, APP_LAUNCHER: process.env.APP_LAUNCHER };

/** Shaped like the single-file Photo Studio.exe: a Windows program with its name in its version details. */
async function appZip(real = true) {
  return real
    ? Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200), Buffer.from('Photo Studio', 'utf16le'), Buffer.alloc(200)])
    : Buffer.from('<html>Not Found</html>'.padEnd(300));
}

function release(tag: string, zip: Buffer | null) {
  return {
    tag_name: tag,
    html_url: `https://github.com/granterogers/photo-studio/releases/tag/${tag}`,
    published_at: '2026-12-02T18:00:00Z',
    body: "## What's changed\n\nSettings opens as a pop-up (#8)\n\n## Download and run\n\npowershell …",
    assets: zip
      ? [
          // The ZIP older versions used: ignored.
          { name: `Photo-Studio-Windows-${tag}.zip`, size: 5, browser_download_url: `https://downloads.test/${tag}.zip` },
          { name: 'Photo-Studio.exe', size: zip.length, browser_download_url: `https://downloads.test/${tag}.exe` },
        ]
      : [],
  };
}

/** GitHub, as far as the update check can tell. */
function mockGitHub(latest: ReturnType<typeof release> | null, zip?: Buffer, status = 200, list?: unknown[]) {
  const calls: string[] = [];
  globalThis.fetch = vi.fn(async (url: any) => {
    calls.push(String(url));
    if (String(url) === FEED) return latest ? new Response(JSON.stringify(latest), { status }) : new Response('{}', { status: 404 });
    if (String(url) === LIST) return new Response(JSON.stringify(list ?? []), { status: 200 });
    if (zip && String(url).startsWith('https://downloads.test/') && String(url).endsWith('.exe')) return new Response(new Uint8Array(zip), { status: 200 });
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
  process.env.APP_LAUNCHER = canInstall ? 'C:\\Photo Studio\\Photo Studio.exe' : '';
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
    expect(whatsNew("## What's changed\n\nA thing (#8)\n\nPhoto Studio installs this itself: **Settings → Updates**.\nFull history: x\n\n## Download")).toBe('A thing (#8)');
  });

  it("lists what's new in every version since this one, newest first", async () => {
    configure(false);
    const note = (tag: string, text: string) => ({ ...release(tag, null), body: `## What's changed\n\n${text}\n\n## Download and run\n\nx` });
    mockGitHub(note('v99.0.2', 'Looks'), undefined, 200, [note('v99.0.1', 'Saved Photos'), note('v99.0.2', 'Looks'), note('v1.0.0', 'Old'), { ...note('v99.0.3', 'Draft'), draft: true }]);
    const s = await checkForUpdates();
    expect(s.notes).toBe('v99.0.2\nLooks\n\nv99.0.1\nSaved Photos');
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

  it('in the Windows app, downloads in the background, then installs itself once no images are being made', async () => {
    configure(true);
    const zip = await appZip();
    mockGitHub(release('v99.0.0', zip), zip);
    // Not downloaded yet.
    expect((await api('POST', '/api/updates/install')).json.code).toBe('UPDATE_NOT_READY');

    // An image being made: the update downloads, then waits for it.
    const { gallery } = (await api('POST', '/api/galleries', { name: 'Busy', template: 'empty' })).json;
    const shot = (await api('POST', `/api/galleries/${gallery.id}/shots`, { name: 'S', prompt: 'p', engine_id: 'stub' })).json.shot;
    await db().query(
      `insert into studio.jobs (shot_id, engine_id, model_id, client_key, request_hash, request_snapshot, status)
       values ($1, 'stub', 'stub-1', 'k', 'h', '{}', 'generating')`,
      [shot.id],
    );
    await checkForUpdates();
    await settle();
    await vi.waitFor(() => expect(updateStatus().waitingFor).toMatch(/still being made/));
    expect(updateStatus()).toMatchObject({ status: 'ready', latest: 'v99.0.0', downloadedBytes: zip.length, totalBytes: zip.length });
    expect(process.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'update-ready', tag: 'v99.0.0' }));
    expect(process.send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'install-update' }));
    // The header's "Update available" button shows it; no notifications pile up.
    expect((await db().query(`select 1 from studio.notifications where kind = 'update'`)).rowCount).toBe(0);
    // Checking again doesn't download it twice.
    await checkForUpdates();
    await settle();
    expect(updateStatus().status).toBe('ready');
    // Asking now explains why not.
    const busy = await api('POST', '/api/updates/install');
    expect(busy.status).toBe(409);
    expect(busy.json.message).toMatch(/still being made/);
    expect(await autoInstall()).toBe(false);
    await db().query(`delete from studio.jobs`);

    // A virtual model learning doesn't hold it back: learning carries on from its last save after the restart.
    await db().query(
      `insert into studio.person_models (person_id, base_model, trigger_word, photo_ids, steps, status, progress_step)
       select id, 'm', trigger_word, $2::uuid[], 2500, 'training', 13 from studio.people where id = $1`,
      [SELF_PERSON_ID, await approvedActivePhotos(1)],
    );
    // The next look (every minute) finds nothing being made, and installs it.
    expect(await autoInstall()).toBe(true);
    expect(updateStatus()).toMatchObject({ status: 'installing', waitingFor: null });
    expect(process.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'install-update', tag: 'v99.0.0', file: expect.stringMatching(/Photo-Studio-v99\.0\.0\.exe$/) }));
  });

  it('with nothing being made, a downloaded update installs itself straight away', async () => {
    configure(true);
    const zip = await appZip();
    mockGitHub(release('v99.0.1', zip), zip);
    await checkForUpdates();
    await settle();
    await vi.waitFor(() => expect(updateStatus().status).toBe('installing'));
    expect(process.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'install-update', tag: 'v99.0.1' }));
  });

  it('on starting, checks straight away and installs a newer version by itself', async () => {
    expect(STARTUP_CHECK_MS).toBeLessThanOrEqual(5_000);
    configure(true);
    const zip = await appZip();
    const calls = mockGitHub(release('v99.0.2', zip), zip);
    startUpdateChecks();
    await vi.waitFor(() => expect(calls).toContain(FEED), { timeout: STARTUP_CHECK_MS + 2_000 });
    await vi.waitFor(() => expect(updateStatus().status).toBe('installing'), { timeout: 10_000 });
    expect(process.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'install-update', tag: 'v99.0.2' }));
  });

  it('rejects a download that is not Photo Studio', async () => {
    configure(true);
    mockGitHub(release('v99.0.0', await appZip(false)), await appZip(false));
    await checkForUpdates();
    await settle();
    expect(updateStatus().status).toBe('failed');
    expect(updateStatus().error).toMatch(/isn't Photo Studio/);
  });
});
