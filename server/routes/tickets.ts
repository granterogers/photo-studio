import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config';

/**
 * Short-lived download tickets. Large ZIP downloads are plain links (so the browser streams them to
 * disk), so they can't carry the Authorization header. The authenticated API issues a signed ticket
 * valid for 2 minutes instead.
 */
const secret = () => createHmac('sha256', Buffer.from(config().MASTER_KEY, 'base64')).update('download-tickets').digest();

export function issueTicket(payload: Record<string, string>, ttlSec = 120) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSec })).toString('base64url');
  const sig = createHmac('sha256', secret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function readTicket(token: string): Record<string, string> | null {
  const [body, sig] = String(token).split('.');
  if (!body || !sig) return null;
  const want = Buffer.from(createHmac('sha256', secret()).update(body).digest('base64url'));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const p = JSON.parse(Buffer.from(body, 'base64url').toString());
  if (p.exp < Math.floor(Date.now() / 1000)) return null;
  return p;
}
