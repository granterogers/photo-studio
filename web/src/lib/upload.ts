import { api, ApiError, post } from './api';

export interface UploadItem {
  id: string;
  file: File;
  name: string;
  source: 'upload' | 'folder' | 'camera-roll' | 'drag-drop';
  progress: number; // 0..1
  state: 'waiting' | 'uploading' | 'processing' | 'done' | 'duplicate' | 'error';
  error?: string;
  warnings?: string[];
  uploadId?: string;
  photoId?: string;
  personId?: string;
}

const ACCEPT = /\.(jpe?g|png|webp|heic|heif)$/i;
export const isAcceptable = (f: File) => ACCEPT.test(f.name) || /^image\/(jpeg|png|webp|heic|heif)$/.test(f.type);

/**
 * Chunked, resumable upload: the server reports which chunks it already has, so a retry continues
 * where it stopped. Each chunk is retried with backoff before the file is marked failed.
 */
export async function uploadFile(item: UploadItem, onProgress: (p: number, state?: UploadItem['state']) => void) {
  let session: any = item.uploadId ? await api('GET', `/api/uploads/${item.uploadId}`).catch(() => null) : null;
  if (!session) {
    session = await post('/api/uploads', { filename: item.name, size: item.file.size, source: item.source });
    item.uploadId = session.uploadId;
  }
  const have = new Set<number>(session.received);
  const { chunkSize, chunks } = session;
  let done = have.size;
  onProgress(done / chunks, 'uploading');
  for (let i = 0; i < chunks; i++) {
    if (have.has(i)) continue;
    const blob = item.file.slice(i * chunkSize, Math.min(item.file.size, (i + 1) * chunkSize));
    for (let attempt = 0; ; attempt++) {
      try {
        await api('PUT', `/api/uploads/${item.uploadId}/chunks/${i}`, new Uint8Array(await blob.arrayBuffer()));
        break;
      } catch (e) {
        if (attempt >= 3 || (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.code !== 'BAD_CHUNK')) throw e;
        await new Promise((r) => setTimeout(r, 800 * 2 ** attempt));
      }
    }
    done++;
    onProgress(done / chunks, 'uploading');
  }
  onProgress(1, 'processing');
  return post(`/api/uploads/${item.uploadId}/complete`, item.personId ? { personId: item.personId } : {});
}
