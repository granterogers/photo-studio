import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_AI_ROOT, placeLocalAi, shortRoot } from '../server/localai/shortPath';

describe('the local AI is reached through a short path on Windows', () => {
  const tmp = () => mkdtempSync(join(tmpdir(), 'ps-short-'));

  it('makes a short junction to the AI folder, reuses it, and re-points it if Photo Studio moves', () => {
    const base = tmp();
    const root = join(tmp(), 'Downloads', 'Photo Studio', 'Photo Studio Data', 'local-ai');
    const appData = join(base, 'L');
    const link = shortRoot(root, { platform: 'win32', localAppData: appData });
    expect(link).toMatch(/[\\/]PSAI-[0-9a-f]{6}$/);
    expect(link.length).toBeLessThan(root.length);
    writeFileSync(join(link, 'x.txt'), 'hello');
    expect(readFileSync(join(root, 'x.txt'), 'utf8')).toBe('hello'); // the same folder, nothing moved
    expect(shortRoot(root, { platform: 'win32', localAppData: appData })).toBe(link);
    expect(realpathSync(link)).toBe(realpathSync(root));
    // Another copy of Photo Studio gets its own junction.
    const other = join(tmp(), 'Elsewhere', 'Photo Studio Data', 'local-ai');
    expect(shortRoot(other, { platform: 'win32', localAppData: appData })).not.toBe(link);
  });

  it('uses the real path anywhere else, or when the short one is no shorter', () => {
    const root = join(tmp(), 'local-ai');
    expect(shortRoot(root, { platform: 'linux', localAppData: tmp() })).toBe(root);
    expect(shortRoot('C:\\A', { platform: 'win32', localAppData: 'C:\\Users\\someone\\AppData\\Local' })).toBe('C:\\A');
  });
});

describe('the free AI\'s folder is kept somewhere short (huggingface_hub follows junctions)', () => {
  const tmp = () => mkdtempSync(join(tmpdir(), 'ps-place-'));
  const deep = () => join(tmp(), 'Downloads', 'Photo Studio', 'Photo Studio Data', 'local-ai');

  it("moves a long folder, leaves a junction where it was, and keeps everything in it working", () => {
    const appData = join(tmp(), 'L');
    const root = deep();
    expect(root.length).toBeGreaterThan(MAX_AI_ROOT);
    mkdirSync(join(root, 'ai-toolkit', '.venv'), { recursive: true });
    writeFileSync(join(root, 'ai-toolkit', 'models.txt'), 'weights');
    writeFileSync(join(root, 'ai-toolkit', '.venv', 'pyvenv.cfg'), `home = ${join(root, 'ai-toolkit', '.uv', 'python')}\ninclude-system-site-packages = false\n`);
    const logs: string[] = [];
    const real = placeLocalAi(root, { platform: 'win32', localAppData: appData, driveRoot: appData, log: (m) => logs.push(m) });
    expect(real).toMatch(/[\\/]PSAI-[0-9a-f]{6}$/);
    expect(real.startsWith(appData)).toBe(true);
    expect(real.length).toBeLessThanOrEqual(MAX_AI_ROOT);
    expect(lstatSync(root).isSymbolicLink()).toBe(true);
    expect(lstatSync(real).isSymbolicLink()).toBe(false);
    // The same files, by either path.
    expect(readFileSync(join(root, 'ai-toolkit', 'models.txt'), 'utf8')).toBe('weights');
    expect(readFileSync(join(real, 'ai-toolkit', 'models.txt'), 'utf8')).toBe('weights');
    // Python is looked for in the new place.
    expect(readFileSync(join(real, 'ai-toolkit', '.venv', 'pyvenv.cfg'), 'utf8')).toContain(`home = ${join(real, 'ai-toolkit', '.uv', 'python')}`);
    expect(logs.join(' ')).toContain('is now');
    // Next start: nothing to do. And the runtime uses the short, real folder.
    expect(placeLocalAi(root, { platform: 'win32', localAppData: appData, driveRoot: join(appData, 'drive') })).toBe(realpathSync(real));
    expect(shortRoot(root, { platform: 'win32', localAppData: appData })).toBe(realpathSync(real));
  });

  it('takes the place of the junction earlier versions made (the situation after v1.4.65 to v1.4.71)', () => {
    const appData = join(tmp(), 'L');
    const root = deep();
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'x.txt'), 'kept');
    const oldLink = shortRoot(root, { platform: 'win32', localAppData: appData });
    expect(lstatSync(oldLink).isSymbolicLink()).toBe(true);
    const real = placeLocalAi(root, { platform: 'win32', localAppData: appData, driveRoot: join(appData, 'drive') });
    expect(real).toBe(oldLink);
    expect(lstatSync(real).isSymbolicLink()).toBe(false);
    expect(lstatSync(root).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(root, 'x.txt'), 'utf8')).toBe('kept');
  });

  it('makes a new folder short from the start, and leaves short folders and other systems alone', () => {
    const appData = join(tmp(), 'L');
    const root = deep();
    const real = placeLocalAi(root, { platform: 'win32', localAppData: appData, driveRoot: join(appData, 'drive') });
    expect(existsSync(real)).toBe(true);
    expect(lstatSync(root).isSymbolicLink()).toBe(true);
    const short = join(tmp(), 'ai');
    expect(placeLocalAi(short, { platform: 'win32', localAppData: appData, driveRoot: join(appData, 'drive') })).toBe(short);
    expect(existsSync(short)).toBe(false);
    const linux = deep();
    expect(placeLocalAi(linux, { platform: 'linux', localAppData: appData })).toBe(linux);
  });

  it("doesn't touch someone else's folder of the same name", () => {
    const appData = join(tmp(), 'L');
    const root = deep();
    mkdirSync(root, { recursive: true });
    const taken = join(appData, realName(root));
    mkdirSync(taken, { recursive: true });
    writeFileSync(join(taken, 'theirs.txt'), 'theirs');
    const real = placeLocalAi(root, { platform: 'win32', localAppData: appData, driveRoot: join(appData, 'drive') });
    expect(readFileSync(join(taken, 'theirs.txt'), 'utf8')).toBe('theirs');
    // It goes to the next short place instead (on Windows, the drive's top folder).
    expect(real).toBe(join(appData, 'drive', realName(root)));
    expect(lstatSync(root).isSymbolicLink()).toBe(true);
  });
});

function realName(root: string) {
  // The same name placeLocalAi picks.
  return `PSAI-${createHash('sha1').update(root.toLowerCase()).digest('hex').slice(0, 6)}`;
}
