import type { EngineCapabilities, GenerationRequest, ImageEngine } from './types';
import { EngineError, validateReferences } from './types';
import { detectMime, httpError, send, sleep } from './http';

/**
 * fal.ai queue API (verified 2026-12-01, see docs/engine-research.md).
 * - POST https://queue.fal.run/<endpoint>, header `Authorization: Key <key>`.
 *   Returns { request_id, status_url, response_url }; poll status_url until COMPLETED, then GET response_url.
 * - Seedream v5 Pro edit: `bytedance/seedream/v5/pro/edit`, image_urls ≤ 10, image_size {width,height}.
 * - Images are passed as short-lived signed URLs from our private storage (fal recommends URLs over data URIs).
 */
const QUEUE = 'https://queue.fal.run';

async function runQueue(endpoint: string, input: unknown, apiKey: string, signal: AbortSignal) {
  const headers = { Authorization: `Key ${apiKey}`, 'Content-Type': 'application/json' };
  const res = await send(`${QUEUE}/${endpoint}`, { method: 'POST', headers, body: JSON.stringify(input), signal }, 'fal.ai');
  if (!res.ok) throw await httpError(res, 'fal.ai');
  const sub: any = await res.json();
  if (!sub?.status_url || !sub?.response_url) throw new EngineError('BAD_RESPONSE', 'fal.ai accepted the request but gave no way to collect it.', true);
  for (;;) {
    await sleep(1500, signal);
    const st = await send(sub.status_url, { headers, signal }, 'fal.ai');
    if (!st.ok) throw Object.assign(await httpError(st, 'fal.ai'), { outcomeUnknown: true });
    const sj: any = await st.json();
    if (sj.status === 'COMPLETED') break;
    if (sj.status && !['IN_QUEUE', 'IN_PROGRESS'].includes(sj.status))
      throw new EngineError('PROVIDER_ERROR', `fal.ai reported ${sj.status}. Retry this shot.`);
  }
  const out = await send(sub.response_url, { headers, signal }, 'fal.ai');
  if (!out.ok) throw await httpError(out, 'fal.ai');
  return { requestId: sub.request_id as string, json: (await out.json()) as any };
}

async function fetchImage(url: string, signal: AbortSignal) {
  const r = await send(url, { signal }, 'fal.ai');
  if (!r.ok) throw Object.assign(await httpError(r, 'fal.ai'), { outcomeUnknown: true });
  return Buffer.from(await r.arrayBuffer());
}

// ------------------------------------------------------------------------------------------------
// Seedream
// ------------------------------------------------------------------------------------------------

const SEEDREAM_SIZES = {
  standard: { square: [1536, 1536], portrait: [1024, 1536], landscape: [1536, 1024] },
  high: { square: [2048, 2048], portrait: [1360, 2048], landscape: [2048, 1360] },
} as const;

const seedreamCaps: EngineCapabilities = {
  maxReferenceImages: 10,
  maxPersonReferences: 10,
  maxRequestBytes: 100 * 1024 * 1024,
  maxImageBytes: 30 * 1024 * 1024,
  formats: ['image/png', 'image/jpeg', 'image/webp'],
  sizes: ['square', 'portrait', 'landscape'],
  qualities: ['standard', 'high'],
  supportsMask: false,
  pixelPreservingMask: false,
  costModel: 'per-image',
};

const SEEDREAM_PRICING = { standard_usd: 0.0675, high_usd: 0.135, extra_reference_usd: 0.0045 };

export const falSeedreamEngine: ImageEngine = {
  id: 'fal-seedream',
  label: 'Seedream 5 Pro',
  provider: 'fal',
  defaults: {
    model_id: 'bytedance/seedream/v5/pro/edit',
    draft_model_id: 'bytedance/seedream/v5.5/edit',
    default_aspect: 'portrait',
    default_quality: 'high',
    pricing: SEEDREAM_PRICING,
    max_concurrency: 2,
  },
  models: (c) => [
    { id: c.model_id, label: c.model_id, role: 'default' },
    ...(c.draft_model_id ? [{ id: c.draft_model_id, label: `${c.draft_model_id} (drafts)`, role: 'draft' as const }] : []),
  ],
  capabilities: () => seedreamCaps,
  validate: (req) => {
    const errs = validateReferences('Seedream', seedreamCaps, req);
    if (req.images.length === 0)
      errs.push({ code: 'NEEDS_IMAGE', message: 'Seedream edit needs at least one image. Choose another engine for No person shots.' });
    if (!seedreamCaps.qualities.includes(req.quality))
      errs.push({ code: 'QUALITY_UNSUPPORTED', message: 'Seedream quality must be standard or high.' });
    return errs;
  },
  estimateCost(req, c) {
    const p = { ...SEEDREAM_PRICING, ...c.pricing };
    const base = req.quality === 'high' ? p.high_usd : p.standard_usd;
    return { usd: base + Math.max(0, req.images.length - 1) * p.extra_reference_usd, basis: 'Per image plus each extra reference (first is free).' };
  },
  async generate(req: GenerationRequest, opts) {
    const urls: string[] = [];
    for (const img of req.images) urls.push(await uploadToFal(img.bytes, img.mime, opts.apiKey, opts.signal));
    const q = (req.quality === 'high' ? 'high' : 'standard') as keyof typeof SEEDREAM_SIZES;
    const [width, height] = SEEDREAM_SIZES[q][req.aspect];
    const { requestId, json } = await runQueue(
      req.modelId,
      { prompt: req.prompt, image_urls: urls, image_size: { width, height }, num_images: 1, output_format: 'png', enable_safety_checker: true },
      opts.apiKey,
      opts.signal,
    );
    if (json?.has_nsfw_concepts?.[0]) throw new EngineError('CONTENT_REFUSED', 'fal.ai flagged this image under its safety checker. Try rewording the shot prompt.');
    const url = json?.images?.[0]?.url;
    if (!url) throw new EngineError('BAD_RESPONSE', 'fal.ai finished without an image.', true);
    const bytes = await fetchImage(url, opts.signal);
    const est = this.estimateCost(req, opts.config).usd;
    return { bytes, mime: detectMime(bytes), usage: { images: 1, references: req.images.length }, costUsd: est, costIsEstimate: true, providerRequestId: requestId };
  },
  async testKey(apiKey, signal) {
    const res = await send(
      `https://api.fal.ai/v1/models/pricing?endpoint_id=${encodeURIComponent('bytedance/seedream/v5/pro/edit')}`,
      { headers: { Authorization: `Key ${apiKey}` }, signal },
      'fal.ai',
    );
    if (!res.ok) throw await httpError(res, 'fal.ai');
  },
};

// ------------------------------------------------------------------------------------------------
// Personal LoRA (hook for a later phase). Uses a LoRA trained only on approved real photos.
// ------------------------------------------------------------------------------------------------

const loraCaps: EngineCapabilities = {
  ...seedreamCaps,
  maxReferenceImages: 16,
  maxPersonReferences: 16,
  qualities: ['standard'],
  costModel: 'per-megapixel',
};

export const falLoraEngine: ImageEngine = {
  id: 'fal-lora',
  label: 'Personal model (LoRA)',
  provider: 'fal',
  defaults: { model_id: 'fal-ai/flux-2/lora', draft_model_id: null, default_aspect: 'portrait', default_quality: 'standard', pricing: { per_mp_usd: 0.021 }, max_concurrency: 2 },
  models: (c) => [{ id: c.model_id, label: c.model_id, role: 'default' }],
  capabilities: () => loraCaps,
  validate: (req) => {
    const errs = validateReferences('Personal model', loraCaps, req).filter((e) => e.code !== 'NO_PRIMARY');
    if (req.mode === 'edit_photo') errs.push({ code: 'MODE_UNSUPPORTED', message: 'The personal model makes new scenes only.' });
    return errs;
  },
  estimateCost(req, c) {
    const mp = req.aspect === 'square' ? 1.05 : 1.57;
    return { usd: mp * (c.pricing.per_mp_usd ?? 0.021), basis: 'Per megapixel of output.' };
  },
  async generate(req, opts) {
    const lora = opts.config.extra?.lora_url as string | undefined;
    const trigger = (opts.config.extra?.trigger_word as string | undefined) ?? '';
    if (!lora) throw new EngineError('BAD_REQUEST', 'No personal model has been trained yet. Train one first, or choose another engine.');
    const size = req.aspect === 'square' ? 'square_hd' : req.aspect === 'portrait' ? 'portrait_4_3' : 'landscape_4_3';
    const { requestId, json } = await runQueue(
      req.modelId,
      { prompt: `${trigger} ${req.prompt}`.trim(), loras: [{ path: lora, scale: 1 }], image_size: size, num_images: 1, output_format: 'png' },
      opts.apiKey,
      opts.signal,
    );
    const url = json?.images?.[0]?.url;
    if (!url) throw new EngineError('BAD_RESPONSE', 'fal.ai finished without an image.', true);
    const bytes = await fetchImage(url, opts.signal);
    return { bytes, mime: detectMime(bytes), usage: { images: 1 }, costUsd: this.estimateCost(req, opts.config).usd, costIsEstimate: true, providerRequestId: requestId };
  },
  testKey: falSeedreamEngine.testKey,
};

/**
 * Uploads one reference photo to fal's own storage and returns its URL (the same two-step REST flow
 * fal's official client uses: initiate, then PUT the exact bytes). Free; fal then reads the photo
 * from its CDN, so Photo Studio doesn't need a public address.
 */
export async function uploadToFal(bytes: Buffer, mime: string, apiKey: string, signal?: AbortSignal): Promise<string> {
  const ext = mime.split('/')[1] ?? 'bin';
  let lastStatus = 0;
  for (const host of ['https://rest.fal.ai', 'https://rest.alpha.fal.ai']) {
    const init = await fetch(`${host}/storage/upload/initiate?storage_type=fal-cdn-v3`, {
      method: 'POST',
      headers: { Authorization: `Key ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content_type: mime, file_name: `reference-${Date.now()}.${ext}` }),
      signal,
    }).catch(() => null);
    if (!init) continue;
    lastStatus = init.status;
    if (init.status === 404) continue;
    if (init.status === 401 || init.status === 403) throw new EngineError('AUTH', 'fal.ai refused the API key while uploading a reference photo. Check it in Settings → API keys.');
    if (!init.ok) throw new EngineError('PROVIDER_ERROR', `fal.ai couldn't accept a reference photo (HTTP ${init.status}). Nothing was generated or charged; try again.`);
    const { upload_url, file_url } = (await init.json()) as { upload_url?: string; file_url?: string };
    if (!upload_url || !file_url) throw new EngineError('PROVIDER_ERROR', 'fal.ai gave no upload address for a reference photo. Nothing was generated or charged.');
    const put = await fetch(upload_url, { method: 'PUT', body: new Uint8Array(bytes), headers: { 'Content-Type': mime }, signal });
    if (!put.ok) throw new EngineError('PROVIDER_ERROR', `Uploading a reference photo to fal.ai failed (HTTP ${put.status}). Nothing was generated or charged; try again.`);
    return file_url;
  }
  throw new EngineError('PROVIDER_ERROR', `Couldn't reach fal.ai storage${lastStatus ? ` (HTTP ${lastStatus})` : ''}. Nothing was generated or charged; try again.`);
}
