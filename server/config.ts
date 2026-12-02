import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === '1' || v === 'true');

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().default(8080),
  HOST: z.string().default('0.0.0.0'),
  /** Public base URL of the app, used for local signed blob URLs. */
  APP_URL: z.string().default('http://localhost:8080'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_SSL: bool,

  SUPABASE_URL: z.string().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().default(''),
  /** Public (anon / publishable) key, handed to the browser for sign-in only. */
  SUPABASE_ANON_KEY: z.string().default(''),
  /** Legacy HS256 secret. When empty, tokens are verified against the project's JWKS. */
  SUPABASE_JWT_SECRET: z.string().default(''),

  /** The only email address that may use the app. */
  ALLOWED_EMAIL: z.string().email(),
  /** Set to 0 only for local development without an authenticator app. */
  REQUIRE_MFA: z
    .string()
    .optional()
    .transform((v) => v !== '0' && v !== 'false'),

  /** 32-byte key, base64 encoded. Encrypts provider API keys at rest. */
  MASTER_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'MASTER_KEY must be 32 bytes, base64 encoded'),

  /** 'supabase' in production; 'local' stores files on disk (tests and offline dev). */
  BLOB_STORE: z.enum(['supabase', 'local']).default('supabase'),
  LOCAL_BLOB_DIR: z.string().default('.data/blobs'),
  /** Secret used to sign local blob URLs (local store only). */
  BLOB_URL_SECRET: z.string().default(''),
  UPLOAD_TMP_DIR: z.string().default('.data/uploads'),

  /** Enables the deterministic stub engines in the registry. Never needed in production. */
  ENABLE_STUB_ENGINES: bool,
  /** Per-call engine timeout. After this the job is marked "Status unknown". */
  ENGINE_TIMEOUT_MS: z.coerce.number().default(240_000),
  WORKER_POLL_MS: z.coerce.number().default(1000),
  LOG_LEVEL: z.string().default('info'),
  STORAGE_LIMIT_BYTES: z.coerce.number().default(100 * 1024 ** 3),
});

export type Config = z.infer<typeof schema>;

let cached: Config | null = null;

export function loadConfig(overrides: Partial<Record<keyof Config, unknown>> = {}): Config {
  const parsed = schema.safeParse({ ...process.env, ...overrides });
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${msg}`);
  }
  cached = parsed.data;
  return cached;
}

export function config(): Config {
  return cached ?? loadConfig();
}
