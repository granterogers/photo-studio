import { useQuery } from '@tanstack/react-query';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { reasonLabel } from '../../../shared/feedback';
import { BUILD_SUGGESTIONS, PROFILE_FIELDS, cleanProfile, profileSentence, type PersonProfile } from '../../../shared/people';
import { Button, Confirm, CopyButton, ErrorText, Field, IconButton, Status, Toggle, errMsg, useToast } from '../components/ui';
import { ago, del, get, patch, post } from '../lib/api';
import { useInvalidate, useLocalAi, usePeople, type LocalAiStatus, type Person, type PersonalModel } from '../lib/queries';

/** People: each person's face-and-body profile, and learning their personal model on this PC. */
export function PeoplePage() {
  const { personId } = useParams();
  const nav = useNavigate();
  const people = usePeople();
  const inv = useInvalidate();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  // Kept here so it stays open when the card reloads after saving.
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const list = people.data ?? [];
  const person = list.find((p) => p.id === personId) ?? list[0];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">People</h1>
          <p className="page-sub">How Photo Studio understands each person's face and body: a description it writes from their approved photos, and (optionally) a personal model learned on this PC.</p>
        </div>
      </div>
      <div className="people-tabs" role="tablist" aria-label="People">
        {list.map((p) => (
          <button key={p.id} role="tab" aria-selected={p.id === person?.id} className={`btn small ${p.id === person?.id ? 'primary' : ''}`} onClick={() => nav(`/people/${p.id}`)}>
            {p.is_self ? 'Me' : p.name}
            {p.models.some((m) => m.in_use) && <span aria-label="learned"> ✓</span>}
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
                nav(`/people/${r.person.id}`);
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
          <Button size="small" variant="quiet" icon="plus" onClick={() => setAdding(true)}>Add a person</Button>
        )}
      </div>
      {person && (
        <div className="two-col">
          <ProfileCard key={`${person.id}:${person.name}:${JSON.stringify(person.profile)}`} person={person} editing={editing} setEditing={setEditing} />
          <LearnCard person={person} />
        </div>
      )}
      {person && <LessonsCard key={person.id} person={person} />}
    </div>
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
    <section className="card lessons" aria-labelledby="lessons-title">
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

// ---------------------------------------------------------------------------------- profile

function ProfileCard({ person, editing, setEditing }: { person: Person; editing: boolean; setEditing: (v: boolean) => void }) {
  const inv = useInvalidate();
  const toast = useToast();
  const local = useLocalAi();
  const [p, setP] = useState<PersonProfile>(person.profile ?? {});
  const [name, setName] = useState(person.name);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  const dirty = JSON.stringify(cleanProfile(p)) !== JSON.stringify(cleanProfile(person.profile)) || name.trim() !== person.name;
  const sentence = profileSentence(cleanProfile(p));
  const s = local.data;
  const draft = s?.describe_result?.personId === person.id ? s.describe_result.draft : null;
  const describing = s?.describe_person_id === person.id && (s.describe_status === 'queued' || s.describe_status === 'running');

  const save = async (profile = p) => {
    setBusy('save');
    setError(null);
    try {
      await patch(`/api/people/${person.id}`, { name, profile: cleanProfile(profile) });
      await inv(['people'], ['bootstrap']);
      toast({ message: 'Profile saved. It goes into every new image of this person.' });
    } catch (x) {
      setError(errMsg(x));
    }
    setBusy(null);
  };

  const auto = person.profile_auto ?? {};
  const providerName = (id?: string | null) => (id === 'gemini' ? 'Google' : id === 'openai' ? 'OpenAI' : 'an online engine');
  const fillAgain = async () => {
    setBusy('auto');
    setError(null);
    try {
      await post(`/api/people/${person.id}/auto-profile`);
      await inv(['people'], ['bootstrap']);
    } catch (x) {
      setError(errMsg(x));
    }
    setBusy(null);
  };
  const who = person.is_self ? 'you' : person.name;

  return (
    <section className="card" aria-labelledby="profile-title">
      <div className="card-head">
        <h3 id="profile-title">Face and body profile</h3>
        <span className="small muted">Optional</span>
      </div>
      <p className="small muted">
        A short description of {person.is_self ? 'your' : `${person.name}'s`} face and build that goes with every image, so builds and features stay consistent. Optional:
        images are made from the photos either way. Press the button and Photo Studio writes it from the approved photos.
      </p>
      {!person.is_self && (
        <Field label="Name" htmlFor="person-name">
          <input id="person-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      )}

      <div className="auto-profile" role="status">
        {auto.status === 'running' || busy === 'auto' ? (
          <span>Looking at the photos of {who} and writing the description…</span>
        ) : auto.status === 'done' ? (
          <span>
            Written from {auto.photos} photos by {providerName(auto.provider)}
            {auto.cost ? ` (about ${auto.cost < 0.01 ? '1¢' : `${Math.round(auto.cost * 100)}¢`}, in Spend)` : ''}.
          </span>
        ) : auto.status === 'failed' ? (
          <span className="error-text">Couldn't write it: {auto.error}</span>
        ) : auto.status === 'skipped' ? (
          <span>Not written: {auto.error}</span>
        ) : !person.auto_profile_provider ? (
          <span>
            {s?.status === 'ready' ? 'Draft it free on this PC (Change it yourself, below), or add' : 'Add'} a Google or OpenAI key (
            <Link to="/settings/keys">Settings → API keys</Link>) and Photo Studio can write it from the photos.
          </span>
        ) : person.approved_count < 3 ? (
          <span>Approve 3 or more photos of {who} and Photo Studio can write it from them ({person.approved_count} so far).</span>
        ) : (
          <span>
            Photo Studio can write it from {Math.min(6, person.approved_count)} of the approved photos, with{' '}
            {person.auto_profile_provider === 'gemini' ? 'Google (free on its free tier, otherwise under 1¢)' : 'OpenAI (about 1¢, shown in Spend)'}.
          </span>
        )}
        {person.auto_profile_provider && person.approved_count >= 3 && auto.status !== 'running' && (
          <Button size="small" variant={auto.status === 'done' ? 'quiet' : 'primary'} icon="image" busy={busy === 'auto'} onClick={fillAgain}>
            {auto.status === 'done' ? 'Write it again from the photos' : 'Write it from the photos'}
          </Button>
        )}
      </div>

      <div className="section-label">In every prompt for {who}</div>
      <div className="prompt-preview">{sentence || <span className="muted">Nothing yet.</span>}</div>

      {!editing ? (
        <div className="btn-row" style={{ justifyContent: 'space-between' }}>
          <button className="link-btn small" onClick={() => setEditing(true)}>Change it yourself (optional)</button>
          {!person.is_self && <Button variant="quiet" size="small" onClick={() => setRemove(true)}>Remove {person.name}</Button>}
        </div>
      ) : (
        <>
      {s?.status === 'ready' ? (
        <div className="btn-row">
          <Button
            size="small"
            icon="image"
            busy={describing || busy === 'describe'}
            disabled={!person.approved_count}
            onClick={async () => {
              setBusy('describe');
              try {
                await post(`/api/people/${person.id}/describe`);
                await inv(['local-ai']);
              } catch (x) {
                setError(errMsg(x));
              }
              setBusy(null);
            }}
          >
            {describing ? 'Looking at the photos…' : 'Draft it from the photos (free, on this PC)'}
          </Button>
          {s.describe_status === 'failed' && s.describe_person_id === person.id && <span className="error-text">{s.describe_error}</span>}
        </div>
      ) : (
        null
      )}

      {draft && Object.keys(draft).length > 0 && (
        <div className="inline-confirm" role="region" aria-label="Draft from photos">
          <strong>Draft from {s?.describe_result?.photos} photos. Check it: the AI can be wrong.</strong>
          <div className="draft-diff">
            {PROFILE_FIELDS.filter((f) => draft[f.id]).map((f) => (
              <Fragment key={f.id}><span className="muted">{f.label}</span><span>{draft[f.id]}</span></Fragment>
            ))}
          </div>
          <div className="btn-row">
            <Button size="small" variant="primary" onClick={() => setP({ ...draft, ...cleanProfile(p) })}>Fill in the empty fields</Button>
            <Button size="small" onClick={() => setP({ ...cleanProfile(p), ...draft })}>Use all of it</Button>
          </div>
        </div>
      )}

      <div className="profile-grid">
        {(['about', 'face', 'body'] as const).map((g) => (
          <FieldsGroup key={g} group={g} p={p} setP={setP} />
        ))}
      </div>
      <datalist id="build-suggestions">{BUILD_SUGGESTIONS.map((b) => <option key={b} value={b} />)}</datalist>

      <div className="btn-row" style={{ justifyContent: 'space-between' }}>
        <div className="btn-row">
          <Button variant="primary" busy={busy === 'save'} disabled={!dirty} onClick={() => save()}>Save profile</Button>
          <Button variant="quiet" onClick={() => { setP(person.profile ?? {}); setEditing(false); }}>Close</Button>
        </div>
        {!person.is_self && <Button variant="quiet" size="small" onClick={() => setRemove(true)}>Remove {person.name}</Button>}
      </div>
        </>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      {remove && (
        <Confirm
          title={`Remove ${person.name}?`}
          confirmLabel="Remove"
          danger
          onClose={() => setRemove(false)}
          onConfirm={async () => {
            await del(`/api/people/${person.id}`);
            await inv(['people'], ['bootstrap']);
          }}
        >
          Their profile is removed. Photos and shots of them must be removed or given to someone else first.
        </Confirm>
      )}
    </section>
  );
}

function FieldsGroup({ group, p, setP }: { group: 'about' | 'face' | 'body'; p: PersonProfile; setP: (p: PersonProfile) => void }) {
  const title = { about: 'About', face: 'Face', body: 'Body' }[group];
  return (
    <>
      <div className="profile-group">{title}</div>
      {PROFILE_FIELDS.filter((f) => f.group === group).map((f) => (
        <Field key={f.id} label={f.label} htmlFor={`pf-${f.id}`} hint={f.hint}>
          <input
            id={`pf-${f.id}`}
            className="input"
            placeholder={f.placeholder}
            maxLength={200}
            list={f.id === 'build' ? 'build-suggestions' : undefined}
            value={p[f.id] ?? ''}
            onChange={(e) => setP({ ...p, [f.id]: e.target.value })}
          />
        </Field>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------------- learning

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

function LearnCard({ person }: { person: Person }) {
  const local = useLocalAi();
  const inv = useInvalidate();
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
      await inv(['people'], ['local-ai']);
    } catch (x) {
      setError(errMsg(x));
    }
    setBusy(null);
  };
  const ready = local.data?.status === 'ready';
  const files = local.data?.learnFiles;
  const downloaded = !!files?.ready;
  const models = useMemo(() => person.models.filter((m) => m.status !== 'queued' && m.status !== 'training'), [person.models]);
  const who = person.is_self ? 'your' : `${person.name}'s`;

  return (
    <section className="card" aria-labelledby="learn-title">
      <div className="card-head">
        <h3 id="learn-title">Learn {who} face and body</h3>
        {person.models.some((m) => m.in_use) ? <Status kind="approved">Learned</Status> : running ? <Status kind="generating">Learning</Status> : <Status kind="missing">Not learned yet</Status>}
      </div>
      <p className="small muted">
        A personal model learned from {person.is_self ? 'your' : 'their'} approved real photos, on this PC (free). Images made with it get the face, build and proportions right without
        sending any photos anywhere.
      </p>
      {plan && (
        <ul className="checklist">
          <li><span aria-hidden="true">{plan.photos >= plan.recommended ? '✓' : plan.photos >= plan.minimum ? '•' : '✕'}</span><span><strong className="num">{plan.photos}</strong> approved photos (at least {plan.minimum}; {plan.recommended}–30 is best)</span></li>
          <li><span aria-hidden="true">{plan.closeUps >= 4 ? '✓' : '•'}</span><span><strong className="num">{plan.closeUps}</strong> head-and-shoulders</span></li>
          <li><span aria-hidden="true">{plan.body >= 4 ? '✓' : '•'}</span><span><strong className="num">{plan.body}</strong> waist-up or full-body (for {person.is_self ? 'your' : 'their'} build)</span></li>
        </ul>
      )}
      {tagging && (
        <p className="small" aria-live="polite">
          <span className="spinner-dot" aria-hidden="true" /> Sorting {plan!.tagging.waiting === 1 ? 'a photo' : <><span className="num">{plan!.tagging.waiting}</span> photos</>} into head-and-shoulders, waist-up and full-body automatically, on this PC…
        </p>
      )}
      {plan?.tagging.failed && (
        <div className="callout-error">
          <span className="small">Couldn't sort the photos automatically: {plan.tagging.failed} It tries again in half an hour; you can also tag them yourself in Core photos.</span>
          <CopyButton label="Copy the error" text={() => debugText('Tagging photos automatically', [plan.tagging.failed])} />
        </div>
      )}
      {plan?.tagging.auto && !plan.tagging.waiting && plan.photos > 0 && (
        <p className="xs muted">Sorted automatically from the photos. A tag you set yourself in Core photos always wins.</p>
      )}
      {plan?.tips.map((t) => <p key={t} className="xs muted">{t}</p>)}

      {running ? (
        <Progress model={running} onStop={() => act('stop', () => post(`/api/models/${running.id}/cancel`))} busy={busy === 'stop'} />
      ) : !ready ? (
        <p className="small">First <Link to="/settings/local">set up the free image AI on this PC</Link> (once).</p>
      ) : (
        <>
          {files && <LearningDownload files={files} />}
          <div className="learn-step">
            <div className="learn-step-head">
              <span className={`step-dot ${downloaded ? 'on' : ''}`} aria-hidden="true">2</span>
              <strong className="small">Learn</strong>
              <span className="xs muted">A few hours on the graphics card. No internet needed.</span>
            </div>
            <div className="btn-row">
              <Button
                variant="primary"
                busy={busy === 'learn'}
                disabled={!plan?.canStart || !!otherRunning || !downloaded}
                onClick={() => act('learn', () => post(`/api/people/${person.id}/learn`))}
              >
                {person.models.some((m) => m.status === 'ready') ? 'Learn again with the current photos' : 'Learn (free, a few hours)'}
              </Button>
              <Link to={`/library?person=${person.id}`} className="small">Add photos</Link>
            </div>
            {!downloaded && <span className="xs muted">Available once the download above is done.</span>}
          </div>
        </>
      )}
      {otherRunning && !running && <p className="xs muted">Learning {otherRunning.person_name}'s model first: one at a time.</p>}
      {error && <ErrorText>{error}</ErrorText>}

      {models.length > 0 && (
        <>
          <div className="section-label">Personal models</div>
          <div style={{ display: 'grid', gap: 10 }}>
            {models.map((m) => (
              <ModelRow key={m.id} m={m} busy={busy} act={act} downloaded={downloaded} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function Progress({ model, onStop, busy }: { model: PersonalModel; onStop: () => void; busy: boolean }) {
  const [details, setDetails] = useState(false);
  const pct = model.steps ? Math.min(100, Math.round((model.progress_step / model.steps) * 100)) : 0;
  const started = model.started_at ? Date.parse(model.started_at) : null;
  const eta = started && model.progress_step > 20 ? ((Date.now() - started) / model.progress_step) * (model.steps - model.progress_step) : null;
  const quietFor = model.status === 'training' ? Date.now() - Date.parse(model.updated_at) : 0;
  const lastError = model.status === 'queued' && model.error_message ? model.error_message.split('\n')[0] : null;
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div className="btn-row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span className="small"><strong>{model.status === 'queued' ? (model.waiting ?? 'Starting…') : (model.stage ?? 'Learning')}</strong></span>
        <span className="small num muted">{model.progress_step > 0 ? `Step ${model.progress_step} of ${model.steps} · ${pct}%` : ''}{eta ? ` · about ${fmtDuration(eta)} left` : ''}</span>
      </div>
      <div className={`meter ${model.progress_step > 0 ? '' : 'indeterminate'}`} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Learning progress">
        <i style={model.progress_step > 0 ? { width: `${pct}%` } : undefined} />
      </div>
      {model.detail && <span className="small num" aria-live="polite">{model.detail}</span>}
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
            <CopyButton label="Copy the details" text={() => debugText('Learning a personal model', [model.stage, model.detail, model.error_message && `Last time: ${model.error_message}`], model.log_tail)} />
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

function ModelRow({ m, busy, act, downloaded }: { m: PersonalModel; busy: string | null; act: (k: string, fn: () => Promise<unknown>) => Promise<void>; downloaded: boolean }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="inline-confirm">
      <div className="btn-row" style={{ justifyContent: 'space-between' }}>
        <span className="small">
          Learned from <span className="num">{m.photo_ids.length}</span> photos · {ago(m.finished_at ?? m.created_at)}
        </span>
        {m.in_use ? <Status kind="approved">In use</Status> : <Status kind={m.status === 'ready' ? 'done' : m.status === 'interrupted' ? 'unknown' : m.status}>{{ ready: 'Ready', failed: 'Failed', interrupted: 'Paused', cancelled: 'Stopped' }[m.status as string] ?? m.status}</Status>}
      </div>
      {m.status === 'interrupted' && <span className="xs muted">{m.stage}</span>}
      {m.status === 'failed' && m.error_message && (
        <>
          <pre className="log-tail">{m.error_message}</pre>
          <div className="btn-row">
            <CopyButton label="Copy the error" text={() => debugText('Learning a personal model failed', [m.error_message], m.log_tail)} />
          </div>
        </>
      )}
      <div className="btn-row">
        {m.status === 'ready' && !m.in_use && <Button size="small" busy={busy === `use-${m.id}`} onClick={() => act(`use-${m.id}`, () => post(`/api/models/${m.id}/use`))}>Use this one</Button>}
        {(m.status === 'interrupted' || m.status === 'failed') && (
          <Button size="small" busy={busy === `resume-${m.id}`} disabled={!downloaded} title={downloaded ? undefined : 'Download first (step 1 above)'} onClick={() => act(`resume-${m.id}`, () => post(`/api/models/${m.id}/resume`))}>
            Continue learning
          </Button>
        )}
        <Button size="small" variant="quiet" onClick={() => setConfirm(true)}>Delete</Button>
      </div>
      {confirm && (
        <Confirm title="Delete this personal model?" confirmLabel="Delete" danger onClose={() => setConfirm(false)} onConfirm={() => act(`del-${m.id}`, () => del(`/api/models/${m.id}`))}>
          Images already made with it are kept. You can learn a new one at any time.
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
