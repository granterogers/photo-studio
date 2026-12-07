import type { Aspect, EngineProvider } from '../../shared/constants';

export interface EngineModel {
  id: string;
  label: string;
  role: 'default' | 'draft' | 'other';
}

export type CostModel = 'per-image' | 'per-token' | 'per-megapixel';

export interface EngineCapabilities {
  maxReferenceImages: number;
  maxPersonReferences: number;
  maxRequestBytes: number;
  maxImageBytes: number;
  formats: string[];
  sizes: Aspect[];
  qualities: string[];
  supportsMask: boolean; // guidance only
  pixelPreservingMask: false;
  costModel: CostModel;
}

export interface ReferenceImage {
  photoId: string;
  role: 'primary' | 'supporting' | 'edit-source';
  bytes: Buffer;
  mime: string;
  filename: string;
  /** Set when the bytes had to be downscaled to meet an engine limit. */
  downscaled?: { fromBytes: number; toBytes: number; fromWidth: number; toWidth: number };
}

export interface GenerationRequest {
  engineId: string;
  modelId: string;
  mode: 'new_scene' | 'edit_photo';
  kind: 'portrait' | 'no_person';
  aspect: Aspect;
  quality: string;
  /** The exact final prompt that will be sent (after the per-engine adapter). */
  prompt: string;
  images: ReferenceImage[];
  /** Optional PNG mask (guidance only, never trusted for pixel preservation). */
  mask?: Buffer;
  outputFormat: 'png' | 'jpeg' | 'webp';
  /** For engines that use a personal model learned from the person's photos instead of reference images. */
  personalModel?: { id: string; file: string; triggerWord: string } | null;
}

export interface ValidationError {
  code: string;
  message: string;
}

export interface CostEstimate {
  usd: number;
  basis: string;
}

export interface GenerationResult {
  bytes: Buffer;
  mime: string;
  usage: Record<string, unknown>;
  /** Actual cost when the provider reports usage; otherwise the estimate. */
  costUsd: number;
  costIsEstimate: boolean;
  providerRequestId?: string;
}

export interface EngineConfig {
  engine_id: string;
  enabled: boolean;
  model_id: string;
  draft_model_id: string | null;
  default_aspect: Aspect;
  default_quality: string;
  prompt_adapter: string;
  max_concurrency: number;
  pricing: Record<string, number>;
  extra?: Record<string, unknown>;
}

export interface GenerateOptions {
  idempotencyKey: string;
  signal: AbortSignal;
  apiKey: string;
  config: EngineConfig;
}

export interface ImageEngine {
  id: string;
  label: string;
  provider: EngineProvider;
  /** True when the engine draws the person from their personal model, not from reference photos. */
  usesPersonalModel?: boolean;
  /** Overrides the default per-call timeout (a model loading on this PC can take minutes). */
  timeoutMs?: number;
  /** Model ids are configurable in Settings; these are only the shipped defaults. */
  defaults: Omit<EngineConfig, 'engine_id' | 'enabled' | 'prompt_adapter' | 'max_concurrency'> & { max_concurrency?: number };
  models(config: EngineConfig): EngineModel[];
  capabilities(model: string): EngineCapabilities;
  validate(req: GenerationRequest): ValidationError[];
  estimateCost(req: GenerationRequest, config: EngineConfig): CostEstimate;
  generate(req: GenerationRequest, opts: GenerateOptions): Promise<GenerationResult>;
  /** A free call that proves the key works (e.g. listing models). */
  testKey?(apiKey: string, signal: AbortSignal): Promise<void>;
}

export type EngineErrorCode =
  | 'CONTENT_REFUSED'
  | 'BAD_REQUEST'
  | 'AUTH'
  | 'RATE_LIMIT'
  | 'PROVIDER_ERROR'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'BAD_RESPONSE';

export class EngineError extends Error {
  constructor(
    public code: EngineErrorCode,
    message: string,
    /** True when we cannot know whether the provider processed (and charged for) the request. */
    public outcomeUnknown = false,
    public detail?: string,
  ) {
    super(message);
  }
}

/** Shared validation: reference counts against the engine's limits. Never trims. */
export function validateReferences(label: string, caps: EngineCapabilities, req: GenerationRequest): ValidationError[] {
  const errors: ValidationError[] = [];
  // Every image we send is a real photograph of the person (primary, supporting or edit source).
  const people = req.images.length;
  const total = req.images.length;
  if (req.kind === 'portrait' && req.images.length === 0) {
    errors.push({ code: 'NO_PRIMARY', message: 'There are no approved photos of this person yet. Add some in Reference photos and say yes to the good ones; Photo Studio then picks the best for each shot.' });
  }
  if (req.kind === 'portrait' && people > caps.maxPersonReferences) {
    const over = people - caps.maxPersonReferences;
    errors.push({
      code: 'TOO_MANY_PERSON_REFERENCES',
      message: `${label} accepts up to ${caps.maxPersonReferences} photos of a person. Remove ${over}, or choose another engine.`,
    });
  } else if (total > caps.maxReferenceImages) {
    const over = total - caps.maxReferenceImages;
    errors.push({
      code: 'TOO_MANY_IMAGES',
      message: `${label} accepts up to ${caps.maxReferenceImages} images. Remove ${over}, or choose another engine.`,
    });
  }
  if (!caps.sizes.includes(req.aspect)) {
    errors.push({ code: 'ASPECT_UNSUPPORTED', message: `${label} can't make ${req.aspect} images. Choose another aspect ratio.` });
  }
  for (const img of req.images) {
    if (!caps.formats.includes(img.mime)) {
      errors.push({ code: 'FORMAT_UNSUPPORTED', message: `${img.filename} is ${img.mime}, which ${label} doesn't accept.` });
    }
  }
  return errors;
}
