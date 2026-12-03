// Photo Studio's website window: ChatGPT, Gemini, Copilot... opened with your own account, to make an
// image that a shot is waiting for. Photo Studio doesn't drive the website (that's you): it only keeps your
// sign-in (its own browser profile, separate from the studio) and picks up images you download there, or
// send with right-click → "Use this image in Photo Studio", handing them back to the waiting shot.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { BrowserWindow, Menu, dialog, session, shell, type WebContents } from 'electron';
import { WEBSITES } from '../shared/websites';

/** One profile for all the websites: signing in once is remembered (it's in Photo Studio Data\app). */
const PARTITION = 'persist:websites';

interface SiteWindow {
  win: BrowserWindow;
  /** The shot request an image from this window goes to. */
  jobId: string;
}

const windows = new Map<string, SiteWindow>();
let ready = false;

export interface WebsiteHost {
  studioUrl: () => string;
  /** Where downloads wait until they're handed over. */
  tempDir: string;
  icon?: string;
  /** Brings the studio forward after an image arrived. */
  showStudio: () => void;
  log: (line: string) => void;
}

/** The window (and its pop-ups, such as a sign-in) that `wc` belongs to. */
function siteFor(wc: WebContents): SiteWindow | null {
  let w = BrowserWindow.fromWebContents(wc);
  while (w) {
    for (const s of windows.values()) if (s.win === w) return s;
    w = w.getParentWindow();
  }
  return null;
}

/** Websites see an ordinary Chrome, not "Electron" or "Photo Studio" (some refuse sign-in otherwise). */
function plainUserAgent(ua: string) {
  return ua.replace(/\s(Electron|photo-studio|Photo Studio)\/\S+/gi, '').replace(/\s{2,}/g, ' ');
}

async function handOver(host: WebsiteHost, site: SiteWindow, file: string, mime: string) {
  try {
    const bytes = readFileSync(file);
    const type = ['image/png', 'image/jpeg', 'image/webp'].includes(mime) ? mime : 'image/png';
    const res = await fetch(`${host.studioUrl()}/api/jobs/${site.jobId}/image`, { method: 'POST', headers: { 'Content-Type': type }, body: bytes });
    if (res.ok) {
      host.log(`website image handed back to job ${site.jobId}`);
      host.showStudio();
      return;
    }
    const j = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
    const message =
      j.code === 'NOT_WAITING'
        ? 'Photo Studio already has the image for this shot. To add another version, press "Make another version on the website" in Photo Studio first.'
        : (j.message ?? "Photo Studio couldn't take that image.");
    if (!site.win.isDestroyed()) await dialog.showMessageBox(site.win, { type: 'info', title: 'Photo Studio', message });
  } catch (e) {
    host.log(`website image not handed back: ${(e as Error).message}`);
  } finally {
    rmSync(file, { force: true });
  }
}

function setUp(host: WebsiteHost) {
  if (ready) return;
  ready = true;
  const ses = session.fromPartition(PARTITION);
  ses.setUserAgent(plainUserAgent(ses.getUserAgent()));
  // Only what a website for making images needs: the clipboard (pasting photos) and showing pictures.
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'storage-access', 'top-level-storage-access'].includes(permission)));
  ses.on('will-download', (_e, item, wc) => {
    const site = wc ? siteFor(wc) : null;
    const mime = item.getMimeType();
    // Anything other than an image from a website window is saved the normal way (Windows asks where).
    if (!site || !mime.startsWith('image/')) return;
    mkdirSync(host.tempDir, { recursive: true });
    const file = join(host.tempDir, `${randomUUID()}-${item.getFilename().replace(/[^\w.-]/g, '_')}`);
    item.setSavePath(file);
    item.once('done', (_ev, state) => {
      if (state === 'completed') void handOver(host, site, file, mime);
      else rmSync(file, { force: true });
    });
  });
}

/** Opens (or brings forward) the window for `siteId`; images from it go to `jobId`. */
export function openWebsite(host: WebsiteHost, siteId: string, jobId: string) {
  const site = WEBSITES.find((w) => w.id === siteId);
  if (!site?.url) return;
  setUp(host);
  const open = windows.get(siteId);
  if (open && !open.win.isDestroyed()) {
    open.jobId = jobId;
    if (open.win.isMinimized()) open.win.restore();
    open.win.show();
    open.win.focus();
    return;
  }
  const win = new BrowserWindow({
    title: `${site.name} · Photo Studio`,
    width: 1200,
    height: 900,
    autoHideMenuBar: true,
    icon: host.icon,
    backgroundColor: '#262626',
    webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
  });
  const entry: SiteWindow = { win, jobId };
  windows.set(siteId, entry);
  win.on('closed', () => windows.delete(siteId));
  // Sign-in pop-ups (Google, Microsoft...) open as small windows of their own, with the same profile.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!/^https:\/\//.test(url)) return { action: 'deny' };
    return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, parent: win } };
  });
  // Right-click: copy an image, or send it straight to the waiting shot.
  win.webContents.on('context-menu', (_e, p) => {
    const items: Electron.MenuItemConstructorOptions[] = [];
    if (p.mediaType === 'image' && p.srcURL) {
      items.push({ label: 'Use this image in Photo Studio', click: () => win.webContents.downloadURL(p.srcURL) });
      items.push({ label: 'Copy image', click: () => win.webContents.copyImageAt(p.x, p.y) });
      items.push({ type: 'separator' });
    }
    if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    else if (p.selectionText) items.push({ role: 'copy' });
    if (p.linkURL) items.push({ label: 'Open link in my browser', click: () => void shell.openExternal(p.linkURL) });
    items.push({ type: 'separator' }, { label: 'Back', enabled: win.webContents.navigationHistory.canGoBack(), click: () => win.webContents.navigationHistory.goBack() }, { label: 'Reload', click: () => win.webContents.reload() });
    Menu.buildFromTemplate(items).popup({ window: win });
  });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const k = input.key.toLowerCase();
    if (k === 'f5' || ((input.control || input.meta) && k === 'r')) {
      win.webContents.reload();
      e.preventDefault();
    }
  });
  void win.loadURL(site.url);
}
