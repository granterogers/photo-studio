import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Isolated test configuration: a dedicated database, files on local disk, stub engines.
const dir = mkdtempSync(join(tmpdir(), 'photo-studio-test-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/photo_studio_test',
  ALLOWED_EMAIL: 'owner@example.test',
  REQUIRE_MFA: '1',
  MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
  SUPABASE_JWT_SECRET: 'test-secret-test-secret-test-secret-123456',
  SUPABASE_URL: '',
  BLOB_STORE: 'local',
  LOCAL_BLOB_DIR: join(dir, 'blobs'),
  BLOB_URL_SECRET: 'blob-secret',
  UPLOAD_TMP_DIR: join(dir, 'uploads'),
  APP_URL: 'http://localhost:8080',
  ENABLE_STUB_ENGINES: '1',
  ENGINE_TIMEOUT_MS: '1500',
  LOG_LEVEL: 'silent',
});
