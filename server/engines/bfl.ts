import type { EngineCapabilities, GenerationRequest, ImageEngine } from './types';
import { EngineError, validateReferences } from './types';
import { detectMime, httpError, send, sleep } from './http';

/**
 * Black Forest Labs API (verified 2026-12-01, see docs/engine-research.md).
 * - POST https://api.bfl.ai/v1/<model>, header x-key. Returns { id, polling_url, cost (credits, 1 = $0.01) }.
 * - Poll the returned polling_url until status Ready; image at result.sample (signed, 10 min, download server-side).
 * - FLUX 3 Image: `images` array (≤10, base64 or URL), aspect_ratio, resolution. References not billed.
 * - FLUX.2 [max]: input_image, input_image_2..8 (≤8), width/height, output_format. References billed per MP.
 */
const BASE = 'https://api.bfl.ai/v1';
const ASPECT = { square: '1:1', portrait: '2:3', landscape: '3:2' } as const;
const DIMS = { square: [1024, 1024], portrait: [1024, 1536], landscape: [1536, 1024] } as const;
const isFlux2 = (m: string) => m.startsWith('flux-2');

function capsFor(model: string): EngineCapabilities {
  const f2 = isFlux2(model);
  return {
    maxReferenceImages: f2 ? 8 : 10,
    maxPersonReferences: f2 ? 8 : 10,
    maxRequestBytes: 40 * 1024 * 1024,
    maxImageBytes: 20 * 1024 * 1024,
    formats: ['image/png', 'image/jpeg', 'image/webp'],
    sizes: ['square', 'portrait', 'landscape'],
    qualities: f2 ? ['standard'] : ['1k', '1.5k', '2k'],
    supportsMask: false,
    pixelPreservingMask: false,
    costModel: f2 ? 'per-megapixel' : 'per-image',
  };
}

const PRICING = {
  flux3_1k_usd: 0.048,
  'flux3_1.5k_usd': 0.07,
  flux3_2k_usd: 0.1,
  flux2_first_mp_usd: 0.07,
  flux2_extra_mp_usd: 0.03,
  flux2_reference_mp_usd: 0.03,
  est_reference_mp: 4,
};

export const bflEngine: ImageEngine = {
  id: 'bfl',
  label: 'FLUX 3 Image',
  provider: 'bfl',
  defaults: { model_id: 'flux-3-image', draft_model_id: null, default_aspect: 'portrait', default_quality: '1.5k', pricing: PRICING, max_concurrency: 3 },
  models: (c) => [{ id: c.model_id, label: c.model_id, role: 'default' }],
  capabilities: capsFor,
  validate: (req) => {
    const caps = capsFor(req.modelId);
    const errs = validateReferences(isFlux2(req.modelId) ? 'FLUX.2 [max]' : 'FLUX 3', caps, req);
    if (!isFlux2(req.modelId) && !caps.qualities.includes(req.quality))
      errs.push({ code: 'QUALITY_UNSUPPORTED', message: 'FLUX 3 resolution must be 1k, 1.5k or 2k.' });
    return errs;
  },
  estimateCost(req, c) {
    const p = { ...PRICING, ...c.pricing };
    if (isFlux2(req.modelId)) {
      const [w, h] = DIMS[req.aspect];
      const mp = (w * h) / 1e6;
      const usd = p.flux2_first_mp_usd + Math.max(0, mp - 1) * p.flux2_extra_mp_usd + req.images.length * p.est_reference_mp * p.flux2_reference_mp_usd;
      return { usd, basis: 'Per-megapixel estimate including references; actual cost comes from BFL.' };
    }
    const usd = (p as any)[`flux3_${req.quality}_usd`] ?? p.flux3_1k_usd;
    return { usd, basis: `Per image at ${req.quality}; references are not billed.` };
  },
  async generate(req: GenerationRequest, opts) {
    const headers = { 'x-key': opts.apiKey, 'Content-Type': 'application/json', accept: 'application/json' };
    const b64 = req.images.map((i) => i.bytes.toString('base64'));
    let body: Record<string, unknown>;
    if (isFlux2(req.modelId)) {
      const [width, height] = DIMS[req.aspect];
      body = { prompt: req.prompt, width, height, output_format: 'png', safety_tolerance: 2 };
      b64.forEach((b, i) => (body[i === 0 ? 'input_image' : `input_image_${i + 1}`] = b));
    } else {
      body = { prompt: req.prompt, aspect_ratio: ASPECT[req.aspect], resolution: req.quality, safety_tolerance: 2 };
      if (b64.length) body.images = b64;
    }
    const res = await send(`${BASE}/${encodeURIComponent(req.modelId)}`, { method: 'POST', headers, body: JSON.stringify(body), signal: opts.signal }, 'Black Forest Labs');
    if (!res.ok) throw await httpError(res, 'Black Forest Labs');
    const sub: any = await res.json();
    if (!sub?.polling_url) throw new EngineError('BAD_RESPONSE', 'Black Forest Labs accepted the request but gave no way to collect it.', true);
    // From here on the request was accepted (and may be charged): every failure to collect is "unknown".
    let result: any;
    for (;;) {
      await sleep(1500, opts.signal);
      const poll = await send(sub.polling_url, { headers: { 'x-key': opts.apiKey, accept: 'application/json' }, signal: opts.signal }, 'Black Forest Labs');
      if (poll.status === 429) continue;
      if (!poll.ok) {
        const e = await httpError(poll, 'Black Forest Labs');
        e.outcomeUnknown = true;
        throw e;
      }
      result = await poll.json();
      const s = String(result?.status);
      if (s === 'Ready') break;
      if (s === 'Request Moderated' || s === 'Content Moderated')
        throw new EngineError('CONTENT_REFUSED', `Black Forest Labs declined this image (${s.toLowerCase()}). Try rewording the shot prompt.`);
      if (s === 'Error' || s === 'Task not found')
        throw new EngineError('PROVIDER_ERROR', `Black Forest Labs couldn't finish the image (${s}). Retry this shot.`);
    }
    const url = result?.result?.sample;
    if (!url) throw new EngineError('BAD_RESPONSE', 'Black Forest Labs finished without an image.', true);
    const img = await send(url, { signal: opts.signal }, 'Black Forest Labs');
    if (!img.ok) throw Object.assign(await httpError(img, 'Black Forest Labs'), { outcomeUnknown: true });
    const bytes = Buffer.from(await img.arrayBuffer());
    const hasCost = typeof sub.cost === 'number';
    return {
      bytes,
      mime: detectMime(bytes),
      usage: { credits: sub.cost ?? null, input_mp: sub.input_mp ?? null, output_mp: sub.output_mp ?? null },
      costUsd: hasCost ? sub.cost / 100 : this.estimateCost(req, opts.config).usd,
      costIsEstimate: !hasCost,
      providerRequestId: sub.id,
    };
  },
  async testKey(apiKey, signal) {
    const res = await send(`${BASE}/credits`, { headers: { 'x-key': apiKey, accept: 'application/json' }, signal }, 'Black Forest Labs');
    if (!res.ok) throw await httpError(res, 'Black Forest Labs');
  },
};
