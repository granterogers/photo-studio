// What the browser sees of the free on-this-PC image AI, and the requests it can make. The work itself
// (downloading, learning, making images) happens in the worker.
import { db, many, maybe, one } from '../db/pool';
import { conflict } from '../lib/errors';
import { localRuntime, type GpuInfo } from './runtime';
import { DOWNLOAD_GB, MIN_VRAM_MB } from './toolkit';

let gpuCache: { at: number; gpu: GpuInfo | null } | null = null;

async function gpu() {
  const rt = await localRuntime();
  if (!rt) return null;
  if (!gpuCache || Date.now() - gpuCache.at > 5 * 60_000) gpuCache = { at: Date.now(), gpu: await rt.gpu() };
  return gpuCache.gpu;
}

export function gpuVerdict(g: GpuInfo | null): { ok: boolean; message: string } {
  if (!g) return { ok: false, message: "No NVIDIA graphics card was found (or its driver isn't installed). The free image AI needs one with 16 GB of memory." };
  const gb = (g.memoryMb / 1024).toFixed(0);
  if (g.memoryMb < MIN_VRAM_MB)
    return { ok: false, message: `${g.name} has ${gb} GB of graphics memory; learning a face and body needs 16 GB. The online engines still work.` };
  return { ok: true, message: `${g.name}, ${gb} GB: good to go.` };
}

export async function localStatus() {
  const rt = await localRuntime();
  const state = await one(db(), 'select status, stage, error_message, log_tail, installed_version, describe_person_id, describe_status, describe_error, updated_at from studio.local_ai where id');
  const g = rt ? await gpu() : null;
  const training = await maybe(
    db(),
    `select m.id, m.person_id, m.status, m.stage, m.progress_step, m.steps, m.started_at, p.name as person_name
     from studio.person_models m join studio.people p on p.id = m.person_id where m.status in ('queued','training') limit 1`,
  );
  return {
    available: !!rt,
    simulated: rt?.kind === 'fake',
    reason: rt ? null : 'The free image AI runs on Windows PCs with an NVIDIA graphics card.',
    gpu: g,
    gpuCheck: rt ? gpuVerdict(g) : null,
    downloadGb: DOWNLOAD_GB,
    ...state,
    log_tail: state.log_tail.split('\n').slice(-12).join('\n'),
    training,
  };
}

export async function requestInstall() {
  const rt = await localRuntime();
  if (!rt) throw conflict('UNAVAILABLE', 'The free image AI runs on Windows PCs with an NVIDIA graphics card.');
  gpuCache = null;
  const verdict = gpuVerdict(await gpu());
  if (!verdict.ok) throw conflict('GPU', verdict.message);
  const r = await maybe(
    db(),
    `update studio.local_ai set status = 'queued', stage = 'Waiting to start', error_message = null, updated_at = now()
     where id and status in ('not_installed','failed','cancelled','ready') returning status`,
  );
  if (!r) throw conflict('BUSY', 'Setup is already running.');
  return localStatus();
}

export async function cancelInstall() {
  await db().query(`update studio.local_ai set status = 'cancelled', stage = 'Stopped', updated_at = now() where id and status in ('queued','installing')`);
  return localStatus();
}

/** Every personal model, for Settings → Free on this PC. */
export async function allModels() {
  return many(db(), `select m.id, m.person_id, m.status, m.in_use, m.created_at, p.name as person_name from studio.person_models m join studio.people p on p.id = m.person_id order by m.created_at desc`);
}
