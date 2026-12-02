import type { Readable } from 'node:stream';

export const BUCKETS = ['originals', 'working', 'candidates', 'finished', 'public-website', 'exports'] as const;
export type Bucket = (typeof BUCKETS)[number];

export interface PutOptions {
  contentType: string;
  /** When true, refuse to overwrite an existing object. Originals and outputs are never overwritten. */
  noOverwrite?: boolean;
}

/**
 * All file I/O goes through this interface so storage can move to R2/S3 without touching features.
 * Keys are bucket-relative. Bytes are stored exactly as given: no re-encoding, ever.
 */
export interface BlobStore {
  ensureBuckets(): Promise<void>;
  put(bucket: Bucket, key: string, bytes: Buffer, opts: PutOptions): Promise<void>;
  get(bucket: Bucket, key: string): Promise<Buffer>;
  stream(bucket: Bucket, key: string): Promise<Readable>;
  exists(bucket: Bucket, key: string): Promise<boolean>;
  delete(bucket: Bucket, key: string): Promise<void>;
  copy(from: { bucket: Bucket; key: string }, to: { bucket: Bucket; key: string }, contentType: string): Promise<void>;
  /** Time-limited URL for a private object. */
  signedUrl(bucket: Bucket, key: string, expiresInSeconds: number, opts?: { download?: string; absolute?: boolean }): Promise<string>;
  signedUrls(bucket: Bucket, keys: string[], expiresInSeconds: number): Promise<Record<string, string>>;
  /** Permanent URL; only valid for the public-website bucket. */
  publicUrl(bucket: 'public-website', key: string): string;
  usage(): Promise<Record<Bucket, { objects: number; bytes: number }>>;
}

export class BlobExistsError extends Error {
  code = 'BLOB_EXISTS';
}
