// Windows refuses paths longer than 259 characters (unless long paths are switched on, which needs an
// administrator). AI Toolkit's model downloads nest deep inside its folder, with long temporary names, so
// a copy of Photo Studio kept somewhere like Downloads\Photo Studio\ goes over the limit ("No such file or
// directory").
//
// shortRoot() (v1.4.65) only added a short junction, %LOCALAPPDATA%\PSAI-xxxxxx, as a shorter way in. That
// is not enough: huggingface_hub resolves the folder it downloads into
// (Path.resolve(), which follows junctions) back to the real, long path, and then writes a temporary file
// whose name it doesn't length-check. So placeLocalAi() (run by the desktop app at start, before any
// Python runs) keeps the folder itself somewhere short and leaves a junction where it used to be.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, parse, resolve } from 'node:path';

/**
 * The longest the free AI's folder can be. The longest path AI Toolkit writes below it is a model
 * download's temporary file, 189 characters:
 *   \ai-toolkit\models\.cache\huggingface\download\split_files\diffusion_models\<28>.<64>.<8>.incomplete
 * Windows allows 259; this leaves 10 to spare.
 */
export const MAX_AI_ROOT = 60;

const shortName = (full: string) => `PSAI-${createHash('sha1').update(full.toLowerCase()).digest('hex').slice(0, 6)}`;
const isLink = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};
const removeLink = (p: string) => {
  try {
    unlinkSync(p);
  } catch {
    rmdirSync(p);
  }
};

/**
 * Makes sure the free AI's folder is short (Windows only). If `root` (Photo Studio Data\local-ai) is too
 * long, the folder is moved, by a rename on the same drive, to %LOCALAPPDATA%\PSAI-xxxxxx, or failing that
 * <drive>:\PSAI-xxxxxx, and `root` becomes a junction to it, so every path that pointed into it still
 * works. Returns the folder's real location. Never throws: if it can't, it leaves things as they are.
 */
export function placeLocalAi(
  root: string,
  o: { platform?: string; localAppData?: string; /** Tests: instead of the drive's top folder. */ driveRoot?: string; log?: (m: string) => void } = {},
): string {
  const platform = o.platform ?? process.platform;
  const full = resolve(root);
  if (platform !== 'win32') return full;
  try {
    // Already placed (or moved along with Photo Studio): it is wherever the junction points.
    if (isLink(full)) {
      const real = realpathSync(full);
      return real;
    }
    if (full.length <= MAX_AI_ROOT) return full;
    const name = shortName(full);
    const drive = parse(full).root;
    const base = o.localAppData ?? process.env.LOCALAPPDATA;
    const targets = [base ? join(base, name) : null, join(o.driveRoot ?? drive, name)].filter(
      (t): t is string => !!t && t.length <= MAX_AI_ROOT && parse(t).root.toLowerCase() === drive.toLowerCase(),
    );
    for (const target of targets) {
      try {
        if (existsSync(target) || isLink(target)) {
          // The junction made by v1.4.65 to v1.4.71 (pointing back here) makes way for the folder itself.
          if (isLink(target)) removeLink(target);
          else if (existsSync(full)) continue; // someone else's folder of that name: leave it alone
        }
        mkdirSync(parse(target).dir, { recursive: true });
        mkdirSync(parse(full).dir, { recursive: true });
        const moved = existsSync(full);
        if (moved) renameSync(full, target);
        else if (!existsSync(target)) mkdirSync(target);
        try {
          symlinkSync(target, full, 'junction');
        } catch (e) {
          if (moved) renameSync(target, full);
          throw e;
        }
        if (moved) repointVenv(full, target);
        o.log?.(`The free AI's folder is now ${target} (${full} leads to it)`);
        return target;
      } catch (e) {
        o.log?.(`Couldn't put the free AI's folder at ${target}: ${(e as Error).message}`);
      }
    }
    return full;
  } catch (e) {
    o.log?.(`Couldn't check the free AI's folder: ${(e as Error).message}`);
    return full;
  }
}

/** The Python environment records where its Python is: point it at the folder's new place. */
function repointVenv(from: string, to: string) {
  for (const env of ['.venv', 'venv']) {
    const cfg = join(to, 'ai-toolkit', env, 'pyvenv.cfg');
    if (!existsSync(cfg)) continue;
    const text = readFileSync(cfg, 'utf8');
    const fixed = text.replace(new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), () => to);
    if (fixed !== text) writeFileSync(cfg, fixed);
  }
}

const same = (a: string, b: string, win: boolean) => (win ? a.toLowerCase() === b.toLowerCase() : a === b);

export function shortRoot(root: string, o: { platform?: string; localAppData?: string; log?: (m: string) => void } = {}): string {
  const platform = o.platform ?? process.platform;
  const base = o.localAppData ?? process.env.LOCALAPPDATA;
  if (platform !== 'win32' || !base) return root;
  const win = process.platform === 'win32';
  const full = resolve(root);
  // Placed somewhere short already (placeLocalAi): use the real folder.
  try {
    const real = realpathSync(full);
    if (real.length <= MAX_AI_ROOT) return real;
  } catch {
    /* not there yet */
  }
  // One junction per copy of Photo Studio, so two copies never point each other's way.
  const link = join(base, shortName(full));
  if (link.length >= root.length) return root;
  try {
    mkdirSync(full, { recursive: true });
    const target = realpathSync(full);
    let exists = false;
    try {
      exists = !!lstatSync(link);
    } catch {
      /* not there yet */
    }
    if (exists) {
      let points: string | null = null;
      try {
        points = realpathSync(link);
      } catch {
        /* a junction to a folder that's gone */
      }
      if (points && same(points, target, win)) return link;
      // Ours, pointing somewhere old: re-point it. A real folder of that name is left alone.
      if (!lstatSync(link).isSymbolicLink()) return root;
      try {
        unlinkSync(link);
      } catch {
        rmdirSync(link);
      }
    }
    mkdirSync(base, { recursive: true });
    symlinkSync(target, link, 'junction');
    return link;
  } catch (e) {
    o.log?.(`Using the full path for the local AI (${(e as Error).message})`);
    return root;
  }
}
