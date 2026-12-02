import type { EngineCapabilities, GenerationRequest, ImageEngine } from './types';
import { EngineError, validateReferences } from './types';
import { detectMime, httpError, send } from './http';

/**
 * OpenAI Images API (verified 2026-12-01, see docs/engine-research.md).
 * - Edits: POST /v1/images/edits, multipart, repeated `image[]` (up to 16), optional `mask` (PNG <4 MB,
 *   applies to image 1, guidance only). Generations (no reference images): POST /v1/images/generations.
 * - Response: { data: [{ b64_json }], usage: { input_tokens_details, output_tokens_details, ... } }.
 * - `input_fidelity` is deliberately never sent.
 */
const BASE = 'https://api.openai.com/v1';
const SIZES = { square: '1024x1024', portrait: '1024x1536', landscape: '1536x1024' } as const;

const caps: EngineCapabilities = {
  maxReferenceImages: 16,
  maxPersonReferences: 16,
  maxRequestBytes: 16 * 50 * 1024 * 1024,
  maxImageBytes: 50 * 1024 * 1024 - 1,
  formats: ['image/png', 'image/jpeg', 'image/webp'],
  sizes: ['square', 'portrait', 'landscape'],
  // xhigh/max are documented in the guide for 2.5/2.6; the API reference lists them only for 2.5.
  qualities: ['low', 'medium', 'high', 'xhigh', 'max'],
  supportsMask: true,
  pixelPreservingMask: false,
  costModel: 'per-token',
};

/** Default per-1M-token prices (editable in Settings → Engines) and output-token estimates per quality. */
const PRICING = {
  text_input_per_m: 5,
  image_input_per_m: 8,
  image_output_per_m: 30,
  text_output_per_m: 30,
  // Estimates for a 1024×1536 output; scaled by area. Actual cost always comes from `usage`.
  est_output_tokens_low: 400,
  est_output_tokens_medium: 1600,
  est_output_tokens_high: 6200,
  est_output_tokens_xhigh: 9000,
  est_output_tokens_max: 12000,
  est_tokens_per_reference: 1500,
};

export function openaiCost(usage: any, p: Record<string, number>): number {
  const inImg = usage?.input_tokens_details?.image_tokens ?? 0;
  const inText = usage?.input_tokens_details?.text_tokens ?? Math.max(0, (usage?.input_tokens ?? 0) - inImg);
  const outImg = usage?.output_tokens_details?.image_tokens ?? usage?.output_tokens ?? 0;
  const outText = usage?.output_tokens_details?.text_tokens ?? 0;
  return (
    (inText * (p.text_input_per_m ?? 5) +
      inImg * (p.image_input_per_m ?? 8) +
      outImg * (p.image_output_per_m ?? 30) +
      outText * (p.text_output_per_m ?? 30)) /
    1e6
  );
}

export const openaiEngine: ImageEngine = {
  id: 'openai',
  label: 'OpenAI GPT Image 2.6',
  provider: 'openai',
  defaults: {
    model_id: 'gpt-image-2.6-sunburst',
    draft_model_id: 'gpt-image-2.6-flare',
    default_aspect: 'portrait',
    default_quality: 'high',
    pricing: PRICING,
    max_concurrency: 3,
  },
  models: (c) => [
    { id: c.model_id, label: c.model_id, role: 'default' },
    ...(c.draft_model_id ? [{ id: c.draft_model_id, label: `${c.draft_model_id} (drafts)`, role: 'draft' as const }] : []),
  ],
  capabilities: () => caps,
  validate: (req) => {
    const errs = validateReferences('OpenAI', caps, req);
    if (!caps.qualities.includes(req.quality))
      errs.push({ code: 'QUALITY_UNSUPPORTED', message: `OpenAI quality must be one of ${caps.qualities.join(', ')}.` });
    return errs;
  },
  estimateCost(req, c) {
    const p = { ...PRICING, ...c.pricing };
    const area = req.aspect === 'square' ? 1024 * 1024 : 1024 * 1536;
    const out = (p[`est_output_tokens_${req.quality}` as keyof typeof p] ?? p.est_output_tokens_high) * (area / (1024 * 1536));
    const inImg = req.images.length * p.est_tokens_per_reference;
    const inText = Math.ceil(req.prompt.length / 4);
    const usd = openaiCost(
      { input_tokens_details: { image_tokens: inImg, text_tokens: inText }, output_tokens_details: { image_tokens: out, text_tokens: 0 } },
      p,
    );
    return { usd, basis: `Token estimate at ${req.quality} quality; actual cost comes from OpenAI's usage report.` };
  },
  async generate(req: GenerationRequest, opts) {
    const headers: Record<string, string> = { Authorization: `Bearer ${opts.apiKey}` };
    let res: Response;
    if (req.images.length === 0) {
      res = await send(
        `${BASE}/images/generations`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: req.modelId, prompt: req.prompt, size: SIZES[req.aspect], quality: req.quality, output_format: 'png', n: 1 }),
          signal: opts.signal,
        },
        'OpenAI',
      );
    } else {
      const form = new FormData();
      form.append('model', req.modelId);
      form.append('prompt', req.prompt);
      form.append('size', SIZES[req.aspect]);
      form.append('quality', req.quality);
      form.append('output_format', 'png');
      form.append('n', '1');
      req.images.forEach((img, i) => {
        const ext = img.mime.split('/')[1] === 'jpeg' ? 'jpg' : img.mime.split('/')[1];
        form.append('image[]', new Blob([new Uint8Array(img.bytes)], { type: img.mime }), `image-${i + 1}.${ext}`);
      });
      if (req.mask) form.append('mask', new Blob([new Uint8Array(req.mask)], { type: 'image/png' }), 'mask.png');
      res = await send(`${BASE}/images/edits`, { method: 'POST', headers, body: form, signal: opts.signal }, 'OpenAI');
    }
    if (!res.ok) throw await httpError(res, 'OpenAI');
    const json: any = await res.json().catch(() => null);
    const b64 = json?.data?.[0]?.b64_json;
    if (!b64) throw new EngineError('BAD_RESPONSE', 'OpenAI answered without an image. It may have been filtered; try rewording the prompt.');
    const bytes = Buffer.from(b64, 'base64');
    const usage = json.usage ?? {};
    const hasUsage = !!json.usage;
    return {
      bytes,
      mime: detectMime(bytes),
      usage,
      costUsd: hasUsage ? openaiCost(usage, { ...PRICING, ...opts.config.pricing }) : this.estimateCost(req, opts.config).usd,
      costIsEstimate: !hasUsage,
      providerRequestId: res.headers.get('x-request-id') ?? undefined,
    };
  },
  async testKey(apiKey, signal) {
    const res = await send(`${BASE}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal }, 'OpenAI');
    if (!res.ok) throw await httpError(res, 'OpenAI');
  },
};
