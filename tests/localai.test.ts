import { describe, expect, it } from 'vitest';
import {
  BASE_MODEL,
  TOOLKIT_COMMIT,
  TOOLKIT_ZIP_URL,
  captionJob,
  engineJob,
  generateBody,
  mergeDescriptions,
  parseDescription,
  parseProgress,
  toolkitEnv,
  trainedFile,
  trainingJob,
} from '../server/localai/toolkit';
import { gpuVerdict } from '../server/localai/service';

describe('AI Toolkit job files', () => {
  const spec = { name: 'ps_abc', datasetDir: '/d/dataset', outputDir: '/d/output', triggerWord: 'zxqwerty', steps: 2500 };

  it('learns a LoRA on Z-Image Turbo with the training adapter, sized for a 16 GB card', () => {
    const p = trainingJob(spec).config.process[0];
    expect(p.type).toBe('diffusion_trainer');
    expect(p.trigger_word).toBe('zxqwerty');
    expect(p.model).toMatchObject({ name_or_path: BASE_MODEL, arch: 'zimage:turbo', quantize: true, quantize_te: true, low_vram: true });
    expect(p.model.assistant_lora_path).toBe('ostris/zimage_turbo_training_adapter/zimage_turbo_training_adapter_v2.safetensors');
    expect(p.train).toMatchObject({ steps: 2500, batch_size: 1, gradient_checkpointing: true, disable_sampling: true, train_text_encoder: false });
    expect(p.datasets[0]).toMatchObject({ folder_path: '/d/dataset', default_caption: 'a photo of [trigger]', caption_ext: 'txt', flip_x: false });
    expect(p.save.push_to_hub).toBe(false);
    expect(trainedFile(spec).replace(/\\/g, '/')).toBe('/d/output/ps_abc/ps_abc.safetensors');
  });

  it('runs the image server on 127.0.0.1 only, with a token, and asks for 9-step turbo images', () => {
    const e = engineJob('/d/engine', 'tok').config.process[0];
    expect(e).toMatchObject({ type: 'InferenceEngine', engine: { host: '127.0.0.1', token: 'tok', job_folder: '/d/engine' } });
    const g = generateBody({ prompt: 'p', width: 832, height: 1216, seed: 7, loraFile: '/m/x.safetensors' });
    expect(g.model).toMatchObject({ arch: 'zimage', loras: [{ path: '/m/x.safetensors', strength: 1 }] });
    expect(g.sample).toMatchObject({ num_inference_steps: 9, guidance_scale: 1, width: 832, height: 1216, seed: 7 });
    expect(generateBody({ prompt: 'p', width: 1, height: 1, seed: 1, loraFile: null }).model.loras).toEqual([]);
    expect(captionJob('/x', 'prompt', 80).config.process[0]).toMatchObject({ type: 'Qwen3VLCaptioner', caption: { path_to_caption: '/x', recaption: true } });
  });

  it('downloads AI Toolkit at a pinned commit, and never hands it this app\'s secrets', () => {
    expect(TOOLKIT_ZIP_URL).toBe(`https://codeload.github.com/ostris/ai-toolkit/zip/${TOOLKIT_COMMIT}`);
    expect(TOOLKIT_COMMIT).toMatch(/^[0-9a-f]{40}$/);
    const env = toolkitEnv('/root/local-ai', { PATH: '/usr/bin', MASTER_KEY: 'secret', DATABASE_URL: 'postgres://x', ELECTRON_RUN_AS_NODE: '1', PYTHONPATH: '/evil' });
    expect(env.MASTER_KEY).toBeUndefined();
    expect(env.DATABASE_URL).toBeUndefined();
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.PYTHONPATH).toBeUndefined();
    expect(env.HF_HOME?.replace(/\\/g, '/')).toBe('/root/local-ai/hf-cache');
    expect(env.HF_HUB_DISABLE_TELEMETRY).toBe('1');
    // AI Toolkit's own downloads go through the same (short) folder.
    expect(env.MODELS_PATH?.replace(/\\/g, '/')).toBe('/root/local-ai/ai-toolkit/models');
  });
});

describe('reading AI Toolkit output', () => {
  it('reads training progress from the progress bar', () => {
    expect(parseProgress('ps_abc:  14%|█▍        | 350/2500 [10:01<1:01:00,  1.70s/it, lr: 1.0e-04 loss: 4.1e-01]', 2500)).toBe(350);
    expect(parseProgress('caching 3/12 [00:01', 2500)).toBeNull();
    expect(parseProgress('\r 1/2500 [\r 2/2500 [', 2500)).toBe(2);
  });

  it('turns per-photo descriptions into one draft profile', () => {
    const close = parseDescription('gender: man\nage: late 40s\nhair: short dark hair\nfacial hair: full beard\nbuild: unknown\nfeatures: Unknown.');
    expect(close).toEqual({ gender: 'man', age: 'late 40s', hair: 'short dark hair', facialHair: 'full beard' });
    const full = parseDescription('- gender: man\n- build: slim\n- height: tall\n- hair: dark hair');
    const merged = mergeDescriptions([
      { framing: 'close-up', fields: close },
      { framing: 'full-body', fields: full },
      { framing: 'half-body', fields: { build: 'athletic', gender: 'man' } },
    ]);
    // Face details from the close-up, body details from the full-body photo.
    expect(merged).toMatchObject({ gender: 'man', hair: 'short dark hair', build: 'slim', height: 'tall', facialHair: 'full beard' });
  });

  it('explains whether the graphics card can do it', () => {
    expect(gpuVerdict({ name: 'NVIDIA RTX PRO 2000 Blackwell', memoryMb: 16303, driver: null }).ok).toBe(true);
    expect(gpuVerdict({ name: 'NVIDIA RTX PRO 2000 Blackwell Laptop GPU', memoryMb: 8188, driver: null })).toMatchObject({ ok: false, canTry: true });
    expect(gpuVerdict(null)).toMatchObject({ ok: false, canTry: false });
    expect(gpuVerdict(null).message).toMatch(/No NVIDIA graphics card/);
  });

  it('runs in low-memory mode on cards under 16 GB', () => {
    const spec = { name: 'ps_x', datasetDir: 'd', outputDir: 'o', triggerWord: 'ohwx', steps: 2500 };
    const normal = trainingJob(spec).config.process[0];
    expect(normal.model.layer_offloading).toBeUndefined();
    expect(normal.datasets[0].resolution).toEqual([768, 1024]);
    const low = trainingJob({ ...spec, lowMemory: true }).config.process[0];
    expect(low.model).toMatchObject({ layer_offloading: true, layer_offloading_transformer_percent: 1, low_vram: true });
    expect(low.datasets[0].resolution).toEqual([512, 768]);
    const img = { prompt: 'p', width: 832, height: 1216, seed: 1, loraFile: null };
    expect(generateBody(img).model.layer_offloading).toBeUndefined();
    expect(generateBody({ ...img, lowMemory: true }).model).toMatchObject({ layer_offloading: true, layer_offloading_text_encoder_percent: 1 });
    expect(captionJob('d', 'x', 80, true).config.process[0].caption.low_vram).toBe(true);
  });
});

describe('learning never downloads', () => {
  it('runs AI Toolkit with offline mode switched on inside Python, with the job path intact', async () => {
    const { spawnSync } = await import('node:child_process');
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { offlineRunArgs, TRIED_INTERNET } = await import('../server/localai/toolkit');
    if (spawnSync('python3', ['--version']).status !== 0) return; // no Python here
    const dir = mkdtempSync(join(tmpdir(), 'ps-run-'));
    writeFileSync(join(dir, 'run.py'), 'import os, sys\nprint(os.environ.get("HF_HUB_OFFLINE"), os.environ.get("TRANSFORMERS_OFFLINE"), sys.argv[1], __name__)\n');
    const job = 'C:\\Users\\some one\\AppData\\Local\\PSAI-1\\training\\x "y"\\train.json';
    const r = spawnSync('python3', offlineRunArgs(job), { cwd: dir, env: { PATH: process.env.PATH }, encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.stdout.trim()).toBe(`1 1 ${job} __main__`);
    expect(TRIED_INTERNET.test('RuntimeError: Task error: File reconstruction error: CAS Client Error: Request middleware error')).toBe(true);
    expect(TRIED_INTERNET.test('Loading transformer')).toBe(false);
  });
});

describe('learning saves before it stops', () => {
  it('saves the model at the step it reached, then stops, when the stop file appears', async () => {
    const { spawnSync } = await import('node:child_process');
    const { existsSync, mkdirSync, mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { offlineRunArgs } = await import('../server/localai/toolkit');
    if (spawnSync('python3', ['--version']).status !== 0) return; // no Python here
    const dir = mkdtempSync(join(tmpdir(), 'ps-stop-'));
    const stop = join(dir, 'save-and-stop');
    // A stand-in for AI Toolkit: run.py, toolkit.job.get_job and a trainer that calls end_step_hook each step.
    mkdirSync(join(dir, 'toolkit'));
    writeFileSync(join(dir, 'toolkit', '__init__.py'), '');
    writeFileSync(
      join(dir, 'toolkit', 'job.py'),
      [
        'import os, sys',
        'class P:',
        '    step_num = 0',
        '    optimizer = None',
        '    def end_step_hook(self): print("hook", self.step_num)',
        '    def save(self, step=None): print("save", step)',
        '    def run(self):',
        '        for step in range(10):',
        '            self.step_num = step + 1',
        '            if step == 3: open(os.environ["STOP_AT_4"], "w").close()',
        '            self.end_step_hook()',
        'class J:',
        '    def __init__(self): self.process = [P()]',
        '    def run(self): self.process[0].run()',
        'def get_job(config, name=None): return J()',
      ].join('\n'),
    );
    writeFileSync(
      join(dir, 'run.py'),
      [
        'import sys, os',
        'sys.path.insert(0, os.getcwd())',
        'from toolkit.job import get_job',
        'try:',
        '    get_job(sys.argv[1]).run()',
        'except KeyboardInterrupt:',
        '    print("Job stopped")',
        '    sys.exit(0)',
      ].join('\n'),
    );
    const r = spawnSync('python3', offlineRunArgs('job.json', stop), { cwd: dir, env: { PATH: process.env.PATH, STOP_AT_4: stop }, encoding: 'utf8' });
    expect(r.stderr).toBe('');
    const out = r.stdout.trim().split('\n').filter(Boolean);
    expect(out).toEqual(['hook 1', 'hook 2', 'hook 3', 'hook 4', '', 'Saving at step 4 before stopping', 'save 4', 'Saved at step 4; stopping', 'Job stopped'].filter(Boolean));
    expect(existsSync(stop)).toBe(true);
    // Without a stop file it runs to the end and never saves early.
    const all = spawnSync('python3', offlineRunArgs('job.json', join(dir, 'other')), { cwd: dir, env: { PATH: process.env.PATH, STOP_AT_4: join(dir, 'unused') }, encoding: 'utf8' });
    expect(all.stdout).toContain('hook 10');
    expect(all.stdout).not.toContain('save');
  });
});

describe('learning uses the downloaded model folders', () => {
  it('points the tokenizer, text encoder, VAE and adapter at their local copies', async () => {
    const { hfSnapshot, trainingJob, BASE_MODEL } = await import('../server/localai/toolkit');
    const files: Record<string, string> = { [`/hf/hub/models--Tongyi-MAI--Z-Image-Turbo/refs/main`]: 'f332072aa78be7aecdf3ee76d5c247082da564a6\n' };
    const read = (f: string) => files[f.replace(/\\/g, '/')] ?? null;
    expect(hfSnapshot('/hf', BASE_MODEL, read)?.replace(/\\/g, '/')).toBe('/hf/hub/models--Tongyi-MAI--Z-Image-Turbo/snapshots/f332072aa78be7aecdf3ee76d5c247082da564a6');
    expect(hfSnapshot('/hf', 'ostris/missing', read)).toBeNull();
    const job = trainingJob({ name: 'x', datasetDir: '/d', outputDir: '/o', triggerWord: 'zxabc12', steps: 10, basePath: '/snap', adapterPath: '/snap2/a.safetensors' });
    const model = (job.config.process[0] as any).model;
    // The image model itself still comes from the 12.3 GB file downloaded for learning.
    expect(model).toMatchObject({ name_or_path: BASE_MODEL, extras_name_or_path: '/snap', assistant_lora_path: '/snap2/a.safetensors' });
  });
});

describe('disk space used by the free AI', () => {
  it('measures the real folder behind a link (a junction on Windows), counting each file once', async () => {
    const { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { folderBytes } = await import('../server/localai/service');
    const base = mkdtempSync(join(tmpdir(), 'ps-disk-'));
    const real = join(base, 'PSAI-abc123');
    mkdirSync(join(real, 'hf-cache', 'blobs'), { recursive: true });
    mkdirSync(join(real, 'hf-cache', 'snapshots'), { recursive: true });
    writeFileSync(join(real, 'hf-cache', 'blobs', 'big'), Buffer.alloc(5000));
    writeFileSync(join(real, 'small'), Buffer.alloc(100));
    // A snapshot links to its blob: not counted twice.
    symlinkSync(join(real, 'hf-cache', 'blobs', 'big'), join(real, 'hf-cache', 'snapshots', 'big'));
    // Where Photo Studio looks is a link to the real folder.
    symlinkSync(real, join(base, 'local-ai'), 'junction');
    expect(await folderBytes(join(base, 'local-ai'))).toBe(5100);
    expect(await folderBytes(join(base, 'missing'))).toBe(0);
  });
});

describe('when the image AI on this PC fails', () => {
  it('finds the last error in its log and says it in plain words', async () => {
    const { lastError, explain } = await import('../server/localai/real');
    const log = ['Loading model', 'step 3/9', 'Traceback (most recent call last):', '  File "x.py"', 'torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 2.00 GiB', ''].join('\n');
    const why = lastError(log)!;
    expect(why).toMatch(/OutOfMemoryError/);
    expect(explain(why)).toMatch(/^The graphics card ran out of memory\. .*tries again by itself/);
    expect(explain('RuntimeError: CUDA driver version is insufficient')).toMatch(/^The NVIDIA driver needs updating/);
    expect(lastError('all fine\nstep 9/9')).toBeNull();
  });
});
