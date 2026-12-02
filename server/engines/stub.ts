import { createHash } from 'node:crypto';
import sharp from 'sharp';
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
      // Deterministic output: a neutral gradient tinted per engine, with a stripe pattern from the prompt hash.
      const seed = createHash('sha256').update(req.prompt + req.images.map((i) => i.photoId).join(',')).digest();
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
        <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="rgb(${tint.join(',')})"/><stop offset="1" stop-color="rgb(60,60,60)"/>
        </linearGradient></defs>
        <rect width="100%" height="100%" fill="url(#g)"/>
        <ellipse cx="${w / 2}" cy="${h * 0.42}" rx="${w * 0.16}" ry="${w * 0.2}" fill="rgb(${120 + (seed[0] % 60)},${110 + (seed[1] % 40)},${100 + (seed[2] % 40)})"/>
        <rect x="${w * 0.3}" y="${h * 0.62}" width="${w * 0.4}" height="${h * 0.38}" rx="${w * 0.08}" fill="rgb(70,74,80)"/>
      </svg>`;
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
