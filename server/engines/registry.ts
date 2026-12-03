import { config } from '../config';
import { db, many, maybe } from '../db/pool';
import { notFound } from '../lib/errors';
import { bflEngine } from './bfl';
import { falLoraEngine, falSeedreamEngine } from './fal';
import { geminiFlashEngine, geminiProEngine } from './gemini';
import { localEngine } from './local';
import { openaiEngine } from './openai';
import { stubEngines } from './stub';
import { websiteEngines } from './website';
import type { EngineConfig, ImageEngine } from './types';

/**
 * The engine registry. Adding an engine = one adapter file + one entry here. Model IDs, sizes,
 * quality and enabled state live in studio.engine_configs (Settings → Engines), not in code.
 */
const REAL_ENGINES: ImageEngine[] = [openaiEngine, geminiProEngine, geminiFlashEngine, bflEngine, falSeedreamEngine, falLoraEngine, ...websiteEngines];

/** The free on-this-PC engine is offered where it can run (Windows), or simulated for tests. */
function localAvailable() {
  const m = config().LOCAL_AI_RUNTIME;
  return m === 'fake' || m === 'real' || (m === 'auto' && process.platform === 'win32');
}

export function allEngines(): ImageEngine[] {
  const real = localAvailable() ? [localEngine, ...REAL_ENGINES] : REAL_ENGINES;
  return config().ENABLE_STUB_ENGINES ? [...real, ...stubEngines] : real;
}

export function getEngine(id: string): ImageEngine {
  const e = allEngines().find((x) => x.id === id);
  if (!e) throw notFound(`The engine “${id}” isn't available.`);
  return e;
}

export function defaultConfigFor(e: ImageEngine): EngineConfig {
  return {
    engine_id: e.id,
    enabled: e.id !== 'fal-lora',
    prompt_adapter: '',
    max_concurrency: e.defaults.max_concurrency ?? 2,
    model_id: e.defaults.model_id,
    draft_model_id: e.defaults.draft_model_id,
    default_aspect: e.defaults.default_aspect,
    default_quality: e.defaults.default_quality,
    pricing: e.defaults.pricing,
  };
}

export async function engineConfig(id: string): Promise<EngineConfig> {
  const row = await maybe<EngineConfig>(db(), 'select * from studio.engine_configs where engine_id = $1', [id]);
  return row ?? defaultConfigFor(getEngine(id));
}

export async function engineConfigs(): Promise<EngineConfig[]> {
  const rows = await many<EngineConfig>(db(), 'select * from studio.engine_configs');
  return allEngines().map((e) => rows.find((r) => r.engine_id === e.id) ?? defaultConfigFor(e));
}

/** Insert missing engine config rows with shipped defaults. Existing settings are never overwritten. */
export async function seedEngineConfigs() {
  for (const e of allEngines()) {
    const c = defaultConfigFor(e);
    await db().query(
      `insert into studio.engine_configs (engine_id, enabled, model_id, draft_model_id, default_aspect, default_quality, prompt_adapter, max_concurrency, pricing)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (engine_id) do nothing`,
      [c.engine_id, c.enabled, c.model_id, c.draft_model_id, c.default_aspect, c.default_quality, c.prompt_adapter, c.max_concurrency, JSON.stringify(c.pricing)],
    );
  }
}
