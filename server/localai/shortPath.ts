// Windows refuses paths longer than 259 characters (unless long paths are switched on, which needs an
// administrator). AI Toolkit's model downloads nest deep inside its folder, with long temporary names, so
// a copy of Photo Studio kept somewhere like Downloads\Photo Studio\ goes over the limit ("No such file or
// directory"). The AI is therefore always reached through a short junction, %LOCALAPPDATA%\PSAI-xxxxxx,
// pointing at Photo Studio Data\local-ai. Nothing moves: the junction is only a shorter way in, and it is
// re-pointed if Photo Studio is moved. Anywhere else, or if the junction can't be made, the real path is used.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';

const same = (a: string, b: string, win: boolean) => (win ? a.toLowerCase() === b.toLowerCase() : a === b);

export function shortRoot(root: string, o: { platform?: string; localAppData?: string; log?: (m: string) => void } = {}): string {
  const platform = o.platform ?? process.platform;
  const base = o.localAppData ?? process.env.LOCALAPPDATA;
  if (platform !== 'win32' || !base) return root;
  const win = process.platform === 'win32';
  const full = resolve(root);
  // One junction per copy of Photo Studio, so two copies never point each other's way.
  const link = join(base, `PSAI-${createHash('sha1').update(full.toLowerCase()).digest('hex').slice(0, 6)}`);
  if (link.length >= full.length) return root;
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
