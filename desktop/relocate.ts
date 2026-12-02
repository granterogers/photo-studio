// Moving Photo Studio's data to the folder next to Photo Studio.exe.
//
// Versions before the single-file Photo Studio.exe kept everything in %LOCALAPPDATA%\Photo Studio. The
// first time the single-file version starts, it moves that here (a rename on the same drive, so it's
// instant; a copy to another drive). The database goes first: if the older Photo Studio is still running
// its database can't be moved, and nothing else is touched. settings.json goes last, so an interrupted
// move simply carries on next time.
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Left behind and not worth moving: the window's browser cache, old logs and old downloaded updates. */
const LEAVE = new Set(['app', 'logs', 'updates']);

export class OldAppRunning extends Error {
  constructor() {
    super('The older Photo Studio is still running.');
  }
}

export function needsMove(from: string, to: string) {
  return from.toLowerCase() !== to.toLowerCase() && existsSync(join(from, 'settings.json')) && !existsSync(join(to, 'settings.json'));
}

/**
 * The keys in settings.json are locked with Windows' data protection through a key Electron keeps in
 * "app\Local State". It must come along, and before Electron starts using its folder (that is, before the
 * app is ready), or the moved settings can't be read. Copied, not moved: it is tiny, and the older Photo
 * Studio may still be running.
 */
export function carryKey(from: string, to: string) {
  const src = join(from, 'app', 'Local State');
  const dest = join(to, 'app', 'Local State');
  if (!existsSync(src) || existsSync(dest)) return false;
  mkdirSync(join(to, 'app'), { recursive: true });
  copyFileSync(src, dest);
  return true;
}

const isEmptyDir = (p: string) => statSync(p).isDirectory() && readdirSync(p).length === 0;

/** Moves everything worth keeping from `from` to `to`. `onStep` gets a line to show while copying. */
export function moveData(from: string, to: string, onStep: (text: string) => void) {
  const names = readdirSync(from).filter((n) => !LEAVE.has(n.toLowerCase()));
  const order = [...names.filter((n) => n === 'database'), ...names.filter((n) => n !== 'database' && n !== 'settings.json'), ...names.filter((n) => n === 'settings.json')];
  for (const name of order) {
    const src = join(from, name);
    const dest = join(to, name);
    if (existsSync(dest)) {
      if (isEmptyDir(dest)) rmSync(dest, { recursive: true });
      else throw new Error(`Both ${src} and ${dest} exist. Keep the one you want, move the other out of the way, and start Photo Studio again.`);
    }
    try {
      renameSync(src, dest);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'EXDEV') {
        // Another drive: copy, then remove the original once the copy is complete.
        onStep(`Copying your ${name === 'library' ? 'photos' : name} to ${to} (first start only; this can take a while)`);
        try {
          cpSync(src, dest, { recursive: true, preserveTimestamps: true, errorOnExist: true, force: false });
        } catch (copyError) {
          rmSync(dest, { recursive: true, force: true });
          throw copyError;
        }
        rmSync(src, { recursive: true, force: true });
      } else if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
        throw new OldAppRunning();
      } else throw e;
    }
  }
  fixPaths(from, to);
  removeLeftovers(from);
}

/** The free image AI's Python environment records where it is: point it at the new place. */
function fixPaths(from: string, to: string) {
  for (const env of ['.venv', 'venv']) {
    const cfg = join(to, 'local-ai', 'ai-toolkit', env, 'pyvenv.cfg');
    if (!existsSync(cfg)) continue;
    const text = readFileSync(cfg, 'utf8');
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const fixed = text.replace(new RegExp(escaped, 'gi'), to);
    if (fixed !== text) writeFileSync(cfg, fixed);
  }
}

/** Removes the old folder once only things not worth keeping are left in it (no-op otherwise). */
export function removeLeftovers(from: string) {
  try {
    if (!existsSync(from) || existsSync(join(from, 'settings.json'))) return;
    if (readdirSync(from).every((n) => LEAVE.has(n.toLowerCase()))) rmSync(from, { recursive: true, force: true, maxRetries: 2 });
  } catch {
    /* a log still open somewhere: tried again next start */
  }
}
