import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { reasonLabel } from '../../../shared/feedback';
import { Button, Confirm, CopyButton, ErrorText, IconButton, Segmented, Status, Toggle, errMsg, useToast } from '../components/ui';
import { genderOf } from '../../../shared/people';
import { ago, del, get, patch, post } from '../lib/api';
import { useInvalidate, useLocalAi, usePeople, type LocalAiStatus, type Person, type PersonalModel } from '../lib/queries';

/** People: learning each person's personal model on this PC, and the lessons from feedback on their photos. */
/** Pick whose virtual model or lessons to show: tabs, only when there's more than one person. */
function usePersonTabs() {
  const people = usePeople();
  const [search, setSearch] = useSearchParams();
  const inv = useInvalidate();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const list = people.data ?? [];
  const person = list.find((p) => p.id === search.get('person')) ?? list.find((p) => p.is_self) ?? list[0];
  const tabs = (
    <div className="people-tabs" role="tablist" aria-label="People">
      {list.length > 1 &&
        list.map((p) => (
          <button key={p.id} role="tab" aria-selected={p.id === person?.id} className={`btn small ${p.id === person?.id ? 'primary' : ''}`} onClick={() => setSearch(p.is_self ? {} : { person: p.id })}>
            {p.is_self ? 'Me' : p.name}
          </button>
        ))}
      {adding ? (
        <form
          className="btn-row"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const r = await post<{ person: Person }>('/api/people', { name });
              await inv(['people'], ['bootstrap']);
              setAdding(false);
              setName('');
              setSearch({ person: r.person.id });
            } catch (x) {
              toast({ message: errMsg(x), kind: 'error' });
            }
          }}
        >
          <input className="input" autoFocus aria-label="Name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} style={{ width: 180 }} />
          <Button size="small" variant="primary" type="submit" disabled={!name.trim()}>Add</Button>
          <Button size="small" variant="quiet" onClick={() => setAdding(false)}>Cancel</Button>
        </form>
      ) : (
        <Button size="small" variant="quiet" icon="plus" onClick={() => setAdding(true)}>Someone else</Button>
      )}
    </div>
  );
  return { person, tabs };
}

/** Settings → Virtual model: build one from your photos (once the free AI is set up). */
export function VirtualModelSection() {
  const { person, tabs } = usePersonTabs();
  return (
    <>
      {tabs}
      {person && <LearnCard key={person.id} person={person} />}
    </>
  );
}

/** Settings → Feedback lessons. */
export function LessonsSettings() {
  const { person, tabs } = usePersonTabs();
  return (
    <>
      {tabs}
      {person && <LessonsCard key={person.id} person={person} />}
    </>
  );
}

// ---------------------------------------------------------------------------------- lessons

interface Lesson {
  id: string;
  candidate_id: string | null;
  reasons: string[];
  note: string;
  active: boolean;
  created_at: string;
  image_url: string | null;
  image_deleted_at: string | null;
  shot_name: string | null;
  gallery_name: string | null;
}

/** Feedback given on this person's images ("What's wrong?"): each one switched on goes into every later prompt. */
function LessonsCard({ person }: { person: Person }) {
  const inv = useInvalidate();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const lessons = useQuery({ queryKey: ['lessons', person.id], queryFn: async () => (await get<{ lessons: Lesson[] }>(`/api/people/${person.id}/lessons`)).lessons });
  const list = lessons.data ?? [];
  const on = list.filter((l) => l.active).length;
  const who = person.is_self ? 'your' : `${person.name}'s`;
  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    try {
      await fn();
      await inv(['lessons', person.id]);
    } catch (x) {
      toast({ message: errMsg(x), kind: 'error' });
    }
    setBusy(null);
  };

  return (
    <section id="lessons" ref={(el) => { if (el && window.location.hash === '#lessons') el.scrollIntoView({ block: 'start' }); }} className="card lessons" aria-labelledby="lessons-title">
      <div className="card-head">
        <h3 id="lessons-title">Lessons from {who} feedback</h3>
        {list.length > 0 && <Status kind={on ? 'approved' : 'missing'}>{on ? `${on} in use` : 'None in use'}</Status>}
      </div>
      {lessons.isLoading ? (
        <p className="muted">Loading…</p>
      ) : !list.length ? (
        <p className="muted">
          Nothing yet. When a photo isn't right, open it and press <strong>What's wrong?</strong> Photo Studio then avoids that mistake in every later photo of{' '}
          {person.is_self ? 'you' : person.name}.
        </p>
      ) : (
        <>
          <p className="small muted">
            Each lesson switched on goes into every prompt for {who} photos, so the same mistake isn't made again. Switch one off if it's making things worse.
          </p>
          <ul className="lesson-list">
            {list.map((l) => (
              <li key={l.id} className={l.active ? '' : 'off'}>
                {l.image_url && !l.image_deleted_at && l.candidate_id ? (
                  <Link to={`/review/${l.candidate_id}`} className="lesson-thumb" aria-label={`Open ${l.shot_name ?? 'the photo'}`}>
                    <img src={l.image_url} alt="" loading="lazy" />
                  </Link>
                ) : (
                  <span className="lesson-thumb" aria-hidden="true" />
                )}
                <div className="lesson-text">
                  <div>
                    {l.reasons.map(reasonLabel).join(', ')}
                    {l.note && <>{l.reasons.length ? ': ' : ''}<q>{l.note}</q></>}
                  </div>
                  <div className="small muted">
                    {l.shot_name ? `${l.shot_name}${l.gallery_name ? ` · ${l.gallery_name}` : ''} · ` : ''}
                    {ago(l.created_at)}
                  </div>
                </div>
                <Toggle checked={l.active} disabled={busy === l.id} label={<span className="sr-only">Use this lesson</span>} onChange={(v) => act(l.id, () => patch(`/api/feedback/${l.id}`, { active: v }))} />
                <IconButton icon="trash" label="Delete this lesson" disabled={busy === l.id} onClick={() => act(l.id, () => del(`/api/feedback/${l.id}`))} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

interface Plan {
  photos: number;
  body: number;
  closeUps: number;
  minimum: number;
  recommended: number;
  canStart: boolean;
  steps: number;
  tips: string[];
  /** Automatic tags from the vision model on this PC: on (set up), photos still to tag, why it failed. */
  tagging: { auto: boolean; waiting: number; failed: string | null };
}

/** Man or woman (decision 105): photos are drawn as one. Read from the photos unless you choose. */
function GenderChoice({ person }: { person: Person }) {
  const inv = useInvalidate();
  const toast = useToast();
  const chosen = genderOf(person.profile?.gender);
  const value: 'auto' | 'man' | 'woman' = chosen ?? 'auto';
  const read = person.detected_gender;
  const set = async (v: 'auto' | 'man' | 'woman') => {
    const profile = { ...(person.profile ?? {}) };
    if (v === 'auto') delete profile.gender;
    else profile.gender = v;
    try {
      await patch(`/api/people/${person.id}`, { profile });
      await inv(['people']);
    } catch (x) {
      toast({ message: errMsg(x), kind: 'error' });
    }
  };
  const fromPhotos = person.gender_check === 'running' ? 'reading…' : read ? (read === 'man' ? 'a man' : 'a woman') : person.gender_check === 'done' ? 'not clear' : 'not read yet';
  return (
    <div className="gender-choice">
      <span className="small">{person.is_self ? 'You are' : `${person.name} is`}</span>
      <Segmented
        label={person.is_self ? 'You are' : `${person.name} is`}
        value={value}
        onChange={set}
        options={[
          { id: 'auto', label: `From the photos: ${fromPhotos}` },
          { id: 'man', label: 'A man' },
          { id: 'woman', label: 'A woman' },
        ]}
      />
      <span className="xs muted">Every photo is drawn this way: build, clothes and how they stand and move.</span>
    </div>
  );
}

function LearnCard({ person }: { person: Person }) {
  const local = useLocalAi();
  const inv = useInvalidate();
  const reports = useQuery({ queryKey: ['error-reports'], queryFn: () => get<{ token: unknown; paused: boolean }>('/api/error-reports'), staleTime: 60_000 });
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = person.models.find((m) => m.status === 'queued' || m.status === 'training');
  const otherRunning = local.data?.training && local.data.training.person_id !== person.id ? local.data.training : null;
  const tagging = !!plan?.tagging.waiting && !plan.tagging.failed;
  useEffect(() => {
    let live = true;
    const load = () => get<Plan>(`/api/people/${person.id}/learn`).then((r) => live && setPlan(r)).catch(() => {});
    load();
    // While photos are being tagged, the counts fill in by themselves.
    const t = tagging ? window.setInterval(load, 3000) : undefined;
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [person.id, person.approved_count, person.body_count, tagging]);

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await inv(['people'], ['local-ai'], ['overview']);
    } catch (x) {
      setError(errMsg(x));
    }
    setBusy(null);
  };
  const setUp = local.data?.status === 'ready';
  const files = local.data?.learnFiles;
  const downloaded = !!files?.ready;
  const byNewest = useMemo(() => [...person.models].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at)), [person.models]);
  const inUse = byNewest.find((m) => m.in_use && m.status === 'ready');
  const builtAt = inUse ? Date.parse(inUse.created_at) : 0;
  // Only the latest attempt that didn't finish matters, and only if it's newer than the model in use.
  const unfinished = !running ? byNewest.find((m) => (m.status === 'failed' || m.status === 'interrupted') && Date.parse(m.created_at) > builtAt) : undefined;
  const earlier = byNewest.filter((m) => m.status === 'ready' && !m.in_use);
  const you = person.is_self ? 'you' : person.name;
  const reported = !!reports.data?.token && !reports.data.paused;
  const blocked = !setUp || !downloaded || !!otherRunning;
  const startOver = () => act('learn', () => post(`/api/people/${person.id}/learn`));

  const state = running ? 'building' : unfinished ? 'unfinished' : inUse ? 'ready' : 'none';
  return (
    <section className="card" aria-labelledby="learn-title">
      <div className="card-head">
        <h3 id="learn-title">Virtual model</h3>
        {{
          building: <Status kind="generating">Building</Status>,
          unfinished: <Status kind="waiting">Didn't finish</Status>,
          ready: <Status kind="approved">Ready</Status>,
          none: <Status kind="missing">Not built yet</Status>,
        }[state]}
      </div>
      <p className="small muted">
        Photo Studio builds a virtual model of {you} from {person.is_self ? 'your' : 'their'} photos, on this PC and free. Images made with it look like {you}: face,
        build and proportions. No photos are sent anywhere.
      </p>

      <GenderChoice person={person} />

      {/* What's needed first, in order: the free AI, then its download. */}
      {!running && !setUp && (
        <div className="learn-next">
          <span className="small">First, set up the free AI on this PC (once).</span>
          <Link className="btn primary small" to="/settings/local">Set it up</Link>
        </div>
      )}
      {!running && setUp && files && !downloaded && <LearningDownload files={files} />}

      {state === 'building' && running && <Progress model={running} onStop={() => act('stop', () => post(`/api/models/${running.id}/cancel`))} busy={busy === 'stop'} />}

      {state === 'unfinished' && unfinished && (
        <div className="learn-next">
          <span className="small">
            <strong>The last build stopped</strong>
            {unfinished.progress_step > 0 && unfinished.steps ? <> at <span className="num">{Math.round((unfinished.progress_step / unfinished.steps) * 100)}%</span></> : ' before it got going'}
            {' '}({ago(unfinished.updated_at)}).{' '}
            {reported ? 'The problem has been sent for analysis.' : <>Turn on <Link to="/settings/reports">error reports</Link> to have problems like this analysed automatically.</>}
          </span>
          <div className="btn-row">
            <Button variant="primary" busy={busy === 'resume'} disabled={blocked} onClick={() => act('resume', () => post(`/api/models/${unfinished.id}/resume`))}>
              Resume
            </Button>
            <Button busy={busy === 'learn'} disabled={blocked || !plan?.canStart} onClick={startOver}>Start over</Button>
          </div>
          <span className="xs muted">Resume carries on from its last save. Start over builds it again from {person.is_self ? 'your' : 'their'} current photos.</span>
        </div>
      )}

      {state === 'ready' && inUse && (
        <div className="learn-next">
          <span className="small">
            Built from <span className="num">{inUse.photo_ids.length}</span> photos, {ago(inUse.finished_at ?? inUse.created_at)}. Choose <strong>{person.is_self ? 'Your' : 'The'} virtual model on this PC</strong> as the engine on any shot to use it.
          </span>
          <div className="btn-row">
            <Button size="small" variant="quiet" busy={busy === 'learn'} disabled={blocked || !plan?.canStart} onClick={startOver}>Rebuild with {person.is_self ? 'my' : 'their'} current photos</Button>
          </div>
        </div>
      )}

      {(state === 'none' || (plan && !plan.canStart && state !== 'building')) && plan && (
        <>
          <ul className="checklist">
            <li><span aria-hidden="true">{plan.photos >= plan.recommended ? '✓' : plan.photos >= plan.minimum ? '•' : '✕'}</span><span><strong className="num">{plan.photos}</strong> photos (at least {plan.minimum}; {plan.recommended}–30 is best)</span></li>
            <li><span aria-hidden="true">{plan.closeUps >= 4 ? '✓' : '•'}</span><span><strong className="num">{plan.closeUps}</strong> head-and-shoulders</span></li>
            <li><span aria-hidden="true">{plan.body >= 4 ? '✓' : '•'}</span><span><strong className="num">{plan.body}</strong> waist-up or full-body (for {person.is_self ? 'your' : 'their'} build)</span></li>
          </ul>
          {tagging && (
            <p className="small" aria-live="polite">
              <span className="spinner-dot" aria-hidden="true" /> Sorting {plan.tagging.waiting === 1 ? 'a photo' : <><span className="num">{plan.tagging.waiting}</span> photos</>} into head-and-shoulders, waist-up and full-body automatically…
            </p>
          )}
          {plan.tips.map((t) => <p key={t} className="xs muted">{t}</p>)}
        </>
      )}

      {state === 'none' && (
        <div className="btn-row">
          <Button variant="primary" busy={busy === 'learn'} disabled={blocked || !plan?.canStart} onClick={startOver}>Build my virtual model (free, a few hours)</Button>
          <Link to={`/library?person=${person.id}`} className="small">Add photos</Link>
        </div>
      )}
      {otherRunning && !running && <p className="xs muted">Building {otherRunning.person_name}'s virtual model first: one at a time.</p>}
      {error && <ErrorText>{error}</ErrorText>}

      {earlier.length > 0 && (
        <details className="learn-earlier">
          <summary className="small">Earlier versions ({earlier.length})</summary>
          <div style={{ display: 'grid', gap: 10, marginTop: 8 }}>
            {earlier.map((m) => <EarlierVersion key={m.id} m={m} busy={busy} act={act} />)}
          </div>
        </details>
      )}
    </section>
  );
}

function Progress({ model, onStop, busy }: { model: PersonalModel; onStop: () => void; busy: boolean }) {
  const [details, setDetails] = useState(false);
  const pct = model.steps ? Math.min(100, Math.round((model.progress_step / model.steps) * 100)) : 0;
  // The time left is the trainer's own, from its current speed ("… · about 27 min left"). An average since
  // it first started would count the time it was stopped, so it's never worked out here.
  const stepLine = model.detail?.startsWith('Step ') ? model.detail : null;
  const left = stepLine?.match(/ · ((?:about .+|less than a minute) left)$/)?.[1] ?? null;
  const quietFor = model.status === 'training' ? Date.now() - Date.parse(model.updated_at) : 0;
  const lastError = model.status === 'queued' && model.error_message ? model.error_message.split('\n')[0] : null;
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div className="btn-row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span className="small"><strong>{model.status === 'queued' ? (model.waiting ?? 'Starting…') : (model.stage ?? 'Learning')}</strong></span>
        <span className="small num muted">{model.progress_step > 0 ? `Step ${model.progress_step} of ${model.steps} · ${pct}%` : ''}{left ? ` · ${left}` : ''}</span>
      </div>
      <div className={`meter ${model.progress_step > 0 ? '' : 'indeterminate'}`} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Learning progress">
        <i style={model.progress_step > 0 ? { width: `${pct}%` } : undefined} />
      </div>
      {model.detail && !stepLine && <span className="small num" aria-live="polite">{model.detail}</span>}
      {lastError && <span className="xs muted">Last time: {lastError}</span>}
      {quietFor > 3 * 60_000 && (
        <span className="xs muted">No news from it for {fmtDuration(quietFor)}. Loading a model can be quiet for a while; it's still running.</span>
      )}
      <p className="xs muted">It keeps going by itself, even in the tray. If Photo Studio closes or something goes wrong, it carries on from its last save on its own. Only Stop learning stops it.</p>
      <div className="btn-row">
        <Button size="small" busy={busy} onClick={onStop}>Stop learning</Button>
        {model.log_tail && (
          <button className="link-btn small" aria-expanded={details} onClick={() => setDetails(!details)}>
            {details ? 'Hide details' : 'Show details'}
          </button>
        )}
      </div>
      {details && model.log_tail && (
        <>
          <pre className="log-tail">{model.log_tail.split('\n').slice(-15).join('\n')}</pre>
          <div className="btn-row">
            <CopyButton label="Copy the details" text={() => debugText('Building a virtual model', [model.stage, model.detail, model.error_message && `Last time: ${model.error_message}`], model.log_tail)} />
          </div>
        </>
      )}
    </div>
  );
}

/** Everything useful for getting help with a problem, as plain text to paste. */
export function debugText(what: string, lines: (string | null | undefined | false)[], log?: string | null) {
  return [`Photo Studio — ${what}`, `Copied ${new Date().toLocaleString()}`, '', ...lines.filter(Boolean), ...(log ? ['', 'Output:', log] : [])].join('\n');
}

/** Step 1 of learning: the download it needs, on its own (start it while the internet is good). */
function LearningDownload({ files }: { files: LocalAiStatus['learnFiles'] }) {
  const inv = useInvalidate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const call = async (url: string) => {
    setBusy(true);
    setError(null);
    try {
      await post(url);
      await inv(['local-ai'], ['people']);
    } catch (x) {
      setError(errMsg(x));
    }
    setBusy(false);
  };
  const gb = (b: number) => `${(b / 1e9).toFixed(1)} GB`;
  const pct = files.total ? Math.min(100, Math.floor((files.done / files.total) * 100)) : 0;
  const active = files.status === 'queued' || files.status === 'downloading';
  if (files.ready)
    return (
      <div className="learn-step">
        <div className="learn-step-head">
          <span className="step-dot on" aria-hidden="true">✓</span>
          <strong className="small">Download</strong>
          <span className="xs muted">Done ({gb(files.total)}). Learning runs without the internet.</span>
        </div>
      </div>
    );
  return (
    <div className="learn-step">
      <div className="learn-step-head">
        <span className="step-dot on" aria-hidden="true">1</span>
        <strong className="small">Download</strong>
        <span className="xs muted">{gb(files.total)}, once. Start it while the internet is good.</span>
      </div>
      {(active || files.done > 0) && (
        <>
          <div className="btn-row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
            <span className="small">{active ? (files.detail ?? 'Starting the download') : files.status === 'paused' ? 'Paused' : 'Stopped'}</span>
            <span className="small num muted">{gb(files.done)} of {gb(files.total)} · {pct}%</span>
          </div>
          <div className="meter" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Download progress">
            <i style={{ width: `${pct}%` }} />
          </div>
        </>
      )}
      {files.status === 'failed' && files.error && (
        <div className="callout-error">
          <span className="small">{files.error}</span>
          <CopyButton label="Copy the error" text={() => debugText('Download for learning', [files.error, `${gb(files.done)} of ${gb(files.total)} downloaded`])} />
        </div>
      )}
      <div className="btn-row">
        {active ? (
          <Button size="small" busy={busy} onClick={() => call('/api/local-ai/learning-files/pause')}>Pause</Button>
        ) : (
          <Button variant="primary" icon="download" busy={busy} onClick={() => call('/api/local-ai/learning-files')}>
            {files.done > 0 ? 'Carry on downloading' : `Download (${gb(files.total)})`}
          </Button>
        )}
      </div>
      {active && <span className="xs muted">It carries on by itself if the internet drops or Photo Studio closes, and picks up from where it got to.</span>}
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

function EarlierVersion({ m, busy, act }: { m: PersonalModel; busy: string | null; act: (k: string, fn: () => Promise<unknown>) => Promise<void> }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="btn-row" style={{ justifyContent: 'space-between' }}>
      <span className="small">Built from <span className="num">{m.photo_ids.length}</span> photos · {ago(m.finished_at ?? m.created_at)}</span>
      <span className="btn-row">
        <Button size="small" busy={busy === `use-${m.id}`} onClick={() => act(`use-${m.id}`, () => post(`/api/models/${m.id}/use`))}>Use this one</Button>
        <Button size="small" variant="quiet" onClick={() => setConfirm(true)}>Delete</Button>
      </span>
      {confirm && (
        <Confirm title="Delete this earlier version?" confirmLabel="Delete" danger onClose={() => setConfirm(false)} onConfirm={() => act(`del-${m.id}`, () => del(`/api/models/${m.id}`))}>
          Only this version goes. Your photos, the virtual model in use and images already made are all kept.
        </Confirm>
      )}
    </div>
  );
}

function fmtDuration(ms: number) {
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${Math.max(1, min)} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}
