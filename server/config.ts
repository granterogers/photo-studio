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


  /**
   * The only email address that may use the app. Optional in the desktop app, where the account is
   * created in the window on first run and its email is the one allowed.
   */
  ALLOWED_EMAIL: z.union([z.literal(''), z.string().email()]).default(''),
  /**
   * Desktop app only: a secret the app's own window holds, allowing first-run account creation and
   * "Reset sign-in" from the tray. Without it, the account can only be set from the command line.
   */
  SETUP_TOKEN: z.string().default(''),
  /** Set to 0 only for local development without an authenticator app. */
  REQUIRE_MFA: z
    .string()
    .optional()
    .transform((v) => v !== '0' && v !== 'false'),

  /** 32-byte key, base64 encoded. Encrypts provider API keys at rest. */
  MASTER_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'MASTER_KEY must be 32 bytes, base64 encoded'),

  /** Where every image is stored, one folder per bucket. Back this folder up. */
  LOCAL_BLOB_DIR: z.string().default('.data/blobs'),
  /** Signs expiring file links (local store). Derived from MASTER_KEY when empty. */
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
