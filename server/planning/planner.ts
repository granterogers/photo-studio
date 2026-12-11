// Plans each photo of a gallery made from a prompt with a language model before any of them is made
// (decision 102): the AI on this PC (the photo-reading model, already downloaded) when the photos are made
// on this PC, Gemini when they're made online. Until it's done the gallery's images wait; if it can't, the
// simple rules' descriptions (shared/promptPlan.ts) are used and an error report is written.
import { PLANNER_SYSTEM, parsePlan, plannerRequest, plannerTokens, type LlmPlan, type PlannerId } from '../../shared/planner';
import { onlyMeByDefault } from '../../shared/looks';
import { personGender } from '../../shared/people';
import { planFromPrompt } from '../../shared/promptPlan';
import { config } from '../config';
import { db, many, maybe, type Queryable } from '../db/pool';
import { httpError } from '../engines/http';
import { engineConfig, getEngine } from '../engines/registry';
import { planRequest } from '../generation/builder';
import { pickReferences, uniqueShotSlug } from '../library/galleries';
import { scrub } from '../lib/log';
import { localRuntime } from '../localai/runtime';
import { reportError } from '../reports/service';
import { getKey } from '../settings/service';

type Log = { info: (o: any, m?: string) => void; warn: (o: any, m?: string) => void };

/** Gemini's own names for its current fast text models, tried in order (a newer one replaces them in place). */
export const GEMINI_PLANNERS = ['gemini-flash-latest', 'gemini-flash-lite-latest'];
const GEMINI_BASE = 'https://generativelanguage.googleapis.com';
const ONLINE_TIMEOUT_MS = 3 * 60_000;
const LOCAL_TIMEOUT_MS = 30 * 60_000;

/** Test hooks: the mode (default: PHOTO_PLANNER) and what the simulated online planner answers. */
export const plannerControl = {
  mode: null as null | 'auto' | 'fake' | 'off',
  onlineAnswer: null as string | null,
  failOnline: false,
  asked: [] as { planner: PlannerId; user: string }[],
};

const mode = () => plannerControl.mode ?? config().PHOTO_PLANNER;

async function localCanPlan() {
  const rt = await localRuntime();
  return !!rt && (await rt.canPlan().catch(() => false));
}

const onlineCanPlan = async () => mode() === 'fake' || !!(await getKey('gemini'));

/** Which planner a gallery made with this engine uses; null: the simple rules. */
export async function choosePlanner(engineId: string): Promise<PlannerId | null> {
  if (mode() === 'off') return null;
  let local = false;
  try {
    local = getEngine(engineId).provider === 'local';
  } catch {
    /* unknown engine: online */
  }
  if (local) return (await localCanPlan()) ? 'local' : (await onlineCanPlan()) ? 'gemini' : null;
  return (await onlineCanPlan()) ? 'gemini' : null;
}

/**
 * After a prompt has been set out as photos by the simple rules: has them planned properly, when there's a
 * planner. A numbered list (each photo already written) or a picture without a person isn't planned.
 */
export async function startPlanning(galleryId: string, text: string, engineId: string, q: Queryable = db()) {
  const rules = planFromPrompt(text);
  if (rules.fromList || rules.shots[0]?.kind !== 'portrait') {
    await q.query('update studio.galleries set plan_status = null, plan_engine = null, planned_by = null where id = $1', [galleryId]);
    return null;
  }
  const planner = await choosePlanner(engineId);
  await q.query(`update studio.galleries set plan_status = $2, plan_engine = $3, planned_by = $4 where id = $1`, [
    galleryId,
    planner ? 'waiting' : null,
    planner,
    planner ? null : 'rules',
  ]);
  return planner;
}

/** After a restart: a plan that was being made starts again. */
export async function recoverPlanning() {
  await db().query(`update studio.galleries set plan_status = 'waiting' where plan_status = 'running'`);
}

/** Takes the next gallery waiting for this planner. */
export async function claimPlanning(planner: PlannerId) {
  return maybe(
    db(),
    `update studio.galleries set plan_status = 'running' where id = (
       select id from studio.galleries where plan_status = 'waiting' and plan_engine = $1 and deleted_at is null
       order by updated_at limit 1 for update skip locked)
     returning *`,
    [planner],
  );
}

let onlineBusy = false;

/** Worker loop: online planning runs beside everything else (it only uses the internet). Local planning is a localTick task. */
export async function planTick(log?: Log) {
  if (onlineBusy) return;
  const g = await claimPlanning('gemini');
  if (!g) {
    // A gallery waiting for the AI on this PC when it can't plan (removed, or its setup failed): the rules it is.
    // (While it's being set up or busy, the gallery waits for it.)
    const waiting = await maybe(
      db(),
      `select a.status from studio.galleries g, studio.local_ai a where a.id and g.plan_status = 'waiting' and g.plan_engine = 'local' limit 1`,
    );
    if (waiting && (['not_installed', 'failed', 'cancelled'].includes(waiting.status) || (waiting.status === 'ready' && !(await localCanPlan())))) {
      const stuck = await claimPlanning('local');
      if (stuck) await finish(stuck, null, "The AI on this PC isn't ready to plan, so each photo kept its simple description.");
    }
    return;
  }
  onlineBusy = true;
  void planGallery(g, AbortSignal.timeout(ONLINE_TIMEOUT_MS), log).finally(() => (onlineBusy = false));
}

/** Plans one claimed gallery's photos and lets its images go. */
export async function planGallery(g: any, signal: AbortSignal, log?: Log) {
  const shots = await liveShots(g.id);
  const planner: PlannerId = g.plan_engine;
  try {
    if (!shots.length) return await finish(g, null);
    const alone = g.only_me ?? onlyMeByDefault(g.source_prompt ?? '');
    const person = await maybe(db(), 'select profile, detected_gender from studio.people where id = $1', [shots[0].person_id]);
    const user = plannerRequest(g.source_prompt ?? '', shots.length, alone, personGender(person));
    plannerControl.asked.push({ planner, user });
    const input = { system: PLANNER_SYSTEM, user, maxTokens: plannerTokens(shots.length) };
    const answer = planner === 'local' ? await askLocal(input, signal) : await askGemini(input, signal);
    const plan = parsePlan(answer, shots.length, alone);
    if (!plan) throw new Error(`The planner's answer wasn't a plan of ${shots.length} photos: ${scrub(answer).slice(0, 300)}`);
    await finish(g, plan);
    log?.info({ gallery: g.id, planner, photos: plan.photos.length }, 'photos planned');
  } catch (e: any) {
    const message = scrub(String(e?.message ?? e)).slice(0, 1000);
    log?.warn({ gallery: g.id, planner, err: message }, 'planning failed; using the simple descriptions');
    void reportError({ kind: 'planning', message, log: e?.log ?? null, context: { planner, photos: shots.length } });
    await finish(g, null, message);
  }
}

async function askLocal(input: { system: string; user: string; maxTokens: number }, signal: AbortSignal) {
  const rt = await localRuntime();
  if (!rt) throw new Error('The AI on this PC is not available.');
  return rt.plan(input, () => {}, AbortSignal.any([signal, AbortSignal.timeout(LOCAL_TIMEOUT_MS)]));
}

/** Gemini's text model, with your Gemini key. Only the prompt's text is sent: never a photo. */
async function askGemini(input: { system: string; user: string; maxTokens: number }, signal: AbortSignal) {
  if (mode() === 'fake') {
    if (plannerControl.failOnline) throw new Error('Google answered 503: The model is overloaded.');
    if (plannerControl.onlineAnswer !== null) return plannerControl.onlineAnswer;
    const n = Number(input.user.match(/Number of photos: (\d+)/)?.[1] ?? 1);
    return JSON.stringify({
      name: 'Planned online',
      photos: Array.from({ length: n }, (_, i) => ({
        name: `Online pose ${i + 1}`,
        description: `The person holds online pose ${i + 1} in a sunny park, their whole body from head to feet in the frame, wearing a plain blue t-shirt.`,
      })),
    });
  }
  const key = await getKey('gemini');
  if (!key) throw new Error('No Gemini key is saved.');
  let last: Error = new Error('Gemini did not answer.');
  for (const model of GEMINI_PLANNERS) {
    const res = await fetch(`${GEMINI_BASE}/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: input.system }] },
        contents: [{ role: 'user', parts: [{ text: input.user }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.8, maxOutputTokens: input.maxTokens * 4 },
      }),
      signal,
    });
    if (res.ok) {
      const json: any = await res.json().catch(() => null);
      const parts: any[] = json?.candidates?.[0]?.content?.parts ?? [];
      const text = parts.filter((p) => !p.thought).map((p) => p.text ?? '').join('');
      if (text.trim()) return text;
      last = new Error(`Gemini answered without a plan (${json?.candidates?.[0]?.finishReason ?? json?.promptFeedback?.blockReason ?? 'empty'}).`);
      continue;
    }
    last = await httpError(res, 'Google');
    // Model not found or busy: the next one. Anything else (a bad key) won't change.
    if (![404, 429, 500, 503].includes(res.status)) break;
  }
  throw last;
}

const liveShots = (galleryId: string) =>
  many(db(), 'select * from studio.shots where gallery_id = $1 and deleted_at is null order by position, created_at', [galleryId]);

/**
 * Writes the plan into the gallery's photos (unless its prompt changed meanwhile), rebuilds the requests of
 * its images that are waiting, then lets them go. Without a plan, the photos keep their simple descriptions.
 */
async function finish(g: any, plan: LlmPlan | null, error?: string) {
  const now = await maybe(db(), 'select source_prompt, plan_status from studio.galleries where id = $1 and deleted_at is null', [g.id]);
  if (!now) return;
  const current = now.source_prompt === g.source_prompt && now.plan_status === 'running';
  if (plan && current) {
    const shots = await liveShots(g.id);
    for (const [i, s] of shots.entries()) {
      const p = plan.photos[i];
      if (!p) continue;
      const slug = s.name === p.name ? s.slug : await uniqueShotSlug(db(), g.id, p.name);
      // What's in the picture changed, so its reference photos are chosen again for it.
      const refs =
        s.kind === 'portrait' && s.mode !== 'edit_photo'
          ? await pickReferences(db(), s.person_id, s.engine_id, p.description, s.framing, { galleryId: g.id, shotId: s.id }).catch(() => null)
          : null;
      await db().query(
        `update studio.shots set name = $2, slug = $3, prompt = $4,
           primary_photo_id = case when $5 then $6 else primary_photo_id end,
           supporting_photo_ids = case when $5 then $7 else supporting_photo_ids end, updated_at = now()
         where id = $1`,
        [s.id, p.name, slug, p.description, !!refs, refs?.primary ?? null, refs?.supporting ?? []],
      );
    }
  }
  if (current) await refreshWaiting(g.id);
  // Only the run that's finishing clears it: a new prompt saved meanwhile is planned again.
  await db().query(
    `update studio.galleries set plan_status = null, planned_by = $2, plan_error = $3 where id = $1 and plan_status = 'running' and source_prompt is not distinct from $4`,
    [g.id, plan ? g.plan_engine : 'rules', plan ? null : (error ?? null), g.source_prompt],
  );
}

/** The gallery's waiting images were asked for before the plan: their requests are built again from the photos as they are now. */
async function refreshWaiting(galleryId: string) {
  const jobs = await many(
    db(),
    `select j.* from studio.jobs j join studio.shots s on s.id = j.shot_id where s.gallery_id = $1 and j.status = 'queued'`,
    [galleryId],
  );
  for (const j of jobs) {
    try {
      const cfg = await engineConfig(j.engine_id);
      const draft = !!cfg.draft_model_id && cfg.draft_model_id !== cfg.model_id && j.model_id === cfg.draft_model_id;
      const r = await planRequest(j.shot_id, j.engine_id, { draft, replaces: j.replaces_candidate_id });
      if (r.errors.length) continue;
      await db().query(
        `update studio.jobs set request_snapshot = $2, request_hash = $3, estimated_cost_usd = $4, model_id = $5, updated_at = now() where id = $1 and status = 'queued'`,
        [j.id, JSON.stringify(r.snapshot), r.requestHash, r.estimate.usd, r.snapshot.modelId],
      );
    } catch {
      /* keeps the request it had */
    }
  }
}

/** Tests: plans every gallery waiting for the online planner, one after another. */
export async function drainPlanning() {
  for (let g = await claimPlanning('gemini'); g; g = await claimPlanning('gemini')) await planGallery(g, AbortSignal.timeout(ONLINE_TIMEOUT_MS));
}
