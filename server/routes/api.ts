import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { APP_VERSION, MAX_ACTIVE_PHOTOS, PROVIDERS, isFreeProvider, type ProviderId } from '../../shared/constants';
import { config } from '../config';
import { db, many, maybe, one } from '../db/pool';
import { handBack, photoPng } from '../generation/handback';
import { allEngines, engineConfig, engineConfigs, getEngine } from '../engines/registry';
import { EngineError } from '../engines/types';
import { streamExport } from '../finished/export';
import * as finished from '../finished/service';
import * as trash from '../finished/trash';
import { planRequest } from '../generation/builder';
import * as feedback from '../generation/feedback';
import { overview } from '../overview/service';
import * as reports from '../reports/service';
import * as jobs from '../generation/jobs';
import { badRequest, notFound } from '../lib/errors';
import * as galleries from '../library/galleries';
import * as galleryUpdate from '../library/galleryUpdate';
import * as people from '../library/people';
import * as library from '../library/service';
import * as localAi from '../localai/service';
import * as settings from '../settings/service';
import { scorecard, spendingSummary } from '../settings/spending';
import { blobs } from '../storage';
import * as oneFolder from '../storage/checkup';
import * as updates from '../updates';
import { issueTicket, readTicket } from './tickets';

const body = (req: FastifyRequest) => (req.body ?? {}) as Record<string, any>;
const params = (req: FastifyRequest) => req.params as Record<string, string>;
const query = (req: FastifyRequest) => req.query as Record<string, string>;

export async function apiRoutes(app: FastifyInstance) {
  // ------------------------------------------------------------------------------------------- me
  app.get('/api/me', async () => ({ version: APP_VERSION }));

  app.get('/api/bootstrap', async () => {
    const s = await settings.appSettings();
    const counts = await one(
      db(),
      `select count(*) filter (where status = 'approved')::int as approved,
              count(*) filter (where active)::int as active,
              count(*) filter (where status = 'uploaded')::int as awaiting
       from studio.photos where deleted_at is null`,
    );
    const pending = await one(
      db(),
      `select count(*)::int as n from studio.candidates c join studio.galleries g on g.id = c.gallery_id
       where c.status = 'pending' and c.deleted_at is null and g.deleted_at is null`,
    );
    const { spent } = await jobs.monthSpend();
    return {
      version: APP_VERSION,
      settings: { default_engine: s.default_engine, monthly_cap_usd: s.monthly_cap_usd, guidance_dismissed: s.guidance_dismissed },
      uiState: s.ui_state,
      photos: { ...counts, maxActive: MAX_ACTIVE_PHOTOS },
      pendingCandidates: pending.n,
      finishedCount: await finished.finishedCount(),
      monthSpend: spent,
      unread: (await one(db(), 'select count(*)::int as n from studio.notifications where read_at is null')).n,
      people: await many(db(), `select id, name from studio.people where deleted_at is null order by (id = '00000000-0000-4000-8000-000000000001') desc, created_at`),
      // How far through getting started: shown as "what to do next" until it's all done.
      setup: await one(
        db(),
        `select (select count(*)::int from studio.api_keys) as keys,
                (select status from studio.local_ai where id) as local_ai,
                (select count(*)::int from studio.galleries where deleted_at is null) as galleries,
                (select count(*)::int from studio.photos where deleted_at is null) as photos`,
      ),
    };
  });

  app.patch('/api/ui-state', async (req) => ({ uiState: await settings.updateUiState(body(req)) }));

  // ---------------------------------------------------------------------------------------- photos
  app.get('/api/photos', async () => ({ photos: await library.listPhotos() }));

  app.post('/api/uploads', async (req) => library.startUpload(body(req) as any));
  app.get('/api/uploads/:id', async (req) => library.uploadStatus(params(req).id));
  app.put('/api/uploads/:id/chunks/:index', { bodyLimit: library.CHUNK_SIZE + 1024 }, async (req) =>
    library.putChunk(params(req).id, Number(params(req).index), req.body as Buffer),
  );
  app.post('/api/uploads/:id/complete', async (req) => {
    const r = await library.completeUpload(params(req).id);
    // New photos go to the person chosen in Reference photos (a duplicate keeps its person).
    const personId = body(req).personId;
    if (typeof personId === 'string' && !r.duplicate && r.photo.person_id !== personId) r.photo = await people.assignPhoto(r.photo.id, personId);
    const [photo] = await library.withUrls([r.photo]);
    return { ...r, photo };
  });

  app.patch('/api/photos/:id', async (req) => {
    const { id } = params(req);
    const b = body(req);
    let p: any;
    if (b.status !== undefined) {
      if (!['approved', 'rejected', 'uploaded'].includes(b.status)) throw badRequest('STATUS', 'Unknown status.');
      p = await library.setStatus(id, b.status);
    }
    if (b.active !== undefined) p = await library.setActive(id, !!b.active);
    if (b.tags !== undefined) p = await library.setTags(id, Array.isArray(b.tags) ? b.tags : []);
    if (b.person_id !== undefined) p = await people.assignPhoto(id, String(b.person_id));
    if (!p) throw badRequest('NOTHING', 'Nothing to change.');
    const [photo] = await library.withUrls([p]);
    return { photo };
  });

  app.get('/api/photos/:id/png', async (req, reply) => {
    reply.header('cache-control', 'no-store').type('image/png');
    return photoPng(params(req).id);
  });

  app.get('/api/photos/:id/original', async (req) => {
    const p = await maybe(db(), 'select * from studio.photos where id = $1 and purged_at is null', [params(req).id]);
    if (!p) throw notFound();
    return { url: await blobs().signedUrl('originals', p.original_key, 300, { download: p.original_filename }) };
  });

  // ---------------------------------------------------------------------------------------- people
  app.get('/api/people', async () => ({ people: await people.listPeople() }));
  app.post('/api/people', async (req) => ({ person: await people.createPerson(body(req).name) }));
  app.patch('/api/people/:id', async (req) => ({ person: await people.updatePerson(params(req).id, body(req)) }));
  app.delete('/api/people/:id', async (req) => people.removePerson(params(req).id));
  app.get('/api/people/:id/lessons', async (req) => ({ lessons: await feedback.lessons(params(req).id) }));
  app.patch('/api/feedback/:id', async (req) => ({ feedback: await feedback.setActive(params(req).id, body(req).active) }));
  app.delete('/api/feedback/:id', async (req) => feedback.removeFeedback(params(req).id));
  app.get('/api/people/:id/learn', async (req) => people.trainingPlan(params(req).id));
  app.post('/api/people/:id/learn', async (req) => ({ model: await people.startTraining(params(req).id, { steps: body(req).steps }) }));
  app.post('/api/models/:id/cancel', async (req) => ({ model: await people.cancelTraining(params(req).id) }));
  app.post('/api/models/:id/resume', async (req) => ({ model: await people.resumeTraining(params(req).id) }));
  app.post('/api/models/:id/use', async (req) => ({ model: await people.useModel(params(req).id) }));
  app.delete('/api/models/:id', async (req) => people.deleteModel(params(req).id));

  // ------------------------------------------------------------------- free image AI on this PC
  app.get('/api/local-ai', async () => localAi.localStatus());
  app.post('/api/local-ai/install', async (req) => localAi.requestInstall(body(req).anyway === true));
  app.post('/api/local-ai/cancel', async () => localAi.cancelInstall());
  app.post('/api/local-ai/remove', async (req) => localAi.requestRemove(body(req).models === true));
  app.get('/api/local-ai/disk', async () => localAi.diskUsage());
  app.post('/api/local-ai/learning-files', async () => localAi.requestLearningFiles());
  app.post('/api/local-ai/learning-files/pause', async () => localAi.pauseLearningFiles());

  // --------------------------------------------------------------------------------------- updates
  app.get('/api/updates', async () => updates.updateStatus());
  app.post('/api/updates/check', async () => updates.checkForUpdates());
  app.post('/api/updates/install', async () => updates.installUpdate());

  // ------------------------------------------------------------------------------------- galleries
  app.get('/api/galleries', async () => ({ galleries: await galleries.listGalleries() }));
  app.get('/api/gallery-template', async (req) => ({ prompt: await galleries.templatePrompt(query(req).template ?? 'default') }));
  app.post('/api/galleries', async (req) => {
    const b = body(req);
    const s = await settings.appSettings();
    const g = await galleries.createGallery({ name: b.name, prompt: b.prompt ?? '', template: b.template ?? 'default', defaultEngine: s.default_engine });
    await settings.saveDraft('new-gallery', null);
    return { gallery: g };
  });
  app.post('/api/galleries/from-prompt', async (req) => {
    const b = body(req);
    const s = await settings.appSettings();
    return { gallery: await galleries.createFromPrompt({ text: b.text, count: b.count, name: b.name, engineId: b.engineId || s.default_engine, style: b.style ?? null, onlyMe: b.onlyMe }) };
  });
  app.get('/api/galleries/:id', async (req) => galleries.getGallery(params(req).id));
  app.patch('/api/galleries/:id', async (req) => ({ gallery: await galleries.updateGallery(params(req).id, body(req)) }));
  app.delete('/api/galleries/:id', async (req) => galleries.removeGallery(params(req).id, query(req).deleteFinished === '1'));
  app.get('/api/prompt-history', async () => galleries.promptHistory());
  app.delete('/api/prompt-history/:id', async (req) => galleries.forgetPrompt(params(req).id));
  app.post('/api/galleries/:id/reprompt', async (req) => galleryUpdate.reprompt(params(req).id, { text: body(req).text, style: body(req).style, onlyMe: body(req).onlyMe }));
  app.get('/api/galleries/:id/references', async (req) => galleryUpdate.galleryReferences(params(req).id));
  app.put('/api/galleries/:id/references', async (req) => galleryUpdate.setExcludedPhotos(params(req).id, body(req).excluded));
  app.get('/api/galleries/:id/remake', async (req) => galleryUpdate.planRemake(params(req).id));
  app.post('/api/galleries/:id/remake', async (req) => {
    const b = body(req);
    if (b.confirm !== true) throw badRequest('CONFIRM_REQUIRED', 'Confirm the estimated cost first.');
    return galleryUpdate.enqueueRemake(params(req).id, b.clientKey);
  });
  app.post('/api/galleries/:id/shots', async (req) => ({ shot: await galleries.createShot(params(req).id, body(req)) }));
  app.post('/api/galleries/:id/reorder', async (req) => {
    await galleries.reorderShots(params(req).id, body(req).ids ?? []);
    return { ok: true };
  });
  app.patch('/api/shots/:id', async (req) => ({ shot: await galleries.updateShot(params(req).id, body(req)) }));
  app.delete('/api/shots/:id', async (req) => galleries.removeShot(params(req).id));
  app.post('/api/shots/:id/choose-photos', async (req) => galleries.autoReferences(params(req).id));
  app.post('/api/shots/:id/look/shuffle', async (req) => ({ shot: await galleries.shuffleLook(params(req).id) }));
  app.get('/api/shots/:id/history', async (req) => ({ candidates: await galleries.shotHistory(params(req).id) }));
  app.post('/api/galleries/:id/trash-rejected', async (req) => trash.trashRejected(params(req).id));

  // ------------------------------------------------------------------------------------ generation
  /** "Will be sent" preview, validation and cost per engine. Sends nothing. */
  app.post('/api/shots/:id/plan', async (req) => {
    const b = body(req);
    const ids: string[] = b.engineIds?.length ? b.engineIds : [(await one(db(), 'select engine_id from studio.shots where id = $1', [params(req).id])).engine_id];
    const replaces = typeof b.replaces === 'string' ? b.replaces : null;
    const plans = await Promise.all(ids.map((e) => planRequest(params(req).id, e, { draft: !!b.draft, replaces })));
    const photoIds = [...new Set(plans.flatMap((p) => p.references.map((r) => r.id)))];
    const photos = photoIds.length ? await library.withUrls(await many(db(), 'select * from studio.photos where id = any($1)', [photoIds])) : [];
    return {
      plans: plans.map((p) => ({
        engineId: p.engine.id,
        engineLabel: p.engine.label,
        modelId: p.snapshot.modelId,
        estimateUsd: p.estimate.usd,
        estimateBasis: p.estimate.basis,
        errors: p.errors,
        finalPrompt: p.snapshot.finalPrompt,
        references: p.references.map((r) => ({ ...r, thumb_url: photos.find((x) => x.id === r.id)?.thumb_url })),
        paid: !isFreeProvider(p.engine.provider),
      })),
      totalUsd: plans.reduce((a, p) => a + p.estimate.usd, 0),
    };
  });

  app.post('/api/shots/:id/generate', async (req) => {
    const b = body(req);
    const r = await jobs.enqueue({
      shotId: params(req).id,
      engineIds: b.engineIds ?? [],
      clientKey: b.clientKey,
      draft: !!b.draft,
      comparison: !!b.comparison,
      replaces: typeof b.replaces === 'string' ? b.replaces : undefined,
    });
    return r;
  });

  app.get('/api/galleries/:id/missing', async (req) => {
    const plan = await jobs.planMissing(params(req).id);
    return { shots: plan, totalUsd: plan.filter((p) => !p.errors.length).reduce((a, p) => a + p.estimateUsd, 0) };
  });
  app.post('/api/galleries/:id/generate-missing', async (req) => {
    const b = body(req);
    if (b.confirm !== true) throw badRequest('CONFIRM_REQUIRED', 'Confirm the estimated cost first.');
    return jobs.enqueueMissing(params(req).id, b.clientKey);
  });

  app.get('/api/jobs', async (req) => {
    const q = query(req);
    const rows = await many(
      db(),
      `select j.id, j.shot_id, j.engine_id, j.model_id, j.status, j.error_code, j.error_message, j.estimated_cost_usd, j.comparison_group_id,
              j.batch_id, j.created_at, j.started_at, j.finished_at, s.gallery_id, s.name as shot_name
       from studio.jobs j join studio.shots s on s.id = j.shot_id
       where ${q.shotId ? 'j.shot_id = $1' : `j.status in ('queued','sending','generating','unknown') or j.updated_at > now() - interval '10 minutes'`}
       order by j.created_at desc limit 200`,
      q.shotId ? [q.shotId] : [],
    );
    return { jobs: rows.map((j) => ({ ...j, engine_label: jobs.engineLabel(j.engine_id) })) };
  });
  app.post('/api/jobs/:id/retry', async (req) => jobs.retryFailed(params(req).id, body(req).clientKey));
  app.post('/api/jobs/:id/resend', async (req) => ({ job: await jobs.resendUnknown(params(req).id, body(req).confirm, body(req).clientKey) }));
  app.post('/api/jobs/:id/dismiss', async (req) => ({ job: await jobs.dismissUnknown(params(req).id) }));
  app.post('/api/jobs/:id/cancel', async (req) => ({ job: await jobs.cancelQueued(params(req).id) }));
  // An image made on a website, brought back (the file itself as the body).
  app.post('/api/jobs/:id/image', async (req) => {
    if (!Buffer.isBuffer(req.body)) throw badRequest('NO_IMAGE', 'Send the image file itself (PNG, JPG or WebP).');
    return { candidate: await handBack(params(req).id, req.body) };
  });

  // ------------------------------------------------------------------------------------ candidates
  app.get('/api/candidates/pending', async () => {
    const rows = await many(
      db(),
      `select c.id, c.shot_id, c.gallery_id, c.engine_id, c.version, c.comparison_group_id, c.created_at, g.name as gallery_name, s.name as shot_name
       from studio.candidates c join studio.galleries g on g.id = c.gallery_id join studio.shots s on s.id = c.shot_id
       where c.status = 'pending' and c.deleted_at is null and g.deleted_at is null and s.deleted_at is null
       order by g.created_at desc, s.position, c.version`,
    );
    return { candidates: rows };
  });

  app.get('/api/candidates/:id', async (req) => {
    const c = await maybe(
      db(),
      `select c.*, g.name as gallery_name, s.name as shot_name, s.kind as shot_kind,
              f.id as finished_id, f.filename as finished_filename
       from studio.candidates c join studio.galleries g on g.id = c.gallery_id join studio.shots s on s.id = c.shot_id
       left join studio.finished_images f on f.candidate_id = c.id and f.deleted_at is null
       where c.id = $1 and c.purged_at is null`,
      [params(req).id],
    );
    if (!c) throw notFound('That image no longer exists.');
    const refs = c.reference_photo_ids.length
      ? await library.withUrls(await many(db(), 'select * from studio.photos where id = any($1)', [c.reference_photo_ids]))
      : [];
    const ordered = (c.reference_photo_ids as string[]).map((id) => refs.find((r) => r.id === id)).filter(Boolean);
    const siblings = c.comparison_group_id
      ? await many(
          db(),
          `select id, engine_id, model_id, status, cost_usd, blob_key, width, height, version from studio.candidates
           where comparison_group_id = $1 and deleted_at is null order by engine_id`,
          [c.comparison_group_id],
        )
      : [];
    const keys = [c.blob_key, ...(c.raw_blob_key ? [c.raw_blob_key] : []), ...siblings.map((s) => s.blob_key)];
    const urls = await blobs().signedUrls('candidates', keys, 3600);
    return {
      candidate: { ...c, url: urls[c.blob_key], raw_url: c.raw_blob_key ? urls[c.raw_blob_key] : null, engine_label: jobs.engineLabel(c.engine_id) },
      references: ordered,
      feedback: await feedback.feedbackFor(c.id),
      siblings: siblings.map((s) => ({ ...s, url: urls[s.blob_key], engine_label: jobs.engineLabel(s.engine_id) })),
    };
  });

  app.post('/api/candidates/:id/feedback', async (req) => ({ feedback: await feedback.addFeedback(params(req).id, body(req)) }));
  app.post('/api/candidates/:id/approve', async (req) => finished.approveCandidate(params(req).id));
  app.post('/api/candidates/:id/reject', async (req) => ({
    candidate: await finished.rejectCandidate(params(req).id, finished.assertReasonList(body(req).reasons)),
  }));
  app.post('/api/candidates/:id/undo', async (req) => ({ candidate: await finished.undoDecision(params(req).id) }));
  app.delete('/api/candidates/:id', async (req) => finished.deleteImage(params(req).id));
  app.post('/api/candidates/:id/restore', async (req) => ({ candidate: await finished.restoreImage(params(req).id) }));

  // -------------------------------------------------------------------------------------- finished
  app.get('/api/finished', async (req) => ({ images: await finished.listFinished(query(req)) }));
  app.get('/api/finished/:id/download', async (req) => ({ url: await finished.downloadUrl(params(req).id) }));
  app.post('/api/finished/:id/link', async (req) => finished.shareLink(params(req).id, Number(body(req).days ?? 7)));
  app.post('/api/finished/:id/publish', async (req) => ({ image: await finished.publish(params(req).id) }));
  app.delete('/api/finished/:id/publish', async (req) => ({ image: await finished.unpublish(params(req).id) }));

  app.post('/api/downloads/ticket', async (req) => {
    const b = body(req);
    if (!['all', 'gallery', 'export'].includes(b.kind)) throw badRequest('KIND', 'Unknown download.');
    if (b.kind === 'gallery' && !b.galleryId) throw badRequest('GALLERY', 'Choose a gallery.');
    const token = issueTicket({ kind: b.kind, galleryId: b.galleryId ?? '', candidates: b.includeCandidates ? '1' : '' });
    return { url: `/dl/${token}` };
  });

  // ---------------------------------------------------------------------------------- trash & items
  app.delete('/api/items/:kind/:id', async (req) => trash.trashItem(params(req).kind, params(req).id));
  app.get('/api/trash', async () => ({ items: await trash.listTrash(), days: trash.TRASH_DAYS }));
  app.delete('/api/trash', async () => trash.emptyTrash());
  app.post('/api/trash/:kind/:id/restore', async (req) => trash.restoreItem(params(req).kind, params(req).id));
  app.delete('/api/trash/:kind/:id', async (req) => trash.purgeItem(params(req).kind, params(req).id));

  // -------------------------------------------------------------------------------------- settings
  app.get('/api/settings', async () => settings.appSettings());
  app.patch('/api/settings', async (req) => {
    const b = body(req);
    if (b.default_engine) getEngine(b.default_engine);
    return settings.updateAppSettings(b);
  });

  app.get('/api/engines', async () => {
    const cfgs = await engineConfigs();
    const keys = await settings.keyStatus();
    return {
      engines: allEngines().map((e) => {
        const c = cfgs.find((x) => x.engine_id === e.id)!;
        const caps = e.capabilities(c.model_id);
        return {
          id: e.id,
          label: e.label,
          provider: e.provider,
          config: c,
          models: e.models(c),
          capabilities: caps,
          keyConfigured: isFreeProvider(e.provider) || !!keys.find((k) => k.provider === e.provider)?.configured,
        };
      }),
    };
  });
  app.patch('/api/engines/:id', async (req) => {
    const id = params(req).id;
    const e = getEngine(id);
    const cur = await engineConfig(id);
    const b = body(req);
    const next = { ...cur, ...b };
    if (!String(next.model_id ?? '').trim()) throw badRequest('MODEL_REQUIRED', 'Enter a model ID.');
    if (!e.capabilities(next.model_id).qualities.includes(next.default_quality))
      throw badRequest('QUALITY', `Default quality must be one of ${e.capabilities(next.model_id).qualities.join(', ')}.`);
    const n = Number(next.max_concurrency);
    if (!Number.isInteger(n) || n < 1 || n > 8) throw badRequest('CONCURRENCY', 'Concurrency must be between 1 and 8.');
    const row = await one(
      db(),
      `insert into studio.engine_configs (engine_id, enabled, model_id, draft_model_id, default_aspect, default_quality, prompt_adapter, max_concurrency, pricing, extra, updated_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
       on conflict (engine_id) do update set enabled=excluded.enabled, model_id=excluded.model_id, draft_model_id=excluded.draft_model_id,
         default_aspect=excluded.default_aspect, default_quality=excluded.default_quality, prompt_adapter=excluded.prompt_adapter,
         max_concurrency=excluded.max_concurrency, pricing=excluded.pricing, extra=excluded.extra, updated_at=now() returning *`,
      [id, !!next.enabled, String(next.model_id).trim(), next.draft_model_id ? String(next.draft_model_id).trim() : null, next.default_aspect,
        next.default_quality, String(next.prompt_adapter ?? ''), n, JSON.stringify(next.pricing ?? {}), JSON.stringify(next.extra ?? {})],
    );
    return { config: row };
  });

  // Error reports (uploaded to GitHub for analysis). The token never comes back: only its last 4 characters.
  app.get('/api/overview', async () => overview());
  app.get('/api/error-reports', async () => reports.reportStatus());
  app.put('/api/error-reports/token', async (req) => reports.saveToken(body(req).token));
  app.delete('/api/error-reports/token', async () => reports.deleteToken());
  app.post('/api/error-reports/test', async () => reports.testToken());
  app.patch('/api/error-reports', async (req) => reports.setPaused(body(req).paused));

  app.get('/api/keys', async () => ({ keys: await settings.keyStatus() }));
  app.post('/api/keys/:provider', async (req) => {
    const provider = params(req).provider as ProviderId;
    if (!PROVIDERS.some((p) => p.id === provider)) throw notFound();
    const b = body(req);
    const key = b.fileContent !== undefined ? settings.parseKeyFile(provider, String(b.fileContent)) : String(b.key ?? '');
    return { keys: await settings.saveKey(provider, key) };
  });
  app.delete('/api/keys/:provider', async (req) => ({ keys: await settings.deleteKey(params(req).provider as ProviderId) }));
  app.post('/api/keys/:provider/test', async (req) => {
    const provider = params(req).provider as ProviderId;
    const key = await settings.getKey(provider);
    if (!key) throw badRequest('KEY_MISSING', 'No key is saved for this provider yet.');
    const engine = allEngines().find((e) => e.provider === provider && e.testKey);
    try {
      await engine!.testKey!(key, AbortSignal.timeout(15_000));
      return { ok: true, message: 'Key works. This check made no images and cost nothing.' };
    } catch (e) {
      if (e instanceof EngineError) throw badRequest('KEY_TEST_FAILED', e.message);
      throw e;
    }
  });

  app.get('/api/likeness', async () => ({ current: await settings.currentLikeness(), versions: await settings.likenessVersions() }));
  app.put('/api/likeness', async (req) => ({ current: await settings.saveLikeness(String(body(req).body ?? '')) }));
  app.post('/api/likeness/restore', async (req) => ({ current: await settings.restoreLikeness(body(req).versionId) }));

  app.get('/api/spending', async () => spendingSummary());
  app.get('/api/scorecard', async () => ({ engines: (await scorecard()).map((r) => ({ ...r, engine_label: jobs.engineLabel(r.engine_id) })) }));

  // Settings → Storage & backup → One folder (server/storage/checkup.ts).
  app.get('/api/one-folder', async (req) => oneFolder.checkup((req.query as { deep?: string }).deep === '1'));
  app.post('/api/one-folder/long-paths', async () => oneFolder.longPaths());
  app.post('/api/one-folder/bring-together', async () => oneFolder.requestBringTogether());

  app.get('/api/storage-usage', async () => {
    const usage = await blobs().usage();
    const total = Object.values(usage).reduce((a, b) => a + b.bytes, 0);
    const dbSize = await one(db(), 'select pg_database_size(current_database())::bigint as bytes');
    return { buckets: usage, totalBytes: total, limitBytes: config().STORAGE_LIMIT_BYTES, databaseBytes: Number(dbSize.bytes) };
  });

  app.get('/api/drafts/:key', async (req) => settings.getDraft(params(req).key));
  app.put('/api/drafts/:key', async (req) => settings.saveDraft(params(req).key, body(req).data ?? null));

  app.get('/api/notifications', async () => ({
    notifications: await many(db(), 'select * from studio.notifications order by created_at desc limit 30'),
  }));
  app.post('/api/notifications/read', async () => {
    await db().query('update studio.notifications set read_at = now() where read_at is null');
    return { ok: true };
  });
}

/** Ticket-authenticated streaming downloads (ZIPs and workspace export). */
export async function downloadRoutes(app: FastifyInstance) {
  app.get('/dl/:token', async (req: FastifyRequest, reply: FastifyReply) => {
    const t = readTicket(params(req).token);
    if (!t) return reply.code(403).send({ code: 'TICKET_EXPIRED', message: 'This download link has expired. Start the download again.' });
    const date = new Date().toISOString().slice(0, 10);
    let name = `photo-studio-finished-${date}.zip`;
    if (t.kind === 'gallery') {
      const g = await maybe(db(), 'select slug from studio.galleries where id = $1', [t.galleryId]);
      if (!g) return reply.code(404).send({ message: 'That gallery no longer exists.' });
      name = `${g.slug}-${date}.zip`;
    }
    if (t.kind === 'export') name = `photo-studio-export-${date}.zip`;
    reply.raw.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    });
    reply.hijack();
    try {
      if (t.kind === 'export') await streamExport(reply.raw, { includeCandidates: t.candidates === '1' });
      else await finished.streamZip(reply.raw, t.kind === 'gallery' ? t.galleryId : undefined);
    } catch (e) {
      req.log.error({ err: e }, 'zip stream failed');
      reply.raw.destroy(e as Error);
    }
  });
}

export const newClientKey = () => randomUUID();
