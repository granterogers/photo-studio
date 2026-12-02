import { Readable } from 'node:stream';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { db } from '../db/pool';
import { BUCKETS, BlobExistsError, type BlobStore, type Bucket, type PutOptions } from './blobstore';

/** Supabase Storage. Every bucket is private except `public-website`, which holds only published images. */
export class SupabaseBlobStore implements BlobStore {
  private sb: SupabaseClient;
  constructor(private url: string, serviceKey: string) {
    this.sb = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async ensureBuckets() {
    const { data, error } = await this.sb.storage.listBuckets();
    if (error) throw new Error(`Storage unavailable: ${error.message}`);
    const have = new Set((data ?? []).map((b) => b.name));
    for (const b of BUCKETS) {
      const isPublic = b === 'public-website';
      if (!have.has(b)) {
        const { error: e } = await this.sb.storage.createBucket(b, { public: isPublic });
        if (e && !/already exists/i.test(e.message)) throw new Error(`Could not create bucket ${b}: ${e.message}`);
      } else {
        const existing = data!.find((x) => x.name === b)!;
        if (existing.public !== isPublic) await this.sb.storage.updateBucket(b, { public: isPublic });
      }
    }
  }

  async put(bucket: Bucket, key: string, bytes: Buffer, opts: PutOptions) {
    const { error } = await this.sb.storage
      .from(bucket)
      .upload(key, bytes, { contentType: opts.contentType, upsert: !opts.noOverwrite, cacheControl: '31536000' });
    if (error) {
      if (/exists|duplicate/i.test(error.message)) throw new BlobExistsError(`${bucket}/${key} already exists`);
      throw new Error(`Storage write failed for ${bucket}/${key}: ${error.message}`);
    }
  }

  async get(bucket: Bucket, key: string) {
    const { data, error } = await this.sb.storage.from(bucket).download(key);
    if (error || !data) throw Object.assign(new Error(`Missing file ${bucket}/${key}`), { code: 'BLOB_MISSING' });
    return Buffer.from(await data.arrayBuffer());
  }

  async stream(bucket: Bucket, key: string) {
    const { data, error } = await this.sb.storage.from(bucket).download(key);
    if (error || !data) throw Object.assign(new Error(`Missing file ${bucket}/${key}`), { code: 'BLOB_MISSING' });
    return Readable.fromWeb(data.stream() as any);
  }

  async exists(bucket: Bucket, key: string) {
    const { data } = await this.sb.storage.from(bucket).exists(key);
    return !!data;
  }

  async delete(bucket: Bucket, key: string) {
    const { error } = await this.sb.storage.from(bucket).remove([key]);
    if (error) throw new Error(`Storage delete failed for ${bucket}/${key}: ${error.message}`);
  }

  async copy(from: { bucket: Bucket; key: string }, to: { bucket: Bucket; key: string }, contentType: string) {
    const { error } = await this.sb.storage
      .from(from.bucket)
      .copy(from.key, to.key, { destinationBucket: to.bucket });
    if (error) {
      // Fallback: byte copy (still no re-encoding).
      const bytes = await this.get(from.bucket, from.key);
      await this.put(to.bucket, to.key, bytes, { contentType, noOverwrite: true });
    }
  }

  async signedUrl(bucket: Bucket, key: string, expiresIn: number, opts?: { download?: string }) {
    const { data, error } = await this.sb.storage
      .from(bucket)
      .createSignedUrl(key, expiresIn, opts?.download ? { download: opts.download } : undefined);
    if (error || !data) throw new Error(`Could not sign ${bucket}/${key}: ${error?.message}`);
    return data.signedUrl;
  }

  async signedUrls(bucket: Bucket, keys: string[], expiresIn: number) {
    const out: Record<string, string> = {};
    if (!keys.length) return out;
    for (let i = 0; i < keys.length; i += 200) {
      const chunk = keys.slice(i, i + 200);
      const { data, error } = await this.sb.storage.from(bucket).createSignedUrls(chunk, expiresIn);
      if (error) throw new Error(`Could not sign URLs: ${error.message}`);
      for (const d of data ?? []) if (d.path && d.signedUrl) out[d.path] = d.signedUrl;
    }
    return out;
  }

  publicUrl(bucket: 'public-website', key: string) {
    return this.sb.storage.from(bucket).getPublicUrl(key).data.publicUrl;
  }

  async usage() {
    const rows = (
      await db().query(
        `select bucket_id, count(*)::int as objects, coalesce(sum((metadata->>'size')::bigint), 0)::bigint as bytes
         from storage.objects group by bucket_id`,
      )
    ).rows;
    const out = {} as Record<Bucket, { objects: number; bytes: number }>;
    for (const b of BUCKETS) {
      const r = rows.find((x) => x.bucket_id === b);
      out[b] = { objects: r ? Number(r.objects) : 0, bytes: r ? Number(r.bytes) : 0 };
    }
    return out;
  }
}
