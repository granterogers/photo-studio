// People: who appears in the photos, their face-and-body profile, and their personal models.
import { unlink } from 'node:fs/promises';
import { SELF_PERSON_ID, cleanProfile, newTriggerWord, profileCompleteness, profileSentence, type PersonProfile } from '../../shared/people';
import { config } from '../config';
import { db, many, maybe, one, tx } from '../db/pool';
import { AppError, badRequest, conflict, fromDbError, notFound } from '../lib/errors';
import { localRuntime } from '../localai/runtime';
import { BASE_MODEL, DEFAULT_STEPS, MAX_TRAINING_PHOTOS, MIN_TRAINING_PHOTOS, NEEDS_DOWNLOAD, RECOMMENDED_TRAINING_PHOTOS } from '../localai/toolkit';
import { mergeDescriptions, parseDescription } from '../localai/toolkit';

export async function listPeople() {
  const people = await many(
    db(),
    `select p.*,
       (select count(*) from studio.photos f where f.person_id = p.id and f.deleted_at is null)::int as photo_count,
       (select count(*) from studio.photos f where f.person_id = p.id and f.deleted_at is null and f.status = 'approved')::int as approved_count,
       (select count(*) from studio.photos f where f.person_id = p.id and f.deleted_at is null and f.status = 'approved'
          and (f.tags && array['half-body','full-body']))::int as body_count,
       (select count(*) from studio.photos f where f.person_id = p.id and f.deleted_at is null and f.active)::int as active_count
     from studio.people p where p.deleted_at is null
     order by (p.id = $1) desc, p.created_at`,
    [SELF_PERSON_ID],
  );
  const models = await many(db(), `select * from studio.person_models where status <> 'cancelled' order by created_at desc`);
  const row = await maybe(db(), `select stage, worker_activity, learn_files_status, extract(epoch from now() - worker_seen_at) as seen_ago from studio.local_ai where id`);
  const local = row && { ...row, learn_ready: await learningReady() };
  // Can "Write it from the photos" use an online engine? (A Google or OpenAI key; Google first.)
  const reader = await maybe(db(), `select provider from studio.api_keys where provider in ('openai', 'gemini') order by provider asc limit 1`);
  return people.map((p) => ({
    ...p,
    auto_profile_provider: config().PROFILE_DESCRIBER === 'off' ? null : (reader?.provider ?? null),
    is_self: p.id === SELF_PERSON_ID,
    profile_sentence: profileSentence(p.profile as PersonProfile),
    completeness: profileCompleteness(p.profile as PersonProfile),
    models: models.filter((m) => m.person_id === p.id).map((m) => ({ ...publicModel(m), waiting: m.status === 'queued' ? waitingFor(m, local) : null })),
  }));
}

/** Why a queued model hasn't started yet, in plain words. */
export function waitingFor(
  m: { attempts?: number; stage?: string | null },
  local: { stage?: string | null; worker_activity?: string | null; seen_ago?: number | string | null; learn_ready?: boolean; learn_files_status?: string | null } | null,
) {
  const seen = local?.seen_ago == null ? null : Number(local.seen_ago);
  if (seen === null || seen > 45) return "Photo Studio's background helper isn't running, so learning can't start yet. It starts again by itself; if this message stays for more than a few minutes, quit Photo Studio from the tray and open it again.";
  if (local?.worker_activity === 'install') return `Waiting for the free AI setup to finish first${local.stage ? ` (${local.stage})` : ''}.`;
  if (local?.learn_ready === false) {
    return ['queued', 'downloading'].includes(local.learn_files_status ?? '')
      ? 'Waiting for the download for learning to finish (it needs no internet after that).'
      : 'Waiting for the download for learning: press Download above while the internet is good.';
  }
  if (local?.worker_activity === 'describe') return 'Waiting while it finishes describing someone from their photos.';
  if (local?.worker_activity === 'tag') return 'Waiting a moment while it tags your photos.';
  if (local?.worker_activity === 'train') return 'Waiting for the other personal model to finish learning.';
  if ((m.attempts ?? 0) > 0 && m.stage) return m.stage;
  return 'Starting…';
}

/** Is the download learning needs on this PC (and checked)? A file check: no internet. */
async function learningReady() {
  const rt = await localRuntime();
  return !!rt && (await rt.learningFiles().catch(() => null))?.ready === true;
}

/** The weights' location on this PC isn't needed by the browser. */
function publicModel(m: any) {
  const { lora_file: _file, ...rest } = m;
  return { ...rest, has_file: !!m.lora_file };
}

export async function createPerson(name: string) {
  const n = String(name ?? '').trim();
  if (!n) throw badRequest('NAME_REQUIRED', 'Give the person a name.');
  if (n.length > 80) throw badRequest('NAME_TOO_LONG', 'Keep the name under 80 characters.');
  for (let i = 0; i < 5; i++) {
    const r = await maybe(db(), `insert into studio.people (name, trigger_word) values ($1, $2) on conflict (trigger_word) do nothing returning *`, [n, newTriggerWord()]);
    if (r) return r;
  }
  throw new AppError(500, 'TRIGGER', "Couldn't create the person. Try again.");
}

export async function updatePerson(id: string, patch: { name?: string; profile?: unknown }) {
  const p = await maybe(db(), 'select * from studio.people where id = $1 and deleted_at is null', [id]);
  if (!p) throw notFound('That person no longer exists.');
  const name = patch.name !== undefined ? String(patch.name).trim() : p.name;
  if (!name) throw badRequest('NAME_REQUIRED', 'Give the person a name.');
  const profile = patch.profile !== undefined ? cleanProfile(patch.profile) : p.profile;
  return one(db(), 'update studio.people set name = $2, profile = $3, updated_at = now() where id = $1 returning *', [id, name.slice(0, 80), JSON.stringify(profile)]);
}

export async function removePerson(id: string) {
  if (id === SELF_PERSON_ID) throw badRequest('SELF', "You can't remove yourself. Rename this person if you like.");
  const p = await maybe(db(), 'select * from studio.people where id = $1 and deleted_at is null', [id]);
  if (!p) throw notFound();
  const used = await one(
    db(),
    `select (select count(*) from studio.photos where person_id = $1 and deleted_at is null)::int as photos,
            (select count(*) from studio.shots where person_id = $1 and deleted_at is null)::int as shots`,
    [id],
  );
  if (used.photos || used.shots)
    throw conflict('IN_USE', `${p.name} still has ${used.photos} photo(s) and ${used.shots} shot(s). Remove or reassign those first.`);
  await db().query('update studio.people set deleted_at = now() where id = $1', [id]);
  return { removed: true };
}

/** Move a photo to another person (it leaves any shots of the previous person). */
export async function assignPhoto(photoId: string, personId: string) {
  const person = await maybe(db(), 'select id from studio.people where id = $1 and deleted_at is null', [personId]);
  if (!person) throw notFound('That person no longer exists.');
  return tx(async (c) => {
    const p = await maybe(c, 'select * from studio.photos where id = $1 and deleted_at is null for update', [photoId]);
    if (!p) throw notFound();
    if (p.person_id === personId) return p;
    await c.query(
      `update studio.shots set primary_photo_id = case when primary_photo_id = $1 then null else primary_photo_id end,
         supporting_photo_ids = array_remove(supporting_photo_ids, $1),
         edit_source_photo_id = case when edit_source_photo_id = $1 then null else edit_source_photo_id end
       where $1 = any(supporting_photo_ids) or primary_photo_id = $1 or edit_source_photo_id = $1`,
      [photoId],
    );
    try {
      // It starts inactive for the new person (their 16-active limit is separate).
      return await one(c, 'update studio.photos set person_id = $2, active = false where id = $1 returning *', [photoId, personId]);
    } catch (e) {
      throw fromDbError(e) ?? e;
    }
  });
}

// ------------------------------------------------------------------------------------------------
// Personal models
// ------------------------------------------------------------------------------------------------

/** Training photos: approved real photos of the person, most varied first, at most 40. */
export async function trainingPhotos(personId: string) {
  const rows = await many(
    db(),
    `select id, tags, original_filename, created_at, low_resolution, auto_tagged_at from studio.photos
     where person_id = $1 and status = 'approved' and deleted_at is null order by low_resolution, active desc, created_at desc`,
    [personId],
  );
  return rows.slice(0, MAX_TRAINING_PHOTOS);
}

export async function trainingPlan(personId: string) {
  const photos = await trainingPhotos(personId);
  const body = photos.filter((p) => p.tags.includes('half-body') || p.tags.includes('full-body')).length;
  const closeUps = photos.filter((p) => p.tags.includes('close-up')).length;
  const local = await maybe(db(), 'select status, tag_status, tag_error from studio.local_ai where id');
  const autoTags = local?.status === 'ready';
  const untagged = autoTags ? photos.filter((p) => !p.auto_tagged_at).length : 0;
  const tagging = { auto: autoTags, waiting: untagged, failed: untagged && local?.tag_status === 'failed' ? local.tag_error : null };
  const tips: string[] = [];
  if (photos.length < RECOMMENDED_TRAINING_PHOTOS) tips.push(`${RECOMMENDED_TRAINING_PHOTOS}–30 approved photos give the best likeness (you have ${photos.length}).`);
  // While photos are still being tagged, the counts aren't final: no advice about them yet.
  if (!untagged) {
    if (body < 4)
      tips.push(`Add at least 4 waist-up or full-body photos${autoTags ? '' : ' (and tag them)'} so it learns your build and proportions, not just your face.`);
    if (closeUps < 4) tips.push('Include at least 4 clear head-and-shoulders photos for facial detail.');
  }
  return {
    photos: photos.length,
    body,
    closeUps,
    minimum: MIN_TRAINING_PHOTOS,
    recommended: RECOMMENDED_TRAINING_PHOTOS,
    canStart: photos.length >= MIN_TRAINING_PHOTOS,
    steps: DEFAULT_STEPS,
    tips,
    tagging,
  };
}

export async function startTraining(personId: string, opts: { steps?: number } = {}) {
  const person = await maybe(db(), 'select * from studio.people where id = $1 and deleted_at is null', [personId]);
  if (!person) throw notFound('That person no longer exists.');
  const local = await one(db(), 'select status from studio.local_ai where id');
  if (local.status !== 'ready') throw conflict('LOCAL_NOT_READY', 'Set up the free image AI first: Settings → Free on this PC.');
  if (!(await learningReady())) throw conflict('NEEDS_DOWNLOAD', NEEDS_DOWNLOAD);
  const photos = await trainingPhotos(personId);
  if (photos.length < MIN_TRAINING_PHOTOS)
    throw badRequest('TOO_FEW_PHOTOS', `Approve at least ${MIN_TRAINING_PHOTOS} real photos of ${person.name} first (${photos.length} so far). ${RECOMMENDED_TRAINING_PHOTOS}–30 is better.`);
  const steps = Math.round(Math.min(6000, Math.max(500, Number(opts.steps) || DEFAULT_STEPS)));
  try {
    return await one(
      db(),
      `insert into studio.person_models (person_id, base_model, trigger_word, photo_ids, steps, stage)
       values ($1,$2,$3,$4,$5,'Waiting to start') returning *`,
      [personId, BASE_MODEL, person.trigger_word, photos.map((p) => p.id), steps],
    ).then(publicModel);
  } catch (e: any) {
    if (String(e?.message).includes('person_models_one_active')) throw conflict('ALREADY_LEARNING', 'A personal model is already learning. Wait for it to finish, or stop it.');
    throw fromDbError(e) ?? e;
  }
}

export async function cancelTraining(modelId: string) {
  const r = await maybe(
    db(),
    `update studio.person_models set status = 'cancelled', stage = 'Stopped', finished_at = now(), updated_at = now()
     where id = $1 and status in ('queued','training','interrupted') returning *`,
    [modelId],
  );
  if (!r) throw conflict('NOT_RUNNING', 'This model is not learning.');
  return publicModel(r);
}

/** Pick up where an interrupted model left off (AI Toolkit resumes from its last checkpoint). */
export async function resumeTraining(modelId: string) {
  if (!(await learningReady())) throw conflict('NEEDS_DOWNLOAD', NEEDS_DOWNLOAD);
  try {
    const r = await maybe(
      db(),
      `update studio.person_models set status = 'queued', stage = 'Waiting to continue', error_message = null, attempts = 0, updated_at = now()
       where id = $1 and status in ('interrupted','failed') returning *`,
      [modelId],
    );
    if (!r) throw conflict('NOT_INTERRUPTED', 'Only a stopped or failed model can continue.');
    return publicModel(r);
  } catch (e: any) {
    if (String(e?.message).includes('person_models_one_active')) throw conflict('ALREADY_LEARNING', 'A personal model is already learning. Wait for it to finish, or stop it.');
    throw e;
  }
}

export async function useModel(modelId: string) {
  return tx(async (c) => {
    const m = await maybe(c, 'select * from studio.person_models where id = $1 for update', [modelId]);
    if (!m) throw notFound();
    if (m.status !== 'ready') throw conflict('NOT_READY', 'Only a finished model can be used.');
    await c.query('update studio.person_models set in_use = false where person_id = $1 and in_use', [m.person_id]);
    return publicModel(await one(c, 'update studio.person_models set in_use = true, updated_at = now() where id = $1 returning *', [modelId]));
  });
}

export async function deleteModel(modelId: string) {
  const m = await maybe(db(), 'select * from studio.person_models where id = $1', [modelId]);
  if (!m) throw notFound();
  if (['queued', 'training'].includes(m.status)) throw conflict('LEARNING', 'Stop it first.');
  const busy = await maybe(
    db(),
    `select 1 from studio.jobs where engine_id = 'local' and status in ('queued','sending','generating') and request_snapshot->'personalModel'->>'id' = $1`,
    [modelId],
  );
  if (busy) throw conflict('IN_USE', 'Images are being made with this model. Wait for them to finish.');
  await db().query('delete from studio.person_models where id = $1', [modelId]);
  if (m.lora_file) await unlink(m.lora_file).catch(() => {});
  return { removed: true };
}

// ------------------------------------------------------------------------------------------------
// Draft profile from photos (free, on this PC)
// ------------------------------------------------------------------------------------------------

/** Up to six photos that together show the face clearly and the whole body. */
export async function describePhotos(personId: string) {
  const rows = await many(
    db(),
    `select id, tags, original_filename from studio.photos where person_id = $1 and status = 'approved' and deleted_at is null
     order by low_resolution, created_at desc`,
    [personId],
  );
  const pick: any[] = [];
  const add = (pred: (t: string[]) => boolean, n: number) => {
    for (const r of rows) if (pick.length < 6 && n > 0 && !pick.includes(r) && pred(r.tags)) (pick.push(r), n--);
  };
  add((t) => t.includes('front') && t.includes('close-up'), 2);
  add((t) => t.includes('full-body'), 2);
  add((t) => t.includes('half-body') || t.includes('three-quarter'), 1);
  add(() => true, 6);
  return pick;
}

export async function requestDescribe(personId: string) {
  const local = await one(db(), 'select * from studio.local_ai where id');
  if (local.status !== 'ready') throw conflict('LOCAL_NOT_READY', 'Set up the free image AI first: Settings → Free on this PC.');
  if (['queued', 'running'].includes(local.describe_status)) throw conflict('BUSY', 'Photo Studio is already looking at photos. Wait a moment.');
  const photos = await describePhotos(personId);
  if (!photos.length) throw badRequest('NO_PHOTOS', 'Approve some real photos of this person first.');
  await db().query(
    `update studio.local_ai set describe_person_id = $1, describe_status = 'queued', describe_result = null, describe_error = null, updated_at = now() where id`,
    [personId],
  );
  return { photos: photos.length };
}

/** The draft, once ready: merged from each photo's description. Never saved without the person's OK. */
export function draftFromDescriptions(items: { framing: string | null; text: string }[]): PersonProfile {
  return cleanProfile(mergeDescriptions(items.map((i) => ({ framing: i.framing, fields: parseDescription(i.text) }))));
}
