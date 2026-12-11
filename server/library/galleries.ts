import { DEFAULT_GALLERY_PROMPT, DEFAULT_SHOT_LIST, STYLE_SUGGESTIONS, applyStyle, slugify } from '../../shared/constants';
import { SELF_PERSON_ID, inferFraming } from '../../shared/people';
import { onlyMeByDefault, pickLook, type Look } from '../../shared/looks';
import { planFromPrompt } from '../../shared/promptPlan';
import { db, many, maybe, one, tx, type Queryable } from '../db/pool';
import { allEngines, engineConfig, getEngine } from '../engines/registry';
import { badRequest, fromDbError, notFound } from '../lib/errors';
import { blobs } from '../storage';
import { chooseReferences, type Choice } from './references';
import { progressFor } from '../generation/progress';
import { startPlanning } from '../planning/planner';

const MAX_AUTO_REFERENCES = 6;

/** The best reference photos of `personId` for a shot, within the engine's limit. */
// From the person's active photos; if none are switched on, from all their approved photos (saying yes
// to a photo is what counts).
export async function pickReferences(
  q: Queryable,
  personId: string,
  engineId: string,
  prompt: string,
  framing: string | null,
  where: { galleryId?: string; shotId?: string | null } = {},
): Promise<Choice> {
  const approved = await many(
    q,
    `select id, tags, created_at, low_resolution, original_filename, active from studio.photos
     where status = 'approved' and deleted_at is null and person_id = $1 order by created_at desc`,
    [personId],
  );
  // Photos switched off for this gallery are never chosen for it.
  const excluded = new Set<string>(
    where.galleryId ? ((await maybe(q, 'select excluded_photo_ids from studio.galleries where id = $1', [where.galleryId]))?.excluded_photo_ids ?? []) : [],
  );
  const allowed = approved.filter((p: any) => !excluded.has(p.id));
  // Every photo you've added is used (you delete the ones you don't want), so all of them are candidates.
  const photos = allowed;
  let max = MAX_AUTO_REFERENCES;
  try {
    const e = getEngine(engineId);
    if (!e.usesPersonalModel) max = Math.min(max, e.capabilities((await engineConfig(engineId)).model_id).maxPersonReferences);
  } catch {
    /* unknown engine: keep the default */
  }
  // The main photos the gallery's other shots already use.
  const used = new Map<string, number>();
  if (where.galleryId) {
    const rows = await many(
      q,
      `select primary_photo_id as id from studio.shots where gallery_id = $1 and deleted_at is null and primary_photo_id is not null and id is distinct from $2`,
      [where.galleryId, where.shotId ?? null],
    );
    for (const r of rows) used.set(r.id, (used.get(r.id) ?? 0) + 1);
  }
  return chooseReferences(photos, inferFraming(prompt, framing), max, used);
}

/** The looks of the gallery's other shots. */
export async function otherLooks(q: Queryable, galleryId: string, shotId: string | null): Promise<Look[]> {
  const rows = await many(q, `select look from studio.shots where gallery_id = $1 and deleted_at is null and look is not null and id is distinct from $2`, [galleryId, shotId]);
  return rows.map((r) => r.look as Look);
}

/** The shot's look, chosen now if it has none yet (shots made before looks existed). */
export async function ensureLook(q: Queryable, shot: any) {
  if (shot.look) return shot;
  const look = pickLook(shot.kind, await otherLooks(q, shot.gallery_id, shot.id));
  let next = await one(q, `update studio.shots set look = $2 where id = $1 returning *`, [shot.id, JSON.stringify(look)]);
  // Made before shots led with different photos: if another shot leads with the same one, choose again.
  if (next.kind === 'portrait' && next.mode === 'new_scene' && next.primary_photo_id) {
    const shared = await maybe(
      q,
      `select 1 from studio.shots where gallery_id = $1 and id <> $2 and deleted_at is null and primary_photo_id = $3 limit 1`,
      [next.gallery_id, next.id, next.primary_photo_id],
    );
    if (shared) {
      const refs = await pickReferences(q, next.person_id, next.engine_id, next.prompt, next.framing, { galleryId: next.gallery_id, shotId: next.id });
      if (refs.primary)
        next = await one(q, `update studio.shots set primary_photo_id = $2, supporting_photo_ids = $3 where id = $1 returning *`, [next.id, refs.primary, refs.supporting]);
    }
  }
  return next;
}

/** "Shuffle the look": a different light, camera, colour, expression and clothes for this shot. */
export async function shuffleLook(id: string) {
  const s = await maybe(db(), 'select * from studio.shots where id = $1 and deleted_at is null', [id]);
  if (!s) throw notFound('That shot no longer exists.');
  const others = await otherLooks(db(), s.gallery_id, s.id);
  const look = pickLook(s.kind, s.look ? [...others, s.look, s.look] : others);
  return one(db(), `update studio.shots set look = $2, updated_at = now() where id = $1 returning *`, [id, JSON.stringify(look)]);
}

async function uniqueGallerySlug(q: Queryable, name: string) {
  const base = slugify(name);
  const taken = new Set((await many(q, `select slug from studio.galleries where slug like $1 || '%'`, [base])).map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

export async function uniqueShotSlug(q: Queryable, galleryId: string, name: string) {
  const base = slugify(name);
  const taken = new Set((await many(q, `select slug from studio.shots where gallery_id = $1`, [galleryId])).map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

export async function templatePrompt(template: string) {
  if (template === 'default') return DEFAULT_GALLERY_PROMPT;
  if (template === 'empty') return '';
  const g = await maybe(db(), 'select prompt from studio.galleries where id = $1 and deleted_at is null', [template]);
  if (!g) throw notFound('That template gallery no longer exists.');
  return g.prompt as string;
}

type StartShot = { name: string; prompt: string; kind: string; aspect: string; quality?: string; engine_id?: string; mode?: string; person_id?: string; framing?: string };

export async function createGallery(input: { name: string; prompt: string; template: string; defaultEngine: string; shots?: StartShot[]; sourcePrompt?: string }) {
  const name = (input.name ?? '').trim();
  if (!name) throw badRequest('NAME_REQUIRED', 'Give the gallery a name.');
  if (name.length > 120) throw badRequest('NAME_TOO_LONG', 'Keep the gallery name under 120 characters.');
  return tx(async (c) => {
    const slug = await uniqueGallerySlug(c, name);
    const g = await one(c, `insert into studio.galleries (name, slug, prompt, source_prompt) values ($1,$2,$3,$4) returning *`, [name, slug, input.prompt ?? '', input.sourcePrompt ?? '']);
    // Starting shots. An existing-gallery template copies shot settings only: fresh shots, empty history.
    let shots: StartShot[] = [];
    if (input.shots) shots = input.shots;
    else if (input.template === 'default') shots = DEFAULT_SHOT_LIST;
    else if (input.template !== 'empty') {
      shots = await many(
        c,
        `select name, prompt, kind, aspect, quality, engine_id, mode, person_id, framing from studio.shots where gallery_id = $1 and deleted_at is null order by position`,
        [input.template],
      );
    }
    // Each portrait shot starts with the reference photos that suit its framing (face, or face and body).
    for (const [i, s] of shots.entries()) {
      const shotSlug = await uniqueShotSlug(c, g.id, s.name);
      const engine = s.engine_id ?? input.defaultEngine;
      const person = s.person_id ?? SELF_PERSON_ID;
      const refs = s.kind === 'portrait' ? await pickReferences(c, person, engine, s.prompt, s.framing ?? 'auto', { galleryId: g.id }) : null;
      const look = pickLook(s.kind === 'no_person' ? 'no_person' : 'portrait', await otherLooks(c, g.id, null));
      await c.query(
        `insert into studio.shots (gallery_id, position, name, slug, prompt, kind, aspect, quality, engine_id, mode, primary_photo_id, supporting_photo_ids, person_id, framing, look)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [g.id, i, s.name, shotSlug, s.prompt, s.kind, s.aspect, s.quality ?? (await defaultQuality(c, engine)),
          engine, s.mode ?? 'new_scene', refs?.primary ?? null, refs?.supporting ?? [], person, s.framing ?? 'auto', JSON.stringify(look)],
      );
    }
    return g;
  });
}

/** A gallery made from one pasted prompt: one shot per photo it asks for (see shared/promptPlan.ts). */
export async function createFromPrompt(input: { text: string; count?: number; name?: string; engineId: string; style?: string | null; onlyMe?: unknown }) {
  const text = String(input.text ?? '');
  if (!text.trim()) throw badRequest('PROMPT_REQUIRED', 'Paste or write a prompt first.');
  if (text.length > 20_000) throw badRequest('PROMPT_TOO_LONG', 'Keep the prompt under 20,000 characters.');
  if (!allEngines().some((e) => e.id === input.engineId)) throw badRequest('ENGINE', 'Choose an engine that is available.');
  const plan = planFromPrompt(text, Number(input.count) || null);
  if (!plan.shots.some((s) => s.prompt.trim()) && !plan.galleryPrompt) throw badRequest('PROMPT_REQUIRED', 'The prompt only had instructions, nothing to picture.');
  const name = (input.name ?? '').trim() || plan.name;
  // A style suggestion goes into the gallery prompt (so every photo gets it), marked so it can be swapped later.
  const style = STYLE_SUGGESTIONS.find((s) => s.id === input.style);
  const prompt = style ? applyStyle(plan.galleryPrompt, style.text) : plan.galleryPrompt;
  const gallery = await createGallery({ name: name.slice(0, 120), prompt, template: 'empty', defaultEngine: input.engineId, shots: plan.shots, sourcePrompt: text });
  // "Only me in the photos" (decision 104): as ticked, or from the words when not sent.
  const onlyMe = typeof input.onlyMe === 'boolean' ? input.onlyMe : onlyMeByDefault(text);
  await db().query('update studio.galleries set only_me = $2 where id = $1', [gallery.id, onlyMe]);
  // A language model plans each photo before any is made (decision 102); until then they have the rules' descriptions.
  const planner = await startPlanning(gallery.id, text, input.engineId);
  await rememberPrompt(text, style?.id ?? null, gallery.name);
  return { ...gallery, only_me: onlyMe, plan_status: planner ? 'waiting' : null, plan_engine: planner };
}

/** Keeps the prompt for New gallery's "Past prompts": the same text is one entry, moved to the top. */
export async function rememberPrompt(text: string, style: string | null, galleryName: string) {
  await db().query(
    `insert into studio.prompt_history (text, style, gallery_name) values ($1, $2, $3)
     on conflict (text_hash) do update set style = excluded.style, gallery_name = excluded.gallery_name,
       used_count = studio.prompt_history.used_count + 1, last_used_at = now()`,
    [text, style, galleryName],
  );
}

export async function promptHistory() {
  return {
    prompts: await many(
      db(),
      'select id, text, style, gallery_name, used_count, last_used_at from studio.prompt_history order by last_used_at desc limit 50',
    ),
  };
}

export async function forgetPrompt(id: string) {
  const r = await db().query('delete from studio.prompt_history where id = $1', [id]);
  if (!r.rowCount) throw notFound('That prompt is no longer in the history.');
  return { ok: true };
}

async function defaultQuality(q: Queryable, engineId: string) {
  const r = await maybe(q, 'select default_quality from studio.engine_configs where engine_id = $1', [engineId]);
  return r?.default_quality ?? 'high';
}

export async function listGalleries() {
  return many(
    db(),
    `select g.*,
       (select count(*) from studio.shots s where s.gallery_id = g.id and s.deleted_at is null)::int as shot_count,
       (select count(*) from studio.finished_images f where f.gallery_id = g.id and f.deleted_at is null)::int as finished_count,
       (select count(*) from studio.candidates c where c.gallery_id = g.id and c.status = 'pending' and c.deleted_at is null)::int as pending_count,
       (select count(*) from studio.shots s where s.gallery_id = g.id and s.deleted_at is null
          and exists (select 1 from studio.candidates c where c.shot_id = s.id and c.status <> 'rejected' and c.deleted_at is null))::int as made_count
     from studio.galleries g where g.deleted_at is null order by g.created_at desc`,
  );
}

export async function getGallery(id: string) {
  const g = await maybe(db(), 'select * from studio.galleries where id = $1 and deleted_at is null', [id]);
  if (!g) throw notFound('That gallery no longer exists.');
  const shots = await many(db(), `select * from studio.shots where gallery_id = $1 and deleted_at is null order by position, created_at`, [id]);
  const cands = await many(
    db(),
    `select c.id, c.shot_id, c.version, c.engine_id, c.model_id, c.status, c.blob_key, c.width, c.height, c.cost_usd, c.comparison_group_id, c.created_at,
            c.reject_reasons, c.protected_verified,
            (select coalesce(json_agg(json_build_object('id', f.id, 'reasons', f.reasons, 'note', f.note) order by f.created_at desc), '[]')
             from studio.feedback f where f.candidate_id = c.id and f.deleted_at is null) as feedback
     from studio.candidates c where c.gallery_id = $1 and c.deleted_at is null order by c.version desc`,
    [id],
  );
  const jobs = await many(
    db(),
    `select distinct on (shot_id, engine_id) id, shot_id, engine_id, model_id, status, error_code, error_message, estimated_cost_usd, comparison_group_id, created_at, handoff
     from studio.jobs where shot_id = any($1) order by shot_id, engine_id, created_at desc`,
    [shots.map((s) => s.id)],
  );
  const urls = await blobs().signedUrls('candidates', cands.map((c) => c.blob_key), 3600);
  // How far along each image being made is, and about how long until it's ready.
  const inflight = jobs.filter((j) => ['queued', 'sending', 'generating'].includes(j.status));
  const progress = inflight.length ? await progressFor(inflight.map((j) => j.engine_id)) : {};
  for (const j of jobs) j.progress = progress[j.id] ?? null;
  return {
    gallery: g,
    shots: shots.map((s) => {
      const sc = cands.filter((c) => c.shot_id === s.id).map((c) => ({ ...c, url: urls[c.blob_key] }));
      const sj = jobs.filter((j) => j.shot_id === s.id && !['done', 'superseded', 'cancelled'].includes(j.status));
      return { ...s, candidates: sc, jobs: sj, status: shotStatus(sc, sj) };
    }),
  };
}

export function shotStatus(cands: { status: string }[], jobs: { status: string }[]) {
  if (jobs.some((j) => ['queued', 'sending', 'generating'].includes(j.status))) return 'generating';
  if (jobs.some((j) => j.status === 'waiting')) return 'waiting';
  if (jobs.some((j) => j.status === 'unknown')) return 'unknown';
  if (cands.some((c) => c.status === 'pending')) return 'pending';
  if (cands.some((c) => c.status === 'approved')) return 'approved';
  if (jobs.some((j) => j.status === 'failed')) return 'failed';
  return 'missing';
}

export async function updateGallery(id: string, patch: { name?: string; prompt?: string }) {
  const g = await maybe(db(), 'select * from studio.galleries where id = $1 and deleted_at is null', [id]);
  if (!g) throw notFound();
  const name = patch.name !== undefined ? patch.name.trim() : g.name;
  if (!name) throw badRequest('NAME_REQUIRED', 'Give the gallery a name.');
  // Slug is deliberately not changed: renaming never renames or duplicates finished files.
  return one(db(), `update studio.galleries set name = $2, prompt = $3, updated_at = now() where id = $1 returning *`, [
    id,
    name,
    patch.prompt ?? g.prompt,
  ]);
}

/** Remove a gallery. Finished images stay in the finished library unless deleteFinished is set. */
export async function removeGallery(id: string, deleteFinished: boolean) {
  return tx(async (c) => {
    const g = await maybe(c, 'select * from studio.galleries where id = $1 and deleted_at is null', [id]);
    if (!g) throw notFound();
    await c.query(`update studio.jobs set status = 'cancelled' where status = 'queued' and shot_id in (select id from studio.shots where gallery_id = $1)`, [id]);
    await c.query('update studio.galleries set deleted_at = now() where id = $1', [id]);
    if (deleteFinished) {
      const pub = await maybe(c, 'select 1 from studio.finished_images where gallery_id = $1 and published_at is not null and deleted_at is null', [id]);
      if (pub) throw badRequest('PUBLISHED', 'Some images in this gallery are published. Unpublish them first, or keep the finished images.');
      await c.query('update studio.finished_images set deleted_at = now() where gallery_id = $1 and deleted_at is null', [id]);
    }
    return { removed: true };
  });
}

const SHOT_FIELDS = ['name', 'prompt', 'kind', 'mode', 'aspect', 'quality', 'engine_id', 'primary_photo_id', 'supporting_photo_ids', 'edit_source_photo_id', 'protect_regions', 'person_id', 'framing'] as const;
const FRAMING_IDS = ['auto', 'close-up', 'half-body', 'full-body'];

export async function createShot(galleryId: string, input: Record<string, any>) {
  const g = await maybe(db(), 'select * from studio.galleries where id = $1 and deleted_at is null', [galleryId]);
  if (!g) throw notFound();
  const name = String(input.name ?? 'New shot').trim() || 'New shot';
  const settings = await one(db(), 'select default_engine from studio.app_settings where id');
  const engine = input.engine_id ?? settings.default_engine;
  return tx(async (c) => {
    const pos = await one(c, 'select coalesce(max(position), -1) + 1 as p from studio.shots where gallery_id = $1', [galleryId]);
    const kind = input.kind === 'no_person' ? 'no_person' : 'portrait';
    const person = typeof input.person_id === 'string' ? input.person_id : SELF_PERSON_ID;
    const framing = FRAMING_IDS.includes(input.framing) ? input.framing : 'auto';
    const refs = kind === 'portrait' ? await pickReferences(c, person, engine, input.prompt ?? '', framing, { galleryId }) : null;
    const look = pickLook(kind, await otherLooks(c, galleryId, null));
    return one(
      c,
      `insert into studio.shots (gallery_id, position, name, slug, prompt, kind, aspect, quality, engine_id, primary_photo_id, supporting_photo_ids, person_id, framing, look)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning *`,
      [galleryId, pos.p, name, await uniqueShotSlug(c, galleryId, name), input.prompt ?? '', kind, input.aspect ?? 'portrait',
        input.quality ?? (await defaultQuality(c, engine)), engine, refs?.primary ?? null, refs?.supporting ?? [], person, framing, JSON.stringify(look)],
    ).catch((e) => {
      throw fromDbError(e) ?? e;
    });
  });
}

export async function updateShot(id: string, patch: Record<string, any>) {
  const s = await maybe(db(), 'select * from studio.shots where id = $1 and deleted_at is null', [id]);
  if (!s) throw notFound('That shot no longer exists.');
  const next: Record<string, any> = { ...s };
  for (const f of SHOT_FIELDS) if (patch[f] !== undefined) next[f] = patch[f];
  if (!String(next.name).trim()) throw badRequest('NAME_REQUIRED', 'Give the shot a name.');
  if (!['portrait', 'no_person'].includes(next.kind)) throw badRequest('KIND', 'Unknown shot type.');
  if (!['square', 'portrait', 'landscape'].includes(next.aspect)) throw badRequest('ASPECT', 'Unknown aspect ratio.');
  if (!Array.isArray(next.supporting_photo_ids)) throw badRequest('SUPPORTING', 'Supporting photos must be a list.');
  next.supporting_photo_ids = [...new Set(next.supporting_photo_ids as string[])].filter((x) => x !== next.primary_photo_id);
  if (next.supporting_photo_ids.length > 15) throw badRequest('TOO_MANY', 'A shot can use at most 16 photos including the primary.');
  if (!Array.isArray(next.protect_regions)) throw badRequest('REGIONS', 'Protected areas must be a list.');
  if (!FRAMING_IDS.includes(next.framing)) throw badRequest('FRAMING', 'Unknown framing.');
  if (next.engine_id !== s.engine_id && patch.quality === undefined) {
    // A new engine: keep the quality if it offers it, otherwise use that engine's default.
    const e = allEngines().find((x) => x.id === next.engine_id);
    if (e && !e.capabilities((await engineConfig(e.id)).model_id).qualities.includes(next.quality)) next.quality = (await engineConfig(e.id)).default_quality;
  }
  if (next.person_id !== s.person_id) {
    // A different person: their own photos, chosen afresh. (The old ones are of someone else.)
    const refs = await pickReferences(db(), next.person_id, next.engine_id, next.prompt, next.framing, { galleryId: s.gallery_id, shotId: id });
    next.primary_photo_id = refs.primary;
    next.supporting_photo_ids = refs.supporting;
    next.edit_source_photo_id = null;
  }
  if (next.kind === 'no_person') {
    next.primary_photo_id = null;
    next.supporting_photo_ids = [];
  }
  try {
    return await one(
      db(),
      `update studio.shots set name=$2, prompt=$3, kind=$4, mode=$5, aspect=$6, quality=$7, engine_id=$8, primary_photo_id=$9,
         supporting_photo_ids=$10, edit_source_photo_id=$11, protect_regions=$12, person_id=$13, framing=$14, updated_at=now() where id=$1 returning *`,
      [id, String(next.name).trim(), next.prompt, next.kind, next.mode, next.aspect, next.quality, next.engine_id, next.primary_photo_id,
        next.supporting_photo_ids, next.edit_source_photo_id, JSON.stringify(next.protect_regions), next.person_id, next.framing],
    );
  } catch (e) {
    throw fromDbError(e) ?? e;
  }
}

/** "Choose photos for me": replaces the shot's reference photos with the best ones for its framing. */
export async function autoReferences(id: string) {
  const s = await maybe(db(), 'select * from studio.shots where id = $1 and deleted_at is null', [id]);
  if (!s) throw notFound('That shot no longer exists.');
  if (s.kind !== 'portrait') throw badRequest('NO_PERSON', 'This shot has no person in it.');
  const refs = await pickReferences(db(), s.person_id, s.engine_id, s.prompt, s.framing, { galleryId: s.gallery_id, shotId: id });
  const shot = await updateShot(id, { primary_photo_id: refs.primary, supporting_photo_ids: refs.supporting });
  return { shot, reasons: refs.reasons, framing: inferFraming(s.prompt, s.framing) };
}

export async function reorderShots(galleryId: string, ids: string[]) {
  await tx(async (c) => {
    for (const [i, id] of ids.entries()) await c.query('update studio.shots set position = $3 where id = $1 and gallery_id = $2', [id, galleryId, i]);
  });
}

export async function removeShot(id: string) {
  await db().query(`update studio.jobs set status = 'cancelled' where status = 'queued' and shot_id = $1`, [id]);
  return one(db(), 'update studio.shots set deleted_at = now() where id = $1 returning id', [id]);
}

export async function shotHistory(shotId: string) {
  const rows = await many(
    db(),
    `select c.*, j.status as job_status from studio.candidates c join studio.jobs j on j.id = c.job_id
     where c.shot_id = $1 and c.deleted_at is null order by c.version desc`,
    [shotId],
  );
  const urls = await blobs().signedUrls('candidates', rows.map((r) => r.blob_key), 3600);
  return rows.map((r) => ({ ...r, url: urls[r.blob_key] }));
}
