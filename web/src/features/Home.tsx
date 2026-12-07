import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Status } from '../components/ui';
import { ago, get, money } from '../lib/api';
import { useBootstrap } from '../lib/queries';

interface Thumb { id: string; url: string; status: string; gallery_id: string; created_at: string }
interface EngineCard {
  id: string;
  label: string;
  provider: string;
  model_id: string;
  state: 'ready' | 'needs_key' | 'needs_setup' | 'needs_model' | 'off';
  is_default: boolean;
  free: boolean;
  per_image_usd: number | null;
  made: number;
  approved: number;
  rejected: number;
  to_review: number;
  approval_rate: number | null;
  last_made: string | null;
  spent_month_usd: number;
  in_progress: number;
  recent: Thumb[];
}
interface ModelCard {
  id: string;
  person_id: string;
  person_name: string;
  status: string;
  stage: string | null;
  in_use: boolean;
  steps: number | null;
  progress_step: number | null;
  error_message: string | null;
  photo_count: number;
  created_at: string;
  finished_at: string | null;
  made: number;
  approved: number;
  recent: Thumb[];
}
interface Overview { engines: EngineCard[]; models: ModelCard[] }

const STATE: Record<EngineCard['state'], { kind: string; label: string; action?: { to: string; label: string } }> = {
  ready: { kind: 'approved', label: 'Ready' },
  needs_key: { kind: 'missing', label: 'Needs an API key', action: { to: '/settings/keys', label: 'Add the key' } },
  needs_setup: { kind: 'missing', label: 'Not set up', action: { to: '/settings/local', label: 'Set it up (free)' } },
  needs_model: { kind: 'waiting', label: 'Learn your face first', action: { to: '/people', label: 'Go to My likeness' } },
  off: { kind: 'missing', label: 'Switched off', action: { to: '/settings/engines', label: 'Switch it on' } },
};

function price(e: EngineCard) {
  if (e.provider === 'website') return 'Free (on the website, by hand)';
  if (e.free && !e.per_image_usd) return 'Free';
  return e.per_image_usd != null ? `about ${money(e.per_image_usd, e.per_image_usd < 0.01 ? 3 : 2)} an image` : 'Paid per image';
}

/** Every image engine and every personal model at a glance. */
export function HomePage() {
  const q = useQuery({ queryKey: ['overview'], queryFn: () => get<Overview>('/api/overview'), refetchInterval: 10_000 });
  const engines = q.data?.engines ?? [];
  // Ready engines first, then those that need something, then those switched off.
  const order = { ready: 0, needs_model: 1, needs_setup: 2, needs_key: 3, off: 4 } as const;
  const sorted = [...engines].sort((a, b) => Number(b.is_default) - Number(a.is_default) || order[a.state] - order[b.state] || b.made - a.made);
  const models = q.data?.models ?? [];
  const boot = useBootstrap();
  const noPhotos = boot.data && !boot.data.photos.approved;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Home</h1>
          <p className="page-sub">Every way Photo Studio can make your images, and every personal model learned from your photos, at a glance.</p>
        </div>
      </div>

      {noPhotos && (
        <div className="card" style={{ marginBottom: 20 }}>
          <div className="card-head"><h3>Start with your photos</h3></div>
          <p className="small muted">Every image is made from your approved real photos. Add 15–30 and say yes to the ones that look like you.</p>
          <div><Link className="btn primary" to="/library">Go to My photos</Link></div>
        </div>
      )}

      <section aria-labelledby="home-models">
        <h2 id="home-models" className="section-title">Personal models</h2>
        {!models.length ? (
          <div className="card home-empty">
            <p className="small muted">
              None yet. A personal model learns your face and body from your approved photos on this PC, free. <Link to="/people">Go to My likeness</Link> to start.
            </p>
          </div>
        ) : (
          <div className="home-grid">{models.map((m) => <ModelTile key={m.id} m={m} />)}</div>
        )}
      </section>

      <section aria-labelledby="home-engines" style={{ marginTop: 28 }}>
        <h2 id="home-engines" className="section-title">Image engines</h2>
        <div className="home-grid">{sorted.filter((e) => e.state !== 'off').map((e) => <EngineTile key={e.id} e={e} />)}</div>
        {sorted.some((e) => e.state === 'off') && (
          <details className="home-off">
            <summary className="small">Switched off ({sorted.filter((e) => e.state === 'off').length})</summary>
            <div className="home-grid">{sorted.filter((e) => e.state === 'off').map((e) => <EngineTile key={e.id} e={e} />)}</div>
          </details>
        )}
      </section>
    </div>
  );
}

function EngineTile({ e }: { e: EngineCard }) {
  const s = STATE[e.state];
  return (
    <article className={`card home-card ${e.state === 'off' ? 'dim' : ''}`} aria-label={e.label}>
      <div className="card-head">
        <h3>{e.label}</h3>
        <Status kind={s.kind}>{s.label}</Status>
      </div>
      <p className="xs muted home-meta">
        {e.is_default && <span className="home-default">Default · </span>}
        <span className="num">{e.model_id}</span> · {price(e)}
      </p>
      <Stats
        items={[
          ['Made', String(e.made)],
          ['Approved', e.approval_rate == null ? '–' : `${Math.round(e.approval_rate * 100)}%`],
          ['To review', String(e.to_review)],
          ['This month', e.free ? 'Free' : money(e.spent_month_usd)],
        ]}
      />
      <Thumbs items={e.recent} />
      <div className="home-foot">
        <span className="xs muted">
          {e.in_progress ? <Status kind="generating">{e.in_progress} being made</Status> : e.last_made ? `Last image ${ago(e.last_made)}` : 'Nothing made yet'}
        </span>
        {s.action && <Link className="small" to={s.action.to}>{s.action.label}</Link>}
      </div>
    </article>
  );
}

function ModelTile({ m }: { m: ModelCard }) {
  const pct = m.steps && m.progress_step ? Math.min(100, Math.round((m.progress_step / m.steps) * 100)) : 0;
  const learning = m.status === 'queued' || m.status === 'training';
  const status = m.in_use ? (
    <Status kind="approved">In use</Status>
  ) : learning ? (
    <Status kind="generating">{m.status === 'queued' ? 'Waiting to learn' : `Learning ${pct}%`}</Status>
  ) : (
    <Status kind={{ ready: 'done', failed: 'failed', interrupted: 'unknown' }[m.status] ?? m.status}>{{ ready: 'Ready', failed: 'Failed', interrupted: 'Paused' }[m.status] ?? m.status}</Status>
  );
  return (
    <article className="card home-card" aria-label={`Personal model of ${m.person_name === 'Me' ? 'you' : m.person_name}`}>
      <div className="card-head">
        <h3>{m.person_name === 'Me' ? 'You' : m.person_name}</h3>
        {status}
      </div>
      <p className="xs muted home-meta">
        Learned from <span className="num">{m.photo_count}</span> photos · {learning ? `started ${ago(m.created_at)}` : ago(m.finished_at ?? m.created_at)}
      </p>
      {learning && (
        <div className="home-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Learning progress">
          <span style={{ width: `${pct}%` }} />
        </div>
      )}
      {learning && m.stage && <p className="xs muted">{m.stage}</p>}
      {m.status === 'failed' && m.error_message && <p className="xs home-error">{m.error_message.split('\n')[0]}</p>}
      {!learning && m.status === 'ready' && (
        <Stats items={[['Made with it', String(m.made)], ['Approved', String(m.approved)]]} />
      )}
      {!learning && <Thumbs items={m.recent} />}
      <div className="home-foot">
        <span />
        <Link className="small" to={`/people/${m.person_id}`}>Open</Link>
      </div>
    </article>
  );
}

function Stats({ items }: { items: [string, string][] }) {
  return (
    <dl className="home-stats">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt className="xs muted">{k}</dt>
          <dd className="num">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Thumbs({ items }: { items: Thumb[] }) {
  if (!items.length) return null;
  return (
    <div className="home-thumbs">
      {items.map((t) => (
        <Link key={t.id} to={`/galleries/${t.gallery_id}/photos/${t.id}`} aria-label={`Open image from ${ago(t.created_at)}`}>
          <img src={t.url} alt="" loading="lazy" draggable={false} />
        </Link>
      ))}
    </div>
  );
}
