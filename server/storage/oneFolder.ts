// One folder for everything: whatever Photo Studio keeps lives in "Photo Studio Data" next to
// Photo Studio.exe. Older versions left things elsewhere on the PC:
//   - the free AI's folder, moved to %LOCALAPPDATA%\PSAI-xxxxxx (or <drive>:\PSAI-xxxxxx) to keep its
//     paths under Windows' 259-character limit (v1.4.72 to v1.4.177), with a junction left in its place,
//     and the short junctions of v1.4.65 to v1.4.71;
//   - uv's download cache (%LOCALAPPDATA%\uv\cache, several GB of PyTorch), the python3.12.exe link uv put
//     in %USERPROFILE%\.local\bin and the entry it made in the Windows registry;
//   - the graphics code's kernel cache (%USERPROFILE%\.triton) and the AI installer's temporary folders;
//   - the folders of versions before the single-file Photo Studio.exe (%LOCALAPPDATA%\Photo Studio,
//     %APPDATA%\Photo Studio).
// findOutside() lists them; bringTogether() moves what is worth keeping into the data folder and removes
// the rest (caches, links and leftovers that are only ever re-made). It runs when nothing is using the
// files: the desktop app does it at start, before the database, server and worker are running.
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, statfsSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFile, spawnSync } from 'node:child_process';
import { basename, dirname, join, parse, resolve, sep } from 'node:path';

/**
 * Without Windows' long paths, the AI's folder can be at most this long: the deepest path below it is
 * then still under the limit (MAX_AI_ROOT in v1.4.72 measured it at 189 characters).
 */
export const MAX_AI_ROOT = 60;
/** With long paths off, a folder already set up may move only if its deepest file then stays under this. */
const PATH_LIMIT = 250;

export type OutsideKind = 'ai' | 'link' | 'old-app' | 'cache' | 'python-link' | 'registry' | 'temp';

export interface OutsideItem {
  id: string;
  kind: OutsideKind;
  /** In plain words. */
  label: string;
  /** A folder, a file, or (kind 'registry') a registry key. */
  path: string;
  /** Size on disk, when measured. */
  bytes: number | null;
  /** What bringing everything together does with it. */
  action: 'move' | 'remove';
  /** Where it goes (action 'move'). */
  to?: string;
}

export interface Reg {
  /** Runs reg.exe; `out` is its output. */
  (args: string[]): { ok: boolean; out: string };
}

export interface HomeEnv {
  /** "Photo Studio Data". */
  dataDir: string;
  platform?: string;
  localAppData?: string;
  appData?: string;
  userProfile?: string;
  temp?: string;
  /** Tests: instead of the drive's top folder. */
  driveRoot?: string;
  reg?: Reg;
}

const win = (e: { platform?: string }) => (e.platform ?? process.platform) === 'win32';
const norm = (p: string) => resolve(p.replace(/^\\\\\?\\/, '')).toLowerCase();
const inside = (p: string, dir: string) => {
  const a = norm(p);
  const b = norm(dir);
  return a === b || a.startsWith(b.endsWith(sep) ? b : b + sep);
};
const isLink = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};
const there = (p: string) => existsSync(p) || isLink(p);
/** Removes a link or junction, never what it points to. */
const removeLink = (p: string) => {
  try {
    unlinkSync(p);
  } catch {
    rmdirSync(p);
  }
};
const realOrNull = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

export const aiFolder = (dataDir: string) => join(dataDir, 'local-ai');
const OLD_FILES = 'old-files';

const defaultReg: Reg = (args) => {
  const r = spawnSync('reg', args, { encoding: 'utf8', windowsHide: true, timeout: 20_000 });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};

/** Is Windows' long-path support on? null when it can't be told (or not Windows). */
export function longPathsOn(e: Pick<HomeEnv, 'platform' | 'reg'> = {}): boolean | null {
  if (!win(e)) return null;
  const r = (e.reg ?? defaultReg)(['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem', '/v', 'LongPathsEnabled']);
  if (!r.ok) return false;
  const m = r.out.match(/LongPathsEnabled\s+REG_DWORD\s+0x([0-9a-f]+)/i);
  return m ? parseInt(m[1], 16) === 1 : false;
}

/**
 * Turns on Windows' long-path support (one setting; Windows asks for an administrator's go-ahead).
 * Returns whether it's on afterwards.
 */
export async function turnOnLongPaths(e: Pick<HomeEnv, 'platform' | 'reg'> = {}): Promise<boolean> {
  if (!win(e)) return true;
  const args = ['add', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem', '/v', 'LongPathsEnabled', '/t', 'REG_DWORD', '/d', '1', '/f'].map((a) => `'${a}'`).join(',');
  // Waits (without holding anything else up) while Windows asks; saying no ends it too.
  await new Promise<void>((done) =>
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath reg.exe -ArgumentList ${args} -Verb RunAs -Wait -WindowStyle Hidden`], { windowsHide: true, timeout: 5 * 60_000 }, () =>
      done(),
    ),
  );
  return longPathsOn(e) === true;
}

/** The size of a folder (or file), never following links. */
export function sizeOf(p: string): number {
  let sum = 0;
  const walk = (q: string) => {
    let s;
    try {
      s = lstatSync(q);
    } catch {
      return;
    }
    if (s.isSymbolicLink()) return;
    if (s.isDirectory()) {
      let names: string[] = [];
      try {
        names = readdirSync(q);
      } catch {
        return;
      }
      for (const n of names) walk(join(q, n));
    } else sum += s.size;
  };
  walk(p);
  return sum;
}

/** The longest path below `dir`, counted from (and not including) `dir` itself. */
export function deepest(dir: string): number {
  let max = 0;
  const walk = (q: string, rel: number) => {
    let names: string[] = [];
    try {
      names = readdirSync(q);
    } catch {
      return;
    }
    for (const n of names) {
      const p = join(q, n);
      const len = rel + 1 + n.length;
      if (len > max) max = len;
      try {
        const s = lstatSync(p);
        if (s.isDirectory() && !s.isSymbolicLink()) walk(p, len);
      } catch {
        /* gone */
      }
    }
  };
  walk(dir, 0);
  return max;
}

/** Folders and files named in registry values below Software\Python\Astral, by subkey. */
function astralKeys(e: HomeEnv): { key: string; text: string }[] {
  const r = (e.reg ?? defaultReg)(['query', 'HKCU\\Software\\Python\\Astral', '/s']);
  if (!r.ok) return [];
  const out = new Map<string, string>();
  let current: string | null = null;
  for (const line of r.out.split(/\r?\n/)) {
    const k = line.match(/^(HKEY_CURRENT_USER\\Software\\Python\\Astral\\[^\\]+)/i);
    if (k) {
      current = k[1];
      out.set(current, out.get(current) ?? '');
    } else if (current && line.trim()) out.set(current, `${out.get(current)}\n${line}`);
  }
  return [...out].map(([key, text]) => ({ key, text }));
}

/** Does this text name the AI's folder (where it is now, or one of the places it has been)? */
const mentions = (text: string, paths: string[]) => {
  const t = text.toLowerCase();
  return paths.some((p) => t.includes(p.toLowerCase())) || /[\\/]psai-[0-9a-f]{6}[\\/]ai-toolkit[\\/]/.test(t);
};

/** Does a small file (a launcher or link uv made) name the AI's folder? */
function names(file: string, paths: string[]) {
  try {
    if (isLink(file)) return mentions(readlinkSync(file), paths);
    if (statSync(file).size > 4 * 1024 * 1024) return false;
    const b = readFileSync(file);
    return mentions(`${b.toString('latin1')}\n${b.toString('utf16le')}\n${b.subarray(1).toString('utf16le')}`, paths);
  } catch {
    return false;
  }
}

const SHORT_NAME = /^PSAI-[0-9a-f]{6}$/i;

/** Everything of Photo Studio's that isn't in the data folder (Windows only; empty elsewhere). */
export function findOutside(e: HomeEnv, o: { measure?: boolean } = {}): OutsideItem[] {
  if (!win(e)) return [];
  const items: OutsideItem[] = [];
  const size = (p: string) => (o.measure ? sizeOf(p) : null);
  const ai = aiFolder(e.dataDir);
  // The AI's folder, kept somewhere short with a junction left in its place.
  const aiReal = isLink(ai) ? realOrNull(ai) : null;
  const ours = [ai, ...(aiReal ? [aiReal] : [])];
  if (isLink(ai) && !aiReal) items.push({ id: 'ai-link', kind: 'link', label: 'A shortcut to a free-AI folder that is gone', path: ai, bytes: null, action: 'remove' });
  if (aiReal && !inside(aiReal, e.dataDir)) {
    items.push({ id: 'ai', kind: 'ai', label: "The free AI on this PC (its models, Python and what it learned of you)", path: aiReal, bytes: size(aiReal), action: 'move', to: ai });
  }
  // Short junctions (v1.4.65 to v1.4.71) and folders of that name pointing back at ours.
  const roots = [e.localAppData, e.driveRoot ?? parse(resolve(e.dataDir)).root].filter((r): r is string => !!r);
  for (const r of roots) {
    let entries: string[] = [];
    try {
      entries = readdirSync(r).filter((n) => SHORT_NAME.test(n));
    } catch {
      continue;
    }
    for (const n of entries) {
      const p = join(r, n);
      if (!isLink(p)) continue;
      const to = realOrNull(p);
      if (to === null || ours.some((x) => inside(to, x)) || inside(to, e.dataDir)) {
        items.push({ id: `link:${p}`, kind: 'link', label: "A shortcut to the free AI's folder", path: p, bytes: null, action: 'remove' });
        ours.push(p);
      }
    }
  }
  const aiSetUp = existsSync(join(ai, 'ai-toolkit')) || existsSync(join(ai, 'installed.json'));
  if (aiSetUp) {
    // What uv left outside while setting up the AI's Python.
    if (e.localAppData) {
      const cache = join(e.localAppData, 'uv', 'cache');
      if (existsSync(cache)) items.push({ id: 'uv-cache', kind: 'cache', label: "Downloads kept while setting up the free AI's Python (only a cache)", path: cache, bytes: size(cache), action: 'remove' });
    }
    if (e.userProfile) {
      const bin = join(e.userProfile, '.local', 'bin');
      let files: string[] = [];
      try {
        files = readdirSync(bin).filter((n) => /^python[\d.]*w?\.exe$/i.test(n));
      } catch {
        /* none */
      }
      for (const f of files) {
        const p = join(bin, f);
        if (names(p, ours)) items.push({ id: `bin:${f}`, kind: 'python-link', label: "A link to the free AI's Python", path: p, bytes: null, action: 'remove' });
      }
      const triton = join(e.userProfile, '.triton');
      if (existsSync(triton)) items.push({ id: 'triton', kind: 'cache', label: "The graphics card code the free AI compiled (only a cache)", path: triton, bytes: size(triton), action: 'remove' });
    }
    for (const k of astralKeys(e)) {
      if (mentions(k.text, ours)) {
        items.push({ id: `reg:${k.key}`, kind: 'registry', label: "The free AI's Python, listed in the Windows registry", path: k.key, bytes: null, action: 'remove' });
      }
    }
    if (e.temp) {
      let tmp: string[] = [];
      try {
        tmp = readdirSync(e.temp).filter((n) => /^aitk_/i.test(n));
      } catch {
        /* none */
      }
      for (const n of tmp) items.push({ id: `temp:${n}`, kind: 'temp', label: "A temporary folder left by the free AI's setup", path: join(e.temp, n), bytes: size(join(e.temp, n)), action: 'remove' });
    }
  }
  // Folders of versions before the single-file Photo Studio.exe.
  const old: [string | undefined, string][] = [
    [e.localAppData, 'Local'],
    [e.appData, 'Roaming'],
  ];
  for (const [base, tag] of old) {
    if (!base) continue;
    const p = join(base, 'Photo Studio');
    if (!existsSync(p) || isLink(p) || inside(p, e.dataDir) || inside(e.dataDir, p)) continue;
    items.push({ id: `old:${tag}`, kind: 'old-app', label: 'Files from an older version of Photo Studio', path: p, bytes: size(p), action: 'move', to: join(e.dataDir, OLD_FILES, `${tag} - Photo Studio`) });
  }
  return items;
}

export interface Outcome {
  item: OutsideItem;
  ok: boolean;
  /** Why it was left where it is. */
  why?: string;
  /** Done, but something about it needs a look. */
  warning?: string;
}

export interface BringResult {
  at: string;
  done: Outcome[];
  /** The free AI was left outside because its paths would be too long (long paths off). */
  needsLongPaths?: boolean;
}

/** Moves a folder: a rename on the same drive, else a copy that replaces the original once complete. */
function moveFolder(from: string, to: string, onStep: (t: string) => void) {
  mkdirSync(dirname(to), { recursive: true });
  try {
    renameSync(from, to);
    return;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
  }
  const need = sizeOf(from);
  try {
    const fs = statfsSync(dirname(to));
    if (fs.bavail * fs.bsize < need * 1.02 + 1e9) throw new Error(`Not enough free space on the drive of ${to} (needs ${(need / 1e9).toFixed(1)} GB).`);
  } catch (e) {
    if ((e as Error).message.startsWith('Not enough')) throw e;
  }
  onStep(`Copying ${(need / 1e9).toFixed(1)} GB to ${to} (from another drive; this takes a while)`);
  const part = `${to}.part`;
  rmSync(part, { recursive: true, force: true });
  try {
    cpSync(from, part, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, errorOnExist: true, force: false });
    if (sizeOf(part) !== need) throw new Error('The copy is incomplete.');
    renameSync(part, to);
  } catch (e) {
    rmSync(part, { recursive: true, force: true });
    throw e;
  }
  rmSync(from, { recursive: true, force: true, maxRetries: 2 });
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The ways a folder's path is written inside text files: as is, JSON-escaped, with forward slashes. */
function spellings(p: string): [RegExp, (to: string) => string][] {
  const forms: [string, (t: string) => string][] = [
    [p, (t) => t],
    [p.replace(/\\/g, '\\\\'), (t) => t.replace(/\\/g, '\\\\')],
    [p.replace(/\\/g, '/'), (t) => t.replace(/\\/g, '/')],
  ];
  const seen = new Set<string>();
  return forms.filter(([f]) => !seen.has(f) && !!seen.add(f)).map(([f, conv]) => [new RegExp(escapeRe(f), 'gi'), conv]);
}

/** Small text files below the AI's folder that record where it is. */
function recordingFiles(root: string): string[] {
  const out: string[] = [];
  const add = (dir: string, test: (name: string) => boolean) => {
    try {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        try {
          const s = lstatSync(p);
          if (s.isFile() && s.size < 2 * 1024 * 1024 && test(n)) out.push(p);
        } catch {
          /* gone */
        }
      }
    } catch {
      /* not there */
    }
  };
  add(root, (n) => /\.json$/i.test(n));
  for (const env of ['.venv', 'venv']) {
    const v = join(root, 'ai-toolkit', env);
    add(v, (n) => /\.(cfg|json|txt)$/i.test(n));
    add(join(v, 'Scripts'), (n) => /^activate|^deactivate|\.ps1$|\.bat$/i.test(n));
    add(join(v, 'bin'), (n) => /^activate/i.test(n));
    const sites = [join(v, 'Lib', 'site-packages')];
    try {
      for (const n of readdirSync(join(v, 'lib'))) sites.push(join(v, 'lib', n, 'site-packages'));
    } catch {
      /* Windows layout */
    }
    for (const s of sites) add(s, (n) => /\.pth$/i.test(n) || n === 'sitecustomize.py');
  }
  for (const sub of ['training', 'engine', 'describe']) {
    add(join(root, sub), (n) => /\.(json|ya?ml|txt|toml)$/i.test(n));
    try {
      for (const n of readdirSync(join(root, sub))) add(join(root, sub, n), (m) => /\.(json|ya?ml|toml)$/i.test(m));
    } catch {
      /* none */
    }
  }
  return out;
}

/**
 * After the AI's folder moved from `from` to `to`: the Python environment, its start-up file and saved job
 * files name the old place, and links inside it (uv's Python) point there. Point them at the new one.
 */
export function repoint(from: string, to: string): number {
  let changed = 0;
  const forms = spellings(from);
  for (const f of recordingFiles(to)) {
    try {
      const text = readFileSync(f, 'utf8');
      let fixed = text;
      for (const [re, conv] of forms) fixed = fixed.replace(re, () => conv(to));
      if (fixed !== text) {
        writeFileSync(f, fixed);
        changed++;
      }
    } catch {
      /* unreadable: left as it is */
    }
  }
  // Links within the folder (uv keeps one per Python version) that point at the old place.
  const relink = (dir: string, depth: number) => {
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const n of entries) {
      const p = join(dir, n);
      if (isLink(p)) {
        try {
          const target = readlinkSync(p).replace(/^\\\\\?\\/, '');
          if (inside(target, from)) {
            const rest = resolve(target).slice(resolve(from.replace(/^\\\\\?\\/, '')).length);
            removeLink(p);
            symlinkSync(to + rest, p, 'junction');
            changed++;
          }
        } catch {
          /* left as it is */
        }
      } else if (depth > 0) {
        try {
          if (statSync(p).isDirectory()) relink(p, depth - 1);
        } catch {
          /* gone */
        }
      }
    }
  };
  relink(to, 1);
  relink(join(to, 'ai-toolkit', '.uv', 'python'), 0);
  relink(join(to, 'ai-toolkit', '.venv'), 1);
  return changed;
}

export interface Run {
  (cmd: string, args: string[], env: NodeJS.ProcessEnv): { ok: boolean; out: string };
}

const defaultRun: Run = (cmd, args, env) => {
  const r = spawnSync(cmd, args, { env, encoding: 'utf8', windowsHide: true, timeout: 120_000 });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? r.error.message : ''}`.trim() };
};

/**
 * uv's python.exe in the AI's Python environment is a small launcher with the full path of the Python it
 * starts written inside it, so after a move it points at the old place. uv (kept in the AI's folder) makes
 * new launchers in the same environment, keeping everything installed in it, without the internet.
 * Returns what's wrong, or null.
 */
export function relaunchers(ai: string, run: Run, log: (t: string) => void): string | null {
  const uv = join(ai, 'ai-toolkit', '.uv', 'uv.exe');
  for (const name of ['.venv', 'venv']) {
    const venv = join(ai, 'ai-toolkit', name);
    const cfg = join(venv, 'pyvenv.cfg');
    if (!existsSync(cfg)) continue;
    const python = join(venv, 'Scripts', 'python.exe');
    const home = readFileSync(cfg, 'utf8').match(/^home\s*=\s*(.+?)\s*$/m)?.[1];
    // Fine as it is (made by Python's own venv, which reads pyvenv.cfg).
    if (run(python, ['-I', '-c', 'import sys'], process.env).ok) continue;
    if (!home || !existsSync(uv)) return "its Python's launcher still names the old place; set the free AI up again if it doesn't start";
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      UV_PYTHON_INSTALL_DIR: join(ai, 'ai-toolkit', '.uv', 'python'),
      UV_PYTHON_INSTALL_BIN: '0',
      UV_PYTHON_INSTALL_REGISTRY: '0',
      UV_PYTHON_DOWNLOADS: 'never',
      UV_CACHE_DIR: join(ai, 'cache', 'uv'),
      UV_NO_CONFIG: '1',
    };
    const r = run(uv, ['venv', venv, '--allow-existing', '--offline', '--python', join(home, 'python.exe')], env);
    log(`made new launchers in ${venv}: ${r.ok ? 'ok' : 'failed'} ${r.out.split(/\r?\n/).slice(-3).join(' ')}`);
    const check = run(python, ['-I', '-c', 'import sys; print(sys.prefix)'], process.env);
    if (!check.ok) return `its Python doesn't start yet (${check.out.split(/\r?\n/).pop()}); set the free AI up again`;
  }
  return null;
}

/**
 * Brings everything into the data folder. Nothing may be using the files (the desktop app calls this at
 * start, before the database, server and worker run). Never throws: what can't be done is reported.
 */
export function bringTogether(
  e: HomeEnv,
  o: { onStep?: (t: string) => void; log?: (t: string) => void; longPaths?: boolean | null; /** Tests: instead of starting programs. */ run?: Run } = {},
): BringResult {
  const step = o.onStep ?? (() => {});
  const log = o.log ?? (() => {});
  const result: BringResult = { at: new Date().toISOString(), done: [] };
  const items = findOutside(e);
  const order: OutsideKind[] = ['ai', 'old-app', 'link', 'python-link', 'registry', 'cache', 'temp'];
  items.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const ai = aiFolder(e.dataDir);
  let aiMoved = false;
  for (const item of items) {
    const note = (ok: boolean, why?: string) => {
      result.done.push({ item, ok, why });
      log(`${ok ? 'done' : 'left'}: ${item.action} ${item.path}${item.to ? ` -> ${item.to}` : ''}${why ? ` (${why})` : ''}`);
    };
    try {
      if (item.kind === 'ai') {
        const long = ai.length > MAX_AI_ROOT && (o.longPaths ?? longPathsOn(e)) !== true;
        if (long) {
          const depth = deepest(item.path);
          if (ai.length + 1 + depth > PATH_LIMIT) {
            result.needsLongPaths = true;
            note(false, `its deepest file would be ${ai.length + 1 + depth} characters long, over Windows' limit; turn on long paths or keep Photo Studio in a shorter folder`);
            continue;
          }
        }
        step("Moving the free AI into Photo Studio's folder");
        if (!isLink(ai) && existsSync(ai)) {
          if (readdirSync(ai).length) {
            note(false, `${ai} is already a folder with files in it`);
            continue;
          }
          rmdirSync(ai);
        } else if (isLink(ai)) removeLink(ai);
        try {
          moveFolder(item.path, ai, step);
        } catch (err) {
          // Put the way in back as it was.
          if (!there(ai) && existsSync(item.path)) symlinkSync(item.path, ai, 'junction');
          throw err;
        }
        const fixed = repoint(item.path, ai);
        log(`pointed ${fixed} file(s) and link(s) at ${ai}`);
        aiMoved = true;
        const warning = win(e) ? relaunchers(ai, o.run ?? defaultRun, log) : null;
        result.done.push({ item, ok: true, ...(warning ? { warning } : {}) });
        log(`done: move ${item.path} -> ${ai}${warning ? ` (${warning})` : ''}`);
      } else if (item.kind === 'old-app') {
        step('Moving files from an older version of Photo Studio');
        const to = item.to!;
        if (there(to)) {
          note(false, `${to} is already there`);
          continue;
        }
        moveFolder(item.path, to, step);
        note(true);
      } else if (item.kind === 'link') {
        removeLink(item.path);
        note(true);
      } else if (item.kind === 'python-link') {
        rmSync(item.path, { force: true });
        const bin = dirname(item.path);
        for (const d of [bin, dirname(bin)]) {
          try {
            if (!readdirSync(d).length) rmdirSync(d);
          } catch {
            /* not empty */
          }
        }
        note(true);
      } else if (item.kind === 'registry') {
        const r = (e.reg ?? defaultReg)(['delete', item.path, '/f']);
        if (!r.ok) {
          note(false, r.out.trim() || 'reg.exe refused');
          continue;
        }
        note(true);
      } else {
        step(`Removing ${basename(item.path)} (${item.kind === 'cache' ? 'a cache' : 'temporary files'})`);
        rmSync(item.path, { recursive: true, force: true, maxRetries: 2 });
        if (item.id === 'uv-cache') {
          try {
            if (!readdirSync(dirname(item.path)).length) rmdirSync(dirname(item.path));
          } catch {
            /* uv keeps other things there */
          }
        }
        note(true);
      }
    } catch (err) {
      note(false, (err as Error).message);
    }
  }
  // Astral's key, once nothing of uv's is left in it.
  if (result.done.some((d) => d.item.kind === 'registry' && d.ok) && !astralKeys(e).length) (e.reg ?? defaultReg)(['delete', 'HKCU\\Software\\Python\\Astral', '/f']);
  if (aiMoved) log(`the free AI is now in ${ai}`);
  return result;
}

/** Clears the temporary folders Photo Studio gives its programs (at start, when nothing is using them). */
export function clearTemp(dirs: string[]) {
  for (const d of dirs) {
    try {
      for (const n of readdirSync(d)) rmSync(join(d, n), { recursive: true, force: true });
    } catch {
      /* not there yet, or in use */
    }
  }
}

export const REQUEST_FILE = 'bring-together.json';
export const RESULT_FILE = 'brought-together.json';
