import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Icon, Status } from '../components/ui';
import { ago, get } from '../lib/api';

interface Model {
  id: string;
  status: string;
  stage: string | null;
  in_use: boolean;
  steps: number | null;
  progress_step: number | null;
  error_message: string | null;
  created_at: string;
  finished_at: string | null;
}
interface Overview {
  show_model: boolean;
  photos: { total: number; approved: number; to_check: number; active: number; recent: { id: string; url: string; status: string }[] };
  people: { id: string; name: string; is_self: boolean; approved_count: number; lessons: number; model: Model | null }[];
  galleries: {
    id: string;
    name: string;
    shot_count: number;
    made_count: number;
    to_review: number;
    being_made: number;
    last_activity: string;
    covers: { id: string; url: string }[];
  }[];
}

/** My photos, my likeness and my galleries at a glance. */
export function HomePage({ onNewGallery }: { onNewGallery: () => void }) {
  const q = useQuery({ queryKey: ['overview'], queryFn: () => get<Overview>('/api/overview'), refetchInterval: 10_000 });
  const o = q.data;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Home</h1>
          <p className="page-sub">Your galleries and photos at a glance.</p>
        </div>
      </div>

      {o && (
        <div className="home-layout">
          <section aria-labelledby="home-galleries" className="home-main">
            <h2 id="home-galleries" className="section-title">Galleries</h2>
            <div className="home-galleries">
              {o.galleries.map((g) => (
                <Link key={g.id} to={`/galleries/${g.id}`} className="home-gallery" aria-label={g.name}>
                  <div className={`home-cover n${Math.min(g.covers.length, 4)}`}>
                    {g.covers.length ? g.covers.map((c) => <img key={c.id} src={c.url} alt="" loading="lazy" draggable={false} />) : <Icon name="image" size={28} />}
                  </div>
                  <div className="home-gallery-text">
                    <span className="home-gallery-name">{g.name}</span>
                    <span className="xs muted">
                      <span className="num">{g.made_count}</span> of <span className="num">{g.shot_count}</span> made · {ago(g.last_activity)}
                    </span>
                    <span className="btn-row" style={{ gap: 6 }}>
                      {g.being_made > 0 && <Status kind="generating">{g.being_made} being made</Status>}
                      {g.to_review > 0 && <Status kind="pending">{g.to_review} to review</Status>}
                      {g.shot_count > 0 && g.made_count >= g.shot_count && !g.to_review && !g.being_made && <Status kind="done">All made</Status>}
                    </span>
                  </div>
                </Link>
              ))}
              <button type="button" className="home-gallery home-new" onClick={onNewGallery}>
                <div className="home-cover n0"><Icon name="plus" size={28} /></div>
                <div className="home-gallery-text">
                  <span className="home-gallery-name">New gallery</span>
                  <span className="xs muted">A set of photos for one purpose, like your website.</span>
                </div>
              </button>
            </div>
          </section>
          <aside className="home-side">
            <PhotosCard p={o.photos} />
            {o.show_model && <LikenessCard people={o.people} />}
            {o.people.some((p) => p.lessons > 0) && (
              <section className="card home-card" aria-labelledby="home-lessons">
                <div className="card-head"><h3 id="home-lessons">Lessons from your feedback</h3></div>
                {o.people.filter((p) => p.lessons > 0).map((p) => (
                  <div key={p.id} className="home-foot">
                    <span className="small"><span className="num">{p.lessons}</span> {p.lessons === 1 ? 'correction goes' : 'corrections go'} into every image of {p.is_self ? 'you' : p.name}</span>
                    <Link className="btn small" to={`/people/${p.id}#lessons`}>See them</Link>
                  </div>
                ))}
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

function PhotosCard({ p }: { p: Overview['photos'] }) {
  return (
    <section className="card home-card" aria-labelledby="home-photos">
      <div className="card-head">
        <h3 id="home-photos">My photos</h3>
        {p.to_check > 0 ? <Status kind="pending">{p.to_check} to check</Status> : p.approved ? <Status kind="done">{p.approved} approved</Status> : null}
      </div>
      {p.recent.length ? (
        <div className="home-strip">
          {p.recent.map((x) => (
            <Link key={x.id} to={`/library/${x.id}`} aria-label="Open photo">
              <img src={x.url} alt="" loading="lazy" draggable={false} />
            </Link>
          ))}
        </div>
      ) : (
        <p className="small muted">Every image is made from your real photos. Add 15–30 recent ones and say yes to the ones that look like you.</p>
      )}
      <div className="home-foot">
        <span className="xs muted">
          <span className="num">{p.approved}</span> approved · <span className="num">{p.total}</span> in all
        </span>
        <Link className={`btn small ${!p.total || p.to_check ? 'primary' : ''}`} to={p.to_check ? '/library?check=1' : '/library'}>
          {!p.total ? 'Add photos' : p.to_check ? 'Check them now' : 'Open'}
        </Link>
      </div>
    </section>
  );
}

function LikenessCard({ people }: { people: Overview['people'] }) {
  return (
    <section className="card home-card" aria-labelledby="home-likeness">
      <div className="card-head">
        <h3 id="home-likeness">My virtual model</h3>
      </div>
      <ul className="home-people">
        {people.map((p) => {
          const m = p.model;
          const learning = m && (m.status === 'queued' || m.status === 'training');
          const pct = m?.steps && m.progress_step ? Math.min(100, Math.round((m.progress_step / m.steps) * 100)) : 0;
          return (
            <li key={p.id}>
              <Link to={`/people/${p.id}`} className="home-person">
                <span className="home-person-name"><Icon name="user" size={16} /> {p.is_self ? 'Me' : p.name}</span>
                {!m ? (
                  <span className="xs muted">Not built yet (optional)</span>
                ) : learning ? (
                  <Status kind="generating">{m.status === 'queued' ? 'Waiting to build' : `Building ${pct}%`}</Status>
                ) : m.in_use ? (
                  <Status kind="approved">Ready</Status>
                ) : m.status === 'ready' ? (
                  <Status kind="done">Ready</Status>
                ) : m.status === 'interrupted' ? (
                  <Status kind="unknown">Paused</Status>
                ) : (
                  <Status kind="failed">Didn't finish</Status>
                )}
              </Link>
              {learning && (
                <div className="home-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Learning progress">
                  <span style={{ width: `${pct}%` }} />
                </div>
              )}
              <span className="xs muted">
                {p.approved_count} approved photo{p.approved_count === 1 ? '' : 's'}
                {learning && m?.stage ? ` · ${m.stage}` : ''}
                {m?.status === 'failed' ? ' · open to resume or start over' : ''}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
