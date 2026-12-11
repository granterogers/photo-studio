import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Isolated test configuration: a dedicated database, files on local disk, stub engines.
const dir = mkdtempSync(join(tmpdir(), 'photo-studio-test-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5432/photo_studio_test',
  MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
  LOCAL_BLOB_DIR: join(dir, 'blobs'),
  BLOB_URL_SECRET: 'blob-secret',
  UPLOAD_TMP_DIR: join(dir, 'uploads'),
  APP_URL: 'http://localhost:8080',
  ENABLE_STUB_ENGINES: '1',
  ENGINE_TIMEOUT_MS: '1500',
  LOG_LEVEL: 'silent',
  // The free on-this-PC image AI, simulated: no downloads, no graphics card.
  LOCAL_AI_RUNTIME: 'fake',
  LOCAL_AI_DIR: join(dir, 'local-ai'),
  // Filling in profiles from photos: off (tests that need it turn on the simulated one).
  PROFILE_DESCRIBER: 'off',
  // Planning photos with a language model: off (tests that need it turn on the simulated one).
  PHOTO_PLANNER: 'off',
});
