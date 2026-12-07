import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { APP_VERSION } from '../shared/constants';
import { config } from './config';
import { db } from './db/pool';
import { AppError } from './lib/errors';
import { loggerOptions, scrub } from './lib/log';
import { reportError } from './reports/service';
import { apiRoutes, downloadRoutes } from './routes/api';
import { blobs } from './storage';
import { LocalBlobStore } from './storage/local';

/** Names this computer answers to. Anything else (e.g. a website using DNS rebinding) is refused. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const hostnameOf = (hostHeader: string) => {
  try {
    return new URL(`http://${hostHeader}`).hostname;
  } catch {
    return '';
  }
};

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const c = config();
  const app = Fastify({
    logger: opts.logger === false ? false : (loggerOptions(c.LOG_LEVEL) as any),
    bodyLimit: 2 * 1024 * 1024,
    routerOptions: { maxParamLength: 2000 },
  });

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 8 * 1024 * 1024 }, (_req, b, done) => done(null, b));
  // Images brought back from a website (sent as the file itself).
  app.addContentTypeParser(/^image\/(png|jpeg|webp)$/, { parseAs: 'buffer', bodyLimit: 60 * 1024 * 1024 }, (_req, b, done) => done(null, b));

  // Security headers. The SPA talks only to this origin.
  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  });

  // No sign-in: Photo Studio only listens on this computer (HOST 127.0.0.1) and is used by whoever is at it.
  // Two checks keep websites open in the same browser out:
  // - the Host header must be this computer's own name (defeats DNS rebinding);
  // - anything that changes something must come from this page, not another site.
  app.addHook('onRequest', async (req) => {
    if (!LOCAL_HOSTS.has(hostnameOf(String(req.headers.host ?? '')))) {
      throw new AppError(403, 'NOT_LOCAL', 'Photo Studio only answers on this computer (open http://localhost).');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin) {
      let originHost = '';
      try {
        originHost = new URL(req.headers.origin).host;
      } catch {
        /* malformed */
      }
      if (originHost !== req.headers.host) throw new AppError(403, 'BAD_ORIGIN', 'This request came from another site and was refused.');
    }
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AppError) return reply.code(err.statusCode).send({ code: err.code, message: err.message, ...err.extra });
    if (err.statusCode === 404 && err.code === 'NOT_FOUND') return reply.code(404).send({ code: 'NOT_FOUND', message: 'That item no longer exists.' });
    if (err.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return reply.code(413).send({ code: 'TOO_LARGE', message: 'That upload is too large.' });
    if (err.validation || err.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE')
      return reply.code(400).send({ code: 'BAD_REQUEST', message: 'The request was not understood.' });
    if (err.code === '22P02') return reply.code(404).send({ code: 'NOT_FOUND', message: 'That item no longer exists.' });
    req.log.error({ err: { message: scrub(String(err.message)), code: err.code } }, 'unhandled error');
    void reportError({ kind: 'server', message: `${err.code ? `${err.code}: ` : ''}${String(err.message)}`, log: String(err.stack ?? ''), context: { request: `${req.method} ${req.routeOptions?.url ?? ''}` } });
    return reply.code(500).send({ code: 'INTERNAL', message: 'Something went wrong on the server. Try again; if it keeps happening, check the logs.' });
  });

  app.get('/api/health', async () => {
    await db().query('select 1');
    return { ok: true, version: APP_VERSION };
  });

  app.get('/api/public-config', async () => ({ version: APP_VERSION }));

  await app.register(apiRoutes);
  await app.register(downloadRoutes);

  // Files: served only through HMAC-signed, expiring URLs (and published images at /public/).
  const store = blobs() as LocalBlobStore;
  {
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
