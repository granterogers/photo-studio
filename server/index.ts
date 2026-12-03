import { loadConfig } from './config';
import { buildApp } from './app';
import { migrate } from './db/migrate';
import { closeDb } from './db/pool';
import { startSavedPhotos } from './library/savedPhotos';
import { relinkModelFiles } from './localai/service';
import { blobs } from './storage';
import { startUpdateChecks } from './updates';

const c = loadConfig();
await migrate();
await blobs().ensureBuckets();
await relinkModelFiles().catch((e) => console.warn(`couldn't relink learned models: ${(e as Error).message}`));
const app = await buildApp();
await app.listen({ port: c.PORT, host: c.HOST });
startUpdateChecks();
startSavedPhotos(app.log);

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(0), 10_000);
  try {
    await app.close();
    await closeDb();
  } finally {
    process.exit(0);
  }
}
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, shutdown);
// Started by the desktop app: stop when it asks, or when it has gone away (so nothing is left running).
if (process.send) {
  process.on('message', (m) => m === 'shutdown' && void shutdown());
  process.on('disconnect', () => void shutdown());
}
