import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { portraitSvg } from './stub-art';
import type { EngineCapabilities, GenerationRequest, ImageEngine } from './types';
import { EngineError, validateReferences } from './types';

/** Everything the stub received, in order, so tests can assert exact bytes, order and prompts. */
export interface StubCall {
  engineId: string;
  modelId: string;
  prompt: string;
  images: { photoId: string; role: string; sha256: string; bytes: number }[];
  idempotencyKey: string;
  at: number;
}

export const stubCalls: StubCall[] = [];

/** Test hooks: make the next call hang (simulated timeout) or fail. */
export const stubControl = {
  delayMs: 0,
  failNext: null as null | { code: ConstructorParameters<typeof EngineError>[0]; message: string; unknown?: boolean },
  hang: false,
};

const sizes = { square: [1024, 1024], portrait: [1024, 1536], landscape: [1536, 1024] } as const;

function makeStub(id: string, label: string, maxPeople: number, tint: [number, number, number]): ImageEngine {
  const caps: EngineCapabilities = {
    maxReferenceImages: Math.max(maxPeople, 4),
    maxPersonReferences: maxPeople,
    maxRequestBytes: 200 * 1024 * 1024,
    maxImageBytes: 50 * 1024 * 1024,
    formats: ['image/jpeg', 'image/png', 'image/webp'],
    sizes: ['square', 'portrait', 'landscape'],
    qualities: ['draft', 'high'],
    supportsMask: true,
    pixelPreservingMask: false,
    costModel: 'per-image',
  };
  return {
    id,
    label,
    provider: 'stub',
    defaults: {
      model_id: `${id}-model-1`,
      draft_model_id: `${id}-draft`,
      default_aspect: 'portrait',
      default_quality: 'high',
      pricing: { per_image_usd: 0.01 },
    },
    models: (c) => [
      { id: c.model_id, label: c.model_id, role: 'default' },
      ...(c.draft_model_id ? [{ id: c.draft_model_id, label: c.draft_model_id, role: 'draft' as const }] : []),
    ],
    capabilities: () => caps,
    validate: (req) => validateReferences(label, caps, req),
    estimateCost: (_req, c) => ({ usd: c.pricing.per_image_usd ?? 0.01, basis: 'Flat test price per image' }),
    async generate(req: GenerationRequest, opts) {
      stubCalls.push({
        engineId: id,
        modelId: req.modelId,
        prompt: req.prompt,
        images: req.images.map((i) => ({
          photoId: i.photoId,
          role: i.role,
          sha256: createHash('sha256').update(i.bytes).digest('hex'),
          bytes: i.bytes.length,
        })),
        idempotencyKey: opts.idempotencyKey,
        at: Date.now(),
      });
      if (stubControl.hang) {
        await new Promise((_, reject) => {
          opts.signal.addEventListener('abort', () =>
            reject(new EngineError('TIMEOUT', 'The engine did not answer in time.', true)),
          );
        });
      }
      if (stubControl.delayMs) await new Promise((r) => setTimeout(r, stubControl.delayMs));
      if (stubControl.failNext) {
        const f = stubControl.failNext;
        stubControl.failNext = null;
        throw new EngineError(f.code, f.message, !!f.unknown);
      }
      const [w, h] = sizes[req.aspect];
      // Deterministic output: an illustration of a made-up person (never a real photo), tinted per engine.
      // The setting follows the request; each engine gives its own take on it (clothes, pose, framing).
      const request = req.prompt + req.images.map((i) => i.photoId).join(',');
      const seed = createHash('sha256').update(id + request).digest();
      seed[0] = createHash('sha256').update(request).digest()[0];
      const svg = portraitSvg(w, h, seed, { tint, wide: /full[- ]body|waist/i.test(req.prompt) ? true : undefined });
      const bytes = await sharp(Buffer.from(svg)).png().toBuffer();
      return {
        bytes,
        mime: 'image/png',
        usage: { images: 1, stub: true },
        costUsd: opts.config.pricing.per_image_usd ?? 0.01,
        costIsEstimate: false,
      };
    },
    async testKey() {},
  };
}

export const stubEngines: ImageEngine[] = [
  makeStub('stub', 'Stub engine', 16, [150, 160, 172]),
  makeStub('stub-b', 'Stub engine B', 10, [168, 150, 140]),
  makeStub('stub-compact', 'Stub compact', 4, [146, 164, 150]),
];
