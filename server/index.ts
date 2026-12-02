import { loadConfig } from './config';
import { buildApp } from './app';
import { migrate } from './db/migrate';
import { closeDb } from './db/pool';
import { blobs } from './storage';

const c = loadConfig();
await migrate();
await blobs().ensureBuckets();
const app = await buildApp();
await app.listen({ port: c.PORT, host: c.HOST });

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, async () => {
    await app.close();
    await closeDb();
    process.exit(0);
  });
}
