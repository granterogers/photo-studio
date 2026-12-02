import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { APP_VERSION } from '../shared/constants';
import { AuthError, verifyAccessToken, type Principal } from './auth/verify';
import { config } from './config';
import { db } from './db/pool';
import { AppError } from './lib/errors';
import { loggerOptions, scrub } from './lib/log';
import { apiRoutes, downloadRoutes } from './routes/api';
import { blobs } from './storage';
import { LocalBlobStore } from './storage/local';

declare module 'fastify' {
  interface FastifyRequest {
    principal?: Principal;
  }
}

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const c = config();
  const app = Fastify({
    logger: opts.logger === false ? false : (loggerOptions(c.LOG_LEVEL) as any),
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: true,
    routerOptions: { maxParamLength: 2000 },
    disableRequestLogging: false,
  });

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 8 * 1024 * 1024 }, (_req, b, done) => done(null, b));

  // Security headers. The SPA talks only to this origin and the Supabase auth endpoint.
  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  });

  // Every /api route except health and public config requires the owner's MFA session.
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/') || req.url.startsWith('/api/health') || req.url.startsWith('/api/public-config')) return;
    const h = req.headers.authorization;
    const token = h?.startsWith('Bearer ') ? h.slice(7) : undefined;
    req.principal = await verifyAccessToken(token);
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AuthError) return reply.code(err.statusCode).send({ code: err.code, message: err.message });
    if (err instanceof AppError) return reply.code(err.statusCode).send({ code: err.code, message: err.message, ...err.extra });
    if (err.statusCode === 404 && err.code === 'NOT_FOUND') return reply.code(404).send({ code: 'NOT_FOUND', message: 'That item no longer exists.' });
    if (err.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return reply.code(413).send({ code: 'TOO_LARGE', message: 'That upload is too large.' });
    if (err.validation || err.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE')
      return reply.code(400).send({ code: 'BAD_REQUEST', message: 'The request was not understood.' });
    if (err.code === '22P02') return reply.code(404).send({ code: 'NOT_FOUND', message: 'That item no longer exists.' });
    req.log.error({ err: { message: scrub(String(err.message)), code: err.code } }, 'unhandled error');
    return reply.code(500).send({ code: 'INTERNAL', message: 'Something went wrong on the server. Try again; if it keeps happening, check the logs.' });
  });

  app.get('/api/health', async () => {
    await db().query('select 1');
    return { ok: true, version: APP_VERSION };
  });

  app.get('/api/public-config', async () => ({
    version: APP_VERSION,
    supabaseUrl: c.SUPABASE_URL,
    supabaseAnonKey: c.SUPABASE_ANON_KEY,
    requireMfa: c.REQUIRE_MFA,
  }));

  await app.register(apiRoutes);
  await app.register(downloadRoutes);

  // Local blob store: serve HMAC-signed, expiring URLs. (Supabase serves its own signed URLs.)
  const store = blobs();
  if (store instanceof LocalBlobStore) {
    app.get('/blob/:bucket/*', async (req, reply) => {
      const { bucket } = req.params as { bucket: string };
      const key = decodeURIComponent((req.params as any)['*']);
      const q = req.query as Record<string, string>;
      if (bucket === 'public-website' || !store.verify(bucket, key, Number(q.exp), q.sig ?? '', q.download ?? ''))
        return reply.code(403).send({ code: 'LINK_EXPIRED', message: 'This link has expired.' });
      const s = await store.stream(bucket as any, key).catch(() => null);
      if (!s) return reply.code(404).send({ message: 'Not found' });
      if (q.download) reply.header('Content-Disposition', `attachment; filename="${q.download.replace(/"/g, '')}"`);
      reply.header('Cache-Control', 'private, max-age=600');
      return reply.type(mimeOf(key)).send(s);
    });
    app.get('/public/public-website/*', async (req, reply) => {
      const key = decodeURIComponent((req.params as any)['*']);
      const s = await store.stream('public-website', key).catch(() => null);
      if (!s) return reply.code(404).send({ message: 'Not found' });
      return reply.type(mimeOf(key)).send(s);
    });
  }

  // Built SPA.
  const webDir = resolve(process.cwd(), 'dist/web');
  if (existsSync(join(webDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: webDir, wildcard: false, index: ['index.html'] });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/blob/') || req.url.startsWith('/dl/')) return reply.code(404).send({ code: 'NOT_FOUND', message: 'Not found' });
      return reply.sendFile('index.html');
    });
  }
  return app;
}

function mimeOf(key: string) {
  if (key.endsWith('.png')) return 'image/png';
  if (key.endsWith('.webp')) return 'image/webp';
  if (key.endsWith('.heic')) return 'image/heic';
  if (key.endsWith('.jpg') || key.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}
