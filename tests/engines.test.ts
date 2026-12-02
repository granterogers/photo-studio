import { afterEach, describe, expect, it, vi } from 'vitest';
import { bflEngine } from '../server/engines/bfl';
import { falSeedreamEngine } from '../server/engines/fal';
import { geminiFlashEngine, geminiProEngine } from '../server/engines/gemini';
import { openaiCost, openaiEngine } from '../server/engines/openai';
import { defaultConfigFor } from '../server/engines/registry';
import { EngineError, type GenerationRequest } from '../server/engines/types';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const img = (n: number) => ({ photoId: `p${n}`, role: (n === 1 ? 'primary' : 'supporting') as any, bytes: Buffer.from(`jpeg-bytes-${n}`), mime: 'image/jpeg', filename: `p${n}.jpg` });
const req = (over: Partial<GenerationRequest> = {}): GenerationRequest => ({
  engineId: 'openai', modelId: 'gpt-image-2.6-sunburst', mode: 'new_scene', kind: 'portrait', aspect: 'portrait',
  quality: 'high', prompt: 'PROMPT', images: [img(1), img(2), img(3)], outputFormat: 'png', ...over,
});
const opts = (engine: any) => ({ idempotencyKey: 'job-1', signal: new AbortController().signal, apiKey: 'KEY', config: defaultConfigFor(engine) });

afterEach(() => vi.unstubAllGlobals());

describe('OpenAI adapter', () => {
  it('sends multipart image[] in order, never input_fidelity, and costs from usage', async () => {
    let sent: { url: string; init: any } | null = null;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      sent = { url, init };
      return new Response(JSON.stringify({
        data: [{ b64_json: PNG.toString('base64') }],
        usage: { input_tokens: 5100, input_tokens_details: { text_tokens: 100, image_tokens: 5000 }, output_tokens: 6000, output_tokens_details: { image_tokens: 6000, text_tokens: 0 } },
      }), { status: 200 });
    }));
    const r = await openaiEngine.generate(req(), opts(openaiEngine));
    expect(sent!.url).toBe('https://api.openai.com/v1/images/edits');
    expect(sent!.init.headers.Authorization).toBe('Bearer KEY');
    const form = sent!.init.body as FormData;
    expect(form.get('model')).toBe('gpt-image-2.6-sunburst');
    expect(form.get('size')).toBe('1024x1536');
    expect(form.has('input_fidelity')).toBe(false);
    const images = form.getAll('image[]') as File[];
    expect(await Promise.all(images.map(async (f) => Buffer.from(await f.arrayBuffer()).toString()))).toEqual(['jpeg-bytes-1', 'jpeg-bytes-2', 'jpeg-bytes-3']);
    expect(r.costIsEstimate).toBe(false);
    expect(r.costUsd).toBeCloseTo((100 * 5 + 5000 * 8 + 6000 * 30) / 1e6);
    expect(openaiCost({}, {})).toBe(0);
  });

  it('uses generations for no-person shots and maps errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Your request was rejected by our safety system' } }), { status: 400 })));
    await expect(openaiEngine.generate(req({ images: [], kind: 'no_person' }), opts(openaiEngine))).rejects.toMatchObject({ code: 'CONTENT_REFUSED', outcomeUnknown: false });
    vi.stubGlobal('fetch', vi.fn(async () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }); }));
    await expect(openaiEngine.generate(req(), opts(openaiEngine))).rejects.toMatchObject({ code: 'TIMEOUT', outcomeUnknown: true });
  });
});

describe('Gemini adapter', () => {
  it('builds generateContent with inline images, aspect and size; enforces 5 people on Pro and 4 on 2.1', async () => {
    let body: any;
    let url = '';
    vi.stubGlobal('fetch', vi.fn(async (u: string, init: any) => {
      url = u;
      body = JSON.parse(init.body);
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'ok' }, { inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } }] } }],
        usageMetadata: { promptTokenCount: 2000, candidatesTokenCount: 1300, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }], thoughtsTokenCount: 200 },
      }));
    }));
    const r = await geminiProEngine.generate(req({ modelId: 'gemini-3-pro-image', quality: '2K' }), opts(geminiProEngine));
    expect(url).toContain('/v1beta/models/gemini-3-pro-image:generateContent');
    expect(body.contents[0].parts[0].text).toBe('PROMPT');
    expect(body.contents[0].parts.slice(1).map((p: any) => Buffer.from(p.inline_data.data, 'base64').toString())).toEqual(['jpeg-bytes-1', 'jpeg-bytes-2', 'jpeg-bytes-3']);
    expect(body.generationConfig.imageConfig).toEqual({ aspectRatio: '2:3', imageSize: '2K' });
    expect(r.costUsd).toBeCloseTo((2000 * 2 + 1120 * 120 + (180 + 200) * 12) / 1e6);

    const six = req({ quality: '2K', images: [1, 2, 3, 4, 5, 6].map(img) });
    expect(geminiProEngine.validate(six)[0].message).toBe('Nano Banana Pro accepts up to 5 photos of a person. Remove 1, or choose another engine.');
    expect(geminiFlashEngine.validate(req({ quality: '2K', images: [1, 2, 3, 4, 5, 6].map(img) }))[0].message).toMatch(/up to 4 photos.*Remove 2/);
  });

  it('reports refusals in plain language', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ candidates: [{ finishReason: 'IMAGE_SAFETY', content: { parts: [] } }] }))));
    await expect(geminiProEngine.generate(req({ quality: '2K' }), opts(geminiProEngine))).rejects.toMatchObject({ code: 'CONTENT_REFUSED' });
  });
});

describe('BFL adapter', () => {
  it('FLUX 3 sends an images array, polls polling_url, downloads result.sample, costs from credits', async () => {
    const calls: string[] = [];
    let body: any;
    vi.stubGlobal('fetch', vi.fn(async (u: string, init: any) => {
      calls.push(u);
      if (u === 'https://api.bfl.ai/v1/flux-3-image') {
        body = JSON.parse(init.body);
        expect(init.headers['x-key']).toBe('KEY');
        return new Response(JSON.stringify({ id: 'r1', polling_url: 'https://api.bfl.ai/v1/get_result?id=r1', cost: 7 }));
      }
      if (u.includes('get_result')) return new Response(JSON.stringify(calls.length < 3 ? { status: 'Pending' } : { status: 'Ready', result: { sample: 'https://delivery/x.png' } }));
      return new Response(PNG);
    }));
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
    const r = await bflEngine.generate(req({ modelId: 'flux-3-image', quality: '1.5k' }), opts(bflEngine));
    vi.useRealTimers();
    expect(body.images.map((b: string) => Buffer.from(b, 'base64').toString())).toEqual(['jpeg-bytes-1', 'jpeg-bytes-2', 'jpeg-bytes-3']);
    expect(body).toMatchObject({ aspect_ratio: '2:3', resolution: '1.5k' });
    expect(calls.at(-1)).toBe('https://delivery/x.png');
    expect(r.costUsd).toBeCloseTo(0.07);
  });

  it('FLUX.2 [max] uses input_image fields and allows 8', () => {
    expect(bflEngine.capabilities('flux-2-max').maxPersonReferences).toBe(8);
    expect(bflEngine.validate(req({ modelId: 'flux-2-max', images: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(img) }))[0].code).toBe('TOO_MANY_PERSON_REFERENCES');
  });

  it('moderation is a refusal; a poll timeout is status unknown', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) =>
      u.includes('get_result') ? new Response(JSON.stringify({ status: 'Content Moderated' })) : new Response(JSON.stringify({ id: 'r', polling_url: 'https://api.bfl.ai/v1/get_result?id=r' })),
    ));
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
    await expect(bflEngine.generate(req({ modelId: 'flux-3-image', quality: '1k' }), opts(bflEngine))).rejects.toMatchObject({ code: 'CONTENT_REFUSED' });
    const ac = new AbortController();
    vi.stubGlobal('fetch', vi.fn(async (u: string) =>
      u.includes('get_result') ? new Response(JSON.stringify({ status: 'Pending' })) : new Response(JSON.stringify({ id: 'r', polling_url: 'https://api.bfl.ai/v1/get_result?id=r' })),
    ));
    setTimeout(() => ac.abort(), 2000);
    const err = await bflEngine.generate(req({ modelId: 'flux-3-image', quality: '1k' }), { ...opts(bflEngine), signal: ac.signal }).catch((e) => e);
    vi.useRealTimers();
    expect(err).toBeInstanceOf(EngineError);
    expect(err.outcomeUnknown).toBe(true);
  });
});

describe('fal.ai Seedream adapter', () => {
  it('uploads the exact reference bytes to fal storage, submits their URLs in order, and collects the result', async () => {
    let submitted: any;
    const uploads: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string, init: any) => {
      if (u === 'https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3') {
        expect(init.headers.Authorization).toBe('Key KEY');
        expect(JSON.parse(init.body).content_type).toBe('image/jpeg');
        const n = uploads.length + 1;
        return new Response(JSON.stringify({ upload_url: `https://upload.fal/${n}`, file_url: `https://v3.fal.media/files/${n}.jpeg` }));
      }
      if (u.startsWith('https://upload.fal/')) {
        expect(init.method).toBe('PUT');
        uploads.push(Buffer.from(init.body).toString());
        return new Response(null, { status: 200 });
      }
      if (u === 'https://queue.fal.run/bytedance/seedream/v5/pro/edit') {
        submitted = JSON.parse(init.body);
        expect(init.headers.Authorization).toBe('Key KEY');
        return new Response(JSON.stringify({ request_id: 'q', status_url: 'https://queue.fal.run/x/status', response_url: 'https://queue.fal.run/x' }));
      }
      if (u.endsWith('/status')) return new Response(JSON.stringify({ status: 'COMPLETED' }));
      if (u === 'https://queue.fal.run/x') return new Response(JSON.stringify({ images: [{ url: 'https://fal.media/o.png' }] }));
      return new Response(PNG);
    }));
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
    const r = await falSeedreamEngine.generate(req({ modelId: 'bytedance/seedream/v5/pro/edit', quality: 'high' }), opts(falSeedreamEngine));
    vi.useRealTimers();
    expect(uploads).toEqual(['jpeg-bytes-1', 'jpeg-bytes-2', 'jpeg-bytes-3']);
    expect(submitted.image_urls).toEqual(['https://v3.fal.media/files/1.jpeg', 'https://v3.fal.media/files/2.jpeg', 'https://v3.fal.media/files/3.jpeg']);
    expect(submitted.image_size).toEqual({ width: 1360, height: 2048 });
    expect(r.costUsd).toBeCloseTo(0.135 + 2 * 0.0045);
    expect(r.costIsEstimate).toBe(true);
  });
});
