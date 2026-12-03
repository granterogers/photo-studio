// What the browser sees of the free on-this-PC image AI, and the requests it can make. The work itself
// (downloading, learning, making images) happens in the worker.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../config';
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

/**
 * ok: the card has the recommended 16 GB. canTry: it has less, but it's an NVIDIA card, so it can try in
 * low-memory mode (slower, and learning may still run out of memory). No NVIDIA card: no way to run it.
 */
export function gpuVerdict(g: GpuInfo | null): { ok: boolean; canTry: boolean; message: string } {
  if (!g) return { ok: false, canTry: false, message: "No NVIDIA graphics card was found (or its driver isn't installed). The free image AI needs one, ideally with 16 GB of memory." };
  const gb = (g.memoryMb / 1024).toFixed(0);
  if (g.memoryMb < MIN_VRAM_MB)
    return {
      ok: false,
      canTry: true,
      message: `${g.name} has ${gb} GB of graphics memory; 16 GB is recommended. You can try anyway in low-memory mode: it's much slower (learning can take overnight) and may still run out of memory.`,
    };
  return { ok: true, canTry: true, message: `${g.name}, ${gb} GB: good to go.` };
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

/** anyway: set up on a card with less than 16 GB (low-memory mode). */
export async function requestInstall(anyway = false) {
  const rt = await localRuntime();
  if (!rt) throw conflict('UNAVAILABLE', 'The free image AI runs on Windows PCs with an NVIDIA graphics card.');
  gpuCache = null;
  const verdict = gpuVerdict(await gpu());
  if (!verdict.ok && !(anyway && verdict.canTry)) throw conflict('GPU', verdict.message);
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

/**
 * Learned models are recorded with their full path. When the data folder moves (the single-file app keeps
 * it next to Photo Studio.exe), point them at the same file under the current free-AI folder.
 */
export async function relinkModelFiles() {
  const root = config().LOCAL_AI_DIR;
  const rows = await many<{ id: string; lora_file: string }>(db(), `select id, lora_file from studio.person_models where lora_file is not null`);
  let fixed = 0;
  for (const r of rows) {
    if (existsSync(r.lora_file)) continue;
    const m = r.lora_file.match(/[\\/](?:local-ai|PSAI-[0-9a-f]{6})[\\/](.+)$/i);
    const moved = m && join(root, ...m[1].split(/[\\/]/));
    if (moved && existsSync(moved)) {
      await db().query(`update studio.person_models set lora_file = $2 where id = $1`, [r.id, moved]);
      fixed++;
    }
  }
  return fixed;
}
