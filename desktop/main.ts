// Photo Studio for Windows: double-click Photo Studio.exe when you want it (nothing to install, no
// sign-in). It starts the database, server and worker in the background and opens the studio in its own
// window. The window shows the same page a browser gets at http://localhost:8080, which keeps working too.
// Closing the window leaves Photo Studio in the tray so generations can finish; quit from the tray icon.
// Nothing runs when you haven't started it.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { app, BrowserWindow, dialog, Menu, nativeImage, nativeTheme, safeStorage, screen, shell, Tray } from 'electron';
import { dirsFor, startBackend, type Backend } from './backend';
import { splashHtml, type StepId } from './splash';

const PRODUCT = 'Photo Studio';
const DEFAULT_PORT = 8080;
const smokeTest = process.argv.includes('--smoke-test');

// Everything lives in %LOCALAPPDATA%\Photo Studio (not Roaming: the library can be large).
const dataDir =
  process.env.PHOTO_STUDIO_DATA_DIR ||
  (process.platform === 'win32' && process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, PRODUCT) : join(app.getPath('appData'), PRODUCT));
mkdirSync(dataDir, { recursive: true });
app.setPath('userData', join(dataDir, 'app'));
app.setAppUserModelId('app.photostudio.desktop');

interface Settings {
  masterKey: string; // encrypted with Windows' own data protection (DPAPI) when available
  dbPassword: string;
  encrypted: boolean;
  port: number;
  trayHintShown?: boolean;
  /** Where the window was, so it opens there again. */
  window?: { x?: number; y?: number; width: number; height: number; maximized?: boolean };
}

const settingsFile = join(dataDir, 'settings.json');

/** Reads settings, creating them on first run. Secrets are encrypted with Windows' data protection. */
async function loadSettings(): Promise<Settings & { plainMasterKey: string; plainDbPassword: string }> {
  const canEncrypt = await safeStorage.isAsyncEncryptionAvailable();
  const enc = async (v: string) => (canEncrypt ? (await safeStorage.encryptStringAsync(v)).toString('base64') : v);
  let s: Settings;
  if (existsSync(settingsFile)) {
    s = JSON.parse(readFileSync(settingsFile, 'utf8'));
  } else {
    s = {
      masterKey: await enc(randomBytes(32).toString('base64')),
      dbPassword: await enc(randomBytes(24).toString('hex')),
      encrypted: canEncrypt,
      port: DEFAULT_PORT,
    };
    writeFileSync(settingsFile, JSON.stringify(s, null, 2));
  }
  const dec = async (field: 'masterKey' | 'dbPassword') => {
    if (!s.encrypted) return s[field];
    const r = await safeStorage.decryptStringAsync(Buffer.from(s[field], 'base64'));
    if (r.shouldReEncrypt) saveSettings({ [field]: (await safeStorage.encryptStringAsync(r.result)).toString('base64') });
    return r.result;
  };
  return { ...s, plainMasterKey: await dec('masterKey'), plainDbPassword: await dec('dbPassword') };
}

function saveSettings(patch: Partial<Settings>) {
  const s = JSON.parse(readFileSync(settingsFile, 'utf8'));
  writeFileSync(settingsFile, JSON.stringify({ ...s, ...patch }, null, 2));
}

let backend: Backend | null = null;
let splash: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
const iconPath = join(app.getAppPath(), 'desktop', 'build', 'icon.png');

// Updates: only the Windows app, run from its folder, can replace itself.
const installDir = app.isPackaged && process.platform === 'win32' ? dirname(process.execPath) : null;
/** A downloaded update. Installed when the user asks (Settings → Updates) or when Photo Studio quits. */
let pendingUpdate: { zip: string; tag: string } | null = null;

function onServerMessage(m: unknown) {
  const msg = m as { type?: string; zip?: string; tag?: string };
  if ((msg.type === 'update-ready' || msg.type === 'install-update') && msg.zip && msg.tag) {
    pendingUpdate = { zip: msg.zip, tag: msg.tag };
    if (msg.type === 'install-update') void quit({ restart: true });
  }
}

/**
 * Hands the downloaded update to apply-update.ps1, which waits for Photo Studio to close, swaps the app
 * folder in place (install.ps1) and, when asked, starts the new version. Both scripts are copied out of
 * the app folder first, since that folder is what gets replaced.
 */
function startUpdater(restart: boolean) {
  if (!pendingUpdate || !installDir || !existsSync(pendingUpdate.zip)) return false;
  try {
    const dir = dirsFor(dataDir).updates;
    mkdirSync(dir, { recursive: true });
    for (const f of ['install.ps1', 'desktop/apply-update.ps1']) copyFileSync(join(app.getAppPath(), f), join(dir, f.split('/').pop()!));
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', join(dir, 'apply-update.ps1'),
      '-AppPid', String(process.pid), '-Target', installDir, '-Zip', pendingUpdate.zip, '-Tag', pendingUpdate.tag,
      '-Restart', restart ? '1' : '0', '-Log', join(dirsFor(dataDir).logs, 'update.log')];
    spawn('powershell.exe', args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return true;
  } catch {
    return false;
  }
}

let win: BrowserWindow | null = null;
const studioUrl = () => `http://localhost:${backend?.port ?? DEFAULT_PORT}`;

/** The saved window size and place, if it still fits on a screen that's connected. */
function savedBounds() {
  try {
    const w = (JSON.parse(readFileSync(settingsFile, 'utf8')) as Settings).window;
    if (!w || w.width < 400 || w.height < 300) return null;
    if (w.x === undefined || w.y === undefined) return w;
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return w.x! < a.x + a.width - 100 && w.x! + w.width > a.x + 100 && w.y! >= a.y - 20 && w.y! < a.y + a.height - 100;
    });
    return visible ? w : { width: w.width, height: w.height, maximized: w.maximized };
  } catch {
    return null;
  }
}

/** Opens Photo Studio in its own window (or brings the window forward if it's already open). */
async function openStudio() {
  if (!backend) return;
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }
  const saved = savedBounds();
  const area = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    title: PRODUCT,
    width: saved?.width ?? Math.min(1440, Math.round(area.width * 0.9)),
    height: saved?.height ?? Math.min(960, Math.round(area.height * 0.9)),
    x: saved?.x,
    y: saved?.y,
    minWidth: 380,
    minHeight: 500,
    show: false,
    backgroundColor: '#262626',
    icon: existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
  });
  if (saved?.maximized) win.maximize();
  const w = win;
  const local = (url: string) => url.startsWith(`${studioUrl()}/`) || url === studioUrl();
  // Links to other sites (provider pages, GitHub), and anything opened "in a new tab", go to the normal
  // browser rather than a second Photo Studio window.
  w.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => {
    if (!local(url)) {
      e.preventDefault();
      void shell.openExternal(url);
    }
  });
  // Keys a browser would have: reload, zoom, full screen, developer tools.
  w.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    const k = input.key.toLowerCase();
    if (k === 'f5' || (ctrl && k === 'r')) w.webContents.reload();
    else if (k === 'f11') w.setFullScreen(!w.isFullScreen());
    else if (ctrl && (k === '=' || k === '+')) w.webContents.setZoomLevel(Math.min(3, w.webContents.getZoomLevel() + 0.5));
    else if (ctrl && k === '-') w.webContents.setZoomLevel(Math.max(-3, w.webContents.getZoomLevel() - 0.5));
    else if (ctrl && k === '0') w.webContents.setZoomLevel(0);
    else if (k === 'f12' || (ctrl && input.shift && k === 'i')) w.webContents.toggleDevTools();
    else return;
    e.preventDefault();
  });
  const remember = () => {
    if (w.isDestroyed() || w.isMinimized() || w.isFullScreen()) return;
    const b = w.getNormalBounds();
    saveSettings({ window: { x: b.x, y: b.y, width: b.width, height: b.height, maximized: w.isMaximized() } });
  };
  w.on('resized', remember);
  w.on('moved', remember);
  w.on('maximize', remember);
  w.on('unmaximize', remember);
  w.on('close', () => {
    remember();
    // Closing the window keeps Photo Studio running (so images can finish); say so the first time.
    const s = JSON.parse(readFileSync(settingsFile, 'utf8')) as Settings;
    if (!quitting && !s.trayHintShown && tray) {
      tray.displayBalloon({
        title: PRODUCT,
        content: 'Photo Studio is still running, so images can finish. Click this icon to open it again; right-click it to quit.',
      });
      saveSettings({ trayHintShown: true });
    }
  });
  w.on('closed', () => {
    if (win === w) win = null;
  });
  w.once('ready-to-show', () => {
    w.show();
    w.focus();
  });
  await w.loadURL(`${studioUrl()}/`).catch(() => {});
}

/** The same studio in the default browser (Edge, Chrome…). */
async function openInBrowser() {
  if (backend) await shell.openExternal(`${studioUrl()}/`);
}

/** Shows which start-up step Photo Studio is on, and how long each takes. */
function showSplash() {
  splash = new BrowserWindow({ width: 460, height: 300, frame: false, resizable: false, backgroundColor: '#262626', show: true, skipTaskbar: false, title: PRODUCT });
  splash.webContents.on('will-navigate', (e, url) => {
    e.preventDefault();
    if (url === 'photostudio://open-logs') void shell.openPath(dirsFor(dataDir).logs);
  });
  void splash.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml(app.getVersion()))}`);
}

const bootStarted = Date.now();
/** Each start-up step goes to the splash and to logs\startup.log (with how long it took to get there). */
function step(id: StepId, detail?: string) {
  try {
    mkdirSync(dirsFor(dataDir).logs, { recursive: true });
    appendFileSync(join(dirsFor(dataDir).logs, 'startup.log'), `${new Date().toISOString()} +${((Date.now() - bootStarted) / 1000).toFixed(1)}s ${id}${detail ? `: ${detail}` : ''}\n`);
  } catch {
    /* logging must never stop start-up */
  }
  const w = splash;
  if (!w || w.isDestroyed()) return;
  const run = () => void w.webContents.executeJavaScript(`window.update && update(${JSON.stringify(id)}, ${JSON.stringify(detail ?? '')})`).catch(() => {});
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', run);
  else run();
}

async function quit(opts: { restart?: boolean } = {}) {
  if (backend) {
    const n = await backend.activeJobs();
    if (n > 0) {
      const r = await dialog.showMessageBox({
        type: 'warning',
        title: PRODUCT,
        message: `${n} image${n === 1 ? ' is' : 's are'} still being generated.`,
        detail: "If you quit now, Photo Studio can't collect the result. It will be marked \"Status unknown\" (the provider may still charge for it), and it is never sent again automatically.",
        buttons: ['Keep running', 'Quit anyway'],
        defaultId: 0,
        cancelId: 0,
      });
      if (r.response === 0) return;
    }
  }
  quitting = true;
  tray?.destroy();
  if (backend) await backend.stop().catch(() => {});
  backend = null;
  // An update that's been downloaded is installed now (and, if asked, Photo Studio starts again).
  if (pendingUpdate) startUpdater(!!opts.restart);
  app.exit(0);
}

/** Tray → "Restore from an export…": brings back a workspace export ZIP (Settings → Storage & backup). */
async function restoreExport() {
  if (!backend) return;
  const pick = await dialog.showOpenDialog({
    title: 'Restore from a Photo Studio export',
    filters: [{ name: 'Photo Studio export', extensions: ['zip'] }],
    properties: ['openFile'],
  });
  if (pick.canceled || !pick.filePaths[0]) return;
  const file = pick.filePaths[0];
  let r = await backend.runTool('restore.js', [file]);
  if (!r.ok && r.output.includes('already has photos')) {
    const again = await dialog.showMessageBox({
      type: 'question',
      title: PRODUCT,
      message: 'This library already has photos.',
      detail: 'Add everything from the export to it? Nothing already here is changed or removed.',
      buttons: ['Cancel', 'Add to this library'],
      defaultId: 0,
      cancelId: 0,
    });
    if (again.response !== 1) return;
    r = await backend.runTool('restore.js', [file, '--force']);
  }
  const lines = r.output.split('\n').filter((l) => /^(Restored|Next|Restore failed)/.test(l));
  await dialog.showMessageBox({
    type: r.ok ? 'info' : 'error',
    title: PRODUCT,
    message: r.ok ? 'Restore finished.' : "Couldn't restore that export.",
    detail: (lines.join('\n') || r.output.split('\n').slice(-3).join('\n')).replace(/^Restore failed: /m, ''),
  });
  if (r.ok) await openStudio();
}

function buildTray() {
  const image = existsSync(iconPath) ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }) : nativeImage.createEmpty();
  tray = new Tray(image);
  tray.setToolTip(PRODUCT);
  const menu = () =>
    Menu.buildFromTemplate([
      { label: 'Open Photo Studio', click: () => void openStudio() },
      { label: 'Open in your browser', click: () => void openInBrowser() },
      { label: 'Open the folder with your images', click: () => void shell.openPath(dirsFor(dataDir).library) },
      { type: 'separator' },
      { label: 'Restore from an export…', click: () => void restoreExport() },
      { label: 'Open log folder', click: () => void shell.openPath(dirsFor(dataDir).logs) },
      { type: 'separator' },
      pendingUpdate
        ? { label: `Restart to update to ${pendingUpdate.tag}`, click: () => void quit({ restart: true }) }
        : { label: 'Check for updates…', click: () => void (backend && shell.openExternal(`http://localhost:${backend.port}/settings/updates`)) },
      { type: 'separator' },
      { label: 'Quit Photo Studio', click: () => void quit() },
    ]);
  tray.setContextMenu(menu());
  tray.on('click', () => void openStudio());
  tray.on('right-click', () => tray?.setContextMenu(menu()));
}

async function boot() {
  if (!smokeTest) showSplash();
  step('database', `Photo Studio ${app.getVersion()} starting`);
  const settings = await loadSettings();
  // Photo Studio only runs when you start it. (Earlier test builds offered "start with Windows"; undo that.)
  if (process.platform === 'win32' && app.getLoginItemSettings().openAtLogin) app.setLoginItemSettings({ openAtLogin: false });
  try {
    backend = await startBackend({
      dataDir,
      appDir: app.getAppPath(),
      execPath: process.execPath,
      masterKey: settings.plainMasterKey,
      dbPassword: settings.plainDbPassword,
      port: settings.port,
      installDir,
      // The self-test must never download anything.
      updateFeed: smokeTest ? 'off' : undefined,
      onStep: step,
    });
    backend.onServerMessage(onServerMessage);
    if (backend.port !== settings.port) saveSettings({ port: backend.port });
  } catch (e) {
    step('browser', `failed: ${(e as Error).message}`);
    splash?.destroy();
    if (smokeTest) {
      console.error(`SMOKE FAIL: ${(e as Error).message}`);
      app.exit(1);
      return;
    }
    const r = await dialog.showMessageBox({
      type: 'error',
      title: PRODUCT,
      message: "Photo Studio couldn't start.",
      detail: `${(e as Error).message}\n\nThe log folder has the details.`,
      buttons: ['Open log folder', 'Close'],
    });
    if (r.response === 0) await shell.openPath(dirsFor(dataDir).logs);
    app.exit(1);
    return;
  }

  if (smokeTest) {
    const health = await fetch(`${backend.url}/api/health`).then((r) => r.json());
    // The page and the API answer at the address the browser uses, with no sign-in.
    const local = `http://localhost:${backend.port}`;
    const photos = await fetch(`${local}/api/photos`).then((r) => r.status);
    const page = await fetch(`${local}/`).then((r) => r.text());
    // The app window shows the studio (hidden here): the page renders and has its title.
    const probe = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true } });
    await probe.loadURL(`${local}/`);
    let title = '';
    for (let i = 0; i < 40 && !title.startsWith('Photo Studio'); i++) {
      await new Promise((r) => setTimeout(r, 250));
      title = await probe.webContents.executeJavaScript(`document.querySelector('#root')?.children.length ? document.title : ''`);
    }
    probe.destroy();
    const ok = health.ok === true && photos === 200 && page.includes('<div id="root">') && title.startsWith('Photo Studio');
    console.log(`SMOKE ${ok ? 'OK' : 'FAIL'}: health=${JSON.stringify(health)} photos=${photos} page=${page.length}b window="${title}"`);
    await backend.stop();
    app.exit(ok ? 0 : 1);
    return;
  }

  buildTray();
  step('browser');
  await openStudio();
  step('browser', `ready after ${((Date.now() - bootStarted) / 1000).toFixed(1)}s`);
  splash?.destroy();
  splash = null;
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on('second-instance', () => void openStudio());
  app.on('window-all-closed', () => {
    /* the splash closing must not quit: Photo Studio runs in the tray */
  });
  app.on('before-quit', (e) => {
    if (!quitting) {
      e.preventDefault();
      void quit();
    }
  });
  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    nativeTheme.themeSource = 'dark'; // a dark title bar, to match the studio
    return boot();
  });
}
