import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { APP_VERSION } from '../../../shared/constants';
import { Button, Icon, Status, errMsg, useOnline, useToast } from '../components/ui';
import { get, money, post } from '../lib/api';
import { reloadWhenUpdated } from '../lib/updates';
import { useBootstrap, useInvalidate, usePeople, useUpdates } from '../lib/queries';
import { FinishedPage } from './Finished';
import { GalleryPage } from './Gallery';
import { HomePage } from './Home';
import { Loupe } from './Loupe';
import { NewGalleryDialog } from './NewGallery';
import { SettingsModal } from './Settings';

export function App() {
  const [newGallery, setNewGallery] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  const boot = useBootstrap();
  // Settings opens as a pop-up over the page you were on; that page stays (blurred) behind it.
  const isSettings = loc.pathname === '/settings' || loc.pathname.startsWith('/settings/');
  const behind = useRef('/');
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
            {/* Home: reference photos on the left, galleries on the right. A photo opens over it. */}
            <Route path="/" element={<HomePage onNewGallery={() => setNewGallery(true)} />} />
            <Route path="/library" element={<HomePage onNewGallery={() => setNewGallery(true)} />} />
            <Route path="/library/:photoId" element={<HomePage onNewGallery={() => setNewGallery(true)} />} />
            <Route path="/home" element={<Navigate to="/" replace />} />
            <Route path="/galleries/:id" element={<GalleryPage onNewGallery={() => setNewGallery(true)} />} />
            <Route path="/galleries/:id/shots/:shotId" element={<GalleryPage onNewGallery={() => setNewGallery(true)} />} />
            <Route path="/galleries/:id/photos/:photoId" element={<GalleryPage onNewGallery={() => setNewGallery(true)} />} />
            {/* The virtual model and feedback lessons live in Settings now. */}
            <Route path="/people" element={<Navigate to="/settings/local" replace />} />
            <Route path="/people/:personId" element={<Navigate to="/settings/local" replace />} />
            <Route path="/finished" element={<FinishedPage />} />
            <Route path="/finished/:finishedId" element={<FinishedPage />} />
            <Route path="/review/:candidateId" element={<><LibraryOrBlank /><Loupe /></>} />
            <Route path="*" element={<Navigate to="/" replace />} />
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
      <Link to="/" className="brand" title="Back to your photos and galleries">
        Photo Studio <span className="version">v{APP_VERSION}</span>
      </Link>
      <UpdateButton />
      <Building />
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

/** While a virtual model is being built, a small chip in the top bar shows how far (it opens its settings). */
function Building() {
  const people = usePeople();
  const m = (people.data ?? []).flatMap((p) => p.models).find((x) => x.status === 'queued' || x.status === 'training');
  if (!m) return null;
  const pct = m.steps && m.progress_step ? Math.round((m.progress_step / m.steps) * 100) : null;
  return (
    <Link to="/settings/local" className="building-chip" title="Building your virtual model on this PC">
      <Status kind="generating">{pct === null ? 'Building virtual model' : `Building virtual model ${pct}%`}</Status>
    </Link>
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
            ? `Update ${u.latest} · installs when images are done`
            : 'Update available · getting it';
  return (
    <div ref={ref} className="update-wrap">
      <button
        className={`update-btn ${u.status === 'ready' && !restarting ? 'ready' : ''}`}
        onClick={() => void update()}
        disabled={busy || !!restarting || u.status === 'installing'}
        title={u.status === 'ready' ? `${u.waitingFor ?? ''} Photo Studio updates and restarts by itself as soon as no images are being made, or press to try now. A virtual model being built carries on from its last save.`.trim() : u.status === 'downloading' || u.status === 'preparing' ? 'Getting it ready in the background; you can keep working. It installs and restarts by itself once ready.' : undefined}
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
            <span className="small muted">Getting it ready in the background{u.status === 'downloading' ? ` (${pct}%)` : ''}. When it's ready, Photo Studio updates and restarts by itself, waiting for any images being made.</span>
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
