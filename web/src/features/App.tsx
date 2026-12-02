import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { APP_VERSION, MAX_ACTIVE_PHOTOS } from '../../../shared/constants';
import { Button, Icon, IconButton, errMsg, useOnline, useToast } from '../components/ui';
import { downloadTicket, get, money, post } from '../lib/api';
import { useBootstrap, useGalleries, useInvalidate, usePending, usePeople, usePhotos, useUiState, useUpdates } from '../lib/queries';
import { FinishedPage } from './Finished';
import { GalleryPage } from './Gallery';
import { LibraryPage } from './Library';
import { Loupe } from './Loupe';
import { NewGalleryDialog } from './NewGallery';
import { PeoplePage } from './People';
import { SettingsModal } from './Settings';

export function App() {
  const [railOpen, setRailOpen] = useState(false);
  const [newGallery, setNewGallery] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  const boot = useBootstrap();
  // Settings opens as a pop-up over the page you were on; that page stays (blurred) behind it.
  const isSettings = loc.pathname === '/settings' || loc.pathname.startsWith('/settings/');
  const behind = useRef('/library');
  if (!isSettings) behind.current = loc.pathname + loc.search;
  const closeSettings = useCallback(() => nav(behind.current), [nav]);
  const online = useOnline();
  useEffect(() => setRailOpen(false), [loc.pathname]);
  useEffect(() => {
    document.title = `Photo Studio — v${APP_VERSION}`;
  }, []);

  const capReached = boot.data?.settings.monthly_cap_usd != null && boot.data.monthSpend >= Number(boot.data.settings.monthly_cap_usd);

  return (
    <div className="app">
      <Header onMenu={() => setRailOpen((o) => !o)} railOpen={railOpen} />
      <div className="body">
        {railOpen && <div className="rail-scrim" onClick={() => setRailOpen(false)} />}
        <Rail open={railOpen} onNewGallery={() => setNewGallery(true)} />
        <main className="main" id="main">
          {!online && <div className="banner warn">You're offline. Paid actions are paused until you reconnect.</div>}
          {capReached && (
            <div className="banner warn">
              This month's spending cap is reached, so new paid requests are blocked. <Link to="/settings/spending">Change the cap</Link>
            </div>
          )}
          <Routes location={isSettings ? behind.current : loc}>
            <Route path="/" element={<Navigate to="/library" replace />} />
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
            <Route path="*" element={<Navigate to="/library" replace />} />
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

function Header({ onMenu, railOpen }: { onMenu: () => void; railOpen: boolean }) {
  const boot = useBootstrap();
  const toast = useToast();
  const updates = useUpdates();
  const b = boot.data;
  return (
    <header className="header">
      <button className="btn quiet icon-btn menu-btn" aria-label={railOpen ? 'Close menu' : 'Open menu'} aria-expanded={railOpen} onClick={onMenu}>
        <Icon name="menu" />
      </button>
      <Link to="/library" className="brand">
        Photo Studio <span className="version">v{APP_VERSION}</span>
      </Link>
      {updates.data?.status === 'ready' && updates.data.canInstall && (
        <Link to="/settings/updates" className="update-pill" title={`Photo Studio ${updates.data.latest} is ready to install`}>
          Update ready
        </Link>
      )}
      <div className="spacer" />
      <div className="header-stat">
        <Link to="/finished" style={{ color: 'inherit' }}>
          <span className="hide-narrow">Finished: </span>
          <strong className="num">{b?.finishedCount ?? '–'}</strong> <span className="hide-phone">approved</span>
        </Link>
        <Button
          size="small"
          variant="quiet"
          icon="download"
          disabled={!b?.finishedCount}
          onClick={() => downloadTicket({ kind: 'all' }).catch((e) => toast({ message: errMsg(e), kind: 'error' }))}
        >
          <span className="hide-narrow">Download all</span>
        </Button>
      </div>
      <span className="header-sep hide-narrow" />
      <Link to="/settings/spending" className="header-stat hide-narrow" style={{ color: 'inherit' }} title="Spend this month, from actual usage">
        Spend <strong className="num">{money(b?.monthSpend ?? 0)}</strong>
      </Link>
      <Notifications unread={b?.unread ?? 0} />
      <NavLink to="/settings" className="btn quiet icon-btn" aria-label="Settings" title="Settings">
        <Icon name="gear" />
      </NavLink>
    </header>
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

function Section({ id, title, children, ui, setUi }: { id: string; title: string; children: React.ReactNode; ui: Record<string, any>; setUi: (p: Record<string, unknown>) => void }) {
  const collapsed = !!ui.collapsed?.[id];
  return (
    <section className="rail-section">
      <h2 style={{ fontSize: 'inherit' }}>
        <button className="rail-head" aria-expanded={!collapsed} onClick={() => setUi({ collapsed: { ...(ui.collapsed ?? {}), [id]: !collapsed } })}>
          {title}
          <Icon name="chevron" size={16} className="chev" />
        </button>
      </h2>
      {!collapsed && children}
    </section>
  );
}

function Rail({ open, onNewGallery }: { open: boolean; onNewGallery: () => void }) {
  const [ui, setUi] = useUiState();
  const boot = useBootstrap();
  const photos = usePhotos();
  const galleries = useGalleries();
  const active = (photos.data ?? []).filter((p) => p.active);
  const b = boot.data;
  const pending = usePending();
  const firstPending = pending.data?.[0];
  const people = usePeople();
  return (
    <nav className={`rail ${open ? 'open' : ''}`} aria-label="Workspace">
      <Section id="core" title="Core photos" ui={ui} setUi={setUi}>
        <p className="rail-meta num">
          {b?.photos.approved ?? 0} approved · {b?.photos.active ?? 0}/{MAX_ACTIVE_PHOTOS} active
        </p>
        {active.length > 0 && (
          <div className="rail-thumbs">
            {active.slice(0, 8).map((p) => (
              <Link key={p.id} to={`/library/${p.id}`} className="thumb" aria-label={p.original_filename}>
                <img src={p.thumb_url} alt="" loading="lazy" />
              </Link>
            ))}
          </div>
        )}
        <NavLink to={(b?.photos.awaiting ?? 0) > 0 ? '/library?check=1' : '/library'} className="rail-link" end>
          <span>{(b?.photos.awaiting ?? 0) > 0 ? 'Check new photos' : 'My photos'}</span>
          {(b?.photos.awaiting ?? 0) > 0 && <span className="n">{b?.photos.awaiting} to check</span>}
        </NavLink>
      </Section>
      <Section id="people" title="People & likeness" ui={ui} setUi={setUi}>
        <div style={{ display: 'grid', gap: 2, marginTop: 6 }}>
          {(people.data ?? []).map((p) => {
            const learning = p.models.find((m) => m.status === 'queued' || m.status === 'training');
            const learned = p.models.some((m) => m.in_use);
            return (
              <NavLink key={p.id} to={`/people/${p.id}`} className="rail-link">
                <span>{p.is_self ? 'Me' : p.name}</span>
                <span className="n">
                  {learning ? (learning.steps && learning.progress_step ? `learning ${Math.round((learning.progress_step / learning.steps) * 100)}%` : 'learning') : learned ? 'learned' : 'not learned'}
                </span>
              </NavLink>
            );
          })}
        </div>
      </Section>
      <Section id="galleries" title="Galleries" ui={ui} setUi={setUi}>
        <div style={{ display: 'grid', gap: 2, marginTop: 6 }}>
          {(galleries.data ?? []).map((g) => (
            <NavLink key={g.id} to={`/galleries/${g.id}`} className="rail-link">
              <span>{g.name}</span>
              <span className="n">{g.pending_count ? `${g.pending_count} to review` : `${g.finished_count}/${g.shot_count}`}</span>
            </NavLink>
          ))}
          <button className="rail-link link-btn" style={{ color: 'var(--accent)', justifyContent: 'flex-start', gap: 6 }} onClick={onNewGallery}>
            <Icon name="plus" size={16} /> New gallery
          </button>
        </div>
      </Section>
      <Section id="finished" title="Finished" ui={ui} setUi={setUi}>
        <div style={{ display: 'grid', gap: 2, marginTop: 6 }}>
          <NavLink to="/finished" className="rail-link">
            <span>Finished library</span>
            <span className="n">{b?.finishedCount ?? 0}</span>
          </NavLink>
          {firstPending && (
            <NavLink to={`/review/${firstPending.id}`} className="rail-link">
              <span>Review pending</span>
              <span className="n">{pending.data?.length}</span>
            </NavLink>
          )}
        </div>
      </Section>
    </nav>
  );
}
