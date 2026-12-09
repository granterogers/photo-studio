import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon, Status } from '../components/ui';
import { LibraryPage } from './Library';
import { ago, get } from '../lib/api';
import { usePhotos } from '../lib/queries';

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

const COLLAPSED_KEY = 'ps-reference-photos-collapsed';
const readCollapsed = () => {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
};

/**
 * The main screen: reference photos on the left, galleries on the right. The arrow folds the reference
 * photos away into a thin strip so the galleries get the whole width (remembered on this computer).
 */
export function HomePage({ onNewGallery }: { onNewGallery: () => void }) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const photos = usePhotos();
  const approved = (photos.data ?? []).filter((p) => p.status === 'approved').length;
  const toggle = (v: boolean) => {
    setCollapsed(v);
    try {
      localStorage.setItem(COLLAPSED_KEY, v ? '1' : '0');
    } catch {
      /* not remembered: fine */
    }
  };
  return (
    <div className={`home-two ${collapsed ? 'collapsed' : ''}`}>
      {collapsed ? (
        <button type="button" className="home-photos-strip" aria-label="Show reference photos" aria-expanded={false} onClick={() => toggle(false)}>
          <Icon name="right" size={16} />
          <span className="home-photos-strip-label">
            Reference photos{photos.data ? <span className="num"> · {approved}</span> : null}
          </span>
        </button>
      ) : (
        <div className="home-photos">
          <button type="button" className="home-collapse" aria-label="Hide reference photos" aria-expanded={true} title="Hide reference photos" onClick={() => toggle(true)}>
            <Icon name="left" size={16} />
          </button>
          <LibraryPage onNewGallery={onNewGallery} embedded />
        </div>
      )}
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
