import { db, many, one } from '../db/pool';
import { monthSpend } from '../generation/jobs';

export async function spendingSummary() {
  const today = await one(db(), `select coalesce(sum(cost_usd),0)::float as v from studio.spend_ledger where created_at >= date_trunc('day', now())`);
  const { spent, pending } = await monthSpend();
  const byEngine = await many(
    db(),
    `select engine_id, model_id, count(*)::int as requests, sum(cost_usd)::float as usd, bool_or(is_estimate) as includes_estimates
     from studio.spend_ledger where created_at >= date_trunc('month', now()) group by engine_id, model_id order by usd desc`,
  );
  const byDay = await many(
    db(),
    `select to_char(date_trunc('day', created_at), 'YYYY-MM-DD') as day, sum(cost_usd)::float as usd
     from studio.spend_ledger where created_at >= now() - interval '30 days' group by 1 order by 1`,
  );
  const s = await one(db(), 'select monthly_cap_usd from studio.app_settings where id');
  return { today: today.v, month: spent, inProgress: pending, cap: s.monthly_cap_usd, byEngine, byDay };
}

/** Engine scorecard: information only. Never selects or approves anything. */
export async function scorecard() {
  const rows = await many(
    db(),
    `select engine_id, model_id,
       count(*)::int as total,
       count(*) filter (where status = 'approved')::int as approved,
       count(*) filter (where status = 'rejected')::int as rejected,
       count(*) filter (where status = 'pending')::int as pending,
       coalesce(avg(cost_usd), 0)::float as avg_cost
     from studio.candidates where purged_at is null group by engine_id, model_id order by engine_id, model_id`,
  );
  const reasons = await many(
    db(),
    `select engine_id, model_id, r as reason, count(*)::int as n
     from studio.candidates, unnest(reject_reasons) r where status = 'rejected' group by 1, 2, 3`,
  );
  return rows.map((r) => ({
    ...r,
    approvalRate: r.approved + r.rejected ? r.approved / (r.approved + r.rejected) : null,
    reasons: Object.fromEntries(reasons.filter((x) => x.engine_id === r.engine_id && x.model_id === r.model_id).map((x) => [x.reason, x.n])),
  }));
}
