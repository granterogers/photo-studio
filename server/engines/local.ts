// Images made on this PC with the person's personal model (learned from their approved photos).
// Free: nothing is sent anywhere and nothing is charged.
import { randomInt } from 'node:crypto';
import { localRuntime } from '../localai/runtime';
import { SIZES } from '../localai/toolkit';
import type { EngineCapabilities, ImageEngine } from './types';
import { EngineError } from './types';

const caps: EngineCapabilities = {
  maxReferenceImages: 0,
  maxPersonReferences: 0,
  maxRequestBytes: 0,
  maxImageBytes: 0,
  formats: [],
  sizes: ['portrait', 'landscape', 'square'],
  qualities: ['standard'],
  supportsMask: false,
  pixelPreservingMask: false,
  costModel: 'per-image',
};

export const localEngine: ImageEngine = {
  id: 'local',
  label: 'Your virtual model on this PC (free)',
  provider: 'local',
  usesPersonalModel: true,
  // The first image after starting loads the model onto the graphics card, which takes a few minutes.
  timeoutMs: 20 * 60_000,
  defaults: { model_id: 'z-image-turbo', draft_model_id: null, default_aspect: 'portrait', default_quality: 'standard', pricing: {}, max_concurrency: 1 },
  models: () => [{ id: 'z-image-turbo', label: 'Z-Image Turbo with your virtual model', role: 'default' }],
  capabilities: () => caps,
  validate(req) {
    const errors = [];
    if (req.mode === 'edit_photo') errors.push({ code: 'MODE_UNSUPPORTED', message: 'The virtual model makes new scenes only. Choose another engine to edit a photo.' });
    // A missing personal model is reported by the request builder, with the person's name.
    return errors;
  },
  estimateCost: () => ({ usd: 0, basis: 'Made on this PC: free.' }),
  async generate(req, opts) {
    const rt = await localRuntime();
    if (!rt) throw new EngineError('BAD_REQUEST', 'The free image AI runs on Windows PCs with an NVIDIA graphics card.');
    const [width, height] = SIZES[req.aspect];
    const seed = randomInt(0, 2 ** 31 - 1);
    try {
      const bytes = await rt.generate({ prompt: req.prompt, width, height, seed, loraFile: req.kind === 'portrait' ? (req.personalModel?.file ?? null) : null }, opts.signal);
      return { bytes, mime: 'image/png', usage: { seed, steps: 9, size: `${width}x${height}`, on_this_pc: true }, costUsd: 0, costIsEstimate: false };
    } catch (e: any) {
      if (opts.signal.aborted) throw new EngineError('TIMEOUT', 'The image AI on this PC took too long. Nothing was charged; retry it.');
      // The image AI's log goes with it, for the error report only.
      throw new EngineError('PROVIDER_ERROR', String(e?.message ?? e).slice(0, 400), false, typeof e?.log === 'string' ? e.log : undefined);
    }
  },
};
