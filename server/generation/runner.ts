import sharp from 'sharp';
import { config } from '../config';
import { db, many, maybe, one, tx } from '../db/pool';
import { engineConfig, getEngine } from '../engines/registry';
import { EngineError, type GenerationResult, type ReferenceImage } from '../engines/types';
import { reportError } from '../reports/service';
import { scrub } from '../lib/log';
import { fitWithin, heicToPng, sha256 } from '../library/images';
import { getKey } from '../settings/service';
import { blobs } from '../storage';
import { toEngineRequest, type RequestSnapshot } from './builder';
import { websiteFor, websitePrompt } from '../../shared/websites';
import { compositeProtected, guidanceMask } from './composite';
import { deleteImage, keepImage } from '../finished/service';

type Log = { info: (o: any, m?: string) => void; warn: (o: any, m?: string) => void; error: (o: any, m?: string) => void };

/**
 * Claim one queued job whose engine is under its concurrency limit. The status transition
 * queued → sending happens atomically, so a job can only ever be picked up once.
 */
export async function claimJob(): Promise<any | null> {
  return maybe(
    db(),
    `with next as (
       select j.id from studio.jobs j
       left join studio.engine_configs ec on ec.engine_id = j.engine_id
       where j.status = 'queued'
         -- one graphics card: images made on this PC wait while a personal model is learning
         and not (j.engine_id = 'local' and exists (select 1 from studio.person_models m where m.status = 'training'))
         -- …or while photos are being tagged or described on it (a few minutes)
         and not (j.engine_id = 'local' and exists (select 1 from studio.local_ai a where a.id and (a.tag_status = 'running' or a.describe_status = 'running')))
         -- …or while it reads from photos whether someone is a man or a woman (decision 105)
         and not (j.engine_id = 'local' and exists (select 1 from studio.people p where p.gender_check = 'running'))
         -- a gallery's images wait while a language model plans its photos (decision 102)
         and not exists (select 1 from studio.shots s join studio.galleries g on g.id = s.gallery_id where s.id = j.shot_id and g.plan_status is not null)
         -- …and images made on this PC also wait while the AI on this PC plans another gallery (one graphics card)
         and not (j.engine_id = 'local' and exists (select 1 from studio.galleries g where g.plan_status = 'running' and g.plan_engine = 'local'))
         and (select count(*) from studio.jobs k where k.engine_id = j.engine_id and k.status in ('sending','generating'))
             < coalesce(ec.max_concurrency, 2)
       order by j.created_at
       for update of j skip locked
       limit 1)
     update studio.jobs set status = 'sending', started_at = now(), updated_at = now()
     from next where studio.jobs.id = next.id
     returning studio.jobs.*`,
  );
}

/**
 * After a crash or redeploy: a job in `generating` may have reached the engine, so it becomes
 * "Status unknown" (never resent automatically). A job in `sending` had not called the engine yet
 * (that transition happens immediately before the call), so it goes back to the queue.
 */
export async function recoverInterrupted(log?: Log) {
  // Images made on this PC are free, so an interrupted one simply failed and can be retried.
  await db().query(
    `update studio.jobs set status = 'failed', error_code = 'INTERRUPTED', finished_at = now(),
       error_message = 'Photo Studio stopped while this image was being made on this PC. Nothing was charged; retry it.', updated_at = now()
     where status = 'generating' and engine_id = 'local'`,
  );
  const unknown = await many(
    db(),
    `update studio.jobs set status = 'unknown', error_code = 'INTERRUPTED',
       error_message = 'The worker restarted while this image was being made. It may have been charged.', updated_at = now()
     where status = 'generating' returning id`,
  );
  const requeued = await many(db(), `update studio.jobs set status = 'queued', started_at = null, updated_at = now() where status = 'sending' returning id`);
  if (unknown.length || requeued.length) log?.warn({ unknown: unknown.length, requeued: requeued.length }, 'recovered interrupted jobs');
  return { unknown: unknown.map((r) => r.id), requeued: requeued.map((r) => r.id) };
}

async function loadReference(id: string, role: ReferenceImage['role']): Promise<ReferenceImage & { sourcePng?: () => Promise<Buffer> }> {
  const p = await maybe(db(), 'select * from studio.photos where id = $1', [id]);
  if (!p || p.deleted_at) throw new EngineError('BAD_REQUEST', 'A selected reference photo was deleted. Choose another photo and generate again.');
  if (p.status !== 'approved') throw new EngineError('BAD_REQUEST', `${p.original_filename} is no longer an approved real photo.`);
  const store = blobs();
  let bytes: Buffer;
  let mime = p.mime as string;
  try {
    const original = await store.get('originals', p.original_key);
    if (sha256(original) !== p.sha256) throw new Error('hash mismatch');
    if (p.working_key) {
      // HEIC: engines don't accept it, so the JPEG working copy is sent (recorded as such).
      bytes = await store.get('working', p.working_key);
      mime = 'image/jpeg';
    } else bytes = original;
    return {
      photoId: id,
      role,
      bytes,
      mime,
      filename: p.original_filename,
      sourcePng: async () => (p.working_key ? heicToPng(original) : sharp(original).png().toBuffer()),
    };
  } catch {
    throw new EngineError('BAD_REQUEST', `The stored file for ${p.original_filename} is missing or damaged. Re-upload it.`);
  }
}

/** How many times an image made on this PC is tried again by itself before it's shown as failed. */
export const LOCAL_AUTO_RETRIES = 2;

async function finishJob(id: string, status: string, code: string | null, message: string | null, logTail?: string) {
  const j = await maybe(
    db(),
    `update studio.jobs set status = $2, error_code = $3, error_message = $4, finished_at = now(), updated_at = now() where id = $1 returning engine_id, model_id, shot_id`,
    [id, status, code, message],
  );
  // A missing key is a setting to add, not a fault.
  if ((status === 'failed' || status === 'unknown') && code !== 'MISSING_KEY')
    void reportError({ kind: 'image', message: `${code ?? 'ERROR'}: ${message ?? ''}`, log: logTail, context: { job: id, engine: j?.engine_id, model: j?.model_id, status } });
}

async function notifyBatch(job: any) {
  if (!job.batch_id && !job.comparison_group_id) return;
  const col = job.batch_id ? 'batch_id' : 'comparison_group_id';
  const key = job.batch_id ?? job.comparison_group_id;
  const r = await one(
    db(),
    `select count(*) filter (where status in ('queued','sending','generating'))::int as open,
            count(*) filter (where status = 'done')::int as done,
            count(*) filter (where status in ('failed','unknown'))::int as problems
     from studio.jobs where ${col} = $1`,
    [key],
  );
  if (r.open > 0) return;
  const kind = job.batch_id ? 'batch' : 'comparison';
  const exists = await maybe(db(), `select 1 from studio.notifications where data->>'key' = $1`, [key]);
  if (exists) return;
  const what = kind === 'batch' ? 'Batch' : 'Engine comparison';
  const msg = r.problems ? `${what} finished: ${r.done} ready, ${r.problems} need attention.` : `${what} finished: ${r.done} ready.`;
  await db().query(`insert into studio.notifications (kind, message, data) values ($1, $2, $3)`, [kind, msg, JSON.stringify({ key, shotId: job.shot_id })]);
}

/**
 * Stores an image an engine made (or the user brought back from a website) as the shot's next version,
 * with its cost in the ledger, and marks the job done. The bytes are stored exactly as received.
 */
export async function storeCandidate(
  job: any,
  snap: RequestSnapshot,
  finalPrompt: string,
  result: GenerationResult,
  sourcePng: Buffer | null,
  downscaled: unknown[],
): Promise<Buffer> {
  const store = blobs();
  const ext = result.mime === 'image/png' ? 'png' : result.mime === 'image/webp' ? 'webp' : 'jpg';
  const rawKey = `candidates/${snap.shotId}/${job.id}.${ext}`;
  await store.put('candidates', rawKey, result.bytes, { contentType: result.mime, noOverwrite: true });
  let finalBytes = result.bytes;
  let finalKey = rawKey;
  let finalMime = result.mime;
  let protectedVerified: boolean | null = null;
  if (sourcePng) {
    const comp = await compositeProtected(sourcePng, result.bytes, snap.protectRegions);
    finalBytes = comp.png;
    finalMime = 'image/png';
    finalKey = `candidates/${snap.shotId}/${job.id}.protected.png`;
    protectedVerified = comp.verified;
    await store.put('candidates', finalKey, finalBytes, { contentType: 'image/png', noOverwrite: true });
  }
  const meta = await sharp(finalBytes).metadata();

  await tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [snap.shotId]);
    const v = await one(c, `select coalesce(max(version), 0) + 1 as v from studio.candidates where shot_id = $1`, [snap.shotId]);
    await c.query(
      `insert into studio.candidates (job_id, shot_id, gallery_id, version, engine_id, model_id, mode, gallery_prompt_snapshot, shot_prompt_snapshot,
         final_prompt, likeness_instruction_id, likeness_instruction_version, quality, aspect, requested_size, width, height, format, mime, bytes, sha256,
         reference_photo_ids, primary_photo_id, references_downscaled, usage, cost_usd, cost_is_estimate, request_hash, comparison_group_id,
         blob_key, raw_blob_key, protected_verified)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32)`,
      [
        job.id, snap.shotId, snap.galleryId, v.v, job.engine_id, snap.modelId, snap.mode, snap.galleryPrompt, snap.shotPrompt,
        finalPrompt, snap.likenessId, snap.likenessVersion, snap.quality, snap.aspect, snap.aspect, meta.width, meta.height,
        finalMime.split('/')[1], finalMime, finalBytes.length, sha256(finalBytes), snap.referenceIds, snap.primaryId,
        JSON.stringify(downscaled), JSON.stringify(result.usage), result.costUsd, result.costIsEstimate, job.request_hash,
        job.comparison_group_id, finalKey, sourcePng ? rawKey : null, protectedVerified,
      ],
    );
    await c.query(
      `insert into studio.spend_ledger (job_id, engine_id, model_id, cost_usd, is_estimate, usage) values ($1,$2,$3,$4,$5,$6)`,
      [job.id, job.engine_id, snap.modelId, result.costUsd, result.costIsEstimate, JSON.stringify(result.usage)],
    );
    await c.query(`update studio.jobs set status = 'done', error_code = null, error_message = null, finished_at = now(), updated_at = now() where id = $1`, [job.id]);
  });
  // No review step: it goes straight into the gallery and the finished library. Replace: the old one goes.
  const made = await one(db(), 'select id from studio.candidates where job_id = $1', [job.id]);
  await keepImage(made.id);
  if (job.replaces_candidate_id) await deleteImage(job.replaces_candidate_id, { keepPublished: true }).catch(() => {});
  return finalBytes;
}

export async function processJob(job: any, log?: Log): Promise<void> {
  const snap = job.request_snapshot as RequestSnapshot;
  const engine = getEngine(job.engine_id);
  const cfg = await engineConfig(job.engine_id);
  try {
    // 1. Prepare: load the real photo bytes in order and fit engine size limits (recorded if resized).
    const refs: (ReferenceImage & { sourcePng?: () => Promise<Buffer> })[] = [];
    for (const [i, id] of snap.referenceIds.entries()) {
      const role: ReferenceImage['role'] = snap.mode === 'edit_photo' && i === 0 ? 'edit-source' : i === 0 ? 'primary' : 'supporting';
      refs.push(await loadReference(id, role));
    }
    const caps = engine.capabilities(snap.modelId);
    const perImageBudget = Math.min(caps.maxImageBytes, Math.floor((caps.maxRequestBytes * 0.72) / Math.max(1, refs.length)));
    for (const r of refs) {
      const fitted = await fitWithin(r.bytes, r.mime, perImageBudget);
      if (fitted.downscaled) {
        r.bytes = fitted.bytes;
        r.mime = fitted.mime;
        r.downscaled = fitted.downscaled;
      }
    }
    const req = toEngineRequest(
      snap,
      refs.map((r) => ({ id: r.photoId, role: r.role, filename: r.filename, mime: r.mime, bytes: r.bytes, downscaled: r.downscaled })),
    );
    const errors = engine.validate(req);
    if (errors.length) {
      await finishJob(job.id, 'failed', errors[0].code, errors[0].message);
      return;
    }
    if (engine.provider === 'website') {
      // Made on the website by the user: wait for them to bring the image back.
      const site = websiteFor(engine.id);
      const handoff = { site: site?.id ?? 'other', url: site?.url ?? '', prompt: websitePrompt(req.prompt, snap.aspect, refs.length), photoIds: snap.referenceIds };
      await db().query(`update studio.jobs set status = 'waiting', handoff = $2, updated_at = now() where id = $1 and status = 'sending'`, [job.id, JSON.stringify(handoff)]);
      return;
    }
    let sourcePng: Buffer | null = null;
    if (snap.mode === 'edit_photo' && snap.protectRegions.length && refs[0]?.sourcePng) {
      sourcePng = await refs[0].sourcePng();
      if (engine.capabilities(snap.modelId).supportsMask) {
        const m = await sharp(refs[0].bytes).rotate().metadata();
        req.mask = await guidanceMask(m.width!, m.height!, snap.protectRegions);
      }
    }
    const apiKey = engine.provider === 'stub' || engine.provider === 'local' ? engine.provider : await getKey(engine.provider);
    if (!apiKey) {
      await finishJob(job.id, 'failed', 'MISSING_KEY', `No ${engine.label} API key is saved. Add it in Settings → API keys, then retry.`);
      return;
    }

    // 2. The point of no return: mark generating immediately before the paid call.
    const moved = await db().query(`update studio.jobs set status = 'generating', updated_at = now() where id = $1 and status = 'sending'`, [job.id]);
    if (moved.rowCount !== 1) return; // cancelled or claimed elsewhere
    const result = await engine.generate(req, {
      idempotencyKey: job.id,
      signal: AbortSignal.timeout(engine.timeoutMs ?? config().ENGINE_TIMEOUT_MS),
      apiKey,
      config: cfg,
    });

    // 3. Store the exact output bytes (never re-encoded). Edit mode also stores the composite.
    const downscaled = refs.filter((r) => r.downscaled).map((r) => ({ photoId: r.photoId, ...r.downscaled }));
    const finalBytes = await storeCandidate(job, snap, req.prompt, result, sourcePng, downscaled);
    log?.info({ jobId: job.id, engine: job.engine_id, bytes: finalBytes.length }, 'candidate stored');
  } catch (e: any) {
    // Free (made on this PC) and a passing failure: try again by itself, after saying why in the report.
    if (engine.provider === 'local' && e instanceof EngineError && ['PROVIDER_ERROR', 'TIMEOUT'].includes(e.code) && (job.auto_retries ?? 0) < LOCAL_AUTO_RETRIES) {
      const n = (job.auto_retries ?? 0) + 1;
      log?.warn({ jobId: job.id, code: e.code, attempt: n }, 'image on this PC failed; trying again');
      void reportError({ kind: 'image', message: `${e.code}: ${e.message}`, log: e.detail, context: { job: job.id, engine: job.engine_id, retry: `${n} of ${LOCAL_AUTO_RETRIES}` } });
      const again = await db().query(
        `update studio.jobs set status = 'queued', auto_retries = $2, error_code = $3, error_message = $4, started_at = null, updated_at = now()
         where id = $1 and status in ('sending','generating')`,
        [job.id, n, e.code, `Trying again by itself (${n} of ${LOCAL_AUTO_RETRIES}). Last time: ${e.message}`],
      );
      if (again.rowCount === 1) return;
    }
    if (e instanceof EngineError) {
      // Nothing made on this PC is ever charged, so it can't be "status unknown".
      const status = e.outcomeUnknown && engine.provider !== 'local' ? 'unknown' : 'failed';
      log?.warn({ jobId: job.id, engine: job.engine_id, code: e.code, status }, 'engine error');
      // After the tries by itself, say so: the photo isn't waiting for anything.
      const tried = engine.provider === 'local' && (job.auto_retries ?? 0) >= LOCAL_AUTO_RETRIES ? `Tried ${LOCAL_AUTO_RETRIES + 1} times. ` : '';
      await finishJob(job.id, status, e.code, tried + e.message, e.detail);
    } else {
      // Our own failure. If it happened after the engine answered, the image may be paid for.
      const cur = await maybe(db(), 'select status from studio.jobs where id = $1', [job.id]);
      const status = cur?.status === 'generating' && engine.provider !== 'local' ? 'unknown' : 'failed';
      log?.error({ jobId: job.id, err: scrub(String(e?.message)) }, 'job failed');
      await finishJob(
        job.id,
        status,
        'INTERNAL',
        status === 'unknown'
          ? 'Something went wrong while saving the result. The engine may have charged for it.'
          : `Something went wrong preparing this request: ${scrub(String(e?.message)).slice(0, 200)}`,
      );
    }
  } finally {
    await notifyBatch(job).catch(() => {});
  }
}
