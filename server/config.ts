import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === '1' || v === 'true');

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().default(8080),
  /** Only this computer can reach Photo Studio. */
  HOST: z.string().default('127.0.0.1'),
  /** Public base URL of the app, used for local signed blob URLs. */
  APP_URL: z.string().default('http://localhost:8080'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_SSL: bool,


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

  /** The free on-this-PC image AI (AI Toolkit, its Python, the models and personal models) lives here. */
  LOCAL_AI_DIR: z.string().default('.data/local-ai'),
  /** "Photo Studio Data" (the desktop app sets it); otherwise the folder the free AI's folder is in. */
  DATA_DIR: z.string().default(''),
  /** Where Windows keeps temporary files (the desktop app gives its programs a folder of their own). */
  PHOTO_STUDIO_SYSTEM_TEMP: z.string().default(''),
  /**
   * auto: real on Windows, unavailable elsewhere. fake: a quick simulation for tests and screenshots
   * (no downloads, no graphics card). off: hide it.
   */
  LOCAL_AI_RUNTIME: z.enum(['auto', 'real', 'fake', 'off']).default('auto'),
  /** Filling in face-and-body profiles from photos with an online engine: 'auto', 'fake' (tests) or 'off'. */
  PROFILE_DESCRIBER: z.enum(['auto', 'fake', 'off']).default('auto'),
  /** Planning each photo with a language model (decision 102): 'auto', 'fake' (tests: no internet) or 'off'. */
  PHOTO_PLANNER: z.enum(['auto', 'fake', 'off']).default('auto'),

  /** Where to look for new versions: GitHub's latest release, 'fake' (tests) or 'off'. */
  UPDATE_FEED: z.string().default('https://api.github.com/repos/granterogers/photo-studio/releases/latest'),
  /** Downloaded updates wait here until installed. */
  UPDATE_DIR: z.string().default('.data/updates'),
  /** Set by the Windows app: the single-file Photo Studio.exe, which an update replaces. Empty elsewhere. */
  APP_LAUNCHER: z.string().default(''),
  /** Set by the Windows app: the "Saved Photos" folder next to Photo Studio.exe. Empty: no copies are made. */
  SAVED_PHOTOS_DIR: z.string().default(''),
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
