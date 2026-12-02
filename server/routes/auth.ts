// Sign-in routes. Everything else under /api requires a full (aal2) session; see app.ts.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config';
import { beginEnrollment, endSession, resetSignIn, SESSION_COOKIE, setupAccount, signIn, stage, verifyTotp } from '../auth/account';

export function readToken(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7);
  const raw = req.headers.cookie;
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === SESSION_COOKIE) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

function setCookie(req: FastifyRequest, reply: FastifyReply, token: string | null) {
  const secure = req.protocol === 'https' || config().APP_URL.startsWith('https://');
  const parts = [
    `${SESSION_COOKIE}=${token ? encodeURIComponent(token) : ''}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    token ? `Max-Age=${30 * 24 * 3600}` : 'Max-Age=0',
  ];
  if (secure) parts.push('Secure');
  reply.header('Set-Cookie', parts.join('; '));
}

const meta = (req: FastifyRequest) => ({ userAgent: req.headers['user-agent'], ip: req.ip });
const body = (req: FastifyRequest) => (req.body ?? {}) as Record<string, unknown>;

export async function authRoutes(app: FastifyInstance) {
  app.get('/api/auth/state', async (req) => stage(readToken(req)));

  app.post('/api/auth/sign-in', async (req, reply) => {
    const b = body(req);
    const r = await signIn(String(b.email ?? ''), String(b.password ?? ''), meta(req));
    setCookie(req, reply, r.token);
    return { stage: r.next };
  });

  app.post('/api/auth/setup', async (req, reply) => {
    const b = body(req);
    const r = await setupAccount(String(b.setupToken ?? ''), String(b.email ?? ''), String(b.password ?? ''), meta(req));
    setCookie(req, reply, r.token);
    return { stage: 'mfa-enroll' };
  });

  app.post('/api/auth/reset', async (req, reply) => {
    await resetSignIn(String(body(req).setupToken ?? ''));
    setCookie(req, reply, null);
    return { ok: true };
  });

  app.post('/api/auth/authenticator', async (req) => beginEnrollment(readToken(req)));

  app.post('/api/auth/verify', async (req, reply) => {
    const r = await verifyTotp(readToken(req), String(body(req).code ?? ''), meta(req));
    setCookie(req, reply, r.token);
    return { stage: 'ready' };
  });

  app.post('/api/auth/sign-out', async (req, reply) => {
    await endSession(readToken(req));
    setCookie(req, reply, null);
    return { ok: true };
  });
}
