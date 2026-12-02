// Fills in a person's face-and-body profile from their approved photos, by itself: nobody should have to
// type "short dark-brown hair" into a form. It uses an online engine the user already has a key for
// (OpenAI, else Google), once per person, a few seconds after they finish approving photos. It costs about
// a cent, which goes into Spend like everything else, and it respects the monthly cap. Fields the person
// typed themselves are never overwritten.
import sharp from 'sharp';
import { cleanProfile, type PersonProfile } from '../../shared/people';
import type { ProviderId } from '../../shared/constants';
import { config } from '../config';
import { db, maybe, one } from '../db/pool';
import { mergeDescriptions, parseDescription } from '../localai/toolkit';
import { getKey } from '../settings/service';
import { blobs } from '../storage';
import { describePhotos } from './people';

/** Approved photos needed before it's worth describing someone. */
export const MIN_PHOTOS = 3;
/** What one description costs at most (a handful of small images and a short answer). */
const ESTIMATE_USD = 0.02;
const RETRY_AFTER_MS = 60 * 60_000;

const PROMPT =
  'These are photos of the same person, for a photographer who will make new photos of them and must get ' +
  'their appearance right. Do not identify or name them. Describe only what the photos show of their physical ' +
  'appearance. Answer with exactly these lines, each "label: value", and write "unknown" for anything the photos ' +
  'do not show:\n' +
  'gender: \nage: (approximate, e.g. late 40s)\nheight: (impression, e.g. tall, average)\nbuild: \nface: (shape, jaw, cheekbones)\n' +
  'eyes: (colour, shape, brows)\nhair: (colour, length, style, hairline)\nfacial hair: \nskin: (tone, texture, freckles, lines)\n' +
  'posture: \nfeatures: (glasses, tattoos, scars, other distinguishing details)';

interface Described {
  text: string;
  provider: ProviderId;
  model: string;
  costUsd: number;
  usage: unknown;
}

type Describer = (images: Buffer[], key: string) => Promise<Omit<Described, 'provider'>>;

async function postJson(url: string, headers: Record<string, string>, body: unknown) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
  const j = (await r.json().catch(() => ({}))) as any;
  return { ok: r.ok, status: r.status, j };
}

// Text models change more often than image ones: try the newest first and fall back.
const OPENAI_MODELS = ['gpt-5-mini', 'gpt-4.1-mini', 'gpt-4o-mini'];
const GEMINI_MODELS = ['gemini-flash-latest', 'gemini-2.5-flash'];

const openai: Describer = async (images, key) => {
  let last = '';
  for (const model of OPENAI_MODELS) {
    const { ok, status, j } = await postJson('https://api.openai.com/v1/responses', { authorization: `Bearer ${key}` }, {
      model,
      max_output_tokens: 3000,
      input: [
        {
          role: 'user',
          content: [
            { type: 'input_text', text: PROMPT },
            ...images.map((b) => ({ type: 'input_image', image_url: `data:image/jpeg;base64,${b.toString('base64')}`, detail: 'low' })),
          ],
        },
      ],
    });
    if (ok) {
      const text = (j.output ?? []).flatMap((o: any) => o.content ?? []).filter((c: any) => c.type === 'output_text').map((c: any) => c.text).join('\n');
      const u = j.usage ?? {};
      // Priced generously ($1 per million in, $8 per million out): it's an estimate either way.
      const costUsd = ((u.input_tokens ?? 0) * 1 + (u.output_tokens ?? 0) * 8) / 1e6;
      return { text, model, costUsd: costUsd || ESTIMATE_USD, usage: u };
    }
    last = j?.error?.message ?? `OpenAI answered ${status}`;
    if (status === 401 || status === 429 || !/model/i.test(last)) break;
  }
  throw new Error(last);
};

const gemini: Describer = async (images, key) => {
  let last = '';
  for (const model of GEMINI_MODELS) {
    const { ok, status, j } = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { 'x-goog-api-key': key }, {
      contents: [{ parts: [{ text: PROMPT }, ...images.map((b) => ({ inline_data: { mime_type: 'image/jpeg', data: b.toString('base64') } }))] }],
    });
    if (ok) {
      const text = (j.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('\n');
      const u = j.usageMetadata ?? {};
      const costUsd = ((u.promptTokenCount ?? 0) * 0.5 + (u.candidatesTokenCount ?? 0) * 3 + (u.thoughtsTokenCount ?? 0) * 3) / 1e6;
      return { text, model, costUsd: costUsd || ESTIMATE_USD, usage: u };
    }
    last = j?.error?.message ?? `Google answered ${status}`;
    if (status === 401 || status === 403 || status === 429 || !/model/i.test(last)) break;
  }
  throw new Error(last);
};

/** Tests and screenshots: a made-up description, no provider. */
const fake: Describer = async () => ({
  text: 'gender: man\nage: late 40s\nheight: tall\nbuild: lean, athletic build\nface: oval face, strong jaw\neyes: brown eyes, thick straight brows\nhair: short dark-brown hair, receding at the temples\nfacial hair: short salt-and-pepper beard\nskin: light olive skin\nposture: unknown\nfeatures: unknown',
  model: 'fake',
  costUsd: 0.004,
  usage: {},
});

/** The provider to use: the first one with a key that can read photos. */
async function pickProvider(): Promise<{ provider: ProviderId; key: string; describe: Describer } | null> {
  for (const provider of ['openai', 'gemini'] as const) {
    const key = await getKey(provider);
    if (key) return { provider, key, describe: config().PROFILE_DESCRIBER === 'fake' ? fake : provider === 'openai' ? openai : gemini };
  }
  return null;
}

async function underCap() {
  const s = await one(db(), 'select monthly_cap_usd from studio.app_settings where id');
  if (s.monthly_cap_usd === null || s.monthly_cap_usd === undefined) return true;
  const spent = await one(db(), `select coalesce(sum(cost_usd), 0)::float as v from studio.spend_ledger where created_at >= date_trunc('month', now())`);
  return spent.v + ESTIMATE_USD <= Number(s.monthly_cap_usd);
}

const running = new Set<string>();

/**
 * Describes `personId` from their photos and fills in the empty fields of their profile.
 * `force` re-runs it (the "Fill in again" button); otherwise it runs once per person.
 */
export async function autoProfile(personId: string, opts: { force?: boolean } = {}) {
  if (config().PROFILE_DESCRIBER === 'off' || running.has(personId)) return null;
  const person = await maybe(db(), 'select * from studio.people where id = $1 and deleted_at is null', [personId]);
  if (!person) return null;
  const state = person.profile_auto ?? {};
  if (!opts.force) {
    if (state.status === 'done') return null;
    // (A run left "running" by a restart is stale after ten minutes.)
    if (state.status === 'running' && Date.now() - new Date(state.at).getTime() < 10 * 60_000) return null;
    if (state.status === 'failed' && Date.now() - new Date(state.at).getTime() < RETRY_AFTER_MS) return null;
  }
  const photos = await describePhotos(personId);
  if (photos.length < MIN_PHOTOS) return null;
  const p = await pickProvider();
  if (!p) return null;
  const mark = (s: Record<string, unknown>) =>
    db().query(`update studio.people set profile_auto = $2 where id = $1`, [personId, JSON.stringify({ ...s, at: new Date().toISOString() })]);
  if (!(await underCap())) {
    await mark({ status: 'skipped', error: 'Your monthly spending cap has been reached.' });
    return null;
  }
  running.add(personId);
  await mark({ status: 'running', provider: p.provider, photos: photos.length });
  try {
    const images: Buffer[] = [];
    for (const ph of photos) {
      const row = await one(db(), 'select original_key, working_key, preview_key from studio.photos where id = $1', [ph.id]);
      const bytes = row.working_key ? await blobs().get('working', row.working_key) : await blobs().get('originals', row.original_key);
      images.push(await sharp(bytes).rotate().resize(768, 768, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer());
    }
    const d = await p.describe(images, p.key);
    await db().query(
      `insert into studio.spend_ledger (engine_id, model_id, cost_usd, is_estimate, usage) values ($1, $2, $3, true, $4)`,
      [`${p.provider}-describe`, d.model, d.costUsd.toFixed(4), JSON.stringify({ purpose: 'profile from photos', personId, photos: photos.length, usage: d.usage })],
    );
    const found = cleanProfile(mergeDescriptions([{ framing: null, fields: parseDescription(d.text) }]));
    if (!Object.keys(found).length) throw new Error("The answer didn't describe anyone (the provider may have declined).");
    // Only the empty fields: anything typed by hand stays.
    const fresh = await one(db(), 'select profile from studio.people where id = $1', [personId]);
    const merged: PersonProfile = { ...found, ...cleanProfile(fresh.profile) };
    await db().query(`update studio.people set profile = $2, updated_at = now() where id = $1`, [personId, JSON.stringify(merged)]);
    await mark({ status: 'done', provider: p.provider, model: d.model, photos: photos.length, cost: Number(d.costUsd.toFixed(4)), filled: Object.keys(found).length });
    return merged;
  } catch (e) {
    await mark({ status: 'failed', provider: p.provider, error: (e as Error).message.slice(0, 300) });
    return null;
  } finally {
    running.delete(personId);
  }
}

const timers = new Map<string, NodeJS.Timeout>();

/** After photos are approved: describe the person once they've stopped approving for a few seconds. */
export function scheduleAutoProfile(personId: string, delayMs = 8000) {
  if (config().PROFILE_DESCRIBER === 'off') return;
  clearTimeout(timers.get(personId));
  const t = setTimeout(() => {
    timers.delete(personId);
    void autoProfile(personId).catch(() => {});
  }, delayMs);
  t.unref();
  timers.set(personId, t);
}

/** Everyone who hasn't been described yet (after an API key is added, and at start-up). */
export async function autoProfileEveryone() {
  if (config().PROFILE_DESCRIBER === 'off') return;
  const people = await db().query(`select id from studio.people where deleted_at is null and coalesce(profile_auto->>'status', '') not in ('done')`);
  for (const r of people.rows) await autoProfile(r.id).catch(() => {});
}
