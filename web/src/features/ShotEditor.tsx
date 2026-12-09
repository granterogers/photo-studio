import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ASPECTS, MAX_ACTIVE_PHOTOS } from '../../../shared/constants';
import { FRAMINGS, SELF_PERSON_ID, inferFraming } from '../../../shared/people';
import { Button, Confirm, Dialog, ErrorText, Field, IconButton, ImgBox, Segmented, Status, errMsg, useOnline, useToast } from '../components/ui';
import { ApiError, clientKey, del, money, patch, post } from '../lib/api';
import { useBootstrap, useEngines, useInvalidate, usePhotos, type EngineInfo, type Gallery, type Photo, type Shot } from '../lib/queries';
import { heroCandidate, ratioOf } from './Gallery';
import { capture } from '../lib/pointer';
import { WebsiteHandoff } from './WebsiteHandoff';
import { openLook } from '../../../shared/looks';

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const low = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

type Plan = {
  engineId: string;
  engineLabel: string;
  modelId: string;
  estimateUsd: number;
  estimateBasis: string;
  errors: { code: string; message: string }[];
  finalPrompt: string;
  references: { id: string; role: string; filename: string; thumb_url?: string }[];
  paid: boolean;
};

let moreOptionsOpen = false;

export function ShotEditor({ shot, gallery, onClose }: { shot: Shot; gallery: Gallery; onClose: () => void }) {
  const [moreOpen, setMoreOpenState] = useState(moreOptionsOpen);
  const setMoreOpen = (v: boolean) => { moreOptionsOpen = v; setMoreOpenState(v); };
  const inv = useInvalidate();
  const photos = usePhotos();
  const engines = useEngines();
  const toast = useToast();
  const nav = useNavigate();
  const online = useOnline();
  const [s, setS] = useState(shot);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [genError, setGenError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [resend, setResend] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Keep server-driven fields (candidates, jobs) fresh without clobbering local edits.
  useEffect(() => setS((cur) => ({ ...cur, candidates: shot.candidates, jobs: shot.jobs, status: shot.status })), [shot]);

  const savedPerson = useRef(shot.person_id);
  const update = (p: Partial<Shot>) => {
    const next = { ...s, ...p };
    setS(next);
    setSaveState('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      // A different person gets their own photos: the server picks them, so don't send the old ones.
      const personChanged = next.person_id !== savedPerson.current;
      try {
        const r = await patch<{ shot: Shot }>(`/api/shots/${s.id}`, {
          name: next.name, prompt: next.prompt, kind: next.kind, mode: next.mode, aspect: next.aspect, quality: next.quality,
          engine_id: next.engine_id, person_id: next.person_id, framing: next.framing,
          ...(personChanged ? {} : { primary_photo_id: next.primary_photo_id, supporting_photo_ids: next.supporting_photo_ids, edit_source_photo_id: next.edit_source_photo_id }),
          protect_regions: next.protect_regions,
        });
        savedPerson.current = r.shot.person_id;
        if (personChanged)
          setS((cur) => ({ ...cur, primary_photo_id: r.shot.primary_photo_id, supporting_photo_ids: r.shot.supporting_photo_ids, edit_source_photo_id: r.shot.edit_source_photo_id }));
        setSaveState('saved');
        setSaveError(null);
        inv(['gallery', gallery.id], ['plan', s.id]);
      } catch (e) {
        setSaveState('error');
        setSaveError(errMsg(e));
      }
    }, 450);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  const engine = engines.data?.find((e) => e.id === s.engine_id);
  const enabled = (engines.data ?? []).filter((e) => e.config.enabled);
  const boot = useBootstrap();
  const people = boot.data?.people ?? [];
  const personName = s.person_id === SELF_PERSON_ID ? 'me' : people.find((x) => x.id === s.person_id)?.name ?? 'this person';
  const mine = (photos.data ?? []).filter((p) => (p.person_id ?? SELF_PERSON_ID) === s.person_id);
  const active = mine.filter((p) => p.status === 'approved');
  const approved = mine.filter((p) => p.status === 'approved');
  const personal = engine?.provider === 'local';
  const [reasons, setReasons] = useState<string[] | null>(null);
  const choosePhotos = async () => {
    clearTimeout(timer.current);
    setBusy(true);
    try {
      await patch(`/api/shots/${s.id}`, { prompt: s.prompt, framing: s.framing, person_id: s.person_id, engine_id: s.engine_id });
      savedPerson.current = s.person_id;
      const r = await post<{ shot: Shot; reasons: string[]; framing: string }>(`/api/shots/${s.id}/choose-photos`);
      setS((cur) => ({ ...cur, primary_photo_id: r.shot.primary_photo_id, supporting_photo_ids: r.shot.supporting_photo_ids }));
      setReasons(r.reasons);
      setSaveState('saved');
      inv(['gallery', gallery.id], ['plan', s.id]);
    } catch (e) {
      toast({ message: errMsg(e), kind: 'error' });
    }
    setBusy(false);
  };
  const shuffleLook = async () => {
    try {
      const r = await post<{ shot: Shot }>(`/api/shots/${s.id}/look/shuffle`);
      setS((cur) => ({ ...cur, look: r.shot.look }));
      inv(['gallery', gallery.id], ['plan', s.id]);
    } catch (e) {
      toast({ message: errMsg(e), kind: 'error' });
    }
  };
  const plan = useQuery({
    queryKey: ['plan', s.id, s.engine_id, draft, saveState === 'saving'],
    enabled: saveState !== 'saving',
    queryFn: async () => (await post<{ plans: Plan[] }>(`/api/shots/${s.id}/plan`, { engineIds: [s.engine_id], draft })).plans[0],
  });
  const inflight = s.jobs.some((j) => j.engine_id === s.engine_id && ['queued', 'sending', 'generating'].includes(j.status));
  // Made on a website: waits for the user to bring the image back (shown below the Generate button).
  const waitingJobs = s.jobs.filter((j) => j.status === 'waiting' && j.handoff);
  const waitingHere = waitingJobs.some((j) => j.engine_id === s.engine_id);
  const website = engine?.provider === 'website';
  const unknownJob = s.jobs.find((j) => j.status === 'unknown');
  const failedJob = s.jobs.find((j) => j.status === 'failed');
  const p = plan.data;
  // Remake: once a photo has an image, making it again (say, after changing the prompt) replaces that image
  // when the new one is ready, instead of piling up versions. Website hand-offs keep adding a version.
  const current = website ? null : heroCandidate(s);

  const generate = async () => {
    setBusy(true);
    setGenError(null);
    try {
      clearTimeout(timer.current);
      await post(`/api/shots/${s.id}/generate`, { engineIds: [s.engine_id], clientKey: clientKey(), draft, replaces: current?.id });
      await inv(['gallery', gallery.id], ['bootstrap']);
      toast({
        message: website
          ? 'Ready: follow the steps below to make it on the website.'
          : current
            ? `Remaking it with ${engine?.label}. The new one takes the current one's place when it's ready.`
            : `Generating with ${engine?.label}. You can leave this page.`,
      });
    } catch (e) {
      setGenError(e as ApiError);
    }
    setBusy(false);
  };

  const qualities = engine?.capabilities.qualities ?? [];
  return (
    <aside className="side-panel" aria-label="Shot editor">
      <div className="side-head">
        <h2>{s.name || 'Untitled shot'}</h2>
        <div className="btn-row" style={{ flexWrap: 'nowrap' }}>
          <span className="xs muted" aria-live="polite">{saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : ''}</span>
          <IconButton icon="close" label="Close shot" onClick={onClose} />
        </div>
      </div>
      <div className="side-body">
        <Field label="Name" htmlFor="shot-name">
          <input id="shot-name" className="input" value={s.name} onChange={(e) => update({ name: e.target.value })} />
        </Field>
        <Field label="Describe this photo" htmlFor="shot-prompt" hint="Where you are, what you're doing, how it's framed, and any space the layout needs for text.">
          <textarea id="shot-prompt" className="textarea" rows={5} value={s.prompt} onChange={(e) => update({ prompt: e.target.value })} />
        </Field>
        <div className="row-2">
          <Field label="Made with" htmlFor="shot-engine">
            <select id="shot-engine" className="select" value={s.engine_id} onChange={(e) => {
              const ne = engines.data?.find((x) => x.id === e.target.value);
              update({ engine_id: e.target.value, quality: ne?.capabilities.qualities.includes(s.quality) ? s.quality : ne?.config.default_quality ?? s.quality });
            }}>
              {enabled.filter((e) => e.provider !== 'website').map((e) => <option key={e.id} value={e.id}>{e.label}{e.keyConfigured ? '' : ' (no key)'}</option>)}
              {enabled.some((e) => e.provider === 'website') && (
                <optgroup label="Free: on a website with your own account">
                  {enabled.filter((e) => e.provider === 'website').map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
                </optgroup>
              )}
              {engine && !engine.config.enabled && <option value={engine.id}>{engine.label} (turned off)</option>}
            </select>
          </Field>
        </div>
        <div className="field">
          <span className="label">Shape</span>
          <Segmented label="Aspect ratio" value={s.aspect} onChange={(aspect) => update({ aspect })} options={ASPECTS.map((a) => ({ id: a.id, label: a.label, disabled: engine ? !engine.capabilities.sizes.includes(a.id) : false }))} />
        </div>

        <div style={{ display: 'grid', gap: 10 }}>
          <div className="btn-row">
            <Button
              variant="primary"
              size="large"
              busy={busy}
              disabled={inflight || waitingHere || !online || !p || p.errors.length > 0 || saveState === 'saving' || !!unknownJob}
              cost={website ? undefined : p?.estimateUsd}
              onClick={generate}
            >
              {inflight
                ? 'Being made…'
                : waitingHere
                  ? 'Waiting for the image'
                  : website
                    ? s.candidates.length ? 'Make another version on the website' : 'Make it on the website'
                    : current ? 'Remake this photo' : 'Make this photo'}
            </Button>
            <Button size="large" icon="compare" disabled={!online || saveState === 'saving'} onClick={() => setComparing(true)}>
              Compare engines
            </Button>
          </div>
          {current && !inflight && !waitingHere && <p className="hint">Made from the description above, as it is now. The new image takes the current one's place when it's ready.</p>}
          {p?.errors.map((e) => <ErrorText key={e.code + e.message}>{e.message}</ErrorText>)}
          {engine && !engine.keyConfigured && <ErrorText><span>{engine.label} has no API key yet. <Link to="/settings/keys">Add it in Settings</Link>.</span></ErrorText>}
          {genError && <ErrorText>{genError.message}</ErrorText>}
          {saveError && <ErrorText>{saveError}</ErrorText>}
          {inflight && <p className="hint">You can close this window. Photo Studio keeps working and the result appears here.</p>}
          {waitingJobs.map((j) => (
            <WebsiteHandoff key={j.id} job={j} galleryId={gallery.id} />
          ))}
          {unknownJob && (
            <div className="inline-confirm">
              <span><Status kind="unknown" />{' '}{unknownJob.error_message ?? 'The engine did not answer in time. It may have made and charged for the image.'}</span>
              <div className="btn-row">
                <Button size="small" variant="danger" onClick={() => setResend(unknownJob.id)}>Send again (may be charged twice)</Button>
                <Button size="small" onClick={async () => { await post(`/api/jobs/${unknownJob.id}/dismiss`); inv(['gallery', gallery.id]); }}>Mark as settled</Button>
              </div>
            </div>
          )}
          {failedJob && !inflight && s.status === 'failed' && (
            <div className="inline-confirm">
              <ErrorText>{failedJob.error_message}</ErrorText>
              <div className="btn-row">
                <Button size="small" icon="retry" onClick={async () => {
                  try { await post(`/api/jobs/${failedJob.id}/retry`, { clientKey: clientKey() }); inv(['gallery', gallery.id]); }
                  catch (e) { toast({ message: errMsg(e), kind: 'error' }); }
                }}>Try this photo again</Button>
              </div>
            </div>
          )}
        </div>

        <details className="more-options" open={moreOpen} onToggle={(e) => setMoreOpen((e.target as HTMLDetailsElement).open)}>
          <summary>More options <span className="xs muted">type, framing, look, quality, which of your photos are used</span></summary>
          <div className="more-body">
        <div className="stack-fields">
          <div className="field">
            <span className="label">Type</span>
            <Segmented label="Shot type" value={s.kind} onChange={(kind) => update({ kind, ...(kind === 'no_person' ? { mode: 'new_scene' as const } : {}) })} options={[{ id: 'portrait', label: people.length > 1 ? 'Portrait' : 'Portrait of me' }, { id: 'no_person', label: 'No person' }]} />
          </div>
          {s.kind === 'portrait' && (
            <div className="field">
              <span className="label">Mode</span>
              <Segmented label="Generation mode" value={s.mode} onChange={(mode) => update({ mode })} options={[{ id: 'new_scene', label: 'New scene' }, { id: 'edit_photo', label: 'Edit a real photo' }]} />
            </div>
          )}
        </div>
        {s.kind === 'portrait' && (
          <div className="row-2">
            {people.length > 1 && (
              <Field label="Who" htmlFor="shot-person">
                <select id="shot-person" className="select" value={s.person_id} onChange={(e) => { setReasons(null); update({ person_id: e.target.value }); }}>
                  {people.map((x) => <option key={x.id} value={x.id}>{x.id === SELF_PERSON_ID ? 'Me' : x.name}</option>)}
                </select>
              </Field>
            )}
            <Field label="Framing" htmlFor="shot-framing" hint={s.framing === 'auto' ? `Reads as: ${FRAMINGS.find((f) => f.id === inferFraming(s.prompt, 'auto'))?.label.toLowerCase()}` : undefined}>
              <select id="shot-framing" className="select" value={s.framing} onChange={(e) => update({ framing: e.target.value as Shot['framing'] })}>
                {FRAMINGS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </Field>
          </div>
        )}
        <div className="look" aria-label="This shot's look">
          <div className="btn-row" style={{ justifyContent: 'space-between' }}>
            <span className="small">This shot's look</span>
            <Button size="small" icon="retry" disabled={busy || !online} onClick={() => void shuffleLook()}>Shuffle the look</Button>
          </div>
          {s.look ? (
            (() => {
              const l = openLook(s.kind === 'portrait' ? s.look : { light: s.look.light, camera: s.look.camera, colour: s.look.colour }, { gallery: gallery.prompt, shot: s.prompt });
              const used = [l.light && cap(l.light), l.camera && low(l.camera), l.colour, l.expression, l.clothes && `wearing ${l.clothes}`].filter(Boolean);
              const yours = (['light', 'camera', 'colour', 'expression', 'clothes'] as const).filter((k) => !l[k] && (s.kind === 'portrait' || ['light', 'camera', 'colour'].includes(k)));
              return (
                <>
                  <p className="xs muted">{used.length ? used.join(' · ') : 'Nothing added: your prompt says it all.'}</p>
                  {yours.length > 0 && <p className="xs muted">Left to your prompt: {yours.map((k) => (k === 'camera' ? 'camera angle' : k)).join(', ')}.</p>}
                </>
              );
            })()
          ) : (
            <p className="xs muted">Chosen when it's first made, different from the gallery's other shots.</p>
          )}
          <p className="xs muted">Each shot gets its own light, camera, colour, expression and clothes, so the gallery doesn't look like AI. Anything your prompt already says is left to your prompt.</p>
        </div>

        <Field label="Quality" htmlFor="shot-quality">
            <select id="shot-quality" className="select" value={s.quality} onChange={(e) => update({ quality: e.target.value })}>
              {qualities.map((q) => <option key={q} value={q}>{q}</option>)}
              {!qualities.includes(s.quality) && <option value={s.quality}>{s.quality} (not supported)</option>}
            </select>
          </Field>
        {s.kind === 'portrait' && s.mode === 'new_scene' && personal && (
          <p className="hint">
            {engine?.label} uses the virtual model built from {personName === 'me' ? 'your' : `${personName}'s`} photos on this PC. No photos are sent anywhere, and it's free.{' '}
            <Link to={`/people/${s.person_id}`}>Likeness</Link>
          </p>
        )}
        {s.kind === 'portrait' && s.mode === 'new_scene' && !personal && (
          <>
            <div className="btn-row">
              <Button size="small" icon="image" busy={busy} disabled={!active.length} onClick={choosePhotos}>{s.primary_photo_id ? 'Pick again' : 'Pick photos now'}</Button>
              <span className="xs muted">Picks the best match for the framing and covers different angles.</span>
            </div>
            {reasons && reasons.length > 0 && (
              <ul className="xs muted" style={{ margin: 0, paddingLeft: 18 }}>{reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            )}
            <ReferencePickers s={s} active={active} update={update} engine={engine} who={personName} />
          </>
        )}
        {s.kind === 'portrait' && s.mode === 'edit_photo' && (
          <EditSource s={s} approved={approved} update={update} engine={engine} />
        )}
        {s.kind === 'no_person' && <p className="hint">No person: no likeness photos are sent with this shot.</p>}

        <WillBeSent plan={p} loading={plan.isFetching && !p} kind={s.kind} mode={s.mode} personal={personal} />

        {engine && engine.config.draft_model_id && (
          <label className="toggle">
            <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
            <span className="track" />
            <span>Draft model <span className="muted">({engine.config.draft_model_id})</span></span>
          </label>
        )}

          </div>
        </details>

        <Versions shot={s} engines={engines.data ?? []} onOpen={(id) => nav(`/galleries/${s.gallery_id}/photos/${id}`)} />

        <hr className="divider" />
        <div className="btn-row">
          <Button variant="quiet" className="danger" onClick={() => setConfirmRemove(true)}>Remove shot</Button>
        </div>
      </div>

      {comparing && <CompareDialog shot={s} engines={enabled} onClose={() => setComparing(false)} onStarted={() => inv(['gallery', gallery.id], ['bootstrap'])} />}
      {confirmRemove && (
        <Confirm title={`Remove “${s.name}”?`} confirmLabel="Remove shot" danger onClose={() => setConfirmRemove(false)} onConfirm={async () => {
          await del(`/api/shots/${s.id}`);
          await inv(['gallery', gallery.id]);
          onClose();
        }}>
          <p className="muted">The shot and its images disappear from this gallery.</p>
        </Confirm>
      )}
      {resend && (
        <Confirm title="Send this request again?" confirmLabel="Send again (may be charged twice)" danger cost={Number(s.jobs.find((j) => j.id === resend)?.estimated_cost_usd ?? 0)} onClose={() => setResend(null)} onConfirm={async () => {
          await post(`/api/jobs/${resend}/resend`, { confirm: 'SEND_AGAIN', clientKey: clientKey() });
          await inv(['gallery', gallery.id], ['bootstrap']);
        }}>
          <p className="muted">The first request timed out, so we can't tell whether the engine made (and charged for) the image. Sending again may charge you twice. Check the provider's usage page first if you want to be sure.</p>
        </Confirm>
      )}
    </aside>
  );
}

function PhotoPick({ photos, selected, onToggle, order, disabledIds = [] }: { photos: Photo[]; selected: string[]; onToggle: (id: string) => void; order?: (id: string) => number; disabledIds?: string[] }) {
  return (
    <div className="picker">
      {photos.map((p) => {
        const on = selected.includes(p.id);
        return (
          <button key={p.id} aria-pressed={on} disabled={disabledIds.includes(p.id)} data-order={order ? order(p.id) : ''} onClick={() => onToggle(p.id)} aria-label={`${p.original_filename}${p.tags.length ? `, ${p.tags.join(', ')}` : ''}`} title={p.original_filename}>
            <img src={p.thumb_url} alt="" loading="lazy" />
          </button>
        );
      })}
    </div>
  );
}

function ReferencePickers({ s, active, update, engine, who }: { s: Shot; active: Photo[]; update: (p: Partial<Shot>) => void; engine?: EngineInfo; who: string }) {
  // Photo Studio picks the reference photos itself; choosing them by hand is optional.
  const [manual, setManual] = useState(false);
  const [choosingPrimary, setChoosingPrimary] = useState(!s.primary_photo_id);
  const primary = active.find((p) => p.id === s.primary_photo_id);
  const total = (s.primary_photo_id ? 1 : 0) + s.supporting_photo_ids.length;
  if (!active.length)
    return (
      <div className="inline-confirm">
        <span>No photos {who === 'me' ? 'of you' : `of ${who}`} to use yet. Add some in Reference photos.</span>
        <Link to="/">Go to Reference photos</Link>
      </div>
    );
  if (!manual) {
    const chosen = [s.primary_photo_id, ...s.supporting_photo_ids].map((id) => active.find((p) => p.id === id)).filter((p): p is Photo => !!p);
    return (
      <div className="field">
        <div className="section-label">
          <span>Photos {who === 'me' ? 'of you' : `of ${who}`}</span>
          <button className="link-btn small" onClick={() => setManual(true)}>Choose them myself</button>
        </div>
        {chosen.length ? (
          <>
            <div className="auto-refs">
              {chosen.map((p) => <img key={p.id} src={p.thumb_url} alt={p.original_filename} title={p.original_filename} loading="lazy" />)}
            </div>
            <p className="hint">Picked automatically from your photos to suit this shot. Nothing to do here.</p>
          </>
        ) : (
          <p className="hint">Picked automatically from your {active.length} photo{active.length === 1 ? '' : 's'} when this shot is made. Nothing to do here.</p>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="field">
        <div className="section-label">
          <span>Main photo</span>
          {primary && <button className="link-btn small" onClick={() => setChoosingPrimary(!choosingPrimary)}>{choosingPrimary ? 'Done' : 'Change'}</button>}
        </div>
        {primary && !choosingPrimary ? (
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <div style={{ width: 72, flex: 'none' }}><ImgBox src={primary.thumb_url} alt={primary.original_filename} ratio={4 / 5} /></div>
            <div className="small" style={{ minWidth: 0 }}>
              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{primary.original_filename}</div>
              <div className="muted">{primary.tags.length ? primary.tags.join(', ') : 'No tags'}</div>
            </div>
          </div>
        ) : (
          <>
            <PhotoPick photos={active} selected={s.primary_photo_id ? [s.primary_photo_id] : []} onToggle={(id) => { update({ primary_photo_id: id, supporting_photo_ids: s.supporting_photo_ids.filter((x) => x !== id) }); setChoosingPrimary(false); }} order={() => 1} />
            <p className="hint">The clearest, most recent front or three-quarter photo usually works best. Tags help suggest one.</p>
          </>
        )}
      </div>
      <div className="field">
        <div className="section-label">
          <span>Supporting photos</span>
          <span className="xs num">{total} of up to {engine ? Math.min(engine.capabilities.maxPersonReferences, MAX_ACTIVE_PHOTOS) : MAX_ACTIVE_PHOTOS} for {engine?.label ?? 'this engine'}</span>
        </div>
        <PhotoPick
          photos={active.filter((p) => p.id !== s.primary_photo_id)}
          selected={s.supporting_photo_ids}
          order={(id) => s.supporting_photo_ids.indexOf(id) + 2}
          onToggle={(id) => update({ supporting_photo_ids: s.supporting_photo_ids.includes(id) ? s.supporting_photo_ids.filter((x) => x !== id) : [...s.supporting_photo_ids, id] })}
        />
        <p className="hint">2–4 supporting photos usually work best. The main photo is sent once, as image 1.</p>
      </div>
    </>
  );
}

function EditSource({ s, approved, update, engine }: { s: Shot; approved: Photo[]; update: (p: Partial<Shot>) => void; engine?: EngineInfo }) {
  const src = approved.find((p) => p.id === s.edit_source_photo_id);
  return (
    <>
      <div className="field">
        <span className="label">Real photo to edit</span>
        <PhotoPick photos={approved} selected={s.edit_source_photo_id ? [s.edit_source_photo_id] : []} onToggle={(id) => update({ edit_source_photo_id: id, protect_regions: [] })} order={() => 1} />
      </div>
      {src && (
        <div className="field">
          <div className="section-label">
            <span>Preserve selected area</span>
            {s.protect_regions.length > 0 && <button className="link-btn small" onClick={() => update({ protect_regions: [] })}>Clear</button>}
          </div>
          <RegionEditor photo={src} regions={s.protect_regions} onChange={(protect_regions) => update({ protect_regions })} />
          <p className="hint">
            Drag over your face to protect it. After the engine answers, the original pixels are copied back into this area on the server and checked byte for byte.
            {engine?.capabilities.supportsMask ? ` ${engine.label} also gets a mask, but engine masks are guidance, not guaranteed.` : ''}
          </p>
        </div>
      )}
    </>
  );
}

function RegionEditor({ photo, regions, onChange }: { photo: Photo; regions: Shot['protect_regions']; onChange: (r: Shot['protect_regions']) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [draw, setDraw] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const toPx = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * photo.width, y: ((e.clientY - r.top) / r.height) * photo.height };
  };
  const rect = (d: NonNullable<typeof draw>) => ({ x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), w: Math.abs(d.x1 - d.x0), h: Math.abs(d.y1 - d.y0) });
  const all = draw ? [...regions, rect(draw)] : regions;
  return (
    <div
      ref={ref}
      style={{ position: 'relative', aspectRatio: `${photo.width}/${photo.height}`, background: 'var(--deep)', cursor: 'crosshair', touchAction: 'none' }}
      onPointerDown={(e) => { capture(e.target, e.pointerId); const p = toPx(e); setDraw({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }); }}
      onPointerMove={(e) => draw && setDraw({ ...draw, x1: toPx(e).x, y1: toPx(e).y })}
      onPointerUp={() => { if (draw) { const r = rect(draw); if (r.w > 8 && r.h > 8) onChange([...regions, r].map((x) => ({ x: Math.round(x.x), y: Math.round(x.y), w: Math.round(x.w), h: Math.round(x.h) }))); setDraw(null); } }}
      role="application"
      aria-label="Draw protected areas on the photo"
    >
      <img src={photo.preview_url} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'fill', pointerEvents: 'none' }} />
      {all.map((r, i) => (
        <div key={i} style={{ position: 'absolute', left: `${(r.x / photo.width) * 100}%`, top: `${(r.y / photo.height) * 100}%`, width: `${(r.w / photo.width) * 100}%`, height: `${(r.h / photo.height) * 100}%`, outline: '2px solid var(--accent)', background: 'color-mix(in srgb, var(--accent) 18%, transparent)' }} />
      ))}
    </div>
  );
}

function WillBeSent({ plan, loading, kind, mode, personal }: { plan?: Plan; loading: boolean; kind: string; mode: string; personal?: boolean }) {
  if (loading || !plan) return <div className="sent" aria-busy="true"><span className="small muted">Checking what will be sent…</span></div>;
  return (
    <section className="sent" aria-label="Will be sent">
      <div className="section-label">
        <span style={{ color: 'var(--text)' }}>{personal ? `Made on this PC by ${plan.engineLabel}` : `Will be sent to ${plan.engineLabel}`}</span>
        <span className="num">≈ {money(plan.estimateUsd)}</span>
      </div>
      {kind === 'portrait' && plan.references.length > 0 && (
        <div className="sent-list">
          {plan.references.map((r, i) => (
            <div key={r.id} className={`sent-item ${i === 0 ? 'primary' : ''}`}>
              <div className="img">{r.thumb_url && <img src={r.thumb_url} alt="" />}</div>
              <div className="cap"><strong>Image {i + 1}</strong> — {r.role === 'edit-source' ? 'photo to edit' : r.role}</div>
            </div>
          ))}
        </div>
      )}
      {kind === 'no_person' && <span className="small muted">Prompts only. No photos of you are sent.</span>}
      {personal && kind === 'portrait' && <span className="small muted">No photos are sent: it uses the virtual model built on this PC. Nothing leaves this PC.</span>}
      {!personal && kind === 'portrait' && mode === 'new_scene' && plan.references.length === 0 && !plan.errors.length && <span className="small muted">No photos selected.</span>}
      <details>
        <summary className="small muted" style={{ cursor: 'pointer' }}>Show the exact prompt</summary>
        <div className="prompt-block" style={{ marginTop: 8 }}>{plan.finalPrompt}</div>
      </details>
      <span className="xs muted">{plan.modelId} · {plan.estimateBasis}</span>
    </section>
  );
}

function Versions({ shot, engines, onOpen }: { shot: Shot; engines: EngineInfo[]; onOpen: (id: string) => void }) {
  const live = shot.candidates.filter((c) => c.status !== 'rejected');
  if (!live.length) return null;
  const label = (id: string) => engines.find((e) => e.id === id)?.label ?? id;
  return (
    <div className="field">
      <span className="label">Versions</span>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 10 }}>
        {live.map((c) => (
          <button key={c.id} onClick={() => onOpen(c.id)} style={{ padding: 0, border: 0, background: 'none', textAlign: 'left', cursor: 'pointer', display: 'grid', gap: 4 }} aria-label={`Version ${c.version}, ${label(c.engine_id)}`}>
            <ImgBox src={c.url} alt="" ratio={c.width / c.height || ratioOf(shot.aspect)} />
            <span className="xs num">v{c.version} · {label(c.engine_id)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function CompareDialog({ shot, engines, onClose, onStarted }: { shot: Shot; engines: EngineInfo[]; onClose: () => void; onStarted: () => void }) {
  const [chosen, setChosen] = useState<string[]>(() => engines.filter((e) => e.id === shot.engine_id || ['openai', 'gemini-pro', 'bfl'].includes(e.id)).map((e) => e.id).slice(0, 3));
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nav = useNavigate();
  const toast = useToast();
  useEffect(() => {
    if (chosen.length === 0) return setPlans([]);
    let live = true;
    post<{ plans: Plan[] }>(`/api/shots/${shot.id}/plan`, { engineIds: chosen }).then((r) => live && setPlans(r.plans)).catch((e) => setError(errMsg(e)));
    return () => { live = false; };
  }, [chosen, shot.id]);
  const total = useMemo(() => (plans ?? []).reduce((a, p) => a + p.estimateUsd, 0), [plans]);
  const blocked = (plans ?? []).filter((p) => p.errors.length);
  return (
    <Dialog
      title={`Compare engines · ${shot.name}`}
      onClose={onClose}
      footer={
        <>
          <span className="small muted num">{chosen.length} engines · total ≈ {money(total)}</span>
          <div className="btn-row">
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" busy={busy} cost={total} disabled={chosen.length < 2 || chosen.length > 5 || !plans || blocked.length > 0} onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await post(`/api/shots/${shot.id}/generate`, { engineIds: chosen, comparison: true, clientKey: clientKey() });
                onStarted();
                onClose();
                toast({ message: `Comparing ${chosen.length} engines. Results appear on the shot as they finish.` });
                nav(`/galleries/${shot.gallery_id}/shots/${shot.id}`);
              } catch (e) {
                setError(errMsg(e));
                setBusy(false);
              }
            }}>Send to {chosen.length} engines</Button>
          </div>
        </>
      }
    >
      <p className="muted">Every engine gets the same reference photos and prompts. Choose 2 to 5.</p>
      <div style={{ display: 'grid', gap: 2 }}>
        {engines.map((e) => {
          const on = chosen.includes(e.id);
          const plan = plans?.find((p) => p.engineId === e.id);
          return (
            <div key={e.id} style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto', gap: 12, alignItems: 'start', padding: '10px 0', borderBottom: '1px solid var(--hairline)' }}>
              <input type="checkbox" id={`cmp-${e.id}`} checked={on} disabled={!on && chosen.length >= 5} onChange={() => setChosen(on ? chosen.filter((x) => x !== e.id) : [...chosen, e.id])} style={{ marginTop: 3, accentColor: 'var(--accent)' }} />
              <label htmlFor={`cmp-${e.id}`} style={{ display: 'grid', gap: 2, cursor: 'pointer' }}>
                <span>{e.label} <span className="xs muted">{e.config.model_id}</span></span>
                {!e.keyConfigured && <span className="error-text">No API key saved.</span>}
                {on && plan?.errors.map((x) => <span key={x.message} className="error-text">{x.message}</span>)}
                <span className="xs muted">Up to {e.capabilities.maxPersonReferences} photos of a person</span>
              </label>
              <span className="small num">{on && plan ? money(plan.estimateUsd) : ''}</span>
            </div>
          );
        })}
      </div>
      {blocked.length > 0 && <ErrorText>{blocked.length === 1 ? 'One engine' : `${blocked.length} engines`} can't take this selection. Nothing is trimmed automatically: remove photos or untick those engines.</ErrorText>}
      {error && <ErrorText>{error}</ErrorText>}
    </Dialog>
  );
}
