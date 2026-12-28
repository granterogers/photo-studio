// Keeps Photo Studio up to date. Every merge to main publishes a new version on GitHub (see
// .github/workflows/windows-app.yml). The server checks for one when it starts, when asked (the check button in the top bar) and once an
// hour, downloads it in the background and has it unpack itself, out of sight, into Photo Studio Data\program
// (so it starts straight away later, with no "getting ready" window). When the user says so it asks the
// Windows app (its parent process) to quit, put the new Photo Studio.exe in place of the old one and start
// again: a restart of a few seconds. Photos, settings
// and the database live in the data folder and are never touched by an update.
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { APP_VERSION } from '../shared/constants';
import { config } from './config';
import { db, one } from './db/pool';
import { conflict, type AppError } from './lib/errors';

const HOUR = 60 * 60_000;
/** The single-file app (releases before it had only a ZIP, which this version can't install). */
const ASSET = /^Photo-Studio.*\.exe$/i;

export interface UpdateState {
  current: string;
  /** The newest published version, once checked. */
  latest: string | null;
  available: boolean;
  status: 'idle' | 'checking' | 'up-to-date' | 'downloading' | 'preparing' | 'ready' | 'failed' | 'installing';
  downloadedBytes: number;
  totalBytes: number;
  /** What changed, from the release notes. */
  notes: string | null;
  url: string | null;
  publishedAt: string | null;
  checkedAt: string | null;
  error: string | null;
  /** Only the Windows app can replace itself; in development the check still works. */
  canInstall: boolean;
  /** A ready update that is waiting to install itself: what it's waiting for (images being made, say). */
  waitingFor?: string | null;
}

interface Release {
  tag: string;
  notes: string;
  url: string;
  publishedAt: string | null;
  asset: { url: string; size: number; name: string } | null;
}

let state: UpdateState | null = null;
let release: Release | null = null;
let checking: Promise<UpdateState> | null = null;
let downloading: Promise<void> | null = null;
/** The version downloaded and waiting to be installed. */
let readyTag: string | null = null;

const s = (): UpdateState =>
  (state ??= {
    current: APP_VERSION,
    latest: null,
    available: false,
    status: 'idle',
    downloadedBytes: 0,
    totalBytes: 0,
    notes: null,
    url: null,
    publishedAt: null,
    checkedAt: null,
    error: null,
    canInstall: !!config().APP_LAUNCHER && !!process.send,
  });

/** [major, minor, patch] from "v1.4.31" or "1.4.31"; null if it isn't a version. */
export function parseVersion(v: string): [number, number, number] | null {
  const m = v.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Is `candidate` newer than `current`? */
export function isNewer(candidate: string, current: string) {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/** The release notes, minus the install instructions every release repeats. */
export function whatsNew(body: string) {
  const changed = body.match(/## What's changed\s*\n([\s\S]*?)(\n## |$)/i);
  return (
    (changed ? changed[1] : body)
      // How to install, in older release notes: the "Update available" button says that now.
      .split('\n')
      .filter((l) => !/^(Photo Studio installs this itself|Full history:)/.test(l.trim()))
      .join('\n')
      .trim()
      .slice(0, 4000) || null
  );
}

/** The release list next to the "latest release" feed, if it is GitHub's. */
const listFeed = (feed: string) => (/\/releases\/latest$/.test(feed) ? feed.replace(/\/latest$/, '?per_page=30') : null);
let notesFor: { tag: string; notes: string | null } | null = null;

/**
 * What's new in every version newer than this one, newest first: someone a few versions behind sees all of
 * it, not just the last change. Falls back to the newest release's notes.
 */
async function notesSince(r: Release): Promise<string | null> {
  if (notesFor?.tag === r.tag) return notesFor.notes;
  let notes = whatsNew(r.notes);
  const list = listFeed(config().UPDATE_FEED);
  if (list) {
    try {
      const res = await fetch(list, { headers: { 'User-Agent': 'photo-studio-app', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20_000) });
      if (res.ok) {
        const newer = ((await res.json()) as any[])
          .filter((x) => !x.draft && !x.prerelease && isNewer(String(x.tag_name), APP_VERSION))
          .sort((a, b) => (isNewer(String(a.tag_name), String(b.tag_name)) ? -1 : 1))
          .map((x) => ({ tag: String(x.tag_name), notes: whatsNew(String(x.body ?? '')) }))
          .filter((x) => x.notes);
        if (newer.length > 1) notes = newer.map((x) => `${x.tag}\n${x.notes}`).join('\n\n').slice(0, 6000);
      }
    } catch {
      /* the newest release's notes will do */
    }
  }
  notesFor = { tag: r.tag, notes };
  return notes;
}

async function fetchRelease(): Promise<Release | null> {
  const feed = config().UPDATE_FEED;
  if (feed === 'fake') {
    // Tests and screenshots: a newer version (never downloaded: only the Windows app downloads updates).
    return {
      tag: 'v9.9.9',
      notes: "## What's changed\n\nSettings is part of the main window. Check for updates from the top bar.\n\n## Download and run\n…",
      url: 'https://github.com/granterogers/photo-studio/releases',
      publishedAt: new Date().toISOString(),
      asset: { url: '', size: 224_000_000, name: 'Photo-Studio.exe' },
    };
  }
  const r = await fetch(feed, {
    headers: { 'User-Agent': 'photo-studio-app', Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (r.status === 404) return null; // nothing published yet
  if (!r.ok) throw new Error(r.status === 403 ? 'GitHub is limiting requests right now. Try again in an hour.' : `GitHub answered ${r.status}.`);
  const j = (await r.json()) as any;
  const asset = (j.assets ?? []).find((a: any) => ASSET.test(a.name));
  return {
    tag: String(j.tag_name),
    notes: String(j.body ?? ''),
    url: String(j.html_url ?? ''),
    publishedAt: j.published_at ?? null,
    asset: asset ? { url: asset.browser_download_url, size: asset.size, name: asset.name } : null,
  };
}

export function updateStatus(): UpdateState {
  return { ...s() };
}

/** Looks for a newer version and, if there is one, starts downloading it. */
export function checkForUpdates(): Promise<UpdateState> {
  checking ??= (async () => {
    const st = s();
    if (st.status === 'installing') return updateStatus();
    const was = st.status;
    const busy = was === 'downloading' || was === 'preparing' || was === 'ready';
    if (!busy) st.status = 'checking';
    st.error = null;
    try {
      const r = await fetchRelease();
      release = r;
      st.checkedAt = new Date().toISOString();
      st.latest = r?.tag ?? null;
      st.available = !!r && isNewer(r.tag, APP_VERSION);
      st.notes = r ? (st.available ? await notesSince(r) : whatsNew(r.notes)) : null;
      st.url = r?.url ?? null;
      st.publishedAt = r?.publishedAt ?? null;
      if (!st.available) st.status = 'up-to-date';
      else if (was === 'downloading' || was === 'preparing' || (was === 'ready' && readyTag === r?.tag)) st.status = was;
      else if (!r?.asset) st.status = 'idle'; // published, still being built
      else {
        st.totalBytes = r.asset.size;
        void download();
      }
    } catch (e) {
      if (busy) st.status = was;
      else st.status = 'failed';
      st.error = `Couldn't check for updates. ${(e as Error).message}`;
    }
    return updateStatus();
  })().finally(() => (checking = null));
  return checking;
}

const fileFor = (tag: string) => join(config().UPDATE_DIR, `Photo-Studio-${tag}.exe`);

/** It's a Windows program with Photo Studio's name in it (not an error page or something else). */
async function isApp(file: string) {
  const f = await open(file, 'r');
  try {
    const head = Buffer.alloc(2);
    await f.read(head, 0, 2, 0);
    if (head.toString('latin1') !== 'MZ') return false;
    const { size } = await f.stat();
    // The version information (UTF-16) sits in the first part of the file.
    const start = Buffer.alloc(Math.min(size, 4 * 1024 * 1024));
    await f.read(start, 0, start.length, 0);
    return start.includes(Buffer.from('Photo Studio', 'utf16le'));
  } finally {
    await f.close();
  }
}

/** Where Photo Studio.exe unpacks a version: Photo Studio Data\program\<version> next to it. */
export const programFor = (launcher: string, tag: string) => join(dirname(launcher), 'Photo Studio Data', 'program', tag.replace(/^v/, ''));

/**
 * The downloaded Photo Studio.exe unpacks itself now, hidden (desktop/launcher.nsi, PHOTO_STUDIO_PREPARE),
 * so installing is only a restart. If that doesn't work, the update still installs; it unpacks on its
 * first start instead, as before.
 */
async function prepare(file: string, tag: string) {
  const launcher = config().APP_LAUNCHER;
  if (process.platform !== 'win32' || !launcher) return;
  const data = join(dirname(launcher), 'Photo Studio Data');
  const ready = join(programFor(launcher, tag), '.ready');
  if (existsSync(ready)) return;
  try {
    const code = await new Promise<number | null>((done, fail) => {
      const p = spawn(file, [], { env: { ...process.env, PHOTO_STUDIO_PREPARE: data }, windowsHide: true, stdio: 'ignore' });
      const t = setTimeout(() => p.kill(), 20 * 60_000);
      p.on('error', fail);
      p.on('exit', (c) => (clearTimeout(t), done(c)));
    });
    if (!existsSync(ready)) throw new Error(`it stopped (code ${code})`);
  } catch (e) {
    console.warn(`update: couldn't unpack ${tag} ahead of time (${(e as Error).message}); it unpacks when it starts`);
  }
}

function download() {
  downloading ??= (async () => {
    const st = s();
    const r = release;
    if (!r?.asset) return;
    st.status = 'downloading';
    st.downloadedBytes = 0;
    st.totalBytes = r.asset.size;
    try {
      if (!st.canInstall) {
        // Development and tests: say there's a newer version, but don't download a Windows app nobody can install.
        st.status = 'idle';
        return;
      }
      const dir = config().UPDATE_DIR;
      await mkdir(dir, { recursive: true });
      const file = fileFor(r.tag);
      // Older downloads are no longer needed.
      for (const f of await readdir(dir)) if (/^Photo-Studio-.*\.(exe|zip)(\.part)?$/.test(f) && join(dir, f) !== file) await rm(join(dir, f), { force: true });
      const done = existsSync(file) && (await stat(file)).size === r.asset.size && (await isApp(file));
      if (!done) {
        const res = await fetch(r.asset.url, { headers: { 'User-Agent': 'photo-studio-app' }, signal: AbortSignal.timeout(60 * 60_000) });
        if (!res.ok || !res.body) throw new Error(`the download answered ${res.status}`);
        const body = Readable.fromWeb(res.body as any);
        body.on('data', (c: Buffer) => (st.downloadedBytes += c.length));
        await pipeline(body, createWriteStream(`${file}.part`));
        if ((await stat(`${file}.part`)).size !== r.asset.size) throw new Error('the download was incomplete');
        await rename(`${file}.part`, file);
        if (!(await isApp(file))) {
          await rm(file, { force: true });
          throw new Error("the download isn't Photo Studio");
        }
      }
      st.downloadedBytes = r.asset.size;
      st.status = 'preparing';
      await prepare(file, r.tag);
      st.status = 'ready';
      readyTag = r.tag;
      process.send?.({ type: 'update-ready', file, tag: r.tag });
      void autoInstall();
    } catch (e) {
      st.status = 'failed';
      st.error = `Couldn't download ${r.tag}: ${(e as Error).message}. Photo Studio tries again within the hour.`;
      void import('./reports/service').then((m) => m.reportError({ kind: 'update', message: st.error ?? String(e), context: { version: r.tag } })).catch(() => {});
      console.warn(`update download failed: ${(e as Error).message}`);
    }
  })().finally(() => (downloading = null));
  return downloading;
}

/** Install the downloaded version now: the Windows app quits, swaps the folder and starts again. */
export async function installUpdate() {
  const st = s();
  if (!st.canInstall) throw conflict('UPDATE_UNAVAILABLE', 'Updates install themselves only in the Windows app (Photo Studio.exe). Here, pull the latest code instead.');
  if (st.status !== 'ready' || !readyTag) throw conflict('UPDATE_NOT_READY', 'There is no downloaded update to install. Check for updates first.');
  // Learning doesn't hold an update back: it stops with Photo Studio and carries on from its last save when
  // the new version starts (recoverLocal). Images being made, setup and removal do.
  const busy = await one<{ jobs: number; setup: number; removing: number }>(
    db(),
    `select (select count(*)::int from studio.jobs where status in ('queued','sending','generating')) as jobs,
            (select count(*)::int from studio.local_ai where status in ('queued','installing')) as setup,
            (select count(*)::int from studio.local_ai where status = 'removing') as removing`,
  );
  if (busy.jobs) throw conflict('BUSY', `${busy.jobs} image${busy.jobs === 1 ? ' is' : 's are'} still being made. Update once ${busy.jobs === 1 ? "it's" : "they're"} done.`);
  if (busy.setup) throw conflict('BUSY', 'The free image AI is still being set up. Update once that has finished.');
  if (busy.removing) throw conflict('BUSY', 'The free image AI is being removed. Update once that has finished.');
  st.status = 'installing';
  st.waitingFor = null;
  process.send!({ type: 'install-update', file: fileFor(readyTag), tag: readyTag });
  return updateStatus();
}

let autoTimer: NodeJS.Timeout | null = null;
/** How often a ready update looks again for a moment when no images are being made. */
export const AUTO_INSTALL_RETRY_MS = 60_000;

/**
 * A downloaded update installs itself and Photo Studio restarts on it, as soon as no images are being made
 * (or the free AI being set up or removed). Until then it looks again every minute. Learning doesn't hold
 * it back: it saves and carries on after the restart.
 */
export async function autoInstall(): Promise<boolean> {
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = null;
  const st = s();
  if (!st.canInstall || st.status !== 'ready' || !readyTag) return false;
  try {
    await installUpdate();
    return true;
  } catch (e) {
    if ((e as AppError).code !== 'BUSY') return false;
    st.waitingFor = (e as AppError).message;
    autoTimer = setTimeout(() => void autoInstall(), AUTO_INSTALL_RETRY_MS);
    autoTimer.unref?.();
    return false;
  }
}

/** How soon after starting the first check runs: straight away, once the server is listening. */
export const STARTUP_CHECK_MS = 3_000;
const SOON_MS = 5 * 60_000;

/**
 * Checks as soon as Photo Studio starts, then every hour. A newer version is downloaded and installed by
 * itself (`autoInstall`), unless images are being made: then it waits for them.
 */
export function startUpdateChecks() {
  if (config().UPDATE_FEED === 'off') return;
  // Not reachable yet (the PC has just woken up), or the new version is still being built: look again soon.
  const run = async () => {
    const st = await checkForUpdates().catch(() => null);
    if (!st || st.status === 'failed' || (st.status === 'idle' && st.available)) setTimeout(() => void run(), SOON_MS).unref();
  };
  setTimeout(() => void run(), STARTUP_CHECK_MS).unref();
  setInterval(() => void checkForUpdates(), HOUR).unref();
}

/** Tests only: forget everything (the config is read again on next use). */
export function resetUpdates() {
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = null;
  state = null;
  release = null;
  readyTag = null;
  notesFor = null;
}
