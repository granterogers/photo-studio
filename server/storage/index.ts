import { createHmac } from 'node:crypto';
import { config } from '../config';
import type { BlobStore } from './blobstore';
import { LocalBlobStore } from './local';

let store: BlobStore | null = null;

export function blobs(): BlobStore {
  if (!store) {
    const c = config();
    store = new LocalBlobStore(c.LOCAL_BLOB_DIR, c.APP_URL, c.BLOB_URL_SECRET || createHmac('sha256', Buffer.from(c.MASTER_KEY, 'base64')).update('photo-studio blob urls').digest('base64url'));
  }
  return store;
}

export function setBlobStore(s: BlobStore | null) {
  store = s;
}

export * from './blobstore';
