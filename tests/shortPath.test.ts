import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { shortRoot } from '../server/localai/shortPath';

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
