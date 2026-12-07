// The home screen: every image engine and every personal model at a glance.
import { db, many, maybe, one } from '../db/pool';
import { allEngines, engineConfigs } from '../engines/registry';
import type { GenerationRequest } from '../engines/types';
import { isFreeProvider } from '../../shared/constants';
import { keyStatus } from '../settings/service';
import { blobs } from '../storage';

/** How many recent images each card shows. */
const RECENT = 4;

export type EngineState = 'ready' | 'needs_key' | 'needs_setup' | 'needs_model' | 'off';

async function recentImages(rows: { id: string; blob_key: string; status: string; created_at: string; gallery_id: string; shot_id: string }[]) {
  const urls = await blobs().signedUrls('candidates', rows.map((r) => r.blob_key), 3600);
  return rows.map((r) => ({ id: r.id, url: urls[r.blob_key], status: r.status, created_at: r.created_at, gallery_id: r.gallery_id, shot_id: r.shot_id }));
}

export async function overview() {
  const [cfgs, keys, settings, local] = await Promise.all([
    engineConfigs(),
    keyStatus(),
    one(db(), 'select default_engine from studio.app_settings where id'),
    maybe(db(), 'select status from studio.local_ai where id'),
  ]);
  const modelInUse = await maybe(db(), `select 1 from studio.person_models where in_use and status = 'ready' and lora_file is not null limit 1`);
  const stats = await many(
    db(),
    `select engine_id,
       count(*)::int as made,
       count(*) filter (where status = 'approved')::int as approved,
       count(*) filter (where status = 'rejected')::int as rejected,
       count(*) filter (where status = 'pending')::int as to_review,
       max(created_at) as last_made
     from studio.candidates where deleted_at is null and purged_at is null group by engine_id`,
  );
  const spend = await many(
    db(),
    `select engine_id, coalesce(sum(cost_usd), 0)::float as usd from studio.spend_ledger where created_at >= date_trunc('month', now()) group by engine_id`,
  );
  const busy = await many(db(), `select engine_id, count(*)::int as n from studio.jobs where status in ('queued','sending','generating','waiting') group by engine_id`);
  const recent = await many(
    db(),
    `select * from (
       select c.id, c.blob_key, c.status, c.created_at, c.gallery_id, c.shot_id, c.engine_id,
              row_number() over (partition by c.engine_id order by c.created_at desc) as n
       from studio.candidates c where c.deleted_at is null and c.purged_at is null and c.blob_key is not null) x
     where n <= $1 order by created_at desc`,
    [RECENT],
  );

  const engines = await Promise.all(
    allEngines().map(async (e) => {
      const c = cfgs.find((x) => x.engine_id === e.id)!;
      const hasKey = isFreeProvider(e.provider) || !!keys.find((k) => k.provider === e.provider)?.configured;
      const state: EngineState = !c.enabled
        ? 'off'
        : e.provider === 'local'
          ? local?.status !== 'ready'
            ? 'needs_setup'
            : modelInUse
              ? 'ready'
              : 'needs_model'
          : hasKey
            ? 'ready'
            : 'needs_key';
      let perImage: number | null = null;
      try {
        const req: GenerationRequest = {
          engineId: e.id, modelId: c.model_id, mode: 'new_scene', kind: 'portrait', aspect: c.default_aspect as GenerationRequest['aspect'],
          quality: c.default_quality, prompt: 'A photograph.', images: [], outputFormat: 'png',
        };
        perImage = e.estimateCost(req, c).usd;
      } catch {
        /* no estimate for this engine */
      }
      const s = stats.find((x) => x.engine_id === e.id);
      return {
        id: e.id,
        label: e.label,
        provider: e.provider,
        model_id: c.model_id,
        state,
        is_default: settings.default_engine === e.id,
        free: isFreeProvider(e.provider),
        per_image_usd: perImage,
        made: s?.made ?? 0,
        approved: s?.approved ?? 0,
        rejected: s?.rejected ?? 0,
        to_review: s?.to_review ?? 0,
        approval_rate: s && s.approved + s.rejected ? s.approved / (s.approved + s.rejected) : null,
        last_made: s?.last_made ?? null,
        spent_month_usd: spend.find((x) => x.engine_id === e.id)?.usd ?? 0,
        in_progress: busy.find((x) => x.engine_id === e.id)?.n ?? 0,
        recent: await recentImages(recent.filter((r) => r.engine_id === e.id)),
      };
    }),
  );

  const models = await many(
    db(),
    `select m.id, m.person_id, p.name as person_name, m.status, m.stage, m.in_use, m.steps, m.progress_step, m.error_message,
            coalesce(array_length(m.photo_ids, 1), 0) as photo_count, m.created_at, m.started_at, m.finished_at, (m.lora_file is not null) as has_file
     from studio.person_models m join studio.people p on p.id = m.person_id and p.deleted_at is null
     where m.status <> 'cancelled' order by (m.status in ('queued','training')) desc, m.in_use desc, m.created_at desc`,
  );
  const modelImages = models.length
    ? await many(
        db(),
        `select * from (
           select c.id, c.blob_key, c.status, c.created_at, c.gallery_id, c.shot_id, j.request_snapshot->'personalModel'->>'id' as model_id,
                  row_number() over (partition by j.request_snapshot->'personalModel'->>'id' order by c.created_at desc) as n,
                  count(*) over (partition by j.request_snapshot->'personalModel'->>'id')::int as total,
                  count(*) filter (where c.status = 'approved') over (partition by j.request_snapshot->'personalModel'->>'id')::int as approved
           from studio.candidates c join studio.jobs j on j.id = c.job_id
           where c.deleted_at is null and c.purged_at is null and c.blob_key is not null and j.request_snapshot->'personalModel'->>'id' = any($1)) x
         where n <= $2 order by created_at desc`,
        [models.map((m) => m.id), RECENT],
      )
    : [];

  return {
    engines,
    models: await Promise.all(
      models.map(async (m) => {
        const imgs = modelImages.filter((r) => r.model_id === m.id);
        return { ...m, made: imgs[0]?.total ?? 0, approved: imgs[0]?.approved ?? 0, recent: await recentImages(imgs) };
      }),
    ),
  };
}
