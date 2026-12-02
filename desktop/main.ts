// Photo Studio for Windows: double-click Photo Studio.exe when you want it (nothing to install, no
// sign-in). It starts the database, server and worker in the background, opens the studio in your normal
// browser (Edge or whichever is the default), and stays in the tray so generations can finish and you can
// quit cleanly. Nothing runs when you haven't started it.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { app, BrowserWindow, dialog, Menu, nativeImage, safeStorage, shell, Tray } from 'electron';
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

/** Opens the studio in the default browser. localhost so it's easy to bookmark; it only answers on this computer. */
async function openStudio() {
  if (backend) await shell.openExternal(`http://localhost:${backend.port}/`);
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
    const ok = health.ok === true && photos === 200 && page.includes('<div id="root">');
    console.log(`SMOKE ${ok ? 'OK' : 'FAIL'}: health=${JSON.stringify(health)} photos=${photos} page=${page.length}b`);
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
  const s = JSON.parse(readFileSync(settingsFile, 'utf8')) as Settings;
  if (!s.trayHintShown && tray) {
    tray.displayBalloon({
      title: PRODUCT,
      content: `Photo Studio is running at http://localhost:${backend.port}. Right-click this icon to open it or quit.`,
    });
    saveSettings({ trayHintShown: true });
  }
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
    return boot();
  });
}
