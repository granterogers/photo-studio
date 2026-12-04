// Downloads a large file so that a poor connection only slows it down: it carries on from where it got to
// (HTTP Range) after a dropped connection, a restart of Photo Studio or a pause, tries again by itself while
// the internet is away, and checks the finished file against its known SHA-256 before it is used.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export interface DownloadFile {
  url: string;
  dest: string;
  size: number;
  sha256: string;
}

export interface DownloadProgress {
  done: number;
  total: number;
  /** Bytes per second, averaged over the last few seconds (null until known). */
  speed: number | null;
  /** What it's doing, in plain words ("Waiting for the internet…", "Checking the download…"). */
  note: string | null;
}

export interface DownloadOptions {
  signal: AbortSignal;
  onProgress?: (p: DownloadProgress) => void;
  /** No data for this long counts as a dropped connection (default 60 s). */
  stallMs?: number;
  /** Waits between tries while it keeps failing (the last one repeats). */
  retryDelaysMs?: number[];
  /** Gives up after this many tries in a row that got nothing (default 20, about 20 minutes). */
  maxFailures?: number;
  fetchImpl?: typeof fetch;
}

const marker = (f: DownloadFile) => `${f.dest}.verified`;
const part = (f: DownloadFile) => `${f.dest}.part`;

/** Is it downloaded and checked? (A file check only: no internet needed.) */
export async function isDownloaded(f: DownloadFile) {
  try {
    const [m, s] = await Promise.all([readFile(marker(f), 'utf8'), stat(f.dest)]);
    return m.trim() === f.sha256 && s.size === f.size;
  } catch {
    return false;
  }
}

/** How much of it is on disk (finished, or partly downloaded). */
export async function downloadedBytes(f: DownloadFile) {
  if (await isDownloaded(f)) return f.size;
  try {
    return (await stat(part(f))).size;
  } catch {
    return 0;
  }
}

class Stalled extends Error {}

export async function resumableDownload(f: DownloadFile, o: DownloadOptions): Promise<void> {
  if (await isDownloaded(f)) return;
  const doFetch = o.fetchImpl ?? fetch;
  const stallMs = o.stallMs ?? 60_000;
  const delays = o.retryDelaysMs ?? [5_000, 15_000, 30_000, 60_000];
  const maxFailures = o.maxFailures ?? 20;
  await mkdir(dirname(f.dest), { recursive: true });
  const tmp = part(f);

  let failures = 0;
  const samples: { t: number; b: number }[] = [];
  let lastReport = 0;
  const report = (done: number, note: string | null) => {
    const now = Date.now();
    // Every half second is plenty (notes and the end always go through).
    if (note === null && done < f.size && now - lastReport < 500) return;
    lastReport = now;
    samples.push({ t: now, b: done });
    while (samples.length > 2 && now - samples[0].t > 8_000) samples.shift();
    const span = samples.length > 1 ? (samples[samples.length - 1].t - samples[0].t) / 1000 : 0;
    const speed = span > 0.5 ? Math.max(0, (samples[samples.length - 1].b - samples[0].b) / span) : null;
    o.onProgress?.({ done, total: f.size, speed, note });
  };

  for (;;) {
    if (o.signal.aborted) throw new Error('Paused.');
    let have = existsSync(tmp) ? (await stat(tmp)).size : 0;
    if (have > f.size) {
      await rm(tmp, { force: true });
      have = 0;
    }
    if (have < f.size) {
      const before = have;
      try {
        await fetchFrom(have);
      } catch (e) {
        if (o.signal.aborted) throw new Error('Paused.');
        const now = existsSync(tmp) ? (await stat(tmp)).size : 0;
        failures = now > before ? 1 : failures + 1;
        if (failures >= maxFailures) throw new Error(`The download keeps failing (${(e as Error).message}). Check the internet connection and press Download again; it carries on from where it got to.`);
        const wait = delays[Math.min(failures - 1, delays.length - 1)];
        report(now, `Connection lost (${shortReason(e)}). Trying again in ${Math.round(wait / 1000)} s…`);
        await sleep(wait, o.signal);
        continue;
      }
    }
    // All there: check it before it's used.
    report(f.size, 'Checking the download…');
    const sum = await sha256(tmp, o.signal);
    if (sum !== f.sha256) {
      await rm(tmp, { force: true });
      throw new Error("The downloaded file didn't match what was expected (it may have been damaged on the way). Press Download again to fetch it afresh.");
    }
    await rm(f.dest, { force: true });
    await rename(tmp, f.dest);
    await writeFile(marker(f), f.sha256);
    report(f.size, null);
    return;
  }

  async function fetchFrom(start: number) {
    const ctl = new AbortController();
    const onAbort = () => ctl.abort();
    o.signal.addEventListener('abort', onAbort, { once: true });
    let timer: NodeJS.Timeout | undefined;
    const kick = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ctl.abort(new Stalled('no data for a while')), stallMs);
    };
    try {
      kick();
      const res = await doFetch(f.url, { headers: start ? { Range: `bytes=${start}-` } : {}, signal: ctl.signal, redirect: 'follow' });
      if (res.status === 416) return; // already complete
      if (!res.ok || !res.body) throw new Error(`the server answered ${res.status}`);
      // A server that ignores Range sends it all again: start over.
      const append = start > 0 && res.status === 206;
      if (start > 0 && !append) start = 0;
      let done = start;
      report(done, null);
      const body = Readable.fromWeb(res.body as any);
      body.on('data', (c: Buffer) => {
        done += c.length;
        kick();
        report(done, null);
      });
      await pipeline(body, createWriteStream(tmp, { flags: append ? 'a' : 'w' }));
    } catch (e) {
      const reason = ctl.signal.reason;
      throw reason instanceof Stalled ? reason : e;
    } finally {
      clearTimeout(timer);
      o.signal.removeEventListener('abort', onAbort);
    }
  }
}

function shortReason(e: unknown) {
  const err = e as { message?: string; cause?: { code?: string; message?: string } };
  return (err.cause?.code ?? err.message ?? String(e)).slice(0, 80);
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });
}

async function sha256(file: string, signal: AbortSignal) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file, { highWaterMark: 4 * 1024 * 1024 })) {
    if (signal.aborted) throw new Error('Paused.');
    h.update(chunk as Buffer);
  }
  return h.digest('hex');
}
