import { createHmac, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { BUCKETS, BlobExistsError, type BlobStore, type Bucket, type PutOptions } from './blobstore';

/**
 * Disk-backed store for tests and offline development. Signed URLs are HMAC-signed links served by
 * the API at /blob/:bucket/*, with an expiry checked on every request.
 */
export class LocalBlobStore implements BlobStore {
  private root: string;
  constructor(root: string, private baseUrl: string, private secret: string) {
    this.root = resolve(root);
    if (!secret) throw new Error('BLOB_URL_SECRET is required for the local blob store');
  }

  private path(bucket: Bucket, key: string) {
    const p = resolve(this.root, bucket, key);
    if (!p.startsWith(resolve(this.root, bucket) + sep)) throw new Error('Invalid blob key');
    return p;
  }

  async ensureBuckets() {
    for (const b of BUCKETS) await mkdir(join(this.root, b), { recursive: true });
  }

  async put(bucket: Bucket, key: string, bytes: Buffer, opts: PutOptions) {
    const p = this.path(bucket, key);
    await mkdir(dirname(p), { recursive: true });
    try {
      await writeFile(p, bytes, { flag: opts.noOverwrite ? 'wx' : 'w' });
    } catch (e: any) {
      if (e.code === 'EEXIST') throw new BlobExistsError(`${bucket}/${key} already exists`);
      throw e;
    }
  }

  async get(bucket: Bucket, key: string) {
    return readFile(this.path(bucket, key));
  }

  async stream(bucket: Bucket, key: string): Promise<Readable> {
    await stat(this.path(bucket, key));
    return createReadStream(this.path(bucket, key));
  }

  async exists(bucket: Bucket, key: string) {
    try {
      await stat(this.path(bucket, key));
      return true;
    } catch {
      return false;
    }
  }

  async delete(bucket: Bucket, key: string) {
    await rm(this.path(bucket, key), { force: true });
  }

  async copy(from: { bucket: Bucket; key: string }, to: { bucket: Bucket; key: string }) {
    const dst = this.path(to.bucket, to.key);
    await mkdir(dirname(dst), { recursive: true });
    await copyFile(this.path(from.bucket, from.key), dst);
  }

  sign(bucket: string, key: string, exp: number, download = '') {
    return createHmac('sha256', this.secret).update(`${bucket}/${key}:${exp}:${download}`).digest('base64url');
  }

  verify(bucket: string, key: string, exp: number, sig: string, download = '') {
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
    const want = Buffer.from(this.sign(bucket, key, exp, download));
    const got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got);
  }

  /** Relative by default, so links work at whatever address the app is opened (PC, phone over Tailscale). */
  async signedUrl(bucket: Bucket, key: string, expiresIn: number, opts?: { download?: string; absolute?: boolean }) {
    const exp = Math.floor(Date.now() / 1000) + expiresIn;
    const dl = opts?.download ?? '';
    const q = new URLSearchParams({ exp: String(exp), sig: this.sign(bucket, key, exp, dl) });
    if (dl) q.set('download', dl);
    return `${opts?.absolute ? this.baseUrl : ''}/blob/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}?${q}`;
  }

  async signedUrls(bucket: Bucket, keys: string[], expiresIn: number) {
    const out: Record<string, string> = {};
    for (const k of keys) out[k] = await this.signedUrl(bucket, k, expiresIn);
    return out;
  }

  publicUrl(bucket: 'public-website', key: string) {
    return `${this.baseUrl}/public/${bucket}/${key}`;
  }

  async usage() {
    const out = {} as Record<Bucket, { objects: number; bytes: number }>;
    for (const b of BUCKETS) {
      let objects = 0;
      let bytes = 0;
      const walk = async (dir: string) => {
        let entries;
        try {
          entries = await readdir(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const e of entries) {
          const p = join(dir, e.name);
          if (e.isDirectory()) await walk(p);
          else {
            objects++;
            bytes += (await stat(p)).size;
          }
        }
      };
      await walk(join(this.root, b));
      out[b] = { objects, bytes };
    }
    return out;
  }
}
