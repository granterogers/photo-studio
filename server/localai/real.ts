// Drives AI Toolkit on Windows. Everything it downloads lives in LOCAL_AI_DIR; nothing is installed
// system-wide, nothing needs administrator rights, and removing that folder removes it completely.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { createWriteStream, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { appendFile, copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { scrub } from '../lib/log';
import { downloadedBytes, isDownloaded, resumableDownload, type DownloadFile } from './download';
import { longPathsOn, MAX_AI_ROOT } from '../storage/oneFolder';
import type { GenerateInput, GpuInfo, LocalRuntime, PlanInput, Progress, TrainInput } from './runtime';
import {
  CAPTION_PROMPT,
  DESCRIBE_PROMPT,
  TAG_PROMPT,
  PYTHON_VERSION,
  TOOLKIT_COMMIT,
  TOOLKIT_ZIP_URL,
  UV_ZIP_URL,
  captionJob,
  dirs,
  downloadModelsScript,
  engineJob,
  generateBody,
  parseProgress,
  stageFromLine,
  toolkitEnv,
  trainedFile,
  trainingJob,
  LEARNING_DOWNLOAD_BYTES,
  LEARNING_FILES,
  MIN_VRAM_MB,
  NEEDS_DOWNLOAD,
  offlineEnv,
  offlineRunArgs,
  SAVE_AND_STOP_MS,
  hfSnapshot,
  BASE_MODEL,
  TRAINING_ADAPTER_REPO,
  TRAINING_ADAPTER_FILE,
  TRIED_INTERNET,
  TRIED_INTERNET_MESSAGE,
  PLAN_SCRIPT,
  VISION_MODEL,
} from './toolkit';

export class LocalAiError extends Error {
  /** The last lines of the image AI's log, for the error report (never shown on the photo). */
  log?: string;
}

const ENGINE_IDLE_MS = 10 * 60 * 1000;

export class RealRuntime implements LocalRuntime {
  kind = 'real' as const;
  private d: ReturnType<typeof dirs>;
  private engine: { proc: ChildProcess; port: number; token: string } | null = null;
  private engineStarting: Promise<{ proc: ChildProcess; port: number; token: string }> | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  /** Images being made right now: the image server is never stopped under them. */
  private making = 0;

  private root: string;
  /** Where things really are, for paths that are saved (a junction's name changes if Photo Studio moves). */
  private real: ReturnType<typeof dirs>;

  constructor(root: string) {
    this.real = dirs(root);
    // Where the folder really is. Until it's brought into Photo Studio's folder (Settings → Storage &
    // backup), a junction there leads to where v1.4.72 to v1.4.177 kept it (server/storage/oneFolder.ts).
    this.root = (() => {
      try {
        return realpathSync(root);
      } catch {
        return root;
      }
    })();
    this.d = dirs(this.root);
  }

  // ---------------------------------------------------------------------------------------------
  // Hardware and install state
  // ---------------------------------------------------------------------------------------------

  async gpu(): Promise<GpuInfo | null> {
    const out = await new Promise<string | null>((resolve) =>
      execFile('nvidia-smi', ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits'], { timeout: 15_000, windowsHide: true }, (err, stdout) =>
        resolve(err ? null : stdout),
      ),
    );
    if (!out) return null;
    const gpus = out
      .trim()
      .split(/\r?\n/)
      .map((l) => l.split(',').map((x) => x.trim()))
      .filter((p) => p.length >= 2)
      .map(([name, mem, driver]) => ({ name, memoryMb: Number(mem) || 0, driver: driver || null }));
    return gpus.sort((a, b) => b.memoryMb - a.memoryMb)[0] ?? null;
  }

  /** Under 16 GB of graphics memory: run everything in low-memory mode (see toolkit.ts, OFFLOAD). */
  private async lowMemory() {
    const g = await this.gpu();
    return !g || g.memoryMb < MIN_VRAM_MB;
  }

  async isInstalled() {
    try {
      const m = JSON.parse(await readFile(this.d.installedMarker, 'utf8'));
      return m.commit === TOOLKIT_COMMIT && existsSync(this.venvPython());
    } catch {
      return false;
    }
  }

  private venvPython() {
    for (const v of ['.venv', 'venv']) {
      const p = join(this.d.toolkit, v, 'Scripts', 'python.exe');
      if (existsSync(p)) return p;
    }
    return join(this.d.toolkit, '.venv', 'Scripts', 'python.exe');
  }

  // ---------------------------------------------------------------------------------------------
  // Install: AI Toolkit (pinned source ZIP), uv + a private Python, AI Toolkit's own setup (which picks
  // the right PyTorch for the card), then every model, so nothing downloads later.
  // ---------------------------------------------------------------------------------------------

  async install(onProgress: (p: Progress) => void, signal: AbortSignal) {
    // Deep inside the PC's folders, the AI's paths go past Windows' limit unless long paths are on.
    if (process.platform === 'win32' && this.root.length > MAX_AI_ROOT && longPathsOn() !== true) throw new LocalAiError(LONG_PATHS);
    for (const dir of [this.d.root, this.d.downloads, this.d.hf, this.d.models]) await mkdir(dir, { recursive: true });
    const log = (line: string) => onProgress({ log: line });

    // 1. AI Toolkit source, at the reviewed commit.
    const markerFile = join(this.d.toolkit, '.photo-studio-commit');
    const have = await readFile(markerFile, 'utf8').catch(() => '');
    if (have.trim() !== TOOLKIT_COMMIT) {
      onProgress({ stage: 'Downloading AI Toolkit' });
      const zip = join(this.d.downloads, `ai-toolkit-${TOOLKIT_COMMIT.slice(0, 12)}.zip`);
      await download(TOOLKIT_ZIP_URL, zip, signal);
      const tmp = join(this.d.downloads, 'extract');
      await rm(tmp, { recursive: true, force: true });
      await mkdir(tmp, { recursive: true });
      await this.run(systemTar(), ['-xf', zip, '-C', tmp], { cwd: this.d.root, signal, log });
      const top = (await readdir(tmp)).find((n) => n.startsWith('ai-toolkit-'));
      if (!top) throw new LocalAiError('The AI Toolkit download was incomplete. Try again.');
      // Keep an earlier install's Python environment and tools: only the source is replaced.
      const keep = ['.venv', 'venv', '.uv', '.mingit', '.node', 'ffmpeg'];
      if (existsSync(this.d.toolkit)) {
        for (const k of keep) if (existsSync(join(this.d.toolkit, k))) await rename(join(this.d.toolkit, k), join(tmp, top, k)).catch(() => {});
        await rm(this.d.toolkit, { recursive: true, force: true });
      }
      await rename(join(tmp, top), this.d.toolkit);
      await writeFile(markerFile, TOOLKIT_COMMIT);
      await rm(zip, { force: true });
    }

    // 2. uv and a private Python (only to run AI Toolkit's setup; it then makes its own environment).
    const env = toolkitEnv(this.root);
    const uv = join(this.d.uv, 'uv.exe');
    if (!existsSync(uv)) {
      onProgress({ stage: 'Downloading Python tools' });
      const zip = join(this.d.downloads, 'uv.zip');
      await download(UV_ZIP_URL, zip, signal);
      await mkdir(this.d.uv, { recursive: true });
      await this.run(systemTar(), ['-xf', zip, '-C', this.d.uv], { cwd: this.d.root, signal, log });
      await rm(zip, { force: true });
      if (!existsSync(uv)) throw new LocalAiError("Couldn't unpack the Python tools. Try again.");
    }
    onProgress({ stage: 'Getting Python' });
    await this.run(uv, ['python', 'install', PYTHON_VERSION], { cwd: this.d.toolkit, env, signal, log });
    const found = await this.run(uv, ['python', 'find', PYTHON_VERSION], { cwd: this.d.toolkit, env, signal, log, keepOutput: true });
    const python = found.output.trim().split(/\r?\n/).pop()!.trim();
    if (!python || !existsSync(python)) throw new LocalAiError("Couldn't find the private Python. Try again.");

    // 3. AI Toolkit's own installer: PyTorch for this card (CUDA), its requirements, portable Git.
    onProgress({ stage: 'Installing PyTorch and AI Toolkit for your graphics card (several GB)' });
    await this.run(python, ['-m', 'manager', 'install'], { cwd: this.d.toolkit, env, signal, log, onLine: (l) => stage(l, onProgress) });
    if (!existsSync(this.venvPython())) throw new LocalAiError("AI Toolkit's setup didn't finish. The log has the details.");

    // 4. The models, once.
    onProgress({ stage: 'Downloading the models (about 35 GB; this is the long part)' });
    await this.run(this.venvPython(), ['-c', downloadModelsScript()], { cwd: this.d.toolkit, env, signal, log, onLine: (l) => stage(l, onProgress) });
    await this.downloadLearningFiles((p) => onProgress(p), signal);

    await writeFile(this.d.installedMarker, JSON.stringify({ commit: TOOLKIT_COMMIT, at: new Date().toISOString() }));
    return { version: TOOLKIT_COMMIT.slice(0, 12) };
  }

  async uninstall() {
    await this.stopEngine();
    // Personal models (models/) are kept: they are yours and small.
    for (const p of [this.d.toolkit, this.d.hf, this.d.downloads, this.d.training, this.d.engine, this.d.describe, this.d.installedMarker]) {
      await rm(p, { recursive: true, force: true });
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Learning a personal model
  // ---------------------------------------------------------------------------------------------

  // ---------------------------------------------------------------------------------------------
  // The files learning needs, downloaded beforehand (so learning never needs the internet)
  // ---------------------------------------------------------------------------------------------

  private learningFileList(): (DownloadFile & { label: string })[] {
    return LEARNING_FILES.map((f) => ({ url: f.url, dest: join(this.d.toolkit, 'models', ...f.path), size: f.size, sha256: f.sha256, label: f.label }));
  }

  async learningFiles() {
    const files = this.learningFileList();
    const done = (await Promise.all(files.map(downloadedBytes))).reduce((a, b) => a + b, 0);
    const ready = (await Promise.all(files.map(isDownloaded))).every(Boolean);
    return { ready, done, total: LEARNING_DOWNLOAD_BYTES };
  }

  async downloadLearningFiles(onProgress: (p: Progress & { done?: number }) => void, signal: AbortSignal) {
    // What huggingface_hub left behind when its own download of these failed (temporary files, possibly GBs).
    await removeIncomplete(join(this.d.toolkit, 'models', '.cache', 'huggingface', 'download'));
    let before = 0;
    for (const f of this.learningFileList()) {
      onProgress({ stage: `Downloading ${f.label} (${gb(f.size)})` });
      await resumableDownload(f, {
        signal,
        onProgress: (p) => {
          const left = p.speed ? (p.total - p.done) / p.speed : null;
          onProgress({
            done: before + p.done,
            detail:
              p.note ??
              `${gb(p.done, 1)} of ${gb(p.total)} (${Math.floor((p.done / p.total) * 100)}%)${p.speed ? ` · ${(p.speed / 1e6).toFixed(1)} MB/s` : ''}${left !== null && left > 0 ? ` · about ${duration(left)} left` : ''}`,
          });
        },
      });
      before += f.size;
    }
  }

  async train(input: TrainInput, onProgress: (p: Progress) => void, signal: AbortSignal) {
    if (!(await this.learningFiles()).ready) throw new LocalAiError(NEEDS_DOWNLOAD);
    await this.freeCard(); // one graphics card: images being made finish first
    const name = `ps_${input.modelId.replace(/-/g, '').slice(0, 16)}`;
    const base = join(this.d.training, input.modelId);
    const datasetDir = join(base, 'dataset');
    const outputDir = join(base, 'output');
    // Written to stop learning without losing anything (see offlineRunArgs); a leftover one would stop it at once.
    const stopFile = join(base, 'save-and-stop');
    await rm(stopFile, { force: true });
    // Carrying on after a restart: the photos were already read, so go straight back to learning.
    const captioned = join(base, 'captions.done');
    const readBefore = existsSync(captioned) && (await readFile(captioned, 'utf8').catch(() => '')) === String(input.photos.length);
    if (!readBefore) await rm(datasetDir, { recursive: true, force: true });
    await mkdir(datasetDir, { recursive: true });
    await mkdir(outputDir, { recursive: true });
    for (const [i, p] of input.photos.entries()) await writeFile(join(datasetDir, `${String(i + 1).padStart(3, '0')}.${p.ext}`), p.bytes);
    // No internet while learning: everything was downloaded beforehand, so nothing can stall on a download.
    const env = offlineEnv(toolkitEnv(this.root));
    const log = (line: string) => onProgress({ log: line });
    const lowMemory = await this.lowMemory();
    if (lowMemory) log('Low-memory mode: this graphics card has less than 16 GB, so learning is slower.');

    if (!readBefore) {
      // 1. Captions: what is in each photo apart from the person (so the model learns only the person).
      onProgress({ stage: 'Reading your photos' });
      const capFile = join(base, 'caption.json');
      await writeFile(capFile, JSON.stringify(captionJob(datasetDir, CAPTION_PROMPT, 80, lowMemory), null, 1));
      try {
        await this.run(this.venvPython(), offlineRunArgs(capFile), { cwd: this.d.toolkit, env, signal, log, onLine: (l) => stage(l, onProgress) });
      } catch (e) {
        if (signal.aborted) throw e;
        log('Captioning failed; learning from tags only.');
      }
      for (const [i, p] of input.photos.entries()) {
        const txt = join(datasetDir, `${String(i + 1).padStart(3, '0')}.txt`);
        const scene = (await readFile(txt, 'utf8').catch(() => '')).replace(/\s+/g, ' ').trim();
        await writeFile(txt, ['a photo of [trigger]', p.hint, scene].filter(Boolean).join(', '));
      }
      await writeFile(captioned, String(input.photos.length));
    }

    // 2. Learn. AI Toolkit resumes from its last checkpoint if this was interrupted before.
    const learning = 'Learning (this takes a few hours; you can keep using Photo Studio)';
    onProgress({ stage: learning });
    const jobFile = join(base, 'train.json');
    // The model's tokenizer, text encoder, VAE and the training adapter from their downloaded folders, so
    // nothing has to be looked up online.
    const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : null);
    const basePath = hfSnapshot(this.d.hf, BASE_MODEL, read);
    const adapterDir = hfSnapshot(this.d.hf, TRAINING_ADAPTER_REPO, read);
    const adapterPath = adapterDir ? join(adapterDir, TRAINING_ADAPTER_FILE) : null;
    if (!basePath || !existsSync(join(basePath, 'tokenizer')) || !adapterPath || !existsSync(adapterPath))
      throw new LocalAiError("Part of the free image AI's setup is missing on this PC. Open Settings → Free on this PC and set it up again, then press Learn.");
    const spec = { name, datasetDir, outputDir, triggerWord: input.triggerWord, steps: input.steps, lowMemory, basePath, adapterPath };
    await writeFile(jobFile, JSON.stringify(trainingJob(spec), null, 1));
    let triedInternet = false;
    try {
      await this.run(this.venvPython(), offlineRunArgs(jobFile, stopFile), {
        cwd: this.d.toolkit,
        env,
        signal,
        saveAndStop: stopFile,
        log,
        onChunk: (c) => {
          const step = parseProgress(c, input.steps);
          // Steps counting means it's learning, whatever was printed before (e.g. "Caching latents").
          if (step !== null) onProgress({ step, stage: learning });
        },
        onLine: (l) => {
          if (TRIED_INTERNET.test(l)) triedInternet = true;
          stage(l, onProgress);
        },
      });
    } catch (e) {
      if (triedInternet && !signal.aborted) throw new LocalAiError(TRIED_INTERNET_MESSAGE);
      throw e;
    }

    // 3. Keep only the finished weights.
    const file = (await findTrained(spec)) ?? null;
    if (!file) throw new LocalAiError('Learning finished but no model file was written. The log has the details.');
    await mkdir(this.d.models, { recursive: true });
    const dest = join(this.d.models, `${input.modelId}.safetensors`);
    await copyFile(file, dest);
    await rm(base, { recursive: true, force: true });
    return join(this.real.models, `${input.modelId}.safetensors`);
  }

  // ---------------------------------------------------------------------------------------------
  // Describing a person (draft profile)
  // ---------------------------------------------------------------------------------------------

  async describe(photos: { id: string; bytes: Buffer; ext: string }[], onProgress: (p: Progress) => void, signal: AbortSignal) {
    return this.look(photos, DESCRIBE_PROMPT, 300, 'Looking at your photos', onProgress, signal);
  }

  async tag(photos: { id: string; bytes: Buffer; ext: string }[], onProgress: (p: Progress) => void, signal: AbortSignal) {
    return this.look(photos, TAG_PROMPT, 60, 'Tagging your photos', onProgress, signal);
  }

  private visionModel() {
    return hfSnapshot(this.d.hf, VISION_MODEL, (f) => {
      try {
        return readFileSync(f, 'utf8');
      } catch {
        return null;
      }
    });
  }

  async canPlan() {
    const model = this.visionModel();
    return (await this.isInstalled()) && !!model && existsSync(join(model, 'config.json'));
  }

  /** Plans photos with the photo-reading model, text only (PLAN_SCRIPT). Waits for images being made, like tagging. */
  async plan(input: PlanInput, onProgress: (p: Progress) => void, signal: AbortSignal) {
    const model = this.visionModel();
    if (!model) throw new LocalAiError("The photo-reading model isn't on this PC yet. Set up the free AI again in Settings.");
    await this.freeCard();
    await mkdir(this.d.describe, { recursive: true });
    const id = `plan-${Date.now().toString(36)}`;
    const script = join(this.d.describe, `${id}.py`);
    const job = join(this.d.describe, `${id}.json`);
    const out = join(this.d.describe, `${id}.txt`);
    try {
      await writeFile(script, PLAN_SCRIPT);
      await writeFile(job, JSON.stringify({ model, system: input.system, user: input.user, max_new_tokens: input.maxTokens, out }));
      onProgress({ stage: 'Planning each photo' });
      await this.run(this.venvPython(), ['-I', script, job], { cwd: this.d.describe, env: offlineEnv(toolkitEnv(this.root)), signal, log: (l) => onProgress({ log: l }) });
      return await readFile(out, 'utf8');
    } finally {
      for (const f of [script, job, out]) await rm(f, { force: true });
    }
  }

  /** Runs the vision model over photos with one prompt; its answer for each, by photo id. */
  private async look(photos: { id: string; bytes: Buffer; ext: string }[], prompt: string, maxTokens: number, stage: string, onProgress: (p: Progress) => void, signal: AbortSignal) {
    await this.freeCard();
    const dir = join(this.d.describe, Date.now().toString(36));
    await mkdir(dir, { recursive: true });
    try {
      for (const p of photos) await writeFile(join(dir, `${p.id}.${p.ext}`), p.bytes);
      const job = join(this.d.describe, `${Date.now().toString(36)}.json`);
      await writeFile(job, JSON.stringify(captionJob(dir, prompt, maxTokens, await this.lowMemory()), null, 1));
      onProgress({ stage });
      await this.run(this.venvPython(), ['run.py', job], { cwd: this.d.toolkit, env: toolkitEnv(this.root), signal, log: (l) => onProgress({ log: l }) });
      await rm(job, { force: true });
      const out: Record<string, string> = {};
      for (const p of photos) out[p.id] = await readFile(join(dir, `${p.id}.txt`), 'utf8').catch(() => '');
      return out;
    } finally {
      // The copies are temporary: the originals stay in the library.
      await rm(dir, { recursive: true, force: true });
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Making images: AI Toolkit's resident image server, started when first needed and stopped after
  // ten idle minutes so the graphics card is free for games and other apps.
  // ---------------------------------------------------------------------------------------------

  async generate(input: GenerateInput, signal: AbortSignal) {
    this.making++;
    try {
      const engine = await this.ensureEngine(signal);
      this.touch();
      let res: { status: number; text: string };
      try {
        // Plain HTTP with no time limit of its own: an image can take longer than fetch's 5-minute wait for an
        // answer (the first one loads the model; a card short of memory is slower). The engine's own time
        // limit (the signal) still applies.
        res = await postJson(engine.port, '/generate', { 'x-engine-token': engine.token }, generateBody({ ...input, lowMemory: await this.lowMemory() }), signal);
      } catch (e) {
        if (signal.aborted) throw e;
        throw await this.whyFailed(engine.proc, e);
      } finally {
        this.touch();
      }
      let info: { status?: string; error?: string; results?: { path: string }[] } | null = null;
      try {
        info = JSON.parse(res.text);
      } catch {}
      if (res.status !== 200 || info?.status !== 'done' || !info.results?.[0]?.path) {
        const why = String(info?.error ?? `it answered ${res.status}`);
        throw new LocalAiError(`The image AI on this PC couldn't make the image: ${explain(why)}`);
      }
      return await this.collect(info.results[0].path);
    } finally {
      this.making--;
    }
  }

  private async collect(path: string) {
    const bytes = await readFile(path);
    await rm(path, { force: true }).catch(() => {});
    return bytes;
  }

  /**
   * Why a request to the image server failed, in plain words, from whether it stopped and its log. Either way
   * the server is stopped and forgotten, so the next try starts a fresh one (a crashed server on Windows can
   * hang on with nothing listening, which turned every retry into the same "connection refused").
   */
  private async whyFailed(proc: ChildProcess, e: any) {
    await new Promise((r) => setTimeout(r, 1500));
    const code = String(e?.code ?? e?.cause?.code ?? '');
    const tail = (await readFile(join(this.root, 'logs', 'image-server.log'), 'utf8').catch(() => '')).slice(-6000);
    const exited = proc.exitCode !== null || !!proc.signalCode;
    if (this.engine?.proc === proc) this.engine = null;
    if (!exited) killTree(proc.pid);
    const reason = lastError(tail);
    const err = new LocalAiError(
      exited || code === 'ECONNREFUSED' || code === 'ECONNRESET'
        ? `The image AI on this PC crashed while making this image. ${reason ? explain(reason) : 'Its log gives no reason.'}`
        : `Photo Studio lost the connection to the image AI on this PC (${code || scrub(String(e?.message ?? e)).slice(0, 80)}). ${reason ? explain(reason) : ''}`.trim(),
    );
    err.log = tail;
    return err;
  }

  /** Free the graphics card for learning or tagging: let images being made finish, then stop the image server. */
  private async freeCard() {
    for (let i = 0; this.making > 0 && i < 1800; i++) await new Promise((r) => setTimeout(r, 1000));
    await this.stopEngine();
  }

  private touch() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => (this.making ? this.touch() : void this.stopEngine()), ENGINE_IDLE_MS);
    this.idleTimer.unref();
  }

  private async ensureEngine(signal: AbortSignal) {
    if (this.engine && this.engine.proc.exitCode === null) return this.engine;
    this.engineStarting ??= this.startEngine(signal).finally(() => (this.engineStarting = null));
    return this.engineStarting;
  }

  private async startEngine(signal: AbortSignal) {
    await mkdir(this.d.engine, { recursive: true });
    const endpoint = join(this.d.engine, 'engine.json');
    await rm(endpoint, { force: true });
    const token = randomBytes(24).toString('base64url');
    const jobFile = join(this.d.engine, 'engine-job.json');
    await writeFile(jobFile, JSON.stringify(engineJob(this.d.engine, token), null, 1));
    const logFile = join(this.root, 'logs', 'image-server.log');
    await mkdir(join(this.root, 'logs'), { recursive: true });
    const proc = spawn(this.venvPython(), ['run.py', jobFile], { cwd: this.d.toolkit, env: toolkitEnv(this.root), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = createWriteStream(logFile, { flags: 'a' });
    proc.stdout?.pipe(out);
    proc.stderr?.pipe(out);
    const deadline = Date.now() + 5 * 60_000;
    while (Date.now() < deadline) {
      if (signal.aborted) break;
      if (proc.exitCode !== null) throw new LocalAiError('The image AI on this PC stopped while starting. Open the log folder for details (local-ai\\logs).');
      const info = await readFile(endpoint, 'utf8').then(JSON.parse).catch(() => null);
      if (info?.port) {
        this.engine = { proc, port: Number(info.port), token };
        return this.engine;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    killTree(proc.pid);
    throw new LocalAiError("The image AI on this PC didn't start in time. Try again; the log folder has details.");
  }

  async stopEngine() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const e = this.engine;
    this.engine = null;
    if (e && e.proc.exitCode === null) {
      killTree(e.proc.pid);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  // ---------------------------------------------------------------------------------------------

  private run(
    cmd: string,
    args: string[],
    o: {
      cwd: string;
      env?: NodeJS.ProcessEnv;
      signal: AbortSignal;
      log: (l: string) => void;
      onLine?: (l: string) => void;
      onChunk?: (c: string) => void;
      keepOutput?: boolean;
      /** On abort, write this file and give the process time to save and stop by itself first. */
      saveAndStop?: string;
    },
  ) {
    return new Promise<{ output: string }>((resolve, reject) => {
      if (o.signal.aborted) return reject(new LocalAiError('Cancelled.'));
      const logFile = join(this.root, 'logs', 'setup-and-learning.log');
      // The AI's programs keep their temporary files in its own folder (toolkitEnv).
      try {
        mkdirSync(join(this.root, 'tmp'), { recursive: true });
      } catch {
        /* made by whoever needs it */
      }
      const proc = spawn(cmd, args, { cwd: o.cwd, env: o.env ?? toolkitEnv(this.root), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '';
      let partial = '';
      const onData = (b: Buffer) => {
        const text = b.toString('utf8');
        if (o.keepOutput) output += text;
        o.onChunk?.(text);
        void mkdir(join(this.root, 'logs'), { recursive: true }).then(() => appendFile(logFile, scrub(text)).catch(() => {}));
        partial += text;
        const lines = partial.split(/\r?\n|\r/);
        partial = lines.pop() ?? '';
        for (const l of lines) {
          const line = scrub(l.trim());
          if (!line) continue;
          o.log(line.slice(0, 400));
          o.onLine?.(line);
        }
      };
      proc.stdout?.on('data', onData);
      proc.stderr?.on('data', onData);
      let killTimer: NodeJS.Timeout | undefined;
      const abort = () => {
        if (!o.saveAndStop) return killTree(proc.pid);
        o.log('Saving progress, then stopping');
        void writeFile(o.saveAndStop, '').catch(() => killTree(proc.pid));
        killTimer = setTimeout(() => killTree(proc.pid), SAVE_AND_STOP_MS);
      };
      o.signal.addEventListener('abort', abort, { once: true });
      proc.on('error', (e) => reject(new LocalAiError(`Couldn't start ${cmd.split(/[\\/]/).pop()}: ${e.message}`)));
      proc.on('close', (code) => {
        clearTimeout(killTimer);
        o.signal.removeEventListener('abort', abort);
        if (o.signal.aborted) reject(new LocalAiError('Cancelled.'));
        else if (code === 0) resolve({ output });
        else reject(new LocalAiError(`${cmd.split(/[\\/]/).pop()} stopped with an error (code ${code}). The log has the details.`));
      });
    });
  }
}

/** Deletes temporary download files (*.incomplete) left in a folder. */
async function removeIncomplete(dir: string) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []);
  for (const e of entries) if (e.isFile() && e.name.endsWith('.incomplete')) await rm(join(e.parentPath, e.name), { force: true }).catch(() => {});
}

const gb = (bytes: number, digits = 1) => `${(bytes / 1e9).toFixed(digits)} GB`;
function duration(sec: number) {
  const min = Math.round(sec / 60);
  if (min < 1) return 'less than a minute';
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

function stage(line: string, onProgress: (p: Progress) => void) {
  const s = stageFromLine(line);
  if (s) onProgress({ stage: s });
}

/** Windows' own tar (it reads ZIP files); a Git-for-Windows tar earlier on PATH can't. */
function systemTar() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  const p = join(root, 'System32', 'tar.exe');
  return existsSync(p) ? p : 'tar';
}

function killTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
  else {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
}

const LONG_PATHS =
  "Photo Studio's folder is too deep inside this PC's folders for the free AI while Windows' long paths are off. Open Settings → Storage & backup and click Turn on long paths (Windows asks for permission), or move Photo Studio to a shorter folder such as C:\\Photo Studio. Then set it up again.";

async function download(url: string, dest: string, signal: AbortSignal) {
  const res = await fetch(url, { signal, redirect: 'follow' });
  if (!res.ok || !res.body) throw new LocalAiError(`Download failed (HTTP ${res.status}) from ${new URL(url).host}. Check the internet connection and try again.`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body as any), createWriteStream(tmp), { signal });
  if ((await stat(tmp)).size < 1000) throw new LocalAiError(`The download from ${new URL(url).host} was empty. Try again.`);
  await rename(tmp, dest);
}

/** The finished LoRA: "<name>.safetensors" (or "<name>_LoRA…"), else the newest checkpoint. */
async function findTrained(spec: { name: string; outputDir: string }) {
  const expected = trainedFile(spec);
  if (existsSync(expected)) return expected;
  const dir = join(spec.outputDir, spec.name);
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.startsWith(spec.name) && f.endsWith('.safetensors'));
  const final = files.find((f) => !/_\d{9}\.safetensors$/.test(f));
  if (final) return join(dir, final);
  const newest = files.sort().pop();
  return newest ? join(dir, newest) : null;
}

/** POST JSON to the image server on this PC and read the whole answer, with no time limit but the signal. */
function postJson(port: number, path: string, headers: Record<string, string>, body: unknown, signal: AbortSignal) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'content-length': data.length }, signal },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', reject);
      },
    );
    req.setTimeout(0);
    req.on('error', reject);
    req.end(data);
  });
}

/** The last line of a log that looks like an error. */
export function lastError(log: string): string | null {
  const lines = log.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).filter((l) => !STACK_FRAME.test(l));
  // The clearest kind of line first: a named error with its message, then anything that says what went wrong.
  for (const want of [NAMED_ERROR, /out of memory|fatal|access violation|segmentation fault|killed|CUDA error|cuDNN|device-side/i]) {
    for (let i = lines.length - 1; i >= 0; i--) if (want.test(lines[i])) return scrub(lines[i]).slice(0, 300);
  }
  return null;
}

/** "RuntimeError: CUDA error: out of memory", "torch.OutOfMemoryError: …", "Windows fatal exception: access violation". */
const NAMED_ERROR = /^(?:[\w.]*(?:Error|Exception)|Windows fatal exception|Fatal Python error)\b.*:\s*\S/;
/** Stack lines with no reason in them: native frames ("00007FF8… KERNELBASE.dll!RaiseException"), Python frames, "Traceback". */
const STACK_FRAME = /^(?:[0-9A-F]{8,}|\[?<unknown file>|File "|Traceback \(most recent|at\s+\S+\s*\(|\^+$|Thread 0x|Current thread 0x|Stack \(most recent)|\.(?:dll|pyd|so|exe)!|@ <unknown line/i;

/** A known reason in plain words, with the original kept for the report. */
export function explain(why: string): string {
  const w = scrub(why).slice(0, 300);
  if (/out of memory|CUDA_ERROR_OUT_OF_MEMORY|OutOfMemoryError/i.test(w))
    return `The graphics card ran out of memory. Close games or other apps using it; Photo Studio tries again by itself. (${w})`;
  if (/no kernel image|CUDA driver|driver version/i.test(w)) return `The NVIDIA driver needs updating. (${w})`;
  if (/access violation|segmentation fault|fatal exception/i.test(w)) return `It crashed inside the graphics software; Photo Studio restarts it and tries again by itself. (${w})`;
  return w;
}
