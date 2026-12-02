import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

/** Values from .env win over the shell, so a stray global SUPABASE_* variable can't point tests elsewhere. */
export function localEnv(): Record<string, string> {
  return existsSync('.env') ? (parseEnv(readFileSync('.env', 'utf8')) as Record<string, string>) : {};
}

const root = process.cwd();
export const E2E = {
  port: 8090,
  origin: 'http://localhost:8090',
  email: 'owner@example.test',
  dataDir: join(root, '.data/e2e'),
  stateFile: join(root, '.data/e2e-auth/state.json'),
  aal1StateFile: join(root, '.data/e2e-auth/state-aal1.json'),
  tokenFile: join(root, '.data/e2e-auth/token.json'),
  databaseUrl: 'postgresql://postgres:postgres@127.0.0.1:54322/photo_studio_e2e',
  adminDatabaseUrl: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  serverEnv() {
    const l = localEnv();
    return {
      SUPABASE_URL: l.SUPABASE_URL ?? '',
      SUPABASE_ANON_KEY: l.SUPABASE_ANON_KEY ?? '',
      SUPABASE_SERVICE_ROLE_KEY: l.SUPABASE_SERVICE_ROLE_KEY ?? '',
      SUPABASE_JWT_SECRET: l.SUPABASE_JWT_SECRET ?? '',
      NODE_ENV: 'production',
      PORT: String(this.port),
      HOST: '127.0.0.1',
      APP_URL: this.origin,
      DATABASE_URL: this.databaseUrl,
      ALLOWED_EMAIL: this.email,
      REQUIRE_MFA: '1',
      MASTER_KEY: Buffer.alloc(32, 9).toString('base64'),
      BLOB_STORE: 'local',
      LOCAL_BLOB_DIR: join(this.dataDir, 'blobs'),
      BLOB_URL_SECRET: 'e2e-blob-secret-e2e-blob-secret',
      UPLOAD_TMP_DIR: join(this.dataDir, 'uploads'),
      ENABLE_STUB_ENGINES: '1',
      WORKER_POLL_MS: '250',
      LOG_LEVEL: 'warn',
    };
  },
};
