import { DEFAULT_LIKENESS_INSTRUCTION, PROVIDERS, type ProviderId } from '../../shared/constants';
import { parseKeyText } from '../../shared/keyfile';
import { db, many, maybe, one, tx } from '../db/pool';
import { badRequest, notFound } from '../lib/errors';
import { decryptSecret, encryptSecret } from './crypto';

// ------------------------------------------------------------------------------------------------
// API keys
// ------------------------------------------------------------------------------------------------

/** Parse a key file (plain text, .env or JSON). Shared with the browser's Load step. */
export function parseKeyFile(provider: ProviderId, content: string): string {
  try {
    return parseKeyText(provider, content);
  } catch (e) {
    throw badRequest('KEY_FILE_INVALID', (e as Error).message);
  }
}

export async function saveKey(provider: ProviderId, key: string) {
  if (!PROVIDERS.some((p) => p.id === provider)) throw badRequest('UNKNOWN_PROVIDER', 'Unknown provider.');
  const clean = key.trim();
  if (clean.length < 8 || /\s/.test(clean)) throw badRequest('KEY_INVALID', "That doesn't look like a complete key. Check you copied all of it.");
  const { ciphertext, iv, authTag } = encryptSecret(clean);
  await db().query(
    `insert into studio.api_keys (provider, ciphertext, iv, auth_tag, last4, updated_at) values ($1,$2,$3,$4,$5, now())
     on conflict (provider) do update set ciphertext = excluded.ciphertext, iv = excluded.iv, auth_tag = excluded.auth_tag,
       last4 = excluded.last4, updated_at = now()`,
    [provider, ciphertext, iv, authTag, clean.slice(-4)],
  );
  return keyStatus();
}

export async function deleteKey(provider: ProviderId) {
  await db().query('delete from studio.api_keys where provider = $1', [provider]);
  return keyStatus();
}

/** Only ever exposes configured/not set and the last 4 characters. */
export async function keyStatus() {
  const rows = await many(db(), 'select provider, last4, updated_at from studio.api_keys');
  return PROVIDERS.map((p) => {
    const r = rows.find((x) => x.provider === p.id);
    return { provider: p.id, label: p.label, envName: p.envName, configured: !!r, last4: r?.last4 ?? null, updatedAt: r?.updated_at ?? null };
  });
}

/** Server/worker only: decrypt at call time. */
export async function getKey(provider: ProviderId): Promise<string | null> {
  const r = await maybe(db(), 'select ciphertext, iv, auth_tag from studio.api_keys where provider = $1', [provider]);
  if (!r) return null;
  return decryptSecret(r.ciphertext, r.iv, r.auth_tag);
}

// ------------------------------------------------------------------------------------------------
// App settings
// ------------------------------------------------------------------------------------------------

export async function appSettings() {
  return one(db(), 'select * from studio.app_settings where id');
}

export async function updateAppSettings(patch: { default_engine?: string; monthly_cap_usd?: number | null; guidance_dismissed?: boolean }) {
  const cur = await appSettings();
  const next = { ...cur, ...patch };
  if (next.monthly_cap_usd !== null && (typeof next.monthly_cap_usd !== 'number' || next.monthly_cap_usd < 0))
    throw badRequest('CAP_INVALID', 'Enter a monthly cap of $0 or more, or leave it empty for no cap.');
  return one(
    db(),
    `update studio.app_settings set default_engine = $1, monthly_cap_usd = $2, guidance_dismissed = $3, updated_at = now() where id returning *`,
    [next.default_engine, next.monthly_cap_usd, next.guidance_dismissed],
  );
}

export async function updateUiState(patch: Record<string, unknown>) {
  const r = await one(
    db(),
    `update studio.app_settings set ui_state = ui_state || $1::jsonb, updated_at = now() where id returning ui_state`,
    [JSON.stringify(patch)],
  );
  return r.ui_state;
}

// ------------------------------------------------------------------------------------------------
// Likeness instruction (versioned)
// ------------------------------------------------------------------------------------------------

export async function likenessVersions() {
  return many(db(), 'select * from studio.likeness_instructions order by version desc');
}

export async function currentLikeness() {
  return one(db(), 'select * from studio.likeness_instructions order by version desc limit 1');
}

export async function saveLikeness(body: string) {
  const text = body.trim();
  if (text.length < 20) throw badRequest('LIKENESS_TOO_SHORT', 'The likeness instruction is too short to be useful.');
  return tx(async (c) => {
    const cur = await maybe(c, 'select * from studio.likeness_instructions order by version desc limit 1 for update');
    if (cur && cur.body === text) return cur;
    return one(
      c,
      `insert into studio.likeness_instructions (version, body, is_default) values ($1, $2, $3) returning *`,
      [(cur?.version ?? 0) + 1, text, text === DEFAULT_LIKENESS_INSTRUCTION],
    );
  });
}

export async function restoreLikeness(versionId?: string) {
  if (!versionId) return saveLikeness(DEFAULT_LIKENESS_INSTRUCTION);
  const v = await maybe(db(), 'select * from studio.likeness_instructions where id = $1', [versionId]);
  if (!v) throw notFound('That version no longer exists.');
  return saveLikeness(v.body);
}

// ------------------------------------------------------------------------------------------------
// Drafts (server-side so they follow you across devices)
// ------------------------------------------------------------------------------------------------

export async function getDraft(key: string) {
  const r = await maybe(db(), 'select data, updated_at from studio.drafts where key = $1', [key]);
  return r ?? { data: null, updated_at: null };
}

export async function saveDraft(key: string, data: unknown) {
  if (data === null) {
    await db().query('delete from studio.drafts where key = $1', [key]);
    return { data: null, updated_at: null };
  }
  return one(
    db(),
    `insert into studio.drafts (key, data, updated_at) values ($1, $2, now())
     on conflict (key) do update set data = excluded.data, updated_at = now() returning data, updated_at`,
    [key.slice(0, 200), JSON.stringify(data)],
  );
}
