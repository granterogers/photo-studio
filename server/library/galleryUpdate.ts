// Updating a whole gallery: change its prompt, choose which reference photos it may use, then remake
// every photo. Each new image replaces the current one once it's ready (the same as Replace on one photo).
import { randomUUID } from 'node:crypto';
import { STYLE_SUGGESTIONS, applyStyle, currentStyle } from '../../shared/constants';
import { planFromPrompt } from '../../shared/promptPlan';
import { db, many, maybe, one } from '../db/pool';
import { planRequest } from '../generation/builder';
import { assertUnderCap, enqueue } from '../generation/jobs';
import { badRequest, notFound } from '../lib/errors';
import { createShot, pickReferences, rememberPrompt, removeShot, uniqueShotSlug } from './galleries';
import { withUrls } from './service';
import { startPlanning } from '../planning/planner';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IN_FLIGHT = ['queued', 'sending', 'generating', 'waiting', 'unknown'];

async function liveGallery(id: string) {
  const g = await maybe(db(), 'select * from studio.galleries where id = $1 and deleted_at is null', [id]);
  if (!g) throw notFound('That gallery no longer exists.');
  return g;
}

const liveShots = (galleryId: string) =>
  many(db(), 'select * from studio.shots where gallery_id = $1 and deleted_at is null order by position, created_at', [galleryId]);

/**
 * A new prompt for the whole gallery. A gallery made from a prompt is planned again from the new text,
 * the same way it was made: numbered items become its photos (matched in order, so each keeps its
 * history), extra items are added and photos no longer in the list are taken out. The style chosen for
 * it is kept. Any other gallery just gets the new gallery prompt. Nothing is made until Remake.
 */
export async function reprompt(galleryId: string, input: { text: string; style?: string | null; onlyMe?: unknown }) {
  const g = await liveGallery(galleryId);
  const text = String(input.text ?? '');
  if (!text.trim()) throw badRequest('PROMPT_REQUIRED', 'Write the prompt first.');
  if (text.length > 20_000) throw badRequest('PROMPT_TOO_LONG', 'Keep the prompt under 20,000 characters.');
  if (typeof input.onlyMe === 'boolean') await db().query('update studio.galleries set only_me = $2 where id = $1', [galleryId, input.onlyMe]);
  if (!g.source_prompt) {
    await db().query('update studio.galleries set prompt = $2, updated_at = now() where id = $1', [galleryId, text]);
    return { added: 0, removed: 0, changed: 0 };
  }

  const shots = await liveShots(galleryId);
  const plan = planFromPrompt(text, null, Math.max(1, shots.length));
  if (!plan.shots.some((s) => s.prompt.trim()) && !plan.galleryPrompt) throw badRequest('PROMPT_REQUIRED', 'The prompt only had instructions, nothing to picture.');
  // The style is kept unless a new one (or none) is chosen.
  const styleId = input.style === undefined ? currentStyle(g.prompt) : input.style;
  const style = STYLE_SUGGESTIONS.find((s) => s.id === styleId);
  const prompt = style ? applyStyle(plan.galleryPrompt, style.text) : plan.galleryPrompt;
  await db().query('update studio.galleries set prompt = $2, source_prompt = $3, updated_at = now() where id = $1', [galleryId, prompt, text]);

  let changed = 0;
  let added = 0;
  for (const [i, p] of plan.shots.entries()) {
    const s = shots[i];
    if (!s) {
      await createShot(galleryId, { name: p.name, prompt: p.prompt, kind: p.kind, aspect: p.aspect, engine_id: shots[0]?.engine_id });
      added++;
      continue;
    }
    if (s.name === p.name && s.prompt === p.prompt && s.kind === p.kind && s.aspect === p.aspect) continue;
    changed++;
    const slug = s.name === p.name ? s.slug : await uniqueShotSlug(db(), galleryId, p.name);
    // What's in the picture changed, so its reference photos are chosen again for it.
    const refs = p.kind === 'portrait' && s.mode !== 'edit_photo'
      ? await pickReferences(db(), s.person_id, s.engine_id, p.prompt, s.framing, { galleryId, shotId: s.id })
      : null;
    await db().query(
      `update studio.shots set name = $2, slug = $3, prompt = $4, kind = $5, aspect = $6,
         primary_photo_id = case when $7 then $8 else primary_photo_id end,
         supporting_photo_ids = case when $7 then $9 else supporting_photo_ids end, updated_at = now()
       where id = $1`,
      [s.id, p.name, slug, p.prompt, p.kind, p.aspect, !!refs, refs?.primary ?? null, refs?.supporting ?? []],
    );
  }
  const extra = shots.slice(plan.shots.length);
  for (const s of extra) await removeShot(s.id);
  // Planned again by the language model, like a new gallery (decision 102): the remake's images wait for it.
  await startPlanning(galleryId, text, shots[0]?.engine_id ?? (await liveShots(galleryId))[0]?.engine_id ?? '');
  await rememberPrompt(text, style?.id ?? null, g.name);
  return { added, removed: extra.length, changed };
}

/** The newest image of a shot that's still in the gallery (what Remake replaces). */
async function currentImage(shotId: string) {
  return maybe(
    db(),
    `select id from studio.candidates where shot_id = $1 and deleted_at is null and status <> 'rejected' order by version desc, created_at desc limit 1`,
    [shotId],
  );
}

/** Remake: one request per photo in the gallery, each replacing its current image. Photos already being made are left alone. */
async function remakeRequests(galleryId: string) {
  await liveGallery(galleryId);
  const shots = await liveShots(galleryId);
  const busy = new Set(
    (await many(db(), `select distinct shot_id from studio.jobs where shot_id = any($1) and status = any($2)`, [shots.map((s) => s.id), IN_FLIGHT])).map((r) => r.shot_id),
  );
  const out = [];
  for (const s of shots) {
    if (busy.has(s.id)) continue;
    const replaces = (await currentImage(s.id))?.id ?? null;
    out.push({ shot: s, replaces, plan: await planRequest(s.id, s.engine_id, { replaces }) });
  }
  return { requests: out, busy: busy.size };
}

export async function planRemake(galleryId: string) {
  const { requests, busy } = await remakeRequests(galleryId);
  const shots = requests.map((r) => ({
    shotId: r.shot.id,
    engineId: r.plan.engine.id,
    engineLabel: r.plan.engine.label,
    estimateUsd: r.plan.estimate.usd,
    replaces: r.replaces,
    errors: r.plan.errors,
  }));
  return { shots, busy, totalUsd: shots.filter((s) => !s.errors.length).reduce((a, s) => a + s.estimateUsd, 0) };
}

export async function enqueueRemake(galleryId: string, clientKey: string) {
  if (!/^[A-Za-z0-9:-]{8,80}$/.test(clientKey ?? '')) throw badRequest('CLIENT_KEY', 'Missing request key.');
  const prior = await many(db(), `select * from studio.jobs where client_key like $1 || '%'`, [clientKey]);
  if (prior.length) return { jobs: prior, skipped: [], reused: true };
  const { requests } = await remakeRequests(galleryId);
  const sendable = requests.filter((r) => !r.plan.errors.length);
  await assertUnderCap(sendable.reduce((a, r) => a + r.plan.estimate.usd, 0));
  const batchId = randomUUID();
  const jobs: any[] = [];
  for (const [i, r] of sendable.entries()) {
    const e = await enqueue({ shotId: r.shot.id, engineIds: [r.plan.engine.id], clientKey: `${clientKey}:r${i}`, batchId, replaces: r.replaces ?? undefined }, [r.plan]);
    jobs.push(...e.jobs);
  }
  const skipped = requests.filter((r) => r.plan.errors.length).map((r) => ({ shotId: r.shot.id, errors: r.plan.errors }));
  return { jobs, skipped, reused: false, batchId };
}

/**
 * The reference photos of a gallery: every photo its photos are made from (with how many use it), and
 * the ones switched off for it. Switched-off photos are never chosen for, or sent with, this gallery.
 */
export async function galleryReferences(galleryId: string) {
  const g = await liveGallery(galleryId);
  const shots = (await liveShots(galleryId)).filter((s) => s.kind === 'portrait');
  const uses = new Map<string, number>();
  for (const s of shots) {
    for (const id of new Set([s.primary_photo_id, ...(s.supporting_photo_ids ?? [])].filter(Boolean) as string[])) uses.set(id, (uses.get(id) ?? 0) + 1);
  }
  const excluded: string[] = g.excluded_photo_ids ?? [];
  const ids = [...new Set([...uses.keys(), ...excluded])];
  const rows = ids.length ? await withUrls(await many(db(), 'select * from studio.photos where id = any($1) and deleted_at is null', [ids])) : [];
  const photos = rows
    .map((p) => ({ id: p.id, thumb_url: p.thumb_url, original_filename: p.original_filename, uses: uses.get(p.id) ?? 0, excluded: excluded.includes(p.id) }))
    .sort((a, b) => Number(a.excluded) - Number(b.excluded) || b.uses - a.uses || a.original_filename.localeCompare(b.original_filename));
  return { photos, portraitCount: shots.length };
}

/** Switch reference photos off (or back on) for a gallery; its photos that used them choose again. */
export async function setExcludedPhotos(galleryId: string, excludedIds: unknown) {
  await liveGallery(galleryId);
  if (!Array.isArray(excludedIds) || excludedIds.some((id) => typeof id !== 'string' || !UUID.test(id)))
    throw badRequest('PHOTOS', 'Choose the photos to leave out.');
  const excluded = [...new Set(excludedIds as string[])];
  await one(db(), 'update studio.galleries set excluded_photo_ids = $2, updated_at = now() where id = $1 returning id', [galleryId, excluded]);
  for (const s of await liveShots(galleryId)) {
    if (s.kind !== 'portrait' || s.mode === 'edit_photo') continue;
    const used = [s.primary_photo_id, ...(s.supporting_photo_ids ?? [])].filter(Boolean) as string[];
    if (!used.some((id) => excluded.includes(id))) continue;
    const refs = await pickReferences(db(), s.person_id, s.engine_id, s.prompt, s.framing, { galleryId, shotId: s.id });
    await db().query('update studio.shots set primary_photo_id = $2, supporting_photo_ids = $3, updated_at = now() where id = $1', [s.id, refs.primary, refs.supporting]);
  }
  return galleryReferences(galleryId);
}
