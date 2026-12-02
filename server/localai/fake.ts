// A fast stand-in for the free on-this-PC image AI: no downloads, no graphics card, no Python.
// Used by the tests and the screenshot run (LOCAL_AI_RUNTIME=fake). Images are flat placeholders.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import type { GenerateInput, LocalRuntime, Progress, TrainInput } from './runtime';
import { dirs } from './toolkit';

/** Test hooks. */
export const fakeControl = {
  stepDelayMs: 2,
  failInstall: false,
  failTrain: false,
  gpu: { name: 'NVIDIA RTX PRO 2000 Blackwell (simulated)', memoryMb: 16303, driver: '590.00' } as null | { name: string; memoryMb: number; driver: string | null },
  /** What the simulated vision model "sees" in each photo. */
  description: 'gender: man\nage: late 40s\nheight: tall\nbuild: lean, athletic build\nface: oval face, strong jaw\neyes: brown eyes, straight brows\nhair: short dark-brown hair, receding at the temples\nfacial hair: short salt-and-pepper beard\nskin: light olive skin with fine lines\nposture: upright, relaxed\nfeatures: unknown',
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
    return { version: 'simulated' };
  }

  async uninstall() {
    await rm(this.d.installedMarker, { force: true });
  }

  async train(input: TrainInput, onProgress: (p: Progress) => void, signal: AbortSignal) {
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

  async generate(input: GenerateInput, signal: AbortSignal) {
    await wait(fakeControl.stepDelayMs, signal);
    if (input.loraFile) await readFile(input.loraFile); // the personal model must exist
    fakeControl.generated.push(input);
    const h = createHash('sha256').update(input.prompt).update(String(input.seed)).digest();
    return sharp({ create: { width: input.width, height: input.height, channels: 3, background: { r: 120 + (h[0] % 60), g: 110 + (h[1] % 60), b: 100 + (h[2] % 60) } } })
      .png()
      .toBuffer();
  }

  async stopEngine() {}
}
