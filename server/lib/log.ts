/**
 * Redaction rules for structured logs: keys, auth headers, signed URLs and image bytes never reach
 * a log line. Image IDs and sizes are fine.
 */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'req.headers["x-key"]',
  'apiKey',
  'key',
  '*.apiKey',
  '*.key',
  '*.authorization',
  '*.Authorization',
  'headers.authorization',
];

const SECRETISH = /(github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|[?&](token|sig|signature|X-Amz-Signature)=[^&\s"]+|Key [A-Za-z0-9:_-]{16,})/g;

export function scrub(s: string): string {
  return s.replace(SECRETISH, '[redacted]');
}

export const loggerOptions = (level: string) => ({
  level,
  redact: { paths: REDACT_PATHS, censor: '[redacted]' },
  serializers: {
    req(req: any) {
      return { method: req.method, url: scrub(String(req.url ?? '')), id: req.id };
    },
    res(res: any) {
      return { statusCode: res.statusCode };
    },
    err(err: any) {
      return { type: String(err?.name ?? 'Error'), code: err?.code, message: scrub(String(err?.message ?? '')), stack: '' };
    },
  },
});
