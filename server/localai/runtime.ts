import { config } from '../config';

export interface GpuInfo {
  name: string;
  memoryMb: number;
  driver: string | null;
}

export interface Progress {
  stage?: string;
  step?: number;
  /** What exactly is happening now, in plain words (a download's size and speed, a step count). */
  detail?: string;
  /** A line of output for the troubleshooting log (already free of secrets). */
  log?: string;
}

export interface TrainInput {
  modelId: string;
  triggerWord: string;
  steps: number;
  /** Real photos to learn from: exact bytes, with a caption hint from their tags. */
  photos: { id: string; bytes: Buffer; ext: string; hint: string }[];
}

export interface GenerateInput {
  prompt: string;
  width: number;
  height: number;
  seed: number;
  loraFile: string | null;
}

export interface PlanInput {
  system: string;
  user: string;
  maxTokens: number;
}

/**
 * The free on-this-PC image AI. `real` drives AI Toolkit on Windows with an NVIDIA card; `fake` is a
 * fast simulation (no downloads, no graphics card) used by tests and screenshots.
 */
export interface LocalRuntime {
  kind: 'real' | 'fake';
  gpu(): Promise<GpuInfo | null>;
  isInstalled(): Promise<boolean>;
  install(onProgress: (p: Progress) => void, signal: AbortSignal): Promise<{ version: string }>;
  /** The files learning needs (LEARNING_FILES): how much is on disk, and whether all of it is checked. */
  learningFiles(): Promise<{ ready: boolean; done: number; total: number }>;
  /** Downloads them, carrying on from where it got to. Needs the internet; nothing else does this. */
  downloadLearningFiles(onProgress: (p: Progress & { done?: number }) => void, signal: AbortSignal): Promise<void>;
  /** Learns a personal model, without the internet; resolves with the path of the finished weights file. */
  train(input: TrainInput, onProgress: (p: Progress) => void, signal: AbortSignal): Promise<string>;
  /** Describes the person in each photo ("label: value" lines), for a draft profile. */
  describe(photos: { id: string; bytes: Buffer; ext: string }[], onProgress: (p: Progress) => void, signal: AbortSignal): Promise<Record<string, string>>;
  /** Tags each photo (TAG_PROMPT's lines: framing, angle, expression, light), as text for parseTags. */
  tag(photos: { id: string; bytes: Buffer; ext: string }[], onProgress: (p: Progress) => void, signal: AbortSignal): Promise<Record<string, string>>;
  generate(input: GenerateInput, signal: AbortSignal): Promise<Buffer>;
  /** Whether the language model for planning photos is on this PC (the photo-reading model, VISION_MODEL). */
  canPlan(): Promise<boolean>;
  /** Asks that model, text only, without the internet; resolves with its answer. */
  plan(input: PlanInput, onProgress: (p: Progress) => void, signal: AbortSignal): Promise<string>;
  /** Frees the graphics card (stops the image server). */
  stopEngine(): Promise<void>;
  /** Removes everything that was downloaded (personal models are kept). */
  uninstall(): Promise<void>;
}

let cached: LocalRuntime | null | undefined;

/** The runtime for this computer, or null where the free local AI isn't available. */
export async function localRuntime(): Promise<LocalRuntime | null> {
  if (cached !== undefined) return cached;
  const mode = config().LOCAL_AI_RUNTIME;
  if (mode === 'off' || (mode === 'auto' && process.platform !== 'win32')) cached = null;
  else if (mode === 'fake') cached = new (await import('./fake')).FakeRuntime(config().LOCAL_AI_DIR);
  else cached = new (await import('./real')).RealRuntime(config().LOCAL_AI_DIR);
  return cached;
}

/** For tests. */
export function resetLocalRuntime() {
  cached = undefined;
}
