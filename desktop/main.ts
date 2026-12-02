// Photo Studio for Windows: one app. It starts the database, server and worker in the background,
// shows the studio in its own window, and keeps running in the tray so generations can finish.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, Menu, nativeImage, safeStorage, shell, Tray } from 'electron';
import { dirsFor, startBackend, type Backend } from './backend';

const PRODUCT = 'Photo Studio';
const DEFAULT_PORT = 8080;
const smokeTest = process.argv.includes('--smoke-test');
const startHidden = process.argv.includes('--background');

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
  appUrl?: string;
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
let win: BrowserWindow | null = null;
let splash: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
const setupToken = randomBytes(24).toString('base64url');
const iconPath = join(app.getAppPath(), 'desktop', 'build', 'icon.png');

function showWindow() {
  if (!backend) return;
  if (!win) {
    win = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 380,
      minHeight: 600,
      title: PRODUCT,
      icon: existsSync(iconPath) ? iconPath : undefined,
      backgroundColor: '#262626',
      show: false,
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, devTools: !app.isPackaged },
    });
    win.removeMenu();
    const origin = backend.url;
    // Links to anything other than the studio open in the normal browser.
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (!url.startsWith(origin)) void shell.openExternal(url);
      return { action: url.startsWith(origin) ? 'allow' : 'deny' };
    });
    win.webContents.on('will-navigate', (e, url) => {
      if (!url.startsWith(origin)) {
        e.preventDefault();
        void shell.openExternal(url);
      }
    });
    win.once('ready-to-show', () => win?.show());
    win.on('close', (e) => {
      if (quitting) return;
      e.preventDefault();
      win?.hide();
      const s = JSON.parse(readFileSync(settingsFile, 'utf8')) as Settings;
      if (!s.trayHintShown && tray) {
        tray.displayBalloon({
          title: PRODUCT,
          content: 'Photo Studio is still running here, so generations can finish. Right-click this icon to quit.',
        });
        saveSettings({ trayHintShown: true });
      }
    });
    win.on('closed', () => (win = null));
    void win.loadURL(`${origin}/#setup=${setupToken}`);
  } else {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
}

function showSplash() {
  splash = new BrowserWindow({ width: 360, height: 200, frame: false, resizable: false, backgroundColor: '#262626', show: true, skipTaskbar: false, title: PRODUCT });
  const html = `<html><body style="margin:0;display:grid;place-items:center;height:100vh;background:#262626;color:#e8e8e8;font:15px system-ui,sans-serif">
    <div style="text-align:center"><div style="font-weight:600;font-size:18px;margin-bottom:8px">Photo Studio</div><div style="opacity:.7">Starting…</div></div></body></html>`;
  void splash.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

async function quit() {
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
  win?.destroy();
  if (backend) await backend.stop().catch(() => {});
  backend = null;
  app.exit(0);
}

async function resetSignIn() {
  if (!backend) return;
  const r = await dialog.showMessageBox({
    type: 'question',
    title: PRODUCT,
    message: 'Reset your sign-in?',
    detail: 'This removes your password and authenticator app and signs out every device. Your photos, galleries and settings are kept. You then create a new sign-in in the Photo Studio window.',
    buttons: ['Cancel', 'Reset sign-in'],
    defaultId: 0,
    cancelId: 0,
  });
  if (r.response !== 1) return;
  const res = await fetch(`${backend.url}/api/auth/reset`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ setupToken }) });
  if (!res.ok) {
    dialog.showErrorBox(PRODUCT, "Couldn't reset the sign-in. Try again, or restart Photo Studio.");
    return;
  }
  await win?.webContents.session.clearStorageData({ storages: ['cookies'] });
  if (win) void win.loadURL(`${backend.url}/#setup=${setupToken}`);
  showWindow();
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
  if (r.ok) win?.webContents.reload();
}

function buildTray() {
  const image = existsSync(iconPath) ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }) : nativeImage.createEmpty();
  tray = new Tray(image);
  tray.setToolTip(PRODUCT);
  const menu = () =>
    Menu.buildFromTemplate([
      { label: 'Open Photo Studio', click: showWindow },
      { label: 'Open the folder with your images', click: () => void shell.openPath(dirsFor(dataDir).library) },
      { type: 'separator' },
      {
        label: 'Start Photo Studio when I sign in to Windows',
        type: 'checkbox',
        checked: app.getLoginItemSettings().openAtLogin,
        click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--background'] }),
      },
      { label: 'Restore from an export…', click: () => void restoreExport() },
      { label: 'Reset sign-in…', click: () => void resetSignIn() },
      { label: 'Open log folder', click: () => void shell.openPath(dirsFor(dataDir).logs) },
      { type: 'separator' },
      { label: 'Quit Photo Studio', click: () => void quit() },
    ]);
  tray.setContextMenu(menu());
  tray.on('click', showWindow);
  tray.on('right-click', () => tray?.setContextMenu(menu()));
}

async function boot() {
  const settings = await loadSettings();
  if (!smokeTest && !startHidden) showSplash();
  try {
    backend = await startBackend({
      dataDir,
      appDir: app.getAppPath(),
      execPath: process.execPath,
      masterKey: settings.plainMasterKey,
      dbPassword: settings.plainDbPassword,
      setupToken,
      port: settings.port,
      appUrl: settings.appUrl,
    });
    if (backend.port !== settings.port && !settings.appUrl) saveSettings({ port: backend.port });
  } catch (e) {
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
    const state = await fetch(`${backend.url}/api/auth/state`).then((r) => r.json());
    const page = await fetch(`${backend.url}/`).then((r) => r.text());
    const ok = health.ok === true && state.setupInApp === true && page.includes('<div id="root">');
    console.log(`SMOKE ${ok ? 'OK' : 'FAIL'}: health=${JSON.stringify(health)} state=${JSON.stringify(state)} page=${page.length}b`);
    await backend.stop();
    app.exit(ok ? 0 : 1);
    return;
  }

  buildTray();
  splash?.destroy();
  splash = null;
  if (!startHidden) showWindow();
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on('second-instance', showWindow);
  app.on('window-all-closed', () => {
    /* keep running in the tray */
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
