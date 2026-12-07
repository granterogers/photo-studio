import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Icon, Status } from '../components/ui';
import { LibraryPage } from './Library';
import { ago, get } from '../lib/api';

interface Overview {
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

/** The main screen: reference photos on the left, galleries on the right. */
export function HomePage({ onNewGallery }: { onNewGallery: () => void }) {
  return (
    <div className="home-two">
      <div className="home-photos">
        <LibraryPage onNewGallery={onNewGallery} embedded />
      </div>
      <Galleries onNewGallery={onNewGallery} />
    </div>
  );
}

function Galleries({ onNewGallery }: { onNewGallery: () => void }) {
  const q = useQuery({ queryKey: ['overview'], queryFn: () => get<Overview>('/api/overview'), refetchInterval: 10_000 });
  const list = q.data?.galleries ?? [];
  return (
    <section className="page home-galleries-col" aria-labelledby="home-galleries">
      <div className="page-head">
        <div>
          <h1 id="home-galleries" className="page-title">Galleries</h1>
          <p className="page-sub">Each one is a set of photos for one purpose, like your website.</p>
        </div>
      </div>
      <div className="home-galleries">
        {list.map((g) => (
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
            <span className="xs muted">Describe the photos you want; Photo Studio makes them.</span>
          </div>
        </button>
      </div>
    </section>
  );
}
