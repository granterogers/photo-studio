import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon, Status, errMsg, useToast } from '../components/ui';
import { RemoveGalleryConfirm, useContextMenu } from './GalleryActions';
import { GettingStarted } from './NextStep';
import { LibraryPage } from './Library';
import { ago, get, patch } from '../lib/api';
import { useInvalidate, usePhotos } from '../lib/queries';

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
  /** Opens the file picker (the one behind Upload photos), showing the reference photos first if folded away. */
  const addPhotos = () => {
    if (collapsed) toggle(false);
    setTimeout(() => document.querySelector<HTMLInputElement>('input[data-upload="files"]')?.click(), 50);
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
      <Galleries onNewGallery={onNewGallery} onAddPhotos={addPhotos} />
    </div>
  );
}

type GalleryRow = Overview['galleries'][number];

function Galleries({ onNewGallery, onAddPhotos }: { onNewGallery: () => void; onAddPhotos: () => void }) {
  const q = useQuery({ queryKey: ['overview'], queryFn: () => get<Overview>('/api/overview'), refetchInterval: 10_000 });
  const list = q.data?.galleries ?? [];
  const [removing, setRemoving] = useState<GalleryRow | null>(null);
  return (
    <section className="page home-galleries-col" aria-labelledby="home-galleries">
      <GettingStarted onAdd={onAddPhotos} onNewGallery={onNewGallery} />
      <div className="page-head">
        <div>
          <h1 id="home-galleries" className="page-title">Galleries</h1>
          <p className="page-sub">Each one is a set of photos for one purpose, like your website.{list.length ? ' Right-click one to rename or delete it.' : ''}</p>
        </div>
      </div>
      <div className="home-galleries">
        {list.map((g) => <GalleryCard key={g.id} g={g} onRemove={() => setRemoving(g)} />)}
        <button type="button" className="home-gallery home-new" onClick={onNewGallery}>
          <div className="home-cover n0"><Icon name="plus" size={28} /></div>
          <div className="home-gallery-text">
            <span className="home-gallery-name">New gallery</span>
            <span className="xs muted">Describe the photos you want; Photo Studio makes them.</span>
          </div>
        </button>
      </div>
      {removing && <RemoveGalleryConfirm id={removing.id} name={removing.name} imageCount={removing.made_count} onClose={() => setRemoving(null)} />}
    </section>
  );
}

/** One gallery: click to open; right-click (or ⋯) for Open, Rename and Delete. Renaming happens in place. */
function GalleryCard({ g, onRemove }: { g: GalleryRow; onRemove: () => void }) {
  const nav = useNavigate();
  const inv = useInvalidate();
  const toast = useToast();
  const [renaming, setRenaming] = useState(false);
  const menu = useContextMenu(`${g.name} actions`, () => [
    { label: 'Open', icon: 'image', onClick: () => nav(`/galleries/${g.id}`) },
    { label: 'Rename', icon: 'pencil', onClick: () => setRenaming(true) },
    { label: 'Delete', icon: 'trash', danger: true, onClick: onRemove },
  ]);
  const rename = async (name: string) => {
    setRenaming(false);
    if (!name || name === g.name) return;
    try {
      await patch(`/api/galleries/${g.id}`, { name });
      await inv(['overview'], ['galleries'], ['gallery', g.id]);
    } catch (e) {
      toast({ message: errMsg(e), kind: 'error' });
    }
  };
  const cover = (
    <div className={`home-cover n${Math.min(g.covers.length, 4)}`}>
      {g.covers.length ? g.covers.map((c) => <img key={c.id} src={c.url} alt="" loading="lazy" draggable={false} />) : <Icon name="image" size={28} />}
    </div>
  );
  const text = (
    <>
      <span className="xs muted">
        <span className="num">{g.made_count}</span> of <span className="num">{g.shot_count}</span> made · {ago(g.last_activity)}
      </span>
      <span className="btn-row" style={{ gap: 6 }}>
        {g.being_made > 0 && <Status kind="generating">{g.being_made} being made</Status>}
        {g.to_review > 0 && <Status kind="pending">{g.to_review} to review</Status>}
        {g.shot_count > 0 && g.made_count >= g.shot_count && !g.to_review && !g.being_made && <Status kind="done">All made</Status>}
      </span>
    </>
  );
  return (
    <div className="home-gallery-wrap" onContextMenu={menu.onContextMenu}>
      {renaming ? (
        <div className="home-gallery">
          {cover}
          <div className="home-gallery-text">
            <RenameInput name={g.name} onDone={rename} />
            {text}
          </div>
        </div>
      ) : (
        <Link to={`/galleries/${g.id}`} className="home-gallery" aria-label={g.name}>
          {cover}
          <div className="home-gallery-text">
            <span className="home-gallery-name">{g.name}</span>
            {text}
          </div>
        </Link>
      )}
      {!renaming && (
        <button
          type="button"
          className="btn quiet icon-btn small home-gallery-more"
          aria-label={`More for ${g.name}`}
          title="Open, rename or delete"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            menu.open(r.right - 180, r.bottom + 4);
          }}
        >
          <Icon name="more" />
        </button>
      )}
      {menu.menu}
    </div>
  );
}

function RenameInput({ name, onDone }: { name: string; onDone: (n: string) => void }) {
  const [v, setV] = useState(name);
  const done = useRef(false);
  const finish = (value: string) => {
    if (done.current) return;
    done.current = true;
    onDone(value.trim());
  };
  return (
    <input
      className="input home-rename"
      autoFocus
      aria-label="Gallery name"
      maxLength={120}
      value={v}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => finish(v)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(v);
        if (e.key === 'Escape') finish(name);
      }}
    />
  );
}
