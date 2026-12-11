import pg from 'pg';
import pino from 'pino';
import { loadConfig } from '../server/config';
import { migrate } from '../server/db/migrate';
import { closeDb } from '../server/db/pool';
import { keepAll } from '../server/finished/service';
import { purgeExpired } from '../server/finished/trash';
import { claimJob, processJob, recoverInterrupted } from '../server/generation/runner';
import { loggerOptions } from '../server/lib/log';
import { cleanupStaleUploads } from '../server/library/service';
import { localTick, recoverLocal, stopLocal } from '../server/localai/worker';
import { SAVE_AND_STOP_MS } from '../server/localai/toolkit';
import { planTick, recoverPlanning } from '../server/planning/planner';
import { uploadPending } from '../server/reports/service';
import { blobs } from '../server/storage';

/**
 * Generation worker. Exactly one worker is active at a time (a session-level advisory lock); a second
 * instance waits as a hot standby. Jobs survive restarts because the queue is a Postgres table.
 */
const c = loadConfig();
const log = pino(loggerOptions(c.LOG_LEVEL) as any);

await migrate();
await blobs().ensureBuckets();

const lockClient = new pg.Client({ connectionString: c.DATABASE_URL, ssl: c.DATABASE_SSL ? { rejectUnauthorized: false } : undefined });
await lockClient.connect();
log.info('waiting for worker lock');
await lockClient.query('select pg_advisory_lock(hashtext($1))', ['photo-studio-worker']);
log.info('worker lock acquired');

await recoverInterrupted(log);
await recoverLocal(log);
await recoverPlanning();
// No review step any more: images that were waiting for one go into the finished library.
await keepAll()
  .then((n) => n && log.info({ images: n }, 'kept images that were waiting for review'))
  .catch((e) => log.warn({ err: String(e?.message ?? e) }, 'keeping waiting images failed'));

let stopping = false;
const running = new Set<Promise<void>>();
let lastHousekeeping = 0;
let lastReports = 0;

async function loop() {
  while (!stopping) {
    try {
      if (Date.now() - lastHousekeeping > 6 * 3600 * 1000) {
        lastHousekeeping = Date.now();
        const purged = await purgeExpired();
        await cleanupStaleUploads();
        if (purged) log.info({ purged }, 'trash purged');
      }
      // Error reports go to GitHub (when a token is saved), at most once a minute.
      if (Date.now() - lastReports > 60_000) {
        lastReports = Date.now();
        void uploadPending()
          .then((n) => n && log.info({ reports: n }, 'error reports uploaded'))
          .catch((e) => log.warn({ err: String(e?.message ?? e) }, 'uploading error reports failed'));
      }
      // Photos planned online (the AI on this PC plans in localTick, in turn with its other work).
      await planTick(log);
      // Setup, learning, tagging and planning for the free on-this-PC image AI (one at a time).
      await localTick(log);
      const job = running.size < 12 ? await claimJob() : null;
      if (job) {
        log.info({ jobId: job.id, engine: job.engine_id }, 'job claimed');
        const p = processJob(job, log).finally(() => running.delete(p));
        running.add(p);
        continue;
      }
    } catch (e) {
      log.error({ err: e }, 'worker loop error');
    }
    await new Promise((r) => setTimeout(r, c.WORKER_POLL_MS));
  }
}

async function shutdown() {
  if (stopping) return;
  stopping = true;
  // Whatever happens below (e.g. the log pipe is gone because the desktop app crashed), exit.
  // Learning gets time to save its progress first (SAVE_AND_STOP_MS), so it carries on from that step.
  setTimeout(() => process.exit(0), SAVE_AND_STOP_MS + 20_000);
  try {
    log.info('stopping: finishing in-flight jobs');
  } catch {
    /* log destination gone */
  }
  try {
    await Promise.all([Promise.race([Promise.allSettled([...running]), new Promise((r) => setTimeout(r, 25_000))]), stopLocal()]);
    await lockClient.end().catch(() => {});
    await closeDb();
  } finally {
    process.exit(0);
  }
}
// A closed log pipe must not keep the worker alive or crash it mid-job.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, shutdown);
// Started by the desktop app: stop when it asks, or when it has gone away (so nothing is left running).
if (process.send) {
  process.on('message', (m) => m === 'shutdown' && void shutdown());
  process.on('disconnect', () => void shutdown());
}

await loop();
