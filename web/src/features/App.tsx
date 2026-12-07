import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { APP_VERSION } from '../../../shared/constants';
import { Button, Icon, IconButton, errMsg, useOnline, useToast } from '../components/ui';
import { get, money, post } from '../lib/api';
import { reloadWhenUpdated } from '../lib/updates';
import { useBootstrap, useGalleries, useInvalidate, usePeople, useUpdates } from '../lib/queries';
import { FinishedPage } from './Finished';
import { GalleryPage } from './Gallery';
import { HomePage } from './Home';
import { LibraryPage } from './Library';
import { Loupe } from './Loupe';
import { NewGalleryDialog } from './NewGallery';
import { PeoplePage } from './People';
import { SettingsModal } from './Settings';

export function App() {
  const [newGallery, setNewGallery] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  const boot = useBootstrap();
  // Settings opens as a pop-up over the page you were on; that page stays (blurred) behind it.
  const isSettings = loc.pathname === '/settings' || loc.pathname.startsWith('/settings/');
  const behind = useRef('/home');
  if (!isSettings) behind.current = loc.pathname + loc.search;
  const closeSettings = useCallback(() => nav(behind.current), [nav]);
  const online = useOnline();
  useEffect(() => {
    document.title = `Photo Studio — v${APP_VERSION}`;
  }, []);

  const capReached = boot.data?.settings.monthly_cap_usd != null && boot.data.monthSpend >= Number(boot.data.settings.monthly_cap_usd);

  return (
    <div className="app">
      <Header onNewGallery={() => setNewGallery(true)} />
      <div className="body">
        <main className="main" id="main">
          {!online && <div className="banner warn">You're offline. Paid actions are paused until you reconnect.</div>}
          {capReached && (
            <div className="banner warn">
              This month's spending cap is reached, so new paid requests are blocked. <Link to="/settings/spending">Change the cap</Link>
            </div>
          )}
          <Routes location={isSettings ? behind.current : loc}>
            <Route path="/" element={<Navigate to="/home" replace />} />
            <Route path="/home" element={<HomePage onNewGallery={() => setNewGallery(true)} />} />
            <Route path="/library" element={<LibraryPage onNewGallery={() => setNewGallery(true)} />} />
            <Route path="/library/:photoId" element={<LibraryPage onNewGallery={() => setNewGallery(true)} />} />
            <Route path="/galleries/:id" element={<GalleryPage onNewGallery={() => setNewGallery(true)} />} />
            <Route path="/galleries/:id/shots/:shotId" element={<GalleryPage onNewGallery={() => setNewGallery(true)} />} />
            <Route path="/galleries/:id/photos/:photoId" element={<GalleryPage onNewGallery={() => setNewGallery(true)} />} />
            <Route path="/people" element={<PeoplePage />} />
            <Route path="/people/:personId" element={<PeoplePage />} />
            <Route path="/finished" element={<FinishedPage />} />
            <Route path="/finished/:finishedId" element={<FinishedPage />} />
            <Route path="/review/:candidateId" element={<><LibraryOrBlank /><Loupe /></>} />
            <Route path="*" element={<Navigate to="/home" replace />} />
          </Routes>
        </main>
      </div>
      {isSettings && (
        <Routes>
          <Route path="/settings" element={<Navigate to="/settings/engines" replace />} />
          <Route path="/settings/:tab" element={<SettingsModal onClose={closeSettings} />} />
        </Routes>
      )}
      {newGallery && <NewGalleryDialog onClose={() => setNewGallery(false)} />}
    </div>
  );
}

function LibraryOrBlank() {
  return <div className="page" aria-hidden="true" />;
}

function Header({ onNewGallery }: { onNewGallery: () => void }) {
  const boot = useBootstrap();
  const b = boot.data;
  return (
    <header className="header">
      <Link to="/home" className="brand">
        Photo Studio <span className="version">v{APP_VERSION}</span>
      </Link>
      <TopNav />
      <UpdateButton />
      <div className="spacer" />
      <Button variant="primary" size="small" icon="plus" aria-label="New gallery" onClick={onNewGallery}><span className="hide-narrow">New gallery</span></Button>
      <Link to="/settings/spending" className="header-stat hide-narrow" style={{ color: 'inherit' }} title="Spent this month on paid image engines">
        Spend <strong className="num">{money(b?.monthSpend ?? 0)}</strong>
      </Link>
      <Notifications unread={b?.unread ?? 0} />
      <NavLink to="/settings" className="btn quiet icon-btn" aria-label="Settings" title="Settings">
        <Icon name="gear" />
      </NavLink>
    </header>
  );
}

/** The main places, across the top: Home, My photos, Galleries and (when it's being used) the virtual model. */
function TopNav() {
  const boot = useBootstrap();
  const people = usePeople();
  const loc = useLocation();
  const b = boot.data;
  const toCheck = b?.photos.awaiting ?? 0;
  const me = (people.data ?? []).find((p) => p.is_self);
  // The virtual model is only for building one on this PC: shown once that's set up or one exists.
  const showModel = b?.setup.local_ai === 'ready' || (people.data ?? []).some((p) => p.models.length > 0) || loc.pathname.startsWith('/people');
  const learning = me?.models.find((m) => m.status === 'queued' || m.status === 'training');
  return (
    <nav className="topnav" aria-label="Main">
      <NavLink to="/home" className="topnav-link" end>Home</NavLink>
      <NavLink to={toCheck > 0 ? '/library?check=1' : '/library'} className="topnav-link">
        My photos
        {toCheck > 0 ? <Badge n={toCheck} kind="todo" label={`${toCheck} to check`} /> : null}
      </NavLink>
      <GalleriesMenu />
      {showModel && (
        <NavLink to={me ? `/people/${me.id}` : '/people'} className={`topnav-link ${loc.pathname.startsWith('/people') ? 'active' : ''}`}>
          My virtual model
          {learning ? (
            <Badge n={learning.steps && learning.progress_step ? `${Math.round((learning.progress_step / learning.steps) * 100)}%` : '…'} kind="todo" label="building" />
          ) : null}
        </NavLink>
      )}
    </nav>
  );
}

/** Galleries: a menu of every gallery, with how far each one is. */
function GalleriesMenu() {
  const galleries = useGalleries();
  const loc = useLocation();
  const [open, setOpen] = useState<DOMRect | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(null), [loc.pathname]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node) && setOpen(null);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const list = galleries.data ?? [];
  const here = loc.pathname.startsWith('/galleries/');
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`topnav-link ${here ? 'active' : ''}`}
        aria-expanded={!!open}
        aria-haspopup="menu"
        onClick={() => setOpen(open ? null : btn.current!.getBoundingClientRect())}
      >
        Galleries <Icon name="chevron" size={14} />
      </button>
      {open && (
        <div ref={ref} className="card topnav-menu" role="menu" aria-label="Galleries" style={{ top: open.bottom + 6, left: Math.max(8, Math.min(open.left, window.innerWidth - 328)) }}>
          {list.map((g) => {
            const made = g.made_count ?? 0;
            const all = !!g.shot_count && made >= g.shot_count;
            return (
              <NavLink key={g.id} role="menuitem" to={`/galleries/${g.id}`} className="topnav-item">
                <span className="rail-label">{g.name}</span>
                {all ? <Badge n="✓" kind="done" label="all made" /> : <Badge n={`${made}/${g.shot_count ?? 0}`} label={`${made} of ${g.shot_count ?? 0} made`} />}
              </NavLink>
            );
          })}
          {!list.length && <p className="small muted" style={{ margin: 0 }}>None yet. A gallery is a set of photos for one purpose, like your website.</p>}
          <Link role="menuitem" to="/home" className="topnav-item muted small">See them all on Home</Link>
        </div>
      )}
    </>
  );
}

/** "Update available", coloured, whenever there's a newer version: one click installs it and restarts. */
function UpdateButton() {
  const q = useUpdates();
  const inv = useInvalidate();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [restarting, setRestarting] = useState<'yes' | 'slow' | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const u = q.data;
  // Only the Windows app installs updates; running from the code, you pull the latest instead.
  if (!u?.canInstall || (!u.available && u.status !== 'installing' && !restarting)) return null;
  const pct = u.totalBytes ? Math.min(100, Math.round((u.downloadedBytes / u.totalBytes) * 100)) : 0;
  const update = async () => {
    setOpen(false);
    if (u.status === 'failed') {
      setBusy(true);
      await post('/api/updates/check').catch((e) => toast({ message: errMsg(e), kind: 'error' }));
      await inv(['updates']);
      return setBusy(false);
    }
    if (u.status !== 'ready') return setOpen(true);
    setBusy(true);
    try {
      await post('/api/updates/install');
      setRestarting('yes');
      void reloadWhenUpdated(u.current, () => setRestarting('slow'));
    } catch (e) {
      toast({ message: errMsg(e), kind: 'error' });
    }
    setBusy(false);
  };
  const label = restarting === 'slow'
    ? 'Still restarting…'
    : restarting || u.status === 'installing'
      ? 'Restarting on the new version…'
      : u.status === 'downloading'
        ? `Update available · getting it ${pct}%`
        : u.status === 'preparing'
          ? 'Update available · getting it ready'
        : u.status === 'failed'
          ? 'Update available · try again'
          : u.status === 'ready'
            ? `Update available · ${u.latest}`
            : 'Update available · getting it';
  return (
    <div ref={ref} className="update-wrap">
      <button
        className={`update-btn ${u.status === 'ready' && !restarting ? 'ready' : ''}`}
        onClick={() => void update()}
        disabled={busy || !!restarting || u.status === 'installing'}
        title={u.status === 'ready' ? `Install ${u.latest} now. Photo Studio restarts on the new version.` : u.status === 'downloading' || u.status === 'preparing' ? 'Getting it ready in the background; you can keep working.' : undefined}
      >
        <Icon name="download" />
        <span>{label}</span>
      </button>
      {u.notes && !restarting && (
        <button className="link-btn small update-new" aria-expanded={open} onClick={() => setOpen(!open)}>
          What's new
        </button>
      )}
      {open && (
        <div className="card update-pop" role="dialog" aria-label={`What's new in ${u.latest}`}>
          <strong>What's new in {u.latest}</strong>
          <p className="small" style={{ whiteSpace: 'pre-wrap', margin: 0, maxHeight: 320, overflow: 'auto' }}>{u.notes}</p>
          {u.status === 'ready' ? (
            <Button variant="primary" icon="check" onClick={() => void update()}>Update now</Button>
          ) : u.status === 'downloading' || u.status === 'preparing' ? (
            <span className="small muted">Getting it ready in the background{u.status === 'downloading' ? ` (${pct}%)` : ''}. The button turns green when it's ready; then updating is just a quick restart.</span>
          ) : null}
        </div>
      )}
    </div>
  );
}

function Notifications({ unread }: { unread: number }) {
  const [open, setOpen] = useState(false);
  const inv = useInvalidate();
  const nav = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => get('/api/notifications'), enabled: open });
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  if (!unread && !open) return null;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        className="btn quiet small"
        aria-expanded={open}
        onClick={async () => {
          setOpen(!open);
          if (!open) {
            await post('/api/notifications/read');
            inv(['bootstrap']);
          }
        }}
      >
        <Icon name="bell" />
        {unread > 0 && <span className="num">{unread}</span>}
        <span className="sr-only">notifications</span>
      </button>
      {open && (
        <div className="card" style={{ position: 'absolute', right: 0, top: 40, width: 320, boxShadow: 'var(--shadow)', zIndex: 30, gap: 8 }}>
          {(q.data?.notifications ?? []).slice(0, 8).map((n: any) => (
            <button key={n.id} className="link-btn" style={{ textAlign: 'left', color: 'var(--text)', fontWeight: 400 }} onClick={() => { setOpen(false); n.data?.shotId && nav(`/library`); }}>
              {n.message} <span className="muted xs">· {new Date(n.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </button>
          ))}
          {q.data && !q.data.notifications.length && <span className="muted small">No notifications yet.</span>}
        </div>
      )}
    </div>
  );
}

/** A count next to a place in the top bar: amber when it needs you, green when it's all done, grey otherwise. */
function Badge({ n, kind = 'count', label }: { n: number | string; kind?: 'todo' | 'done' | 'count'; label?: string }) {
  return (
    <span className={`badge ${kind}`} aria-label={label}>
      {n}
    </span>
  );
}
