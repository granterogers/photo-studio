import { personGender, type Gender } from '../../shared/people';
import { createHash } from 'node:crypto';
import { EDIT_LABELS, REFERENCE_LABELS, cleanPrompt } from '../../shared/constants';
import { fixText, lessonsText, type FeedbackItem } from '../../shared/feedback';
import { onlyMeByDefault, ALONE_AGAIN, GENDER_LINE, NO_PERSON, ONE_OF_YOU, ONE_OF_YOU_ALONE, OTHER_PEOPLE, REALISM, lookText, type Look } from '../../shared/looks';
import { aboutTheSet, forPhoto } from '../../shared/variety';
import { db, many, maybe, one, type Queryable } from '../db/pool';
import { getEngine, engineConfig } from '../engines/registry';
import { ensureLook, pickReferences } from '../library/galleries';
import type { CostEstimate, EngineConfig, GenerationRequest, ImageEngine, ValidationError } from '../engines/types';
import { badRequest, notFound } from '../lib/errors';

/** Everything captured at click time. Editing prompts later never changes this. */
export interface RequestSnapshot {
  shotId: string;
  galleryId: string;
  engineId: string;
  modelId: string;
  mode: 'new_scene' | 'edit_photo';
  kind: 'portrait' | 'no_person';
  aspect: 'square' | 'portrait' | 'landscape';
  quality: string;
  galleryPrompt: string;
  shotPrompt: string;
  likenessId: string | null;
  likenessVersion: number | null;
  finalPrompt: string;
  /** Ordered: image 1 first. Real photo ids only. */
  referenceIds: string[];
  primaryId: string | null;
  protectRegions: { x: number; y: number; w: number; h: number }[];
  /** Who the shot is of. (profileText: a written description of them, sent before 1.4.104; no longer used.) */
  personId?: string | null;
  profileText?: string | null;
  /** The personal model used (engines that draw the person from it rather than from photos). */
  personalModel?: { id: string; file: string; triggerWord: string } | null;
  /** The shot's look (light, camera, colour, expression, clothes) as written into the prompt. */
  look?: Look | null;
  /** The feedback used: lessons switched on for this person, and (Replace) the replaced image's feedback. */
  feedbackIds?: string[];
}

export interface PlannedRequest {
  snapshot: RequestSnapshot;
  requestHash: string;
  engine: ImageEngine;
  config: EngineConfig;
  errors: ValidationError[];
  estimate: CostEstimate;
  /** Metadata for the "Will be sent" preview. */
  references: { id: string; role: 'primary' | 'supporting' | 'edit-source'; filename: string; mime: string; bytes: number }[];
}

/**
 * Assemble the final prompt in the required order: labels, likeness, one-photo line, gallery, shot, look, feedback
 * lessons, realism, engine adapter. With a personal model the person is named by its trigger word instead of
 * being shown in reference photos.
 */
export function assemblePrompt(p: {
  kind: 'portrait' | 'no_person';
  mode: 'new_scene' | 'edit_photo';
  likeness: string | null;
  galleryPrompt: string;
  shotPrompt: string;
  adapter: string;
  referenceCount: number;
  triggerWord?: string | null;
  /** The shot's own look, so a gallery's images don't all share one light, smile and shirt. */
  look?: string | null;
  /** Corrections from earlier feedback on this person (portraits only). */
  lessons?: string | null;
  /** Replace: what was wrong with the image being replaced. */
  fix?: string | null;
  /** "Only me in the photos": true alone, false others may be in it, null/undefined decided from the words. */
  alone?: boolean | null;
  /** The person is a man or a woman (decision 105). */
  gender?: Gender | null;
}): string {
  const parts: string[] = [];
  // The person comes from their photos (or their personal model) only: no written description of them.
  if (p.kind === 'portrait' && p.triggerWord) {
    parts.push(`A real, unretouched photograph of ${p.triggerWord}${p.gender ? `, a ${p.gender}` : ''}.`);
  } else if (p.kind === 'portrait' && p.referenceCount > 0) {
    parts.push(p.mode === 'edit_photo' ? EDIT_LABELS : REFERENCE_LABELS);
    if (p.likeness) parts.push(p.likeness);
  }
  if (p.kind === 'portrait' && p.mode !== 'edit_photo' && p.gender) parts.push(GENDER_LINE[p.gender]);
  const g = cleanPrompt(p.galleryPrompt).trim();
  const s = cleanPrompt(p.shotPrompt).trim();
  // Said early, so it frames everything after it: one photo, the person once, and nobody else unless asked for.
  const alone = p.alone ?? !OTHER_PEOPLE.test(`${g}\n${s}`);
  const oneOfYou = p.kind === 'portrait' && p.mode !== 'edit_photo';
  if (oneOfYou) parts.push(alone ? ONE_OF_YOU_ALONE : ONE_OF_YOU);
  if (g) parts.push(g);
  if (s) parts.push(s);
  if (p.look?.trim()) parts.push(p.look.trim());
  if (p.kind === 'portrait' && p.lessons?.trim()) parts.push(p.lessons.trim());
  if (p.fix?.trim()) parts.push(p.fix.trim());
  parts.push(REALISM);
  if (oneOfYou && p.alone === true) parts.push(ALONE_AGAIN);
  if (p.kind === 'no_person') parts.push(NO_PERSON);
  if (p.adapter.trim()) parts.push(p.adapter.trim());
  return parts.join('\n\n');
}

export function hashRequest(s: RequestSnapshot): string {
  const material = {
    shot: s.shotId,
    engine: s.engineId,
    model: s.modelId,
    mode: s.mode,
    kind: s.kind,
    prompt: s.finalPrompt,
    refs: s.referenceIds,
    aspect: s.aspect,
    quality: s.quality,
    protect: s.protectRegions,
    // Only present when used, so the hashes of earlier requests are unchanged.
    ...(s.personalModel ? { personal: s.personalModel.id } : {}),
  };
  return createHash('sha256').update(JSON.stringify(material)).digest('hex');
}

export async function planRequest(
  shotId: string,
  engineId: string,
  opts: { draft?: boolean; q?: Queryable; replaces?: string | null } = {},
): Promise<PlannedRequest> {
  const q = opts.q ?? db();
  let shot = await maybe(q, 'select * from studio.shots where id = $1 and deleted_at is null', [shotId]);
  if (!shot) throw notFound('That shot no longer exists.');
  // A description written about the whole set (made before photos got their own share, or typed that way)
  // becomes this photo's share now, and is saved so the photo shows what it was sent (decision 101).
  if (aboutTheSet(shot.prompt ?? '')) {
    const nth = await one(
      q,
      `select count(*)::int as n from studio.shots where gallery_id = $1 and deleted_at is null and (position, created_at) < ($2, $3)`,
      [shot.gallery_id, shot.position, shot.created_at],
    );
    const prompt = forPhoto(shot.prompt, nth.n);
    await q.query('update studio.shots set prompt = $2, updated_at = now() where id = $1', [shot.id, prompt]);
    shot = { ...shot, prompt };
  }
  const engine = getEngine(engineId);
  // No reference photos chosen yet (e.g. photos were approved after the gallery was made): choose them now,
  // the same way a new shot does. The user never has to pick a primary photo.
  // A photo switched off for this gallery is never sent: the shot chooses again without it.
  const excluded: string[] = (await maybe(q, 'select excluded_photo_ids from studio.galleries where id = $1', [shot.gallery_id]))?.excluded_photo_ids ?? [];
  const usesExcluded = [shot.primary_photo_id, ...(shot.supporting_photo_ids as string[])].some((id) => id && excluded.includes(id));
  if (shot.kind === 'portrait' && (!shot.primary_photo_id || usesExcluded) && !shot.edit_source_photo_id && !engine.usesPersonalModel) {
    const refs = await pickReferences(q, shot.person_id, engineId, shot.prompt, shot.framing, { galleryId: shot.gallery_id, shotId: shot.id });
    if (!refs.primary && usesExcluded) {
      shot = await one(q, `update studio.shots set primary_photo_id = null, supporting_photo_ids = '{}', updated_at = now() where id = $1 returning *`, [shotId]);
    }
    if (refs.primary) {
      shot = await one(
        q,
        `update studio.shots set primary_photo_id = $2, supporting_photo_ids = $3, updated_at = now() where id = $1 returning *`,
        [shotId, refs.primary, refs.supporting],
      );
    }
  }
  shot = await ensureLook(q, shot);
  const look: Look | null = shot.look
    ? shot.kind === 'portrait'
      ? shot.look
      : { light: shot.look.light, camera: shot.look.camera, colour: shot.look.colour }
    : null;
  const gallery = await one(q, 'select * from studio.galleries where id = $1', [shot.gallery_id]);
  const config = await engineConfig(engineId);
  const errors: ValidationError[] = [];
  if (!config.enabled) errors.push({ code: 'ENGINE_DISABLED', message: `${engine.label} is turned off in Settings → Engines.` });
  const modelId = opts.draft && config.draft_model_id ? config.draft_model_id : config.model_id;

  // References: edit source (edit mode) or primary first, then supporting; primary sent once.
  const ordered: { id: string; role: 'primary' | 'supporting' | 'edit-source' }[] = [];
  const person = await maybe(q, 'select * from studio.people where id = $1', [shot.person_id]);
  let personalModel: RequestSnapshot['personalModel'] = null;
  if (engine.usesPersonalModel && shot.kind === 'portrait') {
    // The person comes from their personal model; no reference photos are sent.
    const m = await maybe(q, `select * from studio.person_models where person_id = $1 and in_use and status = 'ready'`, [shot.person_id]);
    if (m?.lora_file) personalModel = { id: m.id, file: m.lora_file, triggerWord: m.trigger_word };
    else
      errors.push({
        code: 'NO_PERSONAL_MODEL',
        message: `Photo Studio hasn't learned ${person?.name === 'Me' ? 'your' : `${person?.name ?? 'this person'}'s`} face and body yet. Open People → Learn, or choose another engine.`,
      });
  }
  if (engine.provider === 'local') {
    const local = await maybe(q, 'select status from studio.local_ai where id');
    if (local?.status !== 'ready')
      errors.push({ code: 'LOCAL_NOT_READY', message: 'The free image AI isn\'t set up on this PC yet. Set it up in Settings → Free on this PC.' });
  }
  if (shot.kind === 'portrait' && !engine.usesPersonalModel) {
    if (shot.mode === 'edit_photo') {
      if (shot.edit_source_photo_id) ordered.push({ id: shot.edit_source_photo_id, role: 'edit-source' });
      else errors.push({ code: 'NO_EDIT_SOURCE', message: 'Choose the real photo to edit.' });
    } else if (shot.primary_photo_id) {
      ordered.push({ id: shot.primary_photo_id, role: 'primary' });
    }
    for (const id of shot.supporting_photo_ids as string[]) {
      if (!ordered.some((o) => o.id === id)) ordered.push({ id, role: 'supporting' });
    }
  }
  const photos = ordered.length
    ? await many(q, 'select id, original_filename, mime, bytes, status, active, deleted_at, working_key from studio.photos where id = any($1)', [
        ordered.map((o) => o.id),
      ])
    : [];
  const references: PlannedRequest['references'] = [];
  for (const o of ordered) {
    const p = photos.find((x) => x.id === o.id);
    if (!p || p.deleted_at) {
      errors.push({ code: 'MISSING_SOURCE', message: 'A selected reference photo was deleted. Choose another photo.' });
      continue;
    }
    if (p.status !== 'approved') {
      errors.push({ code: 'NOT_APPROVED', message: `${p.original_filename} isn't an approved real photo.` });
      continue;
    }
    // HEIC originals are sent as their JPEG working copy (engines don't accept HEIC).
    references.push({ id: o.id, role: o.role, filename: p.original_filename, mime: p.working_key ? 'image/jpeg' : p.mime, bytes: Number(p.bytes) });
  }

  const likeness = shot.kind === 'portrait' && !engine.usesPersonalModel ? await maybe(q, 'select * from studio.likeness_instructions order by version desc limit 1') : null;
  // Feedback: lessons switched on for this person (newest first) and, for Replace, the replaced image's own.
  const fixRows: (FeedbackItem & { id: string })[] = opts.replaces
    ? await many(q, 'select id, reasons, note from studio.feedback where candidate_id = $1 and deleted_at is null order by created_at desc', [opts.replaces])
    : [];
  const lessonRows: (FeedbackItem & { id: string })[] =
    shot.kind === 'portrait'
      ? (
          await many(q, 'select id, reasons, note from studio.feedback where person_id = $1 and active and deleted_at is null order by created_at desc limit 50', [
            shot.person_id,
          ])
        ).filter((r) => !fixRows.some((f) => f.id === r.id))
      : [];
  const finalPrompt = assemblePrompt({
    kind: shot.kind,
    mode: shot.mode,
    likeness: likeness?.body ?? null,
    galleryPrompt: gallery.prompt,
    shotPrompt: shot.prompt,
    adapter: config.prompt_adapter,
    referenceCount: ordered.length,
    triggerWord: personalModel?.triggerWord ?? null,
    look: lookText(look, { gallery: gallery.prompt, shot: shot.prompt }),
    lessons: lessonsText(lessonRows),
    fix: fixText(fixRows),
    // Your tick, or (galleries from before it) your own words: never the planned description ("palms together").
    alone: gallery.only_me ?? (gallery.source_prompt ? onlyMeByDefault(gallery.source_prompt) : null),
    gender: personGender(person),
  });
  const snapshot: RequestSnapshot = {
    shotId: shot.id,
    galleryId: gallery.id,
    engineId,
    modelId,
    mode: shot.mode,
    kind: shot.kind,
    aspect: shot.aspect,
    quality: shot.quality,
    galleryPrompt: gallery.prompt,
    shotPrompt: shot.prompt,
    likenessId: likeness?.id ?? null,
    likenessVersion: likeness?.version ?? null,
    finalPrompt,
    referenceIds: ordered.map((o) => o.id),
    primaryId: ordered[0]?.id ?? null,
    protectRegions: shot.mode === 'edit_photo' ? shot.protect_regions : [],
    personId: shot.person_id ?? null,
    personalModel,
    look,
    ...(fixRows.length || lessonRows.length ? { feedbackIds: [...fixRows, ...lessonRows].map((r) => r.id) } : {}),
  };
  const req = toEngineRequest(snapshot, references.map((r) => ({ ...r, bytes: Buffer.alloc(0) })));
  if (!errors.some((e) => e.code === 'MISSING_SOURCE' || e.code === 'NOT_APPROVED' || e.code === 'NOT_ACTIVE')) {
    errors.push(...engine.validate(req));
  }
  const caps = engine.capabilities(modelId);
  const total = references.reduce((a, r) => a + r.bytes, 0);
  if (total > caps.maxRequestBytes * 4) {
    errors.push({ code: 'REQUEST_TOO_LARGE', message: `These photos total ${(total / 1e6).toFixed(0)} MB, more than ${engine.label} can take even after resizing. Remove a supporting photo.` });
  }
  return {
    snapshot,
    requestHash: hashRequest(snapshot),
    engine,
    config,
    errors,
    estimate: engine.estimateCost(req, config),
    references,
  };
}

export function toEngineRequest(
  s: RequestSnapshot,
  images: { id: string; role: 'primary' | 'supporting' | 'edit-source'; filename: string; mime: string; bytes: Buffer | number; downscaled?: any }[],
): GenerationRequest {
  return {
    engineId: s.engineId,
    modelId: s.modelId,
    mode: s.mode,
    kind: s.kind,
    aspect: s.aspect,
    quality: s.quality,
    prompt: s.finalPrompt,
    images: images.map((i) => ({
      photoId: i.id,
      role: i.role,
      filename: i.filename,
      mime: i.mime,
      bytes: Buffer.isBuffer(i.bytes) ? i.bytes : Buffer.alloc(0),
      downscaled: i.downscaled,
    })),
    outputFormat: 'png',
    personalModel: s.personalModel ?? null,
  };
}

export function assertSendable(plan: PlannedRequest) {
  if (plan.errors.length) throw badRequest(plan.errors[0].code, plan.errors[0].message, { errors: plan.errors });
}
