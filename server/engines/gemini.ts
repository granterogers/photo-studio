import type { EngineCapabilities, EngineConfig, GenerationRequest, ImageEngine } from './types';
import { EngineError, validateReferences } from './types';
import { detectMime, httpError, send } from './http';

/**
 * Google Gemini API, generateContent (verified 2026-12-01, see docs/engine-research.md).
 * Google's guide now leads with the Interactions API; generateContent is labelled legacy but is
 * documented and supported, and is the stable shape used here.
 * - POST /v1beta/models/{model}:generateContent, header x-goog-api-key.
 * - Whole request must be ≤ 20 MB inline; above that, images go through the Files API.
 * - Pro: 14 images total, 5 people ("characters"). Nano Banana 2.1: 4 people.
 * - imageConfig.aspectRatio / imageSize ('1K' | '2K' | '4K'). Outputs carry a SynthID watermark.
 */
const BASE = 'https://generativelanguage.googleapis.com';
const INLINE_LIMIT = 20 * 1024 * 1024;
const ASPECT = { square: '1:1', portrait: '2:3', landscape: '3:2' } as const;

function capsFor(maxPeople: number): EngineCapabilities {
  return {
    maxReferenceImages: 14,
    maxPersonReferences: maxPeople,
    maxRequestBytes: INLINE_LIMIT,
    maxImageBytes: 100 * 1024 * 1024,
    formats: ['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'],
    sizes: ['square', 'portrait', 'landscape'],
    qualities: ['1K', '2K', '4K'],
    supportsMask: false,
    pixelPreservingMask: false,
    costModel: 'per-token',
  };
}

function costFromUsage(u: any, p: Record<string, number>): number {
  const prompt = u?.promptTokenCount ?? 0;
  const details: any[] = u?.candidatesTokensDetails ?? [];
  const imageOut = details.filter((d) => d.modality === 'IMAGE').reduce((a, d) => a + (d.tokenCount ?? 0), 0);
  const candidates = u?.candidatesTokenCount ?? 0;
  const textOut = Math.max(0, candidates - imageOut) + (u?.thoughtsTokenCount ?? 0);
  return (prompt * p.input_per_m + imageOut * p.image_output_per_m + textOut * p.text_output_per_m) / 1e6;
}

async function uploadFile(apiKey: string, bytes: Buffer, mime: string, name: string, signal: AbortSignal): Promise<string> {
  const start = await send(
    `${BASE}/upload/v1beta/files`,
    {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(bytes.length),
        'X-Goog-Upload-Header-Content-Type': mime,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ file: { display_name: name } }),
      signal,
    },
    'Google',
  );
  if (!start.ok) throw await httpError(start, 'Google');
  const url = start.headers.get('x-goog-upload-url');
  if (!url) throw new EngineError('BAD_RESPONSE', 'Google did not return an upload address for a reference photo.');
  const up = await send(
    url,
    {
      method: 'POST',
      headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize', 'Content-Length': String(bytes.length) },
      body: new Uint8Array(bytes),
      signal,
    },
    'Google',
  );
  if (!up.ok) throw await httpError(up, 'Google');
  const j: any = await up.json();
  return j.file.uri;
}

function makeGemini(
  id: string,
  label: string,
  model: string,
  maxPeople: number,
  pricing: Record<string, number>,
): ImageEngine {
  const caps = capsFor(maxPeople);
  return {
    id,
    label,
    provider: 'gemini',
    defaults: { model_id: model, draft_model_id: null, default_aspect: 'portrait', default_quality: '2K', pricing, max_concurrency: 2 },
    models: (c) => [{ id: c.model_id, label: c.model_id, role: 'default' }],
    capabilities: () => caps,
    validate: (req) => {
      const errs = validateReferences(label, caps, req);
      if (!caps.qualities.includes(req.quality))
        errs.push({ code: 'QUALITY_UNSUPPORTED', message: `${label} resolution must be 1K, 2K or 4K.` });
      return errs;
    },
    estimateCost(req, c: EngineConfig) {
      const p = { ...pricing, ...c.pricing };
      const outTokens = req.quality === '4K' ? p.est_image_tokens_4k : req.quality === '1K' ? p.est_image_tokens_1k : p.est_image_tokens_2k;
      const usd =
        ((req.images.length * 560 + Math.ceil(req.prompt.length / 4)) * p.input_per_m +
          outTokens * p.image_output_per_m +
          p.est_thinking_tokens * p.text_output_per_m) /
        1e6;
      return { usd, basis: `Token estimate at ${req.quality}; actual cost comes from Google's usage metadata.` };
    },
    async generate(req: GenerationRequest, opts) {
      const total = req.images.reduce((a, i) => a + Math.ceil((i.bytes.length * 4) / 3), 0) + req.prompt.length + 4096;
      const useFiles = total > INLINE_LIMIT;
      const parts: any[] = [{ text: req.prompt }];
      for (const [n, img] of req.images.entries()) {
        if (useFiles) {
          const uri = await uploadFile(opts.apiKey, img.bytes, img.mime, `ref-${n + 1}`, opts.signal);
          parts.push({ file_data: { mime_type: img.mime, file_uri: uri } });
        } else {
          parts.push({ inline_data: { mime_type: img.mime, data: img.bytes.toString('base64') } });
        }
      }
      const body = {
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
          imageConfig: { aspectRatio: ASPECT[req.aspect], imageSize: req.quality },
        },
      };
      const res = await send(
        `${BASE}/v1beta/models/${encodeURIComponent(req.modelId)}:generateContent`,
        {
          method: 'POST',
          headers: { 'x-goog-api-key': opts.apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: opts.signal,
        },
        'Google',
      );
      if (!res.ok) throw await httpError(res, 'Google');
      const json: any = await res.json().catch(() => null);
      if (json?.promptFeedback?.blockReason)
        throw new EngineError('CONTENT_REFUSED', `Google declined this request (${json.promptFeedback.blockReason}). Try rewording the shot prompt.`);
      const cand = json?.candidates?.[0];
      const imgPart = cand?.content?.parts?.find((p: any) => p.inlineData?.data || p.inline_data?.data);
      if (!imgPart) {
        const reason = cand?.finishReason ?? 'no image returned';
        const refused = /SAFETY|PROHIBITED|IMAGE_SAFETY|BLOCKLIST|RECITATION|IMAGE_OTHER/.test(String(reason));
        throw new EngineError(
          refused ? 'CONTENT_REFUSED' : 'BAD_RESPONSE',
          refused
            ? `Google declined to make this image (${reason}). Try rewording the shot prompt.`
            : `Google answered without an image (${reason}). Retry this shot.`,
        );
      }
      const data = imgPart.inlineData?.data ?? imgPart.inline_data?.data;
      const bytes = Buffer.from(data, 'base64');
      const usage = json.usageMetadata ?? {};
      const hasUsage = !!json.usageMetadata;
      return {
        bytes,
        mime: detectMime(bytes),
        usage,
        costUsd: hasUsage ? costFromUsage(usage, { ...pricing, ...opts.config.pricing }) : this.estimateCost(req, opts.config).usd,
        costIsEstimate: !hasUsage,
        providerRequestId: json.responseId,
      };
    },
    async testKey(apiKey, signal) {
      const res = await send(`${BASE}/v1beta/models?pageSize=1`, { headers: { 'x-goog-api-key': apiKey }, signal }, 'Google');
      if (!res.ok) throw await httpError(res, 'Google');
    },
  };
}

export const geminiProEngine = makeGemini('gemini-pro', 'Nano Banana Pro', 'gemini-3-pro-image', 5, {
  input_per_m: 2,
  image_output_per_m: 120,
  text_output_per_m: 12,
  est_image_tokens_1k: 1120,
  est_image_tokens_2k: 1120,
  est_image_tokens_4k: 2000,
  est_thinking_tokens: 1000,
});

export const geminiFlashEngine = makeGemini('gemini-flash', 'Nano Banana 2.1', 'gemini-nano-banana-2.1', 4, {
  input_per_m: 1.5,
  image_output_per_m: 30,
  text_output_per_m: 7.5,
  est_image_tokens_1k: 1120,
  est_image_tokens_2k: 1680,
  est_image_tokens_4k: 3770,
  est_thinking_tokens: 600,
});
