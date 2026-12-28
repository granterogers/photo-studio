// What the browser sees of the free on-this-PC image AI, and the requests it can make. The work itself
// (downloading, learning, making images) happens in the worker.
import { existsSync } from 'node:fs';
import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '../config';
import { db, many, maybe, one } from '../db/pool';
import { conflict } from '../lib/errors';
import { localRuntime, type GpuInfo } from './runtime';
import { DOWNLOAD_GB, LEARNING_DOWNLOAD_BYTES, MIN_VRAM_MB, dirs } from './toolkit';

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
  const state = await one(
    db(),
    `select status, stage, detail, error_message, log_tail, installed_version, describe_person_id, describe_status, describe_error,
            learn_files_status, learn_files_done, learn_files_detail, learn_files_error, updated_at
     from studio.local_ai where id`,
  );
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
    learnFiles: await learnFiles(rt, state),
    training,
  };
}

/**
 * The download learning needs: ready (on disk and checked), how much is there, and what it's doing.
 * status: null (not asked for), queued, downloading, paused, done or failed.
 */
async function learnFiles(rt: Awaited<ReturnType<typeof localRuntime>>, state: any) {
  const f = rt ? await rt.learningFiles().catch(() => null) : null;
  const downloading = state.learn_files_status === 'downloading';
  return {
    ready: !!f?.ready,
    // While it downloads the database has the latest count; otherwise the files on disk do.
    done: downloading ? Math.max(Number(state.learn_files_done), f?.done ?? 0) : (f?.done ?? 0),
    total: f?.total ?? LEARNING_DOWNLOAD_BYTES,
    status: f?.ready ? 'done' : state.learn_files_status === 'done' ? null : state.learn_files_status,
    detail: downloading || state.learn_files_status === 'queued' ? state.learn_files_detail : null,
    error: state.learn_files_status === 'failed' ? state.learn_files_error : null,
  } as {
    ready: boolean;
    done: number;
    total: number;
    status: null | 'queued' | 'downloading' | 'paused' | 'done' | 'failed';
    detail: string | null;
    error: string | null;
  };
}

/** Start (or carry on) the download learning needs. */
export async function requestLearningFiles() {
  const rt = await localRuntime();
  if (!rt) throw conflict('UNAVAILABLE', 'The free image AI runs on Windows PCs with an NVIDIA graphics card.');
  await db().query(
    `update studio.local_ai set learn_files_status = 'queued', learn_files_error = null, learn_files_detail = 'Starting the download', updated_at = now()
     where id and (learn_files_status is null or learn_files_status in ('paused','failed','done'))`,
  );
  return localStatus();
}

/** Pause it; Download carries on from where it got to. */
export async function pauseLearningFiles() {
  await db().query(`update studio.local_ai set learn_files_status = 'paused', updated_at = now() where id and learn_files_status in ('queued','downloading')`);
  return localStatus();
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

/**
 * Remove the free image AI from this PC to free the disk (about 50 GB). The worker does it (it may be
 * running the image server). The virtual models are small and kept unless asked.
 */
export async function requestRemove(removeModels: boolean) {
  const building = await maybe(db(), `select 1 from studio.person_models where status in ('queued','training') limit 1`);
  if (building) throw conflict('BUILDING', 'A virtual model is being built. Stop it first, then remove.');
  const imaging = await maybe(db(), `select 1 from studio.jobs where engine_id = 'local' and status in ('queued','sending','generating') limit 1`);
  if (imaging) throw conflict('IMAGING', 'Images are being made on this PC. Wait for them to finish, then remove.');
  const r = await maybe(
    db(),
    `update studio.local_ai set status = 'removing', stage = 'Removing', remove_models = $1, learn_files_status = null, updated_at = now()
     where id and status <> 'removing' returning status`,
    [removeModels === true],
  );
  if (!r) throw conflict('BUSY', 'It is already being removed.');
  return localStatus();
}

/** How much disk the free image AI takes, and how much of that is the virtual models. */
export async function diskUsage() {
  // Until it's brought together, the folder is a junction to where older versions kept it: measure that.
  const root = await realpath(config().LOCAL_AI_DIR).catch(() => config().LOCAL_AI_DIR);
  const [total, models] = await Promise.all([folderBytes(root), folderBytes(dirs(root).models)]);
  return { bytes: total, modelsBytes: models };
}

/** Everything in a folder, following links and junctions but counting each real file and folder once. */
export async function folderBytes(dir: string): Promise<number> {
  let sum = 0;
  const seen = new Set<string>();
  const walk = async (d: string) => {
    const real = await realpath(d).catch(() => null);
    if (!real || seen.has(real)) return;
    seen.add(real);
    const entries = await readdir(real, { withFileTypes: true }).catch(() => []);
    await Promise.all(
      entries.map(async (e) => {
        const p = join(real, e.name);
        if (e.isDirectory()) return walk(p);
        if (e.isFile()) {
          if (seen.has(p)) return;
          seen.add(p);
          return void (sum += (await lstat(p).catch(() => null))?.size ?? 0);
        }
        // A link, a junction, or a type the system didn't say: look at what it points to.
        const target = await realpath(p).catch(() => null);
        const st = target ? await stat(target).catch(() => null) : null;
        if (!target || !st) return;
        if (st.isDirectory()) return walk(target);
        if (st.isFile() && !seen.has(target)) {
          seen.add(target);
          sum += st.size;
        }
      }),
    );
  };
  await walk(dir);
  return sum;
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
