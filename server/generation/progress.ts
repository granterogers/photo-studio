// How far along images being made are, and about how long until they're ready. Engines don't report their
// own progress (the image AI on this PC answers only when the image is done), so this is worked out from
// how long recent images took on the same engine: the median of the last 40, with the first image after a
// break counted separately (on this PC that one also loads the AI onto the graphics card, which takes
// minutes). The queue is then played forward, a slot per image the engine makes at once.
import type { JobProgress } from '../../shared/progress';
import { db, many } from '../db/pool';

/** A break this long and the next image starts cold (the image AI on this PC stops after ten idle minutes). */
const BREAK_S = 10 * 60;
/** Before there's any history: seconds for a cold start and for a warm one. */
const DEFAULTS: Record<string, { cold: number; warm: number }> = { local: { cold: 240, warm: 60 } };
const FALLBACK = { cold: 45, warm: 40 };

interface Typical {
  cold: number;
  warm: number;
}

async function typicalTimes(engineIds: string[]): Promise<Record<string, Typical>> {
  if (!engineIds.length) return {};
  const rows = await many(
    db(),
    `with done as (
       select engine_id, started_at, extract(epoch from finished_at - started_at) as secs,
              extract(epoch from started_at - lag(finished_at) over (partition by engine_id order by started_at)) as gap,
              row_number() over (partition by engine_id order by started_at desc) as n
       from studio.jobs
       where engine_id = any($1) and status = 'done' and started_at is not null and finished_at is not null and finished_at > started_at)
     select engine_id,
            percentile_cont(0.5) within group (order by secs) filter (where gap is not null and gap < $2) as warm,
            percentile_cont(0.5) within group (order by secs) filter (where gap is null or gap >= $2) as cold
     from done where n <= 40 group by engine_id`,
    [engineIds, BREAK_S],
  );
  const out: Record<string, Typical> = {};
  for (const id of engineIds) {
    const r = rows.find((x) => x.engine_id === id);
    const d = DEFAULTS[id] ?? FALLBACK;
    const warm = r?.warm != null ? Number(r.warm) : r?.cold != null ? Number(r.cold) : d.warm;
    // Without a measured cold start, assume it costs what the default says on top of a warm one.
    const cold = r?.cold != null ? Math.max(Number(r.cold), warm) : warm + (d.cold - d.warm);
    out[id] = { cold, warm };
  }
  return out;
}

/** Progress for every image being made on the engines of these jobs, keyed by job id. */
export async function progressFor(engineIds: string[], now = Date.now()): Promise<Record<string, JobProgress>> {
  const engines = [...new Set(engineIds)];
  if (!engines.length) return {};
  const [jobs, limits, lastDone, typical] = await Promise.all([
    many(
      db(),
      `select id, engine_id, status, started_at from studio.jobs where engine_id = any($1) and status in ('queued','sending','generating') order by created_at`,
      [engines],
    ),
    many(db(), `select engine_id, max_concurrency from studio.engine_configs where engine_id = any($1)`, [engines]),
    many(db(), `select engine_id, max(finished_at) as at from studio.jobs where engine_id = any($1) and status = 'done' group by engine_id`, [engines]),
    typicalTimes(engines),
  ]);
  const out: Record<string, JobProgress> = {};
  for (const engine of engines) {
    const t = typical[engine];
    const slots = Math.max(1, Number(limits.find((l) => l.engine_id === engine)?.max_concurrency ?? 2));
    const last = lastDone.find((l) => l.engine_id === engine)?.at;
    const mine = jobs.filter((j) => j.engine_id === engine);
    const running = mine.filter((j) => j.status !== 'queued');
    const queued = mine.filter((j) => j.status === 'queued');
    // When each slot is next free, in seconds from now.
    const free: number[] = [];
    for (const j of running) {
      const started = new Date(j.started_at ?? now).getTime();
      const elapsed = Math.max(0, (now - started) / 1000);
      // Cold: nothing finished on this engine in the ten minutes before it started.
      const cold = !last || (started - new Date(last).getTime()) / 1000 >= BREAK_S;
      const expected = cold ? t.cold : t.warm;
      const left = Math.max(expected - elapsed, Math.min(30, expected * 0.1));
      out[j.id] = {
        state: 'making',
        ahead: 0,
        percent: Math.min(95, Math.round((elapsed / expected) * 100)),
        etaSeconds: Math.round(left),
        slow: elapsed > expected * 1.5 + 10,
        warmingUp: cold && engine === 'local',
      };
      free.push(left);
    }
    // Nothing running: the next one starts cold if there's been a break.
    let warm = running.length > 0 || (!!last && (now - new Date(last).getTime()) / 1000 < BREAK_S);
    while (free.length < slots) free.push(0);
    queued.forEach((j, i) => {
      free.sort((a, b) => a - b);
      const d = warm ? t.warm : t.cold;
      warm = true;
      const eta = free[0] + d;
      free[0] = eta;
      out[j.id] = { state: 'waiting', ahead: running.length + i, percent: 0, etaSeconds: Math.round(eta), slow: false, warmingUp: false };
    });
  }
  return out;
}
