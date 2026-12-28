import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { APP_VERSION } from '../../../shared/constants';
import { Button, Icon, Status, errMsg, useOnline, useToast } from '../components/ui';
import { post } from '../lib/api';
import { reloadWhenUpdated } from '../lib/updates';
import { useBootstrap, useInvalidate, usePeople, useUpdates, type UpdateState } from '../lib/queries';
import { FinishedPage } from './Finished';
import { GalleryPage } from './Gallery';
import { HomePage } from './Home';
import { Loupe } from './Loupe';
import { NewGalleryPage } from './NewGallery';
import { SettingsPage } from './Settings';

export function App() {
  const nav = useNavigate();
  const boot = useBootstrap();
  const online = useOnline();
  useEffect(() => {
    document.title = `Photo Studio — v${APP_VERSION}`;
  }, []);
  // New gallery and Settings are pages in the window now, not pop-ups.
  const openNew = useCallback(() => nav('/new'), [nav]);

  const capReached = boot.data?.settings.monthly_cap_usd != null && boot.data.monthSpend >= Number(boot.data.settings.monthly_cap_usd);

  return (
    <div className="app">
      <Header onNewGallery={openNew} />
      <div className="body">
        <main className="main" id="main">
          {!online && <div className="banner warn">You're offline. Paid actions are paused until you reconnect.</div>}
          {capReached && (
            <div className="banner warn">
              This month's spending cap is reached, so new paid requests are blocked. <Link to="/settings/spending">Change the cap</Link>
            </div>
          )}
          <Routes>
            {/* Home: reference photos on the left, galleries on the right. A photo opens over it. */}
            <Route path="/" element={<HomePage onNewGallery={openNew} />} />
            <Route path="/library" element={<HomePage onNewGallery={openNew} />} />
            <Route path="/library/:photoId" element={<HomePage onNewGallery={openNew} />} />
            <Route path="/home" element={<Navigate to="/" replace />} />
            <Route path="/new" element={<NewGalleryPage />} />
            <Route path="/galleries/:id" element={<GalleryPage onNewGallery={openNew} />} />
            <Route path="/galleries/:id/shots/:shotId" element={<GalleryPage onNewGallery={openNew} />} />
            <Route path="/galleries/:id/photos/:photoId" element={<GalleryPage onNewGallery={openNew} />} />
            <Route path="/settings" element={<Navigate to="/settings/engines" replace />} />
            <Route path="/settings/:tab" element={<SettingsPage />} />
            {/* The virtual model lives in Settings now. */}
            <Route path="/people" element={<Navigate to="/settings/local" replace />} />
            <Route path="/people/:personId" element={<Navigate to="/settings/local" replace />} />
            <Route path="/finished" element={<FinishedPage />} />
            <Route path="/finished/:finishedId" element={<FinishedPage />} />
            <Route path="/review/:candidateId" element={<><LibraryOrBlank /><Loupe /></>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

function LibraryOrBlank() {
  return <div className="page" aria-hidden="true" />;
}

function Header({ onNewGallery }: { onNewGallery: () => void }) {
  const loc = useLocation();
  const home = loc.pathname === '/' || loc.pathname.startsWith('/library');
  return (
    <header className="header">
      <Link to="/" className="brand" title="Back to your photos and galleries">
        Photo Studio <span className="version">v{APP_VERSION}</span>
      </Link>
      <nav className="header-nav" aria-label="Main">
        <Link to="/" className={`header-link ${home ? 'active' : ''}`} aria-current={home ? 'page' : undefined}>
          <Icon name="home" /> <span className="hide-narrow">Home</span>
        </Link>
        <Button variant="primary" size="small" icon="plus" aria-label="New gallery" onClick={onNewGallery} aria-current={loc.pathname === '/new' ? 'page' : undefined}>
          <span className="hide-narrow">New gallery</span>
        </Button>
      </nav>
      <UpdateButton />
      <Building />
      <div className="spacer" />
      <div className="header-tools">
        <CheckUpdates />
        <ThemeButton />
        <NavLink to="/settings" className="header-link" aria-label="Settings" title="Settings">
          <Icon name="gear" /> <span className="hide-narrow">Settings</span>
        </NavLink>
      </div>
    </header>
  );
}

/** Checks for a new version there and then; says what it found. (Updates still install by themselves.) */
function CheckUpdates() {
  const inv = useInvalidate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    try {
      const u = await post<UpdateState>('/api/updates/check');
      await inv(['updates']);
      if (u.status === 'failed') toast({ message: u.error ?? "Couldn't check for updates. Try again later.", kind: 'error' });
      else if (!u.available) toast({ message: `You have the newest version (v${u.current}).` });
      else if (!u.canInstall) toast({ message: `${u.latest} is available. Updates install themselves only in the Windows app.` });
      else toast({ message: `${u.latest} is available. It's getting ready and installs by itself; the button at the top shows how far.` });
    } catch (e) {
      toast({ message: errMsg(e), kind: 'error' });
    }
    setBusy(false);
  };
  return (
    <button type="button" className="header-link icon-only" onClick={() => void check()} disabled={busy} aria-label="Check for updates" title="Check for updates">
      <Icon name="refresh" className={busy ? 'spin' : undefined} />
    </button>
  );
}

/** Dark or light, one click. Remembered on this computer. */
function ThemeButton() {
  const read = () => {
    try {
      return localStorage.getItem('ps-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  };
  const [theme, setTheme] = useState<'dark' | 'light'>(read);
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className="header-link icon-only"
      aria-label={`Switch to the ${next} theme`}
      title={`Switch to the ${next} theme`}
      onClick={() => {
        setTheme(next);
        try {
          localStorage.setItem('ps-theme', next);
        } catch {
          /* private mode: just this time */
        }
        document.documentElement.dataset.theme = next;
      }}
    >
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
    </button>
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
