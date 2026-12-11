// A fast stand-in for the free on-this-PC image AI: no downloads, no graphics card, no Python.
// Used by the tests and the screenshot run (LOCAL_AI_RUNTIME=fake). Images are flat placeholders.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { portraitSvg } from '../engines/stub-art';
import type { GenerateInput, LocalRuntime, PlanInput, Progress, TrainInput } from './runtime';
import { dirs, LEARNING_DOWNLOAD_BYTES, NEEDS_DOWNLOAD } from './toolkit';

/** Test hooks. */
export const fakeControl = {
  stepDelayMs: 2,
  failInstall: false,
  failTrain: false,
  /** The learning download fails with this message (null: it works). */
  failDownload: null as string | null,
  /** How many simulated progress steps the learning download takes. */
  downloadSteps: 5,
  gpu: { name: 'NVIDIA RTX PRO 2000 Blackwell (simulated)', memoryMb: 16303, driver: '590.00' } as null | { name: string; memoryMb: number; driver: string | null },
  /** What the simulated vision model "sees" in each photo. */
  description: 'gender: man\nage: late 40s\nheight: tall\nbuild: lean, athletic build\nface: oval face, strong jaw\neyes: brown eyes, straight brows\nhair: short dark-brown hair, receding at the temples\nfacial hair: short salt-and-pepper beard\nskin: light olive skin with fine lines\nposture: upright, relaxed\nfeatures: unknown',
  /** What the simulated vision model answers when tagging, by photo index (cycles). */
  tagAnswers: [
    'framing: close-up\nangle: front\nexpression: smiling\nlight: indoor',
    'framing: waist-up\nangle: three-quarter\nexpression: neutral\nlight: outdoor',
    'framing: full-body\nangle: front\nexpression: smiling\nlight: outdoor',
  ],
  failTag: false,
  /** The next this many images fail, as if the image AI had stopped. */
  failGenerate: 0,
  tagged: 0,
  /** What the simulated planner answers (null: a plan with one numbered pose per photo); failPlan makes it fail. */
  planAnswer: null as string | null,
  failPlan: false,
  planned: [] as PlanInput[],
  generated: [] as GenerateInput[],
  trained: [] as { modelId: string; photos: number; triggerWord: string; steps: number }[],
};

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Error('Cancelled.'));
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new Error('Cancelled.'));
    }, { once: true });
  });

export class FakeRuntime implements LocalRuntime {
  kind = 'fake' as const;
  private d: ReturnType<typeof dirs>;
  constructor(root: string) {
    this.d = dirs(root);
  }

  async gpu() {
    return fakeControl.gpu;
  }

  async canPlan() {
    return this.isInstalled();
  }

  async plan(input: PlanInput, onProgress: (p: Progress) => void, signal: AbortSignal) {
    onProgress({ stage: 'Planning each photo' });
    await wait(fakeControl.stepDelayMs, signal);
    fakeControl.planned.push(input);
    if (fakeControl.failPlan) throw new Error('The planner on this PC ran out of memory.');
    if (fakeControl.planAnswer !== null) return fakeControl.planAnswer;
    const n = Number(input.user.match(/Number of photos: (\d+)/)?.[1] ?? 1);
    const photos = Array.from({ length: n }, (_, i) => ({
      name: `Planned pose ${i + 1}`,
      description: `The person holds planned pose ${i + 1} on a quiet beach at sunrise, their whole body from head to feet in the frame, wearing a plain grey t-shirt.`,
    }));
    return JSON.stringify({ name: 'Planned set', photos });
  }

  async isInstalled() {
    return existsSync(this.d.installedMarker);
  }

  async install(onProgress: (p: Progress) => void, signal: AbortSignal) {
    for (const stage of ['Downloading AI Toolkit', 'Getting Python', 'Installing PyTorch and AI Toolkit for your graphics card (several GB)', 'Downloading the models (about 35 GB; this is the long part)']) {
      onProgress({ stage, log: `[simulated] ${stage}` });
      await wait(fakeControl.stepDelayMs, signal);
    }
    if (fakeControl.failInstall) throw new Error('Simulated install failure.');
    await mkdir(this.d.root, { recursive: true });
    await writeFile(this.d.installedMarker, JSON.stringify({ commit: 'simulated', at: new Date().toISOString() }));
    await this.downloadLearningFiles(onProgress, signal);
    return { version: 'simulated' };
  }

  async uninstall() {
    await rm(this.d.installedMarker, { force: true });
    await rm(this.learnMarker(), { force: true });
  }

  private learnMarker() {
    return join(this.d.root, 'learning-files.simulated');
  }

  async learningFiles() {
    const done = existsSync(this.learnMarker()) ? Number(await readFile(this.learnMarker(), 'utf8')) || 0 : 0;
    return { ready: done >= LEARNING_DOWNLOAD_BYTES, done, total: LEARNING_DOWNLOAD_BYTES };
  }

  async downloadLearningFiles(onProgress: (p: Progress & { done?: number }) => void, signal: AbortSignal) {
    await mkdir(this.d.root, { recursive: true });
    let { done } = await this.learningFiles();
    onProgress({ stage: 'Downloading the image model for learning (12.3 GB)' });
    const step = Math.ceil(LEARNING_DOWNLOAD_BYTES / fakeControl.downloadSteps);
    while (done < LEARNING_DOWNLOAD_BYTES) {
      await wait(fakeControl.stepDelayMs, signal).catch(() => {
        throw new Error('Paused.');
      });
      if (fakeControl.failDownload) throw new Error(fakeControl.failDownload);
      done = Math.min(LEARNING_DOWNLOAD_BYTES, done + step);
      await writeFile(this.learnMarker(), String(done));
      onProgress({ done, detail: `${(done / 1e9).toFixed(1)} GB of 12.3 GB (simulated)` });
    }
  }

  async train(input: TrainInput, onProgress: (p: Progress) => void, signal: AbortSignal) {
    if (!(await this.learningFiles()).ready) throw new Error(NEEDS_DOWNLOAD);
    onProgress({ stage: 'Reading your photos' });
    await wait(fakeControl.stepDelayMs, signal);
    onProgress({ stage: 'Learning (this takes a few hours; you can keep using Photo Studio)' });
    const ticks = 5;
    for (let i = 1; i <= ticks; i++) {
      await wait(fakeControl.stepDelayMs, signal);
      onProgress({ step: Math.round((input.steps * i) / ticks), log: `[simulated] step ${Math.round((input.steps * i) / ticks)}/${input.steps}` });
    }
    if (fakeControl.failTrain) throw new Error('Simulated training failure.');
    await mkdir(this.d.models, { recursive: true });
    const file = join(this.d.models, `${input.modelId}.safetensors`);
    const digest = createHash('sha256');
    for (const p of input.photos) digest.update(p.bytes);
    await writeFile(file, `simulated personal model for ${input.triggerWord}: ${digest.digest('hex')}`);
    fakeControl.trained.push({ modelId: input.modelId, photos: input.photos.length, triggerWord: input.triggerWord, steps: input.steps });
    return file;
  }

  async describe(photos: { id: string }[], onProgress: (p: Progress) => void, signal: AbortSignal) {
    onProgress({ stage: 'Looking at your photos' });
    await wait(fakeControl.stepDelayMs, signal);
    return Object.fromEntries(photos.map((p) => [p.id, fakeControl.description]));
  }

  async tag(photos: { id: string }[], onProgress: (p: Progress) => void, signal: AbortSignal) {
    onProgress({ stage: 'Tagging your photos' });
    await wait(fakeControl.stepDelayMs, signal);
    if (fakeControl.failTag) throw new Error('Simulated tagging failure.');
    fakeControl.tagged += photos.length;
    return Object.fromEntries(photos.map((p, i) => [p.id, fakeControl.tagAnswers[i % fakeControl.tagAnswers.length]]));
  }

  async generate(input: GenerateInput, signal: AbortSignal) {
    await wait(fakeControl.stepDelayMs, signal);
    if (fakeControl.failGenerate > 0) {
      fakeControl.failGenerate--;
      throw new Error('The image AI on this PC stopped while making this image (exit code 1). The graphics card ran out of memory.');
    }
    if (input.loraFile) await readFile(input.loraFile); // the personal model must exist
    fakeControl.generated.push(input);
    const h = createHash('sha256').update(input.prompt).update(String(input.seed)).digest();
    return sharp(Buffer.from(portraitSvg(input.width, input.height, h))).png().toBuffer();
  }

  async stopEngine() {}
}
