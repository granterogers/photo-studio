import { scrub } from '../lib/log';
import { EngineError } from './types';

const REFUSAL = /(content[_ ]policy|safety|moderat|prohibited|blocked|refus|not allowed|violat)/i;

/** Map a provider HTTP error to a plain-language EngineError. Bodies are scrubbed of secrets. */
export async function httpError(res: Response, provider: string): Promise<EngineError> {
  let body = '';
  try {
    body = await res.text();
  } catch {
    /* ignore */
  }
  let msg = body;
  try {
    const j = JSON.parse(body);
    msg = j?.error?.message ?? j?.detail?.[0]?.msg ?? j?.detail ?? j?.message ?? body;
    if (typeof msg !== 'string') msg = JSON.stringify(msg);
  } catch {
    /* not json */
  }
  msg = scrub(String(msg).slice(0, 500));
  if (res.status === 401 || res.status === 403)
    return new EngineError('AUTH', `${provider} rejected the API key. Check it in Settings → API keys.`, false, msg);
  if (res.status === 429)
    return new EngineError('RATE_LIMIT', `${provider} is rate limiting requests or your account is out of credit. Wait a minute, then retry.`, false, msg);
  if (res.status >= 400 && res.status < 500 && REFUSAL.test(msg))
    return new EngineError('CONTENT_REFUSED', `${provider} declined this request under its content rules. Try rewording the shot prompt.`, false, msg);
  if (res.status >= 400 && res.status < 500)
    return new EngineError('BAD_REQUEST', `${provider} couldn't accept this request: ${msg}`, false, msg);
  return new EngineError('PROVIDER_ERROR', `${provider} had a server problem (${res.status}). Retry this shot in a moment.`, false, msg);
}

/** Wrap fetch so aborts and network failures become "status unknown" (we can't know if it was charged). */
export async function send(url: string, init: RequestInit, provider: string): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e: any) {
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError')
      throw new EngineError('TIMEOUT', `${provider} didn't answer in time. It may still have made (and charged for) the image.`, true);
    throw new EngineError('NETWORK', `The connection to ${provider} dropped. It may still have made (and charged for) the image.`, true, scrub(String(e?.message)));
  }
}

export function detectMime(b: Buffer): string {
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.toString('ascii', 0, 4) === 'RIFF') return 'image/webp';
  return 'application/octet-stream';
}

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new EngineError('TIMEOUT', 'The engine did not answer in time. It may still have made (and charged for) the image.', true));
    });
  });

export const toDataUri = (bytes: Buffer, mime: string) => `data:${mime};base64,${bytes.toString('base64')}`;
