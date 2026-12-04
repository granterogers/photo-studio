import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { downloadedBytes, isDownloaded, resumableDownload, type DownloadProgress } from '../server/localai/download';

const data = randomBytes(3 * 1024 * 1024);
const sha = createHash('sha256').update(data).digest('hex');
let server: Server | null = null;

/** Serves `data` with Range support. `drop` cuts the connection after that many bytes, for the first N requests. */
async function serve(o: { dropAfter?: number; dropTimes?: number; stallTimes?: number; ignoreRange?: boolean } = {}) {
  const seen: (string | undefined)[] = [];
  let drops = o.dropTimes ?? 0;
  let stalls = o.stallTimes ?? 0;
  server = createServer((req, res) => {
    seen.push(req.headers.range);
    const m = /bytes=(\d+)-/.exec(req.headers.range ?? '');
    const start = m && !o.ignoreRange ? Number(m[1]) : 0;
    const body = data.subarray(start);
    res.writeHead(start ? 206 : 200, { 'Content-Length': body.length, ...(start ? { 'Content-Range': `bytes ${start}-${data.length - 1}/${data.length}` } : {}) });
    if (stalls > 0) {
      stalls--;
      res.write(body.subarray(0, 1000)); // then nothing: a connection that hangs
      return;
    }
    if (drops > 0 && o.dropAfter) {
      drops--;
      res.write(body.subarray(0, o.dropAfter), () => res.socket?.destroy());
      return;
    }
    res.end(body);
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}/model.safetensors`, seen };
}

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = null;
});

const dest = () => join(mkdtempSync(join(tmpdir(), 'ps-dl-')), 'models', 'diffusion_models', 'model.safetensors');
const fast = { retryDelaysMs: [20], stallMs: 300 };

describe('downloading the files learning needs', () => {
  it('carries on from where it got to when the connection drops, then checks the file', async () => {
    const { url, seen } = await serve({ dropAfter: 1024 * 1024, dropTimes: 2 });
    const f = { url, dest: dest(), size: data.length, sha256: sha };
    const notes: DownloadProgress[] = [];
    await resumableDownload(f, { signal: new AbortController().signal, onProgress: (p) => notes.push(p), ...fast });
    expect(readFileSync(f.dest).equals(data)).toBe(true);
    expect(await isDownloaded(f)).toBe(true);
    expect(existsSync(`${f.dest}.part`)).toBe(false);
    // Three requests: the first from the start, the others from where the last one stopped.
    expect(seen[0]).toBeUndefined();
    expect(seen.slice(1).every((r) => /^bytes=\d+-$/.test(r ?? '') && Number(/\d+/.exec(r!)![0]) > 0)).toBe(true);
    expect(notes.some((n) => /Connection lost/.test(n.note ?? ''))).toBe(true);
    expect(notes.some((n) => n.note === 'Checking the download…')).toBe(true);
    // Done is done: nothing is fetched again.
    const before = seen.length;
    await resumableDownload(f, { signal: new AbortController().signal, ...fast });
    expect(seen.length).toBe(before);
  });

  it('notices a connection that hangs, and tries again', async () => {
    const { url } = await serve({ stallTimes: 1 });
    const f = { url, dest: dest(), size: data.length, sha256: sha };
    await resumableDownload(f, { signal: new AbortController().signal, ...fast });
    expect(await isDownloaded(f)).toBe(true);
  });

  it('pauses, keeps what it has, and carries on later', async () => {
    const { url, seen } = await serve({ dropAfter: 1024 * 1024, dropTimes: 1 });
    const f = { url, dest: dest(), size: data.length, sha256: sha };
    const ctl = new AbortController();
    // Pause as soon as the connection drops.
    await expect(
      resumableDownload(f, { signal: ctl.signal, onProgress: (p) => p.note && /Connection lost/.test(p.note) && ctl.abort(), ...fast, retryDelaysMs: [5_000] }),
    ).rejects.toThrow('Paused.');
    const kept = await downloadedBytes(f);
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(data.length);
    await resumableDownload(f, { signal: new AbortController().signal, ...fast });
    expect(await isDownloaded(f)).toBe(true);
    expect(seen.at(-1)).toBe(`bytes=${kept}-`);
  });

  it('throws away a file that does not match, and gives up after repeated failures', async () => {
    const { url } = await serve();
    const f = { url, dest: dest(), size: data.length, sha256: '0'.repeat(64) };
    await expect(resumableDownload(f, { signal: new AbortController().signal, ...fast })).rejects.toThrow(/didn't match/);
    expect(await downloadedBytes(f)).toBe(0);
    const nowhere = { url: 'http://127.0.0.1:9/none', dest: dest(), size: 10, sha256: sha };
    await expect(resumableDownload(nowhere, { signal: new AbortController().signal, ...fast, maxFailures: 3 })).rejects.toThrow(/keeps failing/);
  });

  it('starts over if the server ignores where it got to', async () => {
    const { url } = await serve({ dropAfter: 1024 * 1024, dropTimes: 1, ignoreRange: true });
    const f = { url, dest: dest(), size: data.length, sha256: sha };
    await resumableDownload(f, { signal: new AbortController().signal, ...fast });
    expect(readFileSync(f.dest).equals(data)).toBe(true);
  });
});
