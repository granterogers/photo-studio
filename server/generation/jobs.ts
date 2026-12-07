import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { isFreeProvider } from '../../shared/constants';
import { db, many, maybe, one, tx } from '../db/pool';
import { engineConfig, getEngine } from '../engines/registry';
import { AppError, badRequest, conflict, notFound } from '../lib/errors';
import { assertSendable, planRequest, type PlannedRequest } from './builder';

const INFLIGHT = ['queued', 'sending', 'generating', 'waiting'];

export async function monthSpend(q: Pick<pg.Pool, 'query'> = db()) {
  const r = await one(
    q,
    `select coalesce(sum(cost_usd), 0)::float as spent from studio.spend_ledger where created_at >= date_trunc('month', now())`,
  );
  const pending = await one(
    q,
    `select coalesce(sum(estimated_cost_usd), 0)::float as pending from studio.jobs where paid and status in ('queued','sending','generating','unknown')`,
  );
  return { spent: Number(r.spent), pending: Number(pending.pending) };
}

/** Server-side spend cap: blocks new paid requests once reached. */
export async function assertUnderCap(addUsd: number, q: Pick<pg.Pool, 'query'> = db()) {
  const s = await one(q, 'select monthly_cap_usd from studio.app_settings where id');
  if (s.monthly_cap_usd === null || s.monthly_cap_usd === undefined) return;
  const { spent, pending } = await monthSpend(q);
  if (spent + pending + addUsd > Number(s.monthly_cap_usd) + 1e-9) {
    throw new AppError(
      402,
      'SPEND_CAP_REACHED',
      `This would pass your monthly cap of $${Number(s.monthly_cap_usd).toFixed(2)} ($${spent.toFixed(2)} spent, $${pending.toFixed(2)} in progress). Raise the cap in Settings → Spending, or wait until next month.`,
    );
  }
}

export interface EnqueueInput {
  shotId: string;
  engineIds: string[];
  /** One key per click. A repeated key (double-click, second tab) returns the existing job(s). */
  clientKey: string;
  draft?: boolean;
  comparison?: boolean;
  batchId?: string;
  /** Replace: this version takes that one's place in the gallery once it's ready. */
  replaces?: string;
}

export interface EnqueueResult {
  jobs: any[];
  reused: boolean;
}

/**
 * Write job rows in a transaction before any engine is called. The unique index on request_hash
 * (for in-flight and unknown jobs) means a double-click or second tab can never create a duplicate.
 */
export async function enqueue(input: EnqueueInput, plans?: PlannedRequest[]): Promise<EnqueueResult> {
  if (!/^[A-Za-z0-9:-]{8,80}$/.test(input.clientKey ?? '')) throw badRequest('CLIENT_KEY', 'Missing request key.');
  const engineIds = [...new Set(input.engineIds)];
  if (input.comparison && (engineIds.length < 2 || engineIds.length > 5))
    throw badRequest('COMPARE_COUNT', 'Choose between 2 and 5 engines to compare.');
  if (!engineIds.length) throw badRequest('NO_ENGINE', 'Choose an engine.');

  // Repeated click key: return what that click already created.
  const prior = await many(db(), `select * from studio.jobs where client_key like $1 || '%' order by created_at`, [input.clientKey]);
  if (prior.length) return { jobs: prior, reused: true };

  plans ??= await Promise.all(engineIds.map((e) => planRequest(input.shotId, e, { draft: input.draft, replaces: input.replaces })));
  // In comparison mode, flag every engine that can't take the selection before anything is sent.
  const blocked = plans.filter((p) => p.errors.length);
  if (blocked.length) {
    throw badRequest(blocked[0].errors[0].code, blocked.map((p) => `${p.engine.label}: ${p.errors[0].message}`).join(' '), {
      errors: blocked.map((p) => ({ engineId: p.engine.id, errors: p.errors })),
    });
  }
  if (input.replaces) {
    const old = await maybe(db(), 'select 1 from studio.candidates where id = $1 and shot_id = $2 and deleted_at is null', [input.replaces, input.shotId]);
    if (!old) throw badRequest('REPLACES', 'That image is no longer in this shot.');
  }
  const total = plans.reduce((a, p) => a + p.estimate.usd, 0);
  const groupId = input.comparison ? randomUUID() : null;

  return tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(hashtext($1))', ['studio.enqueue']);
    await assertUnderCap(total, c as any);
    const jobs: any[] = [];
    let reused = false;
    for (const [i, plan] of plans!.entries()) {
      const existing = await maybe(
        c,
        `select * from studio.jobs where request_hash = $1 and status = any($2)`,
        [plan.requestHash, [...INFLIGHT, 'unknown']],
      );
      if (existing) {
        if (existing.status === 'unknown') {
          throw conflict(
            'STATUS_UNKNOWN',
            'An identical request timed out and may already have been charged. Use “Send again (may be charged twice)” on that shot to resend it.',
            { jobId: existing.id },
          );
        }
        jobs.push(existing);
        reused = true;
        continue;
      }
      const job = await one(
        c,
        `insert into studio.jobs (shot_id, engine_id, model_id, client_key, request_hash, request_snapshot, estimated_cost_usd, paid, comparison_group_id, batch_id, replaces_candidate_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
        [
          input.shotId,
          plan.engine.id,
          plan.snapshot.modelId,
          plans!.length > 1 ? `${input.clientKey}:${i}` : input.clientKey,
          plan.requestHash,
          JSON.stringify(plan.snapshot),
          plan.estimate.usd,
          // Stub, on-this-PC and website engines cost nothing.
          !isFreeProvider(plan.engine.provider) || plan.estimate.usd > 0,
          groupId,
          input.batchId ?? null,
          input.replaces ?? null,
        ],
      );
      jobs.push(job);
    }
    return { jobs, reused };
  });
}

/** "Retry this shot" for a failed job: an explicit new request with the same snapshot rebuilt fresh. */
export async function retryFailed(jobId: string, clientKey: string) {
  const job = await maybe(db(), 'select * from studio.jobs where id = $1', [jobId]);
  if (!job) throw notFound();
  if (job.status !== 'failed') throw conflict('NOT_FAILED', 'Only failed requests can be retried this way.');
  const cfg = await engineConfig(job.engine_id);
  return enqueue({ shotId: job.shot_id, engineIds: [job.engine_id], clientKey, draft: !!cfg.draft_model_id && cfg.draft_model_id === job.model_id });
}

/**
 * "Send again (may be charged twice)": the only way to resend a request whose outcome is unknown.
 * Requires the explicit confirmation phrase from the UI.
 */
export async function resendUnknown(jobId: string, confirm: string, clientKey: string) {
  if (confirm !== 'SEND_AGAIN') throw badRequest('CONFIRM_REQUIRED', 'Confirm that you accept a possible second charge.');
  return tx(async (c) => {
    const job = await maybe(c, 'select * from studio.jobs where id = $1 for update', [jobId]);
    if (!job) throw notFound();
    if (job.status !== 'unknown') throw conflict('NOT_UNKNOWN', 'This request is not in the “Status unknown” state.');
    await assertUnderCap(Number(job.estimated_cost_usd), c as any);
    // The unknown job's estimated cost stays in the ledger: it may have been charged.
    await c.query(
      `insert into studio.spend_ledger (job_id, engine_id, model_id, cost_usd, is_estimate, usage) values ($1,$2,$3,$4,true,'{"status":"unknown"}')`,
      [job.id, job.engine_id, job.model_id, job.estimated_cost_usd],
    );
    await c.query(`update studio.jobs set status = 'superseded', updated_at = now() where id = $1`, [job.id]);
    return one(
      c,
      `insert into studio.jobs (shot_id, engine_id, model_id, client_key, request_hash, request_snapshot, estimated_cost_usd, paid, comparison_group_id, batch_id, resend_of)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
      [job.shot_id, job.engine_id, job.model_id, clientKey, job.request_hash, job.request_snapshot, job.estimated_cost_usd, job.paid, job.comparison_group_id, job.batch_id, job.id],
    );
  });
}

/** Mark an unknown job as settled without resending (e.g. the provider dashboard shows no charge). */
export async function dismissUnknown(jobId: string) {
  return one(db(), `update studio.jobs set status = 'cancelled', updated_at = now() where id = $1 and status = 'unknown' returning *`, [jobId]);
}

export async function cancelQueued(jobId: string) {
  const r = await maybe(db(), `update studio.jobs set status = 'cancelled', updated_at = now() where id = $1 and status in ('queued', 'waiting') returning *`, [jobId]);
  if (!r) throw conflict('NOT_QUEUED', 'This request has already been sent and can no longer be cancelled.');
  return r;
}

/** Plan "Generate all missing" for a gallery: shots with no approved or pending image and nothing in flight. */
export async function missingShots(galleryId: string) {
  return many(
    db(),
    `select s.* from studio.shots s
     where s.gallery_id = $1 and s.deleted_at is null
       and not exists (select 1 from studio.candidates c where c.shot_id = s.id and c.deleted_at is null and c.status in ('approved','pending'))
       and not exists (select 1 from studio.jobs j where j.shot_id = s.id and j.status in ('queued','sending','generating','waiting','unknown'))
     order by s.position`,
    [galleryId],
  );
}

export async function planMissing(galleryId: string) {
  const shots = await missingShots(galleryId);
  const plans = await Promise.all(shots.map((s) => planRequest(s.id, s.engine_id)));
  return plans.map((p) => ({
    shotId: p.snapshot.shotId,
    engineId: p.engine.id,
    engineLabel: p.engine.label,
    estimateUsd: p.estimate.usd,
    errors: p.errors,
  }));
}

export async function enqueueMissing(galleryId: string, clientKey: string) {
  const prior = await many(db(), `select * from studio.jobs where client_key like $1 || '%'`, [clientKey]);
  if (prior.length) return { jobs: prior, skipped: [], reused: true };
  const shots = await missingShots(galleryId);
  const plans = await Promise.all(shots.map((s) => planRequest(s.id, s.engine_id)));
  const sendable = plans.filter((p) => !p.errors.length);
  const skipped = plans.filter((p) => p.errors.length).map((p) => ({ shotId: p.snapshot.shotId, errors: p.errors }));
  await assertUnderCap(sendable.reduce((a, p) => a + p.estimate.usd, 0));
  const batchId = randomUUID();
  const jobs: any[] = [];
  for (const [i, p] of sendable.entries()) {
    const r = await enqueue({ shotId: p.snapshot.shotId, engineIds: [p.engine.id], clientKey: `${clientKey}:b${i}`, batchId }, [p]);
    jobs.push(...r.jobs);
  }
  return { jobs, skipped, reused: false, batchId };
}

export function engineLabel(id: string) {
  try {
    return getEngine(id).label;
  } catch {
    return id;
  }
}
