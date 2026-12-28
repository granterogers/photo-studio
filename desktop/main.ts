// Photo Studio for Windows: double-click Photo Studio.exe when you want it (one file, nothing to install,
// no sign-in). That file (desktop/launcher.nsi) unpacks this app into the "Photo Studio Data" folder next to
// it and starts it from there; everything Photo Studio keeps lives in that folder too. It starts the database, server and worker in the background and opens the studio in its own
// window. The window shows the same page a browser gets at http://localhost:8080, which keeps working too.
// Closing the window leaves Photo Studio in the tray so generations can finish; quit from the tray icon.
// Nothing runs when you haven't started it.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { app, BrowserWindow, clipboard, dialog, Menu, nativeImage, nativeTheme, safeStorage, screen, shell, Tray } from 'electron';
import { dirsFor, startBackend, type Backend } from './backend';
import { contextMenuItems } from './contextMenu';
import { carryKey, moveData, needsMove, OldAppRunning, removeLeftovers } from './relocate';
import { bringTogether, clearTemp, REQUEST_FILE, RESULT_FILE } from '../server/storage/oneFolder';
import { splashHtml, type StepId } from './splash';
import { openWebsite, type WebsiteHost } from './websites';

const PRODUCT = 'Photo Studio';
const DEFAULT_PORT = 8080;
const smokeTest = process.argv.includes('--smoke-test');

const DATA_FOLDER = 'Photo Studio Data';
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3).replace(/^"|"$/g, '') || null;

// Where everything lives. Started by the single-file Photo Studio.exe, this app runs from
// "<its folder>\Photo Studio Data\program\<version>", and the data folder is the one two levels up.
const programDir = dirname(process.execPath);
const singleFile =
  app.isPackaged && basename(dirname(programDir)).toLowerCase() === 'program' && basename(dirname(dirname(programDir))).toLowerCase() === DATA_FOLDER.toLowerCase();
/** A copy of every photo uploaded and image created, next to Photo Studio.exe (not in the data folder). */
const SAVED_PHOTOS = 'Saved Photos';
/** Where versions before the single file kept everything (and development still does). */
const legacyDataDir =
  process.platform === 'win32' && process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, PRODUCT) : join(app.getPath('appData'), PRODUCT);
const dataDir = process.env.PHOTO_STUDIO_DATA_DIR || (singleFile ? dirname(dirname(programDir)) : legacyDataDir);
mkdirSync(dataDir, { recursive: true });
const savedPhotosDir = join(dirname(dataDir), SAVED_PHOTOS);
// Moving from where older versions kept everything: the key that unlocks settings.json comes first.
if (singleFile && !process.env.PHOTO_STUDIO_DATA_DIR && needsMove(legacyDataDir, dataDir)) {
  try {
    carryKey(legacyDataDir, dataDir);
  } catch {
    /* reported when the settings can't be read */
  }
}
app.setPath('userData', join(dataDir, 'app'));
// Everything stays in the data folder, temporary files and crash reports too. Where Windows keeps
// temporary files is remembered, for finding what older versions left there (server/storage/oneFolder.ts).
const tempDir = join(dataDir, 'temp');
mkdirSync(tempDir, { recursive: true });
process.env.PHOTO_STUDIO_SYSTEM_TEMP ??= process.env.TEMP ?? process.env.TMP ?? app.getPath('temp');
process.env.TEMP = tempDir;
process.env.TMP = tempDir;
app.setPath('temp', tempDir);
app.setPath('crashDumps', join(dataDir, 'app', 'Crashpad'));
app.setAppUserModelId('app.photostudio.desktop');

interface Settings {
  /** The single-file Photo Studio.exe this was last started from (updates replace it). */
  launcher?: string;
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

// Updates: the single-file Photo Studio.exe is replaced with the new one. It isn't running (it only starts
// this app and exits), so it can simply be swapped. The new version has already unpacked itself in the
// background (server/updates.ts), so it starts straight away.
let launcherPath: string | null = null;
/** A downloaded update. Installed when the user asks (Settings → Updates) or when Photo Studio quits. */
let pendingUpdate: { file: string; tag: string } | null = null;

function onServerMessage(m: unknown) {
  const msg = m as { type?: string; file?: string; tag?: string };
  if ((msg.type === 'update-ready' || msg.type === 'install-update') && msg.file && msg.tag) {
    pendingUpdate = { file: msg.file, tag: msg.tag };
    if (msg.type === 'install-update') void quit({ restart: true });
  }
  // Settings → Storage & backup → Bring everything into this folder: done as Photo Studio starts again.
  if (msg.type === 'restart') void quit({ restart: true });
}

function logLine(file: string, text: string) {
  try {
    mkdirSync(dirsFor(dataDir).logs, { recursive: true });
    appendFileSync(join(dirsFor(dataDir).logs, file), `${new Date().toISOString()} ${text}\n`);
  } catch {
    /* logging must never stop anything */
  }
}

/** Puts the downloaded version in place of Photo Studio.exe (the old one stays until the new one is in). */
async function installUpdate(restart: boolean) {
  const u = pendingUpdate;
  if (!u || !launcherPath || !existsSync(u.file)) return false;
  const exe = launcherPath;
  let done = false;
  for (let attempt = 1; attempt <= 10 && !done; attempt++) {
    try {
      copyFileSync(u.file, `${exe}.new`);
      rmSync(`${exe}.old`, { force: true });
      renameSync(exe, `${exe}.old`);
      try {
        renameSync(`${exe}.new`, exe);
      } catch (e) {
        renameSync(`${exe}.old`, exe);
        throw e;
      }
      rmSync(u.file, { force: true });
      done = true;
      // Gone straight away, or (if something still has it open) at the next start.
      try {
        rmSync(`${exe}.old`, { force: true });
      } catch {
        /* removed next start */
      }
      logLine('update.log', `updated ${exe} to ${u.tag}`);
    } catch (e) {
      // Usually a virus scanner looking at the new file for a moment.
      logLine('update.log', `attempt ${attempt} to update ${exe} failed: ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  rmSync(`${exe}.new`, { force: true });
  // Started again whether or not the update went in: the version that's there then starts.
  if (restart) spawn(exe, [`--after=${process.pid}`], { cwd: dirname(exe), detached: true, stdio: 'ignore' }).unref();
  return done;
}

/** "1.4.65" as a number that sorts by version; null if it isn't one. */
const versionKey = (v: string) => {
  const m = v.match(/^(\d+)\.(\d+)\.(\d+)$/);
  return m ? Number(m[1]) * 1e8 + Number(m[2]) * 1e4 + Number(m[3]) : null;
};

/**
 * Older versions of the app in Photo Studio Data\program are no longer needed once this one runs. A newer
 * one is an update unpacked ahead of time, waiting for a restart: that stays.
 */
function removeOldVersions() {
  if (!singleFile) return;
  const dir = dirname(programDir);
  const mine = versionKey(basename(programDir));
  for (const name of readdirSync(dir)) {
    if (name === basename(programDir) || name.endsWith('.part') || name.startsWith('.')) continue;
    const v = versionKey(name);
    if (v !== null && mine !== null && v > mine) continue;
    try {
      rmSync(join(dir, name), { recursive: true, force: true, maxRetries: 2 });
    } catch {
      /* still in use: tried again next start */
    }
  }
}

/**
 * The first single-file start moves photos and settings from where older versions kept them. If the older
 * Photo Studio is still running, asks for it to be quit and tries again.
 */
async function moveOldData() {
  if (!singleFile || process.env.PHOTO_STUDIO_DATA_DIR) return true;
  if (!needsMove(legacyDataDir, dataDir)) {
    removeLeftovers(legacyDataDir);
    return true;
  }
  for (;;) {
    try {
      step('database', 'Moving your photos and database next to Photo Studio.exe (first start only)');
      moveData(legacyDataDir, dataDir, (text) => step('database', text));
      logLine('startup.log', `moved data from ${legacyDataDir} to ${dataDir}`);
      return true;
    } catch (e) {
      const running = e instanceof OldAppRunning;
      logLine('startup.log', `moving data from ${legacyDataDir} failed: ${(e as Error).message}`);
      if (smokeTest) return false;
      const r = await dialog.showMessageBox({
        type: running ? 'warning' : 'error',
        title: PRODUCT,
        message: running ? 'The older Photo Studio is still running.' : "Photo Studio couldn't move your photos.",
        detail: running
          ? `Your photos are moving to the "${DATA_FOLDER}" folder next to Photo Studio.exe, but the older Photo Studio is still using them. Quit it (right-click its icon by the clock, then Quit Photo Studio), then click Try again.`
          : `${(e as Error).message}\n\nNothing has been lost: whatever didn't move is still in ${legacyDataDir}.`,
        buttons: ['Try again', 'Close'],
        defaultId: 0,
        cancelId: 1,
      });
      if (r.response !== 0) return false;
    }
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

/** What the website window needs from the app. */
const websiteHost = (): WebsiteHost => ({
  studioUrl,
  tempDir: join(dirsFor(dataDir).uploads, 'from-websites'),
  icon: existsSync(iconPath) ? iconPath : undefined,
  showStudio: () => void openStudio(),
  log: (line) => logLine('startup.log', line),
});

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
    // "Open ChatGPT" (and the other websites) for a shot waiting on an image: Photo Studio's website window.
    if (local(url) && new URL(url).pathname === '/website-window') {
      const q = new URL(url).searchParams;
      openWebsite(websiteHost(), q.get('site') ?? '', q.get('job') ?? '');
      return { action: 'deny' };
    }
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => {
    if (!local(url)) {
      e.preventDefault();
      void shell.openExternal(url);
    }
  });
  // Right-click: cut, copy and paste in text boxes, copy selected text, spelling fixes, copy an image or link.
  w.webContents.on('context-menu', (_e, p) => {
    const items = contextMenuItems(p, {
      replaceMisspelling: (word) => w.webContents.replaceMisspelling(word),
      addToDictionary: (word) => w.webContents.session.addWordToSpellCheckerDictionary(word),
      copyImageAt: (x, y) => w.webContents.copyImageAt(x, y),
      copyText: (text) => clipboard.writeText(text),
    });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: w });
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
  const prepared = arg('prepared-in');
  void splash.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml(app.getVersion(), prepared === null ? null : Number(prepared)))}`);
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
  if (pendingUpdate) await installUpdate(!!opts.restart);
  // Started again once this one has closed (it waits for it, see waitForPrevious).
  else if (opts.restart) app.relaunch({ args: [...process.argv.slice(1).filter((a) => !a.startsWith('--after=')), `--after=${process.pid}`] });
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
      {
        label: 'Open Saved Photos',
        click: () => {
          // Made with the first photo; until then, an empty folder to look at.
          const dir = singleFile ? savedPhotosDir : dirsFor(dataDir).library;
          mkdirSync(dir, { recursive: true });
          void shell.openPath(dir);
        },
      },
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
  if (!(await moveOldData())) {
    splash?.destroy();
    if (smokeTest) console.error('SMOKE FAIL: could not move the data');
    app.exit(1);
    return;
  }
  // Nothing is using the files yet: clear the temporary folders, and bring everything into this folder if
  // that was asked for.
  clearTemp([tempDir, join(dataDir, 'local-ai', 'tmp')]);
  bringTogetherIfAsked();
  const settings = await loadSettings();
  // Started by Photo Studio.exe (which says where it is), or as last time.
  const given = arg('launcher');
  launcherPath = singleFile ? (given ?? settings.launcher ?? null) : null;
  if (launcherPath && !existsSync(launcherPath)) launcherPath = null;
  if (given && given !== settings.launcher) saveSettings({ launcher: given });
  // Left next to it by the update from the folder version, and by an update that couldn't tidy up.
  if (launcherPath) {
    for (const f of [join(dirname(launcherPath), 'version.txt'), `${launcherPath}.old`]) {
      try {
        rmSync(f, { force: true });
      } catch {
        /* still in use */
      }
    }
  }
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
      launcher: launcherPath,
      savedPhotos: singleFile ? savedPhotosDir : null,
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
    const line = `SMOKE ${ok ? 'OK' : 'FAIL'}: version=${app.getVersion()} data=${dataDir} launcher=${launcherPath} health=${JSON.stringify(health)} photos=${photos} page=${page.length}b window="${title}"`;
    console.log(line);
    logLine('smoke.log', line);
    await backend.stop();
    // The self-test can also check that an update replaces Photo Studio.exe (--smoke-update=<a file>).
    const update = arg('smoke-update');
    let updated = true;
    if (ok && update) {
      pendingUpdate = { file: update, tag: 'smoke-test' };
      updated = await installUpdate(false);
      logLine('smoke.log', `SMOKE UPDATE ${updated ? 'OK' : 'FAIL'}: ${launcherPath}`);
    }
    removeOldVersions();
    app.exit(ok && updated ? 0 : 1);
    return;
  }

  removeOldVersions();
  buildTray();
  step('browser');
  await openStudio();
  step('browser', `ready after ${((Date.now() - bootStarted) / 1000).toFixed(1)}s`);
  splash?.destroy();
  splash = null;
}

/**
 * Settings → Storage & backup → Bring everything into this folder writes a request and restarts Photo
 * Studio; it's done here, before the database, server and worker use any of the files.
 */
function bringTogetherIfAsked() {
  const request = join(dataDir, REQUEST_FILE);
  if (!existsSync(request)) return;
  // Once, even if something goes wrong part-way: what's left is shown in Settings.
  rmSync(request, { force: true });
  step('database', "Bringing everything into Photo Studio's folder");
  const result = bringTogether(
    {
      dataDir,
      localAppData: process.env.LOCALAPPDATA,
      appData: process.env.APPDATA,
      userProfile: process.env.USERPROFILE,
      temp: process.env.PHOTO_STUDIO_SYSTEM_TEMP,
    },
    { onStep: (t) => step('database', t), log: (t) => logLine('one-folder.log', t) },
  );
  try {
    writeFileSync(join(dataDir, RESULT_FILE), JSON.stringify(result, null, 1));
  } catch (e) {
    logLine('one-folder.log', `couldn't save the result: ${(e as Error).message}`);
  }
}

/** After an update, the new version waits for the old one to have closed before it starts. */
async function waitForPrevious() {
  const pid = Number(arg('after'));
  if (!pid) return;
  for (let i = 0; i < 120; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

void waitForPrevious().then(() => {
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
      return boot().catch((e: Error) => {
        logLine('startup.log', `start-up failed: ${e.stack ?? e.message}`);
        splash?.destroy();
        if (smokeTest) {
          logLine('smoke.log', `SMOKE FAIL: ${e.message}`);
          app.exit(1);
          return;
        }
        void dialog
          .showMessageBox({ type: 'error', title: PRODUCT, message: "Photo Studio couldn't start.", detail: `${e.message}\n\nThe log folder has the details.`, buttons: ['Open log folder', 'Close'] })
          .then(async (r) => {
            if (r.response === 0) await shell.openPath(dirsFor(dataDir).logs);
            app.exit(1);
          });
      });
    });
    // The self-test never waits forever: whatever happens, it ends with a failure after 4 minutes.
    if (smokeTest) {
      setTimeout(() => {
        logLine('smoke.log', 'SMOKE FAIL: timed out after 4 minutes');
        app.exit(3);
      }, 240_000);
    }
  }
});
