// Settings → Storage & backup → One folder: where Photo Studio keeps everything, anything older versions
// left elsewhere on the PC (oneFolder.ts), and a check that nothing is missing or damaged: every photo and
// image the library lists, the free AI's models, its Python and the models learned of each person.
import { execFile } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync, statfsSync } from 'node:fs';
import { open, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { config } from '../config';
import { db, many, one } from '../db/pool';
import { conflict } from '../lib/errors';
import { isDownloaded } from '../localai/download';
import { localRuntime } from '../localai/runtime';
import { BASE_MODEL, LEARNING_FILES, TRAINING_ADAPTER_REPO, VISION_MODEL, dirs, hfSnapshot, offlineEnv, toolkitEnv } from '../localai/toolkit';
import { blobs, type Bucket } from './index';
import { aiFolder, findOutside, longPathsOn, MAX_AI_ROOT, REQUEST_FILE, RESULT_FILE, turnOnLongPaths, type BringResult, type HomeEnv, type OutsideItem } from './oneFolder';

export interface CheckItem {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'problem' | 'info';
  detail: string;
  /** What to do about it, in plain words. */
  fix?: string;
}

export interface Checkup {
  home: string;
  freeBytes: number | null;
  outside: OutsideItem[];
  /** Windows' long paths: needed when Photo Studio's folder is deep (null: not Windows). */
  longPaths: { needed: boolean; on: boolean | null };
  /** Can Photo Studio restart to bring everything together (the Windows app)? */
  canBringTogether: boolean;
  checks: CheckItem[];
  last: BringResult | null;
  checkedAt: string;
}

export function dataDir() {
  return resolve(config().DATA_DIR || dirname(resolve(config().LOCAL_AI_DIR)));
}

function homeEnv(): HomeEnv {
  return {
    dataDir: dataDir(),
    localAppData: process.env.LOCALAPPDATA,
    appData: process.env.APPDATA,
    userProfile: process.env.USERPROFILE,
    temp: config().PHOTO_STUDIO_SYSTEM_TEMP || undefined,
  };
}

/**
 * Is this a whole .safetensors file? Its header says how much data follows; a download that stopped early
 * or a damaged copy doesn't add up. Returns what's wrong, or null.
 */
export async function checkSafetensors(file: string): Promise<string | null> {
  let f;
  try {
    f = await open(file, 'r');
  } catch {
    return 'missing';
  }
  try {
    const size = (await f.stat()).size;
    if (size < 16) return 'empty or cut short';
    const head = Buffer.alloc(8);
    await f.read(head, 0, 8, 0);
    const n = Number(head.readBigUInt64LE(0));
    if (n <= 0 || n > 100 * 1024 * 1024 || 8 + n > size) return 'damaged (its header is wrong)';
    const json = Buffer.alloc(n);
    await f.read(json, 0, n, 8);
    let meta: Record<string, { data_offsets?: [number, number] }>;
    try {
      meta = JSON.parse(json.toString('utf8'));
    } catch {
      return 'damaged (its header is unreadable)';
    }
    let end = 0;
    for (const [k, v] of Object.entries(meta)) if (k !== '__metadata__' && v?.data_offsets) end = Math.max(end, v.data_offsets[1]);
    const want = 8 + n + end;
    if (size < want) return `cut short (${((want - size) / 1e6).toFixed(0)} MB missing)`;
    if (size > want) return 'damaged (longer than it should be)';
    return null;
  } finally {
    await f.close();
  }
}

async function filesBelow(dir: string, test: (name: string) => boolean): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string) => {
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (test(e.name)) out.push(p);
    }
  };
  await walk(dir);
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Every photo and image the library lists is on disk. */
async function checkLibrary(): Promise<CheckItem> {
  const rows = await many<{ bucket: Bucket; key: string }>(
    db(),
    `select 'originals' as bucket, original_key as key from studio.photos where deleted_at is null
     union all select 'working', thumb_key from studio.photos where deleted_at is null
     union all select 'working', preview_key from studio.photos where deleted_at is null
     union all select 'working', working_key from studio.photos where deleted_at is null and working_key is not null
     union all select 'candidates', blob_key from studio.candidates where deleted_at is null and blob_key is not null
     union all select 'finished', blob_key from studio.finished_images`,
  );
  const store = blobs();
  let missing = 0;
  const examples: string[] = [];
  for (let i = 0; i < rows.length; i += 50) {
    const batch = rows.slice(i, i + 50);
    const there = await Promise.all(batch.map((r) => store.exists(r.bucket, r.key)));
    there.forEach((ok, j) => {
      if (!ok) {
        missing++;
        if (examples.length < 3) examples.push(batch[j].key);
      }
    });
  }
  if (!missing) return { id: 'library', label: 'Photos and images', status: 'ok', detail: `All ${plural(rows.length, 'file')} the library lists are here.` };
  return {
    id: 'library',
    label: 'Photos and images',
    status: 'problem',
    detail: `${plural(missing, 'file')} of ${rows.length} the library lists ${missing === 1 ? 'is' : 'are'} missing (for example ${examples.join(', ')}).`,
    fix: 'If you have a workspace export, restore it from the tray icon (Restore from an export). Otherwise those photos show as missing.',
  };
}

/** The free AI's models, Python and learned models. */
async function checkLocalAi(deep: boolean): Promise<CheckItem[]> {
  const rt = await localRuntime();
  const state = await one<{ status: string }>(db(), `select status from studio.local_ai where id`);
  if (!rt) return [];
  if (rt.kind === 'fake') return [{ id: 'ai', label: 'Free AI on this PC', status: 'info', detail: 'Simulated here: there are no files to check.' }];
  if (state.status !== 'ready') return [{ id: 'ai', label: 'Free AI on this PC', status: 'info', detail: 'Not set up, so there is nothing to check.' }];
  const configured = config().LOCAL_AI_DIR;
  let root = configured;
  try {
    root = realpathSync(configured);
  } catch {
    /* checked below */
  }
  const d = dirs(root);
  const items: CheckItem[] = [];
  const AGAIN = 'Open Settings → Virtual model and set the free AI up again: only what is missing downloads.';
  const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : null);

  // The models it downloaded during setup.
  const bad: string[] = [];
  for (const [label, repo] of [
    ['the image model', BASE_MODEL],
    ['the photo-reading model', VISION_MODEL],
    ['the learning adapter', TRAINING_ADAPTER_REPO],
  ] as const) {
    const snap = hfSnapshot(d.hf, repo, read);
    if (!snap || !existsSync(snap)) {
      bad.push(`${label} is missing`);
      continue;
    }
    // Every part an index lists, and every part whole.
    const indexes = await filesBelow(snap, (n) => n.endsWith('.safetensors.index.json'));
    for (const ix of indexes) {
      try {
        const map = JSON.parse(readFileSync(ix, 'utf8')).weight_map as Record<string, string>;
        for (const f of new Set(Object.values(map))) if (!existsSync(join(dirname(ix), f))) bad.push(`${label}: ${f} is missing`);
      } catch {
        bad.push(`${label}: ${ix.slice(snap.length + 1)} is unreadable`);
      }
    }
    if (deep) {
      for (const f of await filesBelow(snap, (n) => n.endsWith('.safetensors'))) {
        const why = await checkSafetensors(f);
        if (why) bad.push(`${label}: ${f.slice(snap.length + 1)} is ${why}`);
      }
    }
  }
  const leftovers = await filesBelow(join(d.hf, 'hub'), (n) => n.endsWith('.incomplete'));
  items.push(
    bad.length
      ? { id: 'ai-models', label: "The free AI's models", status: 'problem', detail: bad.slice(0, 4).join('; ') + (bad.length > 4 ? `; and ${bad.length - 4} more` : ''), fix: AGAIN }
      : {
          id: 'ai-models',
          label: "The free AI's models",
          status: leftovers.length ? 'warn' : 'ok',
          detail: `${deep ? 'Every model file is whole.' : 'Every model file is there.'}${leftovers.length ? ` ${plural(leftovers.length, 'unfinished download')} left over.` : ''}`,
          fix: leftovers.length ? 'Harmless: setting the free AI up again tidies them.' : undefined,
        },
  );

  // The download learning needs.
  const files = LEARNING_FILES.map((f) => ({ url: f.url, dest: join(d.toolkit, 'models', ...f.path), size: f.size, sha256: f.sha256 }));
  const ready = (await Promise.all(files.map(isDownloaded))).every(Boolean);
  let learnBad: string | null = null;
  if (ready && deep) for (const f of files) learnBad ??= await checkSafetensors(f.dest);
  items.push(
    !ready
      ? { id: 'ai-learning', label: 'The download learning needs', status: 'info', detail: 'Not downloaded (it is needed only to learn a new virtual model).' }
      : learnBad
        ? { id: 'ai-learning', label: 'The download learning needs', status: 'problem', detail: `It is ${learnBad}.`, fix: 'Settings → Virtual model: remove it and download it again.' }
        : { id: 'ai-learning', label: 'The download learning needs', status: 'ok', detail: deep ? 'Downloaded and whole.' : 'Downloaded.' },
  );

  // Python and the libraries the AI runs on: started for real, without the internet.
  const pythons = ['.venv', 'venv'].map((v) => join(d.toolkit, v, process.platform === 'win32' ? 'Scripts\\python.exe' : 'bin/python'));
  const python = pythons.find((p) => existsSync(p));
  if (!python) items.push({ id: 'ai-python', label: "The free AI's Python", status: 'problem', detail: 'Its Python environment is missing.', fix: AGAIN });
  else if (deep) {
    const r = await new Promise<{ ok: boolean; out: string }>((res) =>
      execFile(
        python,
        ['-c', 'import torch, transformers, diffusers, safetensors; print("torch", torch.__version__, "graphics card:", torch.cuda.is_available())'],
        { cwd: d.toolkit, env: offlineEnv(toolkitEnv(root)), timeout: 180_000, windowsHide: true },
        (err, stdout, stderr) => res({ ok: !err, out: `${stdout}${stderr}`.trim() }),
      ),
    );
    const last = r.out.split(/\r?\n/).filter(Boolean).pop() ?? '';
    items.push(
      r.ok
        ? { id: 'ai-python', label: "The free AI's Python", status: 'ok', detail: `Starts and loads its libraries (${last}).` }
        : { id: 'ai-python', label: "The free AI's Python", status: 'problem', detail: `It doesn't start: ${last.slice(0, 200) || 'no output'}`, fix: AGAIN },
    );
  } else items.push({ id: 'ai-python', label: "The free AI's Python", status: 'ok', detail: 'It is there (Check everything starts it).' });

  // What it learned of each person.
  const models = await many<{ id: string; person_name: string; lora_file: string | null }>(
    db(),
    `select m.id, p.name as person_name, m.lora_file from studio.person_models m join studio.people p on p.id = m.person_id where m.status = 'ready'`,
  );
  const lost: string[] = [];
  for (const m of models) {
    const why = !m.lora_file ? 'missing' : deep ? await checkSafetensors(m.lora_file) : existsSync(m.lora_file) ? null : 'missing';
    if (why) lost.push(`${m.person_name}'s is ${why}`);
  }
  if (models.length)
    items.push(
      lost.length
        ? { id: 'ai-learned', label: 'Virtual models', status: 'problem', detail: `${lost.join('; ')}.`, fix: 'Settings → Virtual model: learn it again from the same photos.' }
        : { id: 'ai-learned', label: 'Virtual models', status: 'ok', detail: `${plural(models.length, 'virtual model')}, ${deep ? 'whole' : 'there'}.` },
    );

  // Is it in Photo Studio's folder?
  let isLink = false;
  try {
    isLink = lstatSync(configured).isSymbolicLink();
  } catch {
    /* not there */
  }
  if (isLink && root !== configured) items.unshift({ id: 'ai-place', label: 'Free AI on this PC', status: 'warn', detail: `Kept outside Photo Studio's folder, at ${root}.`, fix: 'Bring everything into this folder (above).' });
  return items;
}

function lastResult(): BringResult | null {
  try {
    return JSON.parse(readFileSync(join(dataDir(), RESULT_FILE), 'utf8'));
  } catch {
    return null;
  }
}

let running: Promise<Checkup> | null = null;

/** Where everything is, and (deep) whether every file is whole. */
export async function checkup(deep = false): Promise<Checkup> {
  if (running) return running;
  running = (async () => {
    const env = homeEnv();
    const home = env.dataDir;
    let freeBytes: number | null = null;
    try {
      const fs = statfsSync(home);
      freeBytes = fs.bavail * fs.bsize;
    } catch {
      /* unknown */
    }
    const outside = findOutside(env, { measure: deep });
    const on = longPathsOn();
    const checks = [await checkLibrary(), ...(await checkLocalAi(deep))];
    return {
      home,
      freeBytes,
      outside,
      longPaths: { needed: on !== null && aiFolder(home).length > MAX_AI_ROOT, on },
      canBringTogether: !!process.send && process.platform === 'win32',
      checks,
      last: lastResult(),
      checkedAt: new Date().toISOString(),
    };
  })();
  try {
    return await running;
  } finally {
    running = null;
  }
}

/** Asks the desktop app to restart and bring everything into the data folder before anything else runs. */
export async function requestBringTogether() {
  if (!process.send || process.platform !== 'win32') throw conflict('NOT_HERE', 'Only the Windows app can do this: it restarts Photo Studio to move the files.');
  const busy = await one<{ n: number }>(db(), `select count(*)::int as n from studio.person_models where status = 'training'`);
  if (busy.n) throw conflict('BUSY', 'A virtual model is being learned. Bring everything together once it has finished (or press Stop first: it carries on afterwards).');
  await writeFile(join(dataDir(), REQUEST_FILE), JSON.stringify({ at: new Date().toISOString() }));
  // A moment for the answer to reach the page.
  setTimeout(() => process.send?.({ type: 'restart' }), 500);
  return { restarting: true };
}

export async function longPaths() {
  if (process.platform !== 'win32') throw conflict('NOT_HERE', 'Long paths are a Windows setting.');
  return { on: await turnOnLongPaths() };
}

