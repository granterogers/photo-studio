import { join } from 'node:path';


const root = process.cwd();
export const E2E = {
  port: 8090,
  origin: 'http://localhost:8090',
  dataDir: join(root, '.data/e2e'),
  databaseUrl: process.env.E2E_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5432/photo_studio_e2e',
  adminDatabaseUrl: process.env.E2E_ADMIN_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5432/postgres',
  serverEnv() {
    return {
      NODE_ENV: 'production',
      PORT: String(this.port),
      HOST: '127.0.0.1',
      APP_URL: this.origin,
      DATABASE_URL: this.databaseUrl,
      MASTER_KEY: Buffer.alloc(32, 9).toString('base64'),
      LOCAL_BLOB_DIR: join(this.dataDir, 'blobs'),
      LOCAL_AI_DIR: join(this.dataDir, 'local-ai'),
      LOCAL_AI_RUNTIME: 'fake',
      PROFILE_DESCRIBER: 'fake',
      PHOTO_PLANNER: 'fake',
      // A pretend newer version, so the Updates screen has something to show (never downloads).
      UPDATE_FEED: 'fake',
      UPDATE_DIR: join(this.dataDir, 'updates'),
      BLOB_URL_SECRET: 'e2e-blob-secret-e2e-blob-secret',
      UPLOAD_TMP_DIR: join(this.dataDir, 'uploads'),
      ENABLE_STUB_ENGINES: '1',
      WORKER_POLL_MS: '250',
      LOG_LEVEL: 'warn',
    };
  },
};
