// The worker's side of the free on-this-PC image AI: setup, learning personal models and describing
// people, one thing at a time (there is one graphics card). Cancelling is a database flag the worker
// notices within a couple of seconds.
import { rm } from 'node:fs/promises';
import { config } from '../config';
import { db, many, maybe, one } from '../db/pool';
import { reportError } from '../reports/service';
import { scrub } from '../lib/log';
import { blobs } from '../storage';
import { claimPlanning, planGallery } from '../planning/planner';
import { localRuntime, type Progress } from './runtime';
import { describeBar, dirs, mergeTags, parseDescription, parseTags, SAVE_AND_STOP_MS } from './toolkit';
import { genderOf } from '../../shared/people';

type Log = { info: (o: any, m?: string) => void; warn: (o: any, m?: string) => void; error: (o: any, m?: string) => void };

interface Current {
  kind: 'install' | 'train' | 'describe' | 'download' | 'tag' | 'remove' | 'plan' | 'gender';
  id: string | null;
  abort: AbortController;
  done: Promise<void>;
}
let current: Current | null = null;
/** The download for learning runs beside the rest: it only uses the internet, not the graphics card. */
let fetching: Current | null = null;
let lastTick = 0;
let lastBeat = 0;

/** Automatic tries after a failure before learning stops and waits for you. */
export const MAX_AUTO_RETRIES = 3;
/** How long to wait before trying a failed run again. */
const RETRY_AFTER_MS = 60_000;
/** Photos tagged in one go, and how long to wait after tagging failed. */
const TAG_BATCH = 40;
const TAG_RETRY_MS = 30 * 60_000;

/**
 * After a restart: nothing is running any more, so carry on by itself. Learning picks up from its last save,
 * and setup and describing start again (both carry on from where they got to). Only "Stop" stops them.
 */
export async function recoverLocal(log?: Log) {
  const r = await many(
    db(),
    `update studio.person_models set status = 'queued', stage = 'Carrying on from where it left off', updated_at = now() - interval '1 hour'
     where status in ('training','interrupted') returning id`,
  );
  await db().query(`update studio.local_ai set status = 'queued', stage = 'Carrying on from where it got to', error_message = null, updated_at = now() where id and status = 'installing'`);
  await db().query(`update studio.local_ai set describe_status = 'queued' where id and describe_status = 'running'`);
  await db().query(`update studio.local_ai set learn_files_status = 'queued' where id and learn_files_status = 'downloading'`);
  await db().query(`update studio.local_ai set tag_status = null where id and tag_status = 'running'`);
  await db().query(`update studio.people set gender_check = null where gender_check = 'running'`);
  if (r.length) log?.info({ models: r.length }, 'personal model learning carries on after a restart');
}

export function localBusy() {
  return current?.kind ?? null;
}

/** Called from the worker loop. Starts the next queued task, or notices a cancellation. */
export async function localTick(log?: Log) {
  if (Date.now() - lastTick < 1500) return;
  lastTick = Date.now();
  // A heartbeat, so a wait can say what it's waiting for (or that the worker isn't running).
  if (Date.now() - lastBeat > 5000) {
    lastBeat = Date.now();
    await db().query(`update studio.local_ai set worker_seen_at = now(), worker_activity = $1 where id`, [current?.kind ?? fetching?.kind ?? null]);
  }
  if (fetching) await checkCancelled(fetching);
  if (current) {
    await checkCancelled(current);
    if (fetching || current.kind === 'install') return;
  }
  const rt = await localRuntime();
  if (!rt) return;
  const state = await one(db(), 'select * from studio.local_ai where id');
  // Setup downloads the same files, so the two never run together.
  if (!fetching && state.learn_files_status === 'queued' && state.status !== 'installing' && state.status !== 'queued') {
    fetching = begin('download', null, (signal) => download(signal, log), () => (fetching = null));
  }
  if (current) return;
  if (state.status === 'removing') {
    if (!fetching) start('remove', null, () => remove(state.remove_models, log));
    return;
  }
  if (state.status === 'queued' && !fetching) return start('install', null, (signal) => install(signal, log));
  // Planning a gallery's photos comes before its images (they wait for it), so before the check below.
  // First, whether each person is a man or a woman, when it isn't set (photos and plans are drawn as one).
  if (state.status === 'ready') {
    const who = await maybe(
      db(),
      `select p.id from studio.people p
       where p.deleted_at is null and coalesce(p.profile->>'gender', '') = '' and p.detected_gender is null
         and (p.gender_check is null or (p.gender_check = 'failed' and p.gender_checked_at < now() - interval '30 minutes'))
         and exists (select 1 from studio.photos f where f.person_id = p.id and f.status = 'approved' and f.deleted_at is null)
       order by p.created_at limit 1`,
    );
    if (who) return start('gender', who.id, (signal) => checkGender(who.id, signal, log));
    const g = await claimPlanning('local');
    if (g) return start('plan', g.id, (signal) => planGallery(g, signal, log));
  }
  // One graphics card: images asked for on this PC go first. Tagging and learning don't start while any
  // are waiting or being made (starting either would stop the image AI under them).
  const imaging = await maybe(db(), `select 1 from studio.jobs where engine_id = 'local' and status in ('queued','sending','generating') limit 1`);
  if (imaging) return;
  // New approved photos are tagged first (learning and choosing photos use the tags). After a failure,
  // not again for half an hour.
  if (state.status === 'ready' && (state.tag_status !== 'failed' || Date.now() - Date.parse(state.tag_failed_at) > TAG_RETRY_MS)) {
    const untagged = await many(
      db(),
      `select id from studio.photos where status = 'approved' and deleted_at is null and auto_tagged_at is null order by created_at limit ${TAG_BATCH}`,
    );
    if (untagged.length) return start('tag', null, (signal) => tagPhotos(untagged.map((r) => r.id), signal, log));
  }
  // A run being tried again after a failure waits a minute first (a busy graphics card often frees up).
  const next = await maybe(
    db(),
    `select * from studio.person_models where status = 'queued' and (attempts = 0 or updated_at < now() - $1 * interval '1 millisecond') order by created_at limit 1`,
    [RETRY_AFTER_MS],
  );
  // Learning never downloads: it waits until the download for it is done (a queued model says so).
  if (next && (await rt.learningFiles()).ready) return start('train', next.id, (signal) => train(next, signal, log));
}

function begin(kind: Current['kind'], id: string | null, fn: (signal: AbortSignal) => Promise<void>, clear: (c: Current) => void) {
  const abort = new AbortController();
  const c: Current = { kind, id, abort, done: Promise.resolve() };
  c.done = fn(abort.signal)
    .catch(() => {})
    .finally(() => clear(c));
  return c;
}

function start(kind: Current['kind'], id: string | null, fn: (signal: AbortSignal) => Promise<void>) {
  current = begin(kind, id, fn, (c) => {
    if (current === c) current = null;
  });
}

async function checkCancelled(c: Current) {
  if (c.abort.signal.aborted) return;
  if (c.kind === 'install') {
    const s = await one(db(), 'select status from studio.local_ai where id');
    if (s.status === 'cancelled') c.abort.abort();
  } else if (c.kind === 'download') {
    const s = await one(db(), 'select learn_files_status from studio.local_ai where id');
    if (s.learn_files_status !== 'downloading') c.abort.abort();
  } else if (c.kind === 'train' && c.id) {
    const m = await maybe(db(), 'select status from studio.person_models where id = $1', [c.id]);
    if (!m || m.status === 'cancelled') c.abort.abort();
  }
}

/** Run queued local tasks until none is left (tests). */
export async function drainLocal(log?: Log) {
  for (let i = 0; i < 20; i++) {
    lastTick = 0;
    await localTick(log);
    if (!current && !fetching) return;
    await Promise.all([current?.done, fetching?.done]);
  }
}

/** Stops whatever is running (Photo Studio is quitting). Learning carries on by itself at the next start. */
export async function stopLocal() {
  for (const c of [current, fetching]) {
    if (!c) continue;
    c.abort.abort();
    // Learning saves its progress before it stops (up to SAVE_AND_STOP_MS); everything else stops at once.
    await Promise.race([c.done, new Promise((r) => setTimeout(r, SAVE_AND_STOP_MS + 10_000))]);
  }
  const rt = await localRuntime();
  await rt?.stopEngine().catch(() => {});
}

/**
 * Writes progress at most every two seconds: the stage, the step, what exactly is happening (a progress
 * bar in plain words) and the last 40 lines of output. Progress bars update the detail rather than fill
 * the log.
 */
function progressWriter(write: (p: { stage?: string; step?: number; detail: string | null; log: string }) => Promise<void>) {
  let stage: string | undefined;
  let step: number | undefined;
  let detail: string | null = null;
  const lines: string[] = [];
  let last = 0;
  let pending: Promise<void> | null = null;
  const flush = async () => {
    last = Date.now();
    await write({ stage, step, detail, log: lines.join('\n') }).catch(() => {});
  };
  return {
    on(p: Progress) {
      if (p.stage && p.stage !== stage) {
        stage = p.stage;
        detail = null;
      }
      if (p.step !== undefined) step = p.step;
      if (p.detail) detail = p.detail;
      if (p.log) {
        const bar = describeBar(p.log);
        if (bar) detail = bar;
        else {
          lines.push(scrub(p.log).slice(0, 300));
          if (lines.length > 40) lines.shift();
        }
      }
      if (!pending && Date.now() - last > 2000) pending = flush().finally(() => (pending = null));
    },
    flush,
    tail: () => lines.slice(-8).join('\n'),
  };
}

/** Removes the free image AI from this PC (and the virtual models, if asked), then shows it as not set up. */
async function remove(withModels: boolean, log?: Log) {
  const rt = await localRuntime();
  try {
    await rt?.uninstall();
    if (withModels) {
      await rm(dirs(config().LOCAL_AI_DIR).models, { recursive: true, force: true });
      await db().query(`delete from studio.person_models`);
    }
    await db().query(
      `update studio.local_ai set status = 'not_installed', stage = null, detail = null, error_message = null, log_tail = '', installed_version = null,
         remove_models = false, learn_files_status = null, learn_files_done = 0, learn_files_detail = null, learn_files_error = null,
         tag_status = null, tag_error = null, tag_failed_at = null, updated_at = now() where id`,
    );
    log?.info({ withModels }, 'free image AI removed from this PC');
  } catch (e: any) {
    const message = `Couldn't remove everything: ${String(e?.message ?? e)}. Quit Photo Studio from the tray, open it again and press Remove again.`;
    await db().query(`update studio.local_ai set status = 'failed', stage = null, error_message = $1, updated_at = now() where id`, [message]);
    void reportError({ kind: 'setup', title: 'Removing the free image AI', message });
  }
}

async function install(signal: AbortSignal, log?: Log) {
  const rt = (await localRuntime())!;
  await db().query(`update studio.local_ai set status = 'installing', stage = 'Starting', error_message = null, log_tail = '', updated_at = now() where id`);
  const w = progressWriter((p) =>
    db()
      .query(`update studio.local_ai set stage = coalesce($1, stage), detail = $3, log_tail = $2, updated_at = now() where id and status = 'installing'`, [p.stage ?? null, p.log, p.detail])
      .then(() => {}),
  );
  try {
    const { version } = await rt.install((p) => w.on(p), signal);
    await w.flush();
    await db().query(`update studio.local_ai set status = 'ready', stage = null, installed_version = $1, updated_at = now() where id`, [version]);
    log?.info({ version }, 'local image AI installed');
  } catch (e: any) {
    await w.flush();
    if (signal.aborted) {
      await db().query(`update studio.local_ai set status = 'cancelled', stage = 'Stopped. Start again to carry on from where it got to.', updated_at = now() where id`);
    } else {
      log?.error({ err: scrub(String(e?.message)) }, 'local image AI setup failed');
      void reportError({ kind: 'setup', message: String(e?.message ?? e), log: w.tail() });
      await db().query(`update studio.local_ai set status = 'failed', error_message = $1, updated_at = now() where id`, [scrub(String(e?.message ?? e)).slice(0, 500)]);
    }
  }
}

/**
 * The download learning needs, on its own: start it while the internet is good, then learn later with
 * none. It carries on from where it got to after a pause, a dropped connection or a restart.
 */
async function download(signal: AbortSignal, log?: Log) {
  const rt = (await localRuntime())!;
  const started = await maybe(
    db(),
    `update studio.local_ai set learn_files_status = 'downloading', learn_files_error = null, learn_files_detail = 'Starting', updated_at = now()
     where id and learn_files_status = 'queued' returning id`,
  );
  if (!started) return;
  let last = 0;
  let done: number | null = null;
  let detail: string | null = null;
  const write = () =>
    db().query(`update studio.local_ai set learn_files_done = coalesce($1, learn_files_done), learn_files_detail = $2 where id and learn_files_status = 'downloading'`, [done, detail]);
  try {
    await rt.downloadLearningFiles((p) => {
      if (p.done !== undefined) done = p.done;
      detail = p.detail ?? p.stage ?? detail;
      if (Date.now() - last > 1000) {
        last = Date.now();
        write().catch(() => {});
      }
    }, signal);
    const f = await rt.learningFiles();
    await db().query(`update studio.local_ai set learn_files_status = 'done', learn_files_done = $1, learn_files_detail = null, updated_at = now() where id`, [f.done]);
    await db().query(`insert into studio.notifications (kind, message, data) values ('model', $1, $2)`, [
      'The download for learning is done. Learning can now run without the internet.',
      JSON.stringify({ key: `learning-download-${Date.now()}` }),
    ]);
    log?.info({}, 'the download for learning is done');
  } catch (e: any) {
    await write().catch(() => {});
    if (signal.aborted) {
      // Paused by you (already 'paused'), or Photo Studio is closing: then it carries on at the next start.
      await db().query(`update studio.local_ai set learn_files_status = 'queued' where id and learn_files_status = 'downloading'`);
      return;
    }
    const message = scrub(String(e?.message ?? e)).slice(0, 500);
    log?.warn({ err: message }, 'the download for learning failed');
    void reportError({ kind: 'download', message });
    await db().query(`update studio.local_ai set learn_files_status = 'failed', learn_files_error = $1, updated_at = now() where id`, [message]);
  }
}

/**
 * Tags photos automatically with the vision model on this PC: head-and-shoulders, waist-up or full-body,
 * the angle, the expression and the light. A group you tagged yourself is left as you set it.
 */
async function tagPhotos(ids: string[], signal: AbortSignal, log?: Log) {
  const rt = (await localRuntime())!;
  await db().query(`update studio.local_ai set tag_status = 'running', tag_error = null where id`);
  try {
    const photos = [];
    for (const id of ids) {
      const { bytes, ext } = await photoBytes(id);
      photos.push({ id, bytes, ext });
    }
    const texts = await rt.tag(photos, () => {}, signal);
    let tagged = 0;
    for (const id of ids) {
      const detected = parseTags(texts[id] ?? '');
      const cur = await maybe(db(), 'select tags from studio.photos where id = $1', [id]);
      if (!cur) continue;
      const tags = mergeTags(cur.tags, detected);
      if (tags.length !== cur.tags.length) tagged++;
      // Marked as done even when nothing was clear, so it isn't asked again; you can still tag it yourself.
      await db().query('update studio.photos set tags = $2, auto_tagged_at = now() where id = $1', [id, tags]);
    }
    await db().query(`update studio.local_ai set tag_status = null where id`);
    log?.info({ photos: ids.length, tagged }, 'photos tagged automatically');
  } catch (e: any) {
    if (signal.aborted) {
      await db().query(`update studio.local_ai set tag_status = null where id`);
      return;
    }
    const message = scrub(String(e?.message ?? e)).slice(0, 300);
    log?.warn({ err: message }, 'tagging photos failed');
    void reportError({ kind: 'tagging', message });
    await db().query(`update studio.local_ai set tag_status = 'failed', tag_error = $1, tag_failed_at = now() where id`, [message]);
  }
}

/**
 * Reads from a few of the person's photos whether they're a man or a woman (decision 105), with the
 * photo-reading model on this PC (the same description it writes for a profile). The most common answer wins.
 */
async function checkGender(personId: string, signal: AbortSignal, log?: Log) {
  const rt = (await localRuntime())!;
  await db().query(`update studio.people set gender_check = 'running', gender_checked_at = now() where id = $1`, [personId]);
  try {
    const ids = (
      await many(
        db(),
        `select id from studio.photos where person_id = $1 and status = 'approved' and deleted_at is null order by active desc, created_at desc limit 3`,
        [personId],
      )
    ).map((r) => r.id);
    const photos = [];
    for (const id of ids) photos.push({ id, ...(await photoBytes(id)) });
    const texts = await rt.describe(photos, () => {}, signal);
    const votes = Object.values(texts).map((t) => genderOf(parseDescription(t).gender));
    const men = votes.filter((v) => v === 'man').length;
    const women = votes.filter((v) => v === 'woman').length;
    const found = men > women ? 'man' : women > men ? 'woman' : null;
    await db().query(`update studio.people set detected_gender = $2, gender_check = 'done', gender_checked_at = now() where id = $1`, [personId, found]);
    log?.info({ person: personId, found }, 'read man or woman from photos');
  } catch (e: any) {
    if (signal.aborted) {
      await db().query(`update studio.people set gender_check = null where id = $1`, [personId]);
      return;
    }
    const message = scrub(String(e?.message ?? e)).slice(0, 300);
    log?.warn({ err: message }, 'reading man or woman from photos failed');
    void reportError({ kind: 'tagging', title: 'Reading man or woman from photos', message });
    await db().query(`update studio.people set gender_check = 'failed', gender_checked_at = now() where id = $1`, [personId]);
  }
}

async function photoBytes(id: string) {
  const p = await one(db(), 'select * from studio.photos where id = $1', [id]);
  const store = blobs();
  // HEIC originals are learned from their JPEG working copy; everything else from the exact original.
  const bytes = p.working_key ? await store.get('working', p.working_key) : await store.get('originals', p.original_key);
  const ext = p.working_key ? 'jpg' : p.mime === 'image/png' ? 'png' : p.mime === 'image/webp' ? 'webp' : 'jpg';
  return { p, bytes, ext };
}

const HINTS: Record<string, string> = {
  'close-up': 'head and shoulders',
  'half-body': 'waist-up photo',
  'full-body': 'full-body photo',
  front: 'facing the camera',
  'three-quarter': 'three-quarter view',
  profile: 'side profile',
  'natural-smile': 'smiling',
  'indoor-light': 'indoors',
  'outdoor-light': 'outdoors',
};

async function train(model: any, signal: AbortSignal, log?: Log) {
  const rt = (await localRuntime())!;
  const started = await maybe(
    db(),
    `update studio.person_models set status = 'training', stage = 'Starting', detail = null, started_at = coalesce(started_at, now()), error_message = null, updated_at = now()
     where id = $1 and status = 'queued' returning *`,
    [model.id],
  );
  if (!started) return;
  // Photos removed or unapproved since the click are left out; at least one must remain.
  const photos = [];
  for (const id of model.photo_ids as string[]) {
    const ok = await maybe(db(), `select 1 from studio.photos where id = $1 and status = 'approved' and deleted_at is null and person_id = $2`, [id, model.person_id]);
    if (!ok) continue;
    const { p, bytes, ext } = await photoBytes(id);
    photos.push({ id, bytes, ext, hint: (p.tags as string[]).map((t) => HINTS[t]).filter(Boolean).join(', ') });
  }
  const w = progressWriter((p) =>
    db()
      .query(
        `update studio.person_models set stage = coalesce($2, stage), progress_step = coalesce($3, progress_step), detail = $4, log_tail = $5, updated_at = now()
         where id = $1 and status = 'training'`,
        [model.id, p.stage ?? null, p.step ?? null, p.detail, p.log],
      )
      .then(() => {}),
  );
  try {
    if (!photos.length) throw new Error('None of the photos chosen for learning are approved any more.');
    log?.info({ modelId: model.id, photos: photos.length, steps: model.steps }, 'learning a personal model');
    const file = await rt.train({ modelId: model.id, triggerWord: model.trigger_word, steps: model.steps, photos }, (p) => w.on(p), signal);
    await w.flush();
    const hasInUse = await maybe(db(), 'select 1 from studio.person_models where person_id = $1 and in_use', [model.person_id]);
    await db().query(
      `update studio.person_models set status = 'ready', stage = null, detail = null, progress_step = steps, lora_file = $2, finished_at = now(), updated_at = now(), in_use = $3
       where id = $1 and status = 'training'`,
      [model.id, file, !hasInUse],
    );
    // Earlier failed or stopped attempts are done with once one finishes (each failure was reported).
    await db().query(`delete from studio.person_models where person_id = $1 and id <> $2 and status in ('failed','cancelled')`, [model.person_id, model.id]);
    const person = await one(db(), 'select name from studio.people where id = $1', [model.person_id]);
    await db().query(`insert into studio.notifications (kind, message, data) values ('model', $1, $2)`, [
      `${person.name === 'Me' ? 'Your' : `${person.name}'s`} virtual model is ready. Choose "Your virtual model on this PC" as the engine on a shot to use it.`,
      JSON.stringify({ key: `model-${model.id}`, personId: model.person_id }),
    ]);
  } catch (e: any) {
    await w.flush();
    const cur = await maybe(db(), 'select status from studio.person_models where id = $1', [model.id]);
    if (cur?.status === 'cancelled') return;
    if (signal.aborted) {
      await db().query(`update studio.person_models set status = 'interrupted', stage = 'Stopped. Continue to pick up where it left off.', updated_at = now() where id = $1`, [model.id]);
      return;
    }
    const message = scrub(String(e?.message ?? e)).slice(0, 300);
    void reportError({
      kind: 'learning',
      message: String(e?.message ?? e),
      log: w.tail(),
      context: { model: model.id, photos: model.photo_ids?.length, steps: model.steps, attempt: (model.attempts ?? 0) + 1 },
    });
    // Most failures are passing (the card was busy, a download dropped): try again by itself, from the last save.
    const permanent = /None of the photos chosen|needs a download first/.test(message);
    if (!permanent && (model.attempts ?? 0) < MAX_AUTO_RETRIES) {
      const n = (model.attempts ?? 0) + 1;
      log?.warn({ modelId: model.id, attempt: n, err: message }, 'learning failed; trying again');
      await db().query(
        `update studio.person_models set status = 'queued', attempts = $2, stage = $3, error_message = $4, updated_at = now() where id = $1 and status = 'training'`,
        [model.id, n, `Something went wrong, so it's trying again in a minute (try ${n} of ${MAX_AUTO_RETRIES})`, message],
      );
      return;
    }
    log?.error({ modelId: model.id, err: message }, 'learning failed');
    await db().query(`update studio.person_models set status = 'failed', error_message = $2, finished_at = now(), updated_at = now() where id = $1`, [
      model.id,
      `${scrub(String(e?.message ?? e)).slice(0, 300)}${w.tail() ? `\n\nLast lines:\n${w.tail()}` : ''}`,
    ]);
  }
}

