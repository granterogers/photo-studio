import { config } from '../config';
import type { BlobStore } from './blobstore';
import { LocalBlobStore } from './local';
import { SupabaseBlobStore } from './supabase';

let store: BlobStore | null = null;

export function blobs(): BlobStore {
  if (!store) {
    const c = config();
    store =
      c.BLOB_STORE === 'local'
        ? new LocalBlobStore(c.LOCAL_BLOB_DIR, c.APP_URL, c.BLOB_URL_SECRET)
        : new SupabaseBlobStore(c.SUPABASE_URL, c.SUPABASE_SERVICE_ROLE_KEY);
  }
  return store;
}

export function setBlobStore(s: BlobStore | null) {
  store = s;
}

export * from './blobstore';
