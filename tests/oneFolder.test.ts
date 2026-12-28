import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../server/db/pool';
import { blobs } from '../server/storage';
import { toolkitEnv } from '../server/localai/toolkit';
import { checkSafetensors } from '../server/storage/checkup';
import { bringTogether, deepest, findOutside, type HomeEnv, type Reg } from '../server/storage/oneFolder';
import { api, reset, setup, testPhoto, upload } from './helpers';

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'ps-one-')));

/** A PC as v1.4.177 left it: the AI kept in %LOCALAPPDATA%\PSAI-…, with uv's leftovers around. */
function oldPc(o: { deep?: number; pad?: number } = {}) {
  const pc = tmp();
  const local = join(pc, 'Local');
  const roaming = join(pc, 'Roaming');
  const profile = join(pc, 'me');
  const temp = join(local, 'Temp');
  const dataDir = join(pc, 'Downloads', 'p'.repeat(o.pad ?? 1), 'Photo Studio', 'Photo Studio Data');
  for (const d of [local, roaming, profile, temp, dataDir]) mkdirSync(d, { recursive: true });
  const real = join(local, 'PSAI-3bf0ef');
  const py = join(real, 'ai-toolkit', '.uv', 'python', 'cpython-3.12.11-windows-x86_64-none');
  const venv = join(real, 'ai-toolkit', '.venv');
  const site = join(venv, 'Lib', 'site-packages');
  mkdirSync(py, { recursive: true });
  mkdirSync(site, { recursive: true });
  writeFileSync(join(py, 'python.exe'), 'python');
  writeFileSync(join(real, 'ai-toolkit', '.uv', 'uv.exe'), 'uv');
  writeFileSync(join(venv, 'pyvenv.cfg'), `home = ${py}\ninclude-system-site-packages = false\n`);
  writeFileSync(join(site, 'sitecustomize.py'), `_DLL_DIRS = ['${join(real, 'ai-toolkit', '.ffmpeg', 'bin')}']\n`);
  writeFileSync(join(real, 'installed.json'), '{"commit":"x"}');
  mkdirSync(join(real, 'models'), { recursive: true });
  writeFileSync(join(real, 'models', 'me.safetensors'), 'learned');
  // uv's link for the minor version, pointing at the exact one by its full path.
  symlinkSync(py, join(real, 'ai-toolkit', '.uv', 'python', 'cpython-3.12-windows-x86_64-none'), 'junction');
  if (o.deep) {
    const d = join(real, 'ai-toolkit', '.venv', 'x'.repeat(o.deep));
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'f'), '');
  }
  const ai = join(dataDir, 'local-ai');
  symlinkSync(real, ai, 'junction');
  // v1.4.65's short way in, pointing at the folder.
  symlinkSync(ai, join(local, 'PSAI-aaaaaa'), 'junction');
  // Someone else's copy of Photo Studio: left alone.
  mkdirSync(join(local, 'PSAI-bbbbbb'));
  // uv's cache, its python3.12.exe link and its registry entry.
  mkdirSync(join(local, 'uv', 'cache', 'wheels'), { recursive: true });
  writeFileSync(join(local, 'uv', 'cache', 'wheels', 'torch.whl'), 'x'.repeat(1000));
  mkdirSync(join(profile, '.local', 'bin'), { recursive: true });
  writeFileSync(join(profile, '.local', 'bin', 'python3.12.exe'), Buffer.concat([Buffer.from('MZ trampoline '), Buffer.from(join(py, 'python.exe'), 'utf16le')]));
  writeFileSync(join(profile, '.local', 'bin', 'python3.11.exe'), 'someone else’s');
  mkdirSync(join(temp, 'aitk_uv_123'));
  // A version before the single file.
  mkdirSync(join(roaming, 'Photo Studio'), { recursive: true });
  writeFileSync(join(roaming, 'Photo Studio', 'Preferences'), '{}');
  const regKeys = new Map([[`HKEY_CURRENT_USER\\Software\\Python\\Astral\\CPython3.12.11`, `    (Default)    REG_SZ    ${py}`]]);
  const calls: string[][] = [];
  const reg: Reg = (args) => {
    calls.push(args);
    if (args[0] === 'query' && /Astral$/.test(args[1])) {
      if (!regKeys.size) return { ok: false, out: 'ERROR: not found' };
      return { ok: true, out: [...regKeys].map(([k, v]) => `\n${k}\\InstallPath\n${v}\n`).join('') };
    }
    if (args[0] === 'query') return { ok: true, out: 'LongPathsEnabled    REG_DWORD    0x0' };
    if (args[0] === 'delete') {
      regKeys.delete(args[1]);
      return { ok: true, out: '' };
    }
    return { ok: false, out: '' };
  };
  const env: HomeEnv = { dataDir, platform: 'win32', localAppData: local, appData: roaming, userProfile: profile, temp, driveRoot: join(pc, 'drive'), reg };
  return { pc, local, roaming, profile, temp, dataDir, ai, real, py, venv, site, env, calls, regKeys };
}

describe('one folder for everything', () => {
  it('finds what older versions left elsewhere on the PC', () => {
    const p = oldPc();
    const found = findOutside(p.env, { measure: true });
    const byKind = (k: string) => found.filter((f) => f.kind === k).map((f) => f.path);
    expect(byKind('ai')).toEqual([p.real]);
    expect(found.find((f) => f.kind === 'ai')!.to).toBe(p.ai);
    expect(byKind('link')).toEqual([join(p.local, 'PSAI-aaaaaa')]);
    expect(byKind('cache')).toEqual([join(p.local, 'uv', 'cache')]);
    expect(byKind('python-link')).toEqual([join(p.profile, '.local', 'bin', 'python3.12.exe')]);
    expect(byKind('registry')).toEqual(['HKEY_CURRENT_USER\\Software\\Python\\Astral\\CPython3.12.11']);
    expect(byKind('temp')).toEqual([join(p.temp, 'aitk_uv_123')]);
    expect(byKind('old-app')).toEqual([join(p.roaming, 'Photo Studio')]);
    expect(found.find((f) => f.id === 'uv-cache')!.bytes).toBe(1000);
    // Not Windows: nothing to bring together.
    expect(findOutside({ ...p.env, platform: 'linux' })).toEqual([]);
  });

  it('brings it all into Photo Studio Data, and the AI keeps working from there', () => {
    const p = oldPc();
    const steps: string[] = [];
    // uv's python.exe names the old place until uv makes it again.
    const ran: string[][] = [];
    let remade = false;
    const run = (cmd: string, args: string[]) => {
      ran.push([cmd, ...args]);
      if (cmd.endsWith('uv.exe')) remade = true;
      return { ok: !cmd.endsWith('python.exe') || remade, out: '' };
    };
    const r = bringTogether(p.env, { onStep: (t) => steps.push(t), longPaths: true, run });
    expect(r.done.filter((d) => !d.ok || d.warning)).toEqual([]);
    const venv = join(p.ai, 'ai-toolkit', '.venv');
    expect(ran).toContainEqual([join(p.ai, 'ai-toolkit', '.uv', 'uv.exe'), 'venv', venv, '--allow-existing', '--offline', '--python', join(p.py.replace(p.real, p.ai), 'python.exe')]);
    expect(ran[ran.length - 1][0]).toBe(join(venv, 'Scripts', 'python.exe'));
    // The AI's folder is now really in Photo Studio's folder, with everything in it.
    expect(lstatSync(p.ai).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(p.ai, 'models', 'me.safetensors'), 'utf8')).toBe('learned');
    expect(existsSync(p.real)).toBe(false);
    // Its Python environment and start-up file name the new place; uv's link points there too.
    const moved = (q: string) => q.replace(p.real, p.ai);
    expect(readFileSync(join(p.ai, 'ai-toolkit', '.venv', 'pyvenv.cfg'), 'utf8')).toContain(`home = ${moved(p.py)}\n`);
    expect(readFileSync(join(p.ai, 'ai-toolkit', '.venv', 'Lib', 'site-packages', 'sitecustomize.py'), 'utf8')).not.toContain(p.real);
    const link = join(p.ai, 'ai-toolkit', '.uv', 'python', 'cpython-3.12-windows-x86_64-none');
    expect(readlinkSync(link)).toBe(moved(p.py));
    expect(readFileSync(join(link, 'python.exe'), 'utf8')).toBe('python');
    // The rest is gone from the user's folders; someone else's things stay.
    expect(existsSync(join(p.local, 'PSAI-aaaaaa'))).toBe(false);
    expect(existsSync(join(p.local, 'PSAI-bbbbbb'))).toBe(true);
    expect(existsSync(join(p.local, 'uv'))).toBe(false);
    expect(existsSync(join(p.profile, '.local', 'bin', 'python3.12.exe'))).toBe(false);
    expect(existsSync(join(p.profile, '.local', 'bin', 'python3.11.exe'))).toBe(true);
    expect(existsSync(join(p.temp, 'aitk_uv_123'))).toBe(false);
    expect(p.regKeys.size).toBe(0);
    expect(p.calls).toContainEqual(['delete', 'HKCU\\Software\\Python\\Astral', '/f']);
    // An older version's files are kept, inside the data folder.
    expect(readFileSync(join(p.dataDir, 'old-files', 'Roaming - Photo Studio', 'Preferences'), 'utf8')).toBe('{}');
    expect(steps.some((s) => s.includes('free AI'))).toBe(true);
    // Nothing is left to bring together, and doing it again changes nothing.
    expect(findOutside(p.env)).toEqual([]);
    expect(bringTogether(p.env, { longPaths: true }).done).toEqual([]);
  });

  it("leaves the AI where it is when its paths would be too long for Windows (long paths off)", () => {
    const p = oldPc({ pad: 30, deep: 220 });
    expect(p.ai.length).toBeGreaterThan(60);
    const r = bringTogether(p.env, { longPaths: false });
    const ai = r.done.find((d) => d.item.kind === 'ai')!;
    expect(ai.ok).toBe(false);
    expect(ai.why).toMatch(/long paths/);
    expect(r.needsLongPaths).toBe(true);
    // Still reached as before; the rest came in.
    expect(lstatSync(p.ai).isSymbolicLink()).toBe(true);
    expect(realpathSync(p.ai)).toBe(p.real);
    expect(existsSync(join(p.local, 'uv'))).toBe(false);
    // With long paths on, it moves.
    expect(bringTogether(p.env, { longPaths: true }).done.find((d) => d.item.kind === 'ai')!.ok).toBe(true);
    expect(deepest(p.ai)).toBeGreaterThan(220);
  });

  it('moves a folder that fits even with long paths off', () => {
    const p = oldPc({ pad: 30 });
    expect(bringTogether(p.env, { longPaths: false }).done.every((d) => d.ok)).toBe(true);
    expect(lstatSync(p.ai).isSymbolicLink()).toBe(false);
  });

  it("doesn't touch uv's cache when the free AI was never set up here", () => {
    const p = oldPc();
    const fresh = join(p.pc, 'Fresh', 'Photo Studio Data');
    mkdirSync(fresh, { recursive: true });
    const found = findOutside({ ...p.env, dataDir: fresh });
    expect(found.map((f) => f.kind).sort()).toEqual(['old-app']);
  });

  it("keeps the AI's tools from writing to the user's folders", () => {
    const env = toolkitEnv('/data/local-ai', { PATH: '/usr/bin', TEMP: '/elsewhere' });
    for (const k of ['UV_CACHE_DIR', 'PIP_CACHE_DIR', 'TORCH_HOME', 'XDG_CACHE_HOME', 'TRITON_CACHE_DIR', 'CUDA_CACHE_PATH', 'TEMP', 'TMP', 'HF_HOME', 'UV_PYTHON_INSTALL_DIR', 'UV_PYTHON_BIN_DIR'])
      expect(env[k], k).toMatch(/^\/data\/local-ai\//);
    expect(env.UV_PYTHON_INSTALL_BIN).toBe('0');
    expect(env.UV_PYTHON_INSTALL_REGISTRY).toBe('0');
    expect(env.PYTHONNOUSERSITE).toBe('1');
  });

  it('tells a whole model file from one cut short', async () => {
    const dir = tmp();
    const header = Buffer.from(JSON.stringify({ __metadata__: {}, w: { dtype: 'F32', shape: [4], data_offsets: [0, 16] } }));
    const len = Buffer.alloc(8);
    len.writeBigUInt64LE(BigInt(header.length));
    const whole = Buffer.concat([len, header, Buffer.alloc(16)]);
    writeFileSync(join(dir, 'ok.safetensors'), whole);
    writeFileSync(join(dir, 'short.safetensors'), whole.subarray(0, whole.length - 4));
    writeFileSync(join(dir, 'junk.safetensors'), Buffer.from('<html>not found</html>'));
    expect(await checkSafetensors(join(dir, 'ok.safetensors'))).toBeNull();
    expect(await checkSafetensors(join(dir, 'short.safetensors'))).toMatch(/cut short/);
    expect(await checkSafetensors(join(dir, 'junk.safetensors'))).toMatch(/damaged/);
    expect(await checkSafetensors(join(dir, 'gone.safetensors'))).toBe('missing');
  });
});

describe('Settings → Storage & backup → One folder', () => {
  beforeAll(setup);
  beforeEach(reset);

  it('checks that every photo the library lists is on disk, and says which are missing', async () => {
    const up = await upload(await testPhoto(901));
    expect(up.status).toBe(200);
    let r = await api('GET', '/api/one-folder');
    expect(r.status).toBe(200);
    expect(r.json.outside).toEqual([]);
    expect(r.json.canBringTogether).toBe(false);
    const lib = r.json.checks.find((c: { id: string }) => c.id === 'library');
    expect(lib.status).toBe('ok');
    // A photo's file goes missing.
    const p = await db().query(`select original_key from studio.photos where deleted_at is null limit 1`);
    await blobs().delete('originals', p.rows[0].original_key);
    r = await api('GET', '/api/one-folder?deep=1');
    const after = r.json.checks.find((c: { id: string }) => c.id === 'library');
    expect(after.status).toBe('problem');
    expect(after.detail).toContain(p.rows[0].original_key);
  });

  it('bringing together needs the Windows app', async () => {
    const r = await api('POST', '/api/one-folder/bring-together');
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.json)).toMatch(/Windows app/);
  });
});
