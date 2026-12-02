import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { carryKey, moveData, needsMove } from '../desktop/relocate';
import { config } from '../server/config';
import { db } from '../server/db/pool';
import { relinkModelFiles } from '../server/localai/service';
import { approvedActivePhotos, reset, setup } from './helpers';

function put(file: string, text = 'x') {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
}

describe('moving the data next to the single-file Photo Studio.exe', () => {
  it('moves photos, database and settings from where older versions kept them, and tidies up', () => {
    const root = mkdtempSync(join(tmpdir(), 'photo-studio-move-'));
    const from = join(root, 'AppData', 'Local', 'Photo Studio');
    const to = join(root, 'Photo Studio', 'Photo Studio Data');
    put(join(from, 'settings.json'), '{"port":8080}');
    put(join(from, 'database', 'PG_VERSION'), '17');
    put(join(from, 'library', 'originals', 'a.jpg'));
    put(join(from, 'local-ai', 'ai-toolkit', '.venv', 'pyvenv.cfg'), `home = ${join(from, 'local-ai', 'ai-toolkit', '.uv', 'python')}\n`);
    put(join(from, 'app', 'Cache', 'x'));
    put(join(from, 'logs', 'server.log'));
    // The new folder already has what this start has written so far.
    put(join(to, 'logs', 'startup.log'));
    mkdirSync(join(to, 'library'), { recursive: true });

    expect(needsMove(from, to)).toBe(true);
    const steps: string[] = [];
    moveData(from, to, (s) => steps.push(s));
    expect(readFileSync(join(to, 'settings.json'), 'utf8')).toBe('{"port":8080}');
    expect(existsSync(join(to, 'database', 'PG_VERSION'))).toBe(true);
    expect(existsSync(join(to, 'library', 'originals', 'a.jpg'))).toBe(true);
    // The private Python is found in its new place.
    expect(readFileSync(join(to, 'local-ai', 'ai-toolkit', '.venv', 'pyvenv.cfg'), 'utf8')).toContain(join(to, 'local-ai', 'ai-toolkit', '.uv', 'python'));
    // Only the browser cache, logs and old downloads were left, so the old folder is gone.
    expect(existsSync(from)).toBe(false);
    expect(needsMove(from, to)).toBe(false);
    expect(steps).toEqual([]); // same drive: a rename, nothing to wait for
  });

  it("brings the key that unlocks the settings, before anything else", () => {
    const root = mkdtempSync(join(tmpdir(), 'photo-studio-move-'));
    const from = join(root, 'old');
    const to = join(root, 'new');
    put(join(from, 'settings.json'));
    put(join(from, 'app', 'Local State'), '{"os_crypt":{"encrypted_key":"old"}}');
    expect(carryKey(from, to)).toBe(true);
    expect(readFileSync(join(to, 'app', 'Local State'), 'utf8')).toContain('"old"');
    expect(existsSync(join(from, 'app', 'Local State'))).toBe(true); // copied: the older app may still be running
    // Never replaces one that's there.
    put(join(to, 'app', 'Local State'), 'new');
    expect(carryKey(from, to)).toBe(false);
    expect(readFileSync(join(to, 'app', 'Local State'), 'utf8')).toBe('new');
  });

  it('never overwrites anything already in the new folder', () => {
    const root = mkdtempSync(join(tmpdir(), 'photo-studio-move-'));
    const from = join(root, 'old');
    const to = join(root, 'new');
    put(join(from, 'settings.json'));
    put(join(from, 'database', 'PG_VERSION'), 'old');
    put(join(to, 'database', 'PG_VERSION'), 'new');
    expect(() => moveData(from, to, () => {})).toThrow(/Both .* exist/);
    expect(readFileSync(join(to, 'database', 'PG_VERSION'), 'utf8')).toBe('new');
    expect(readFileSync(join(from, 'database', 'PG_VERSION'), 'utf8')).toBe('old');
    expect(existsSync(join(from, 'settings.json'))).toBe(true);
  });
});

describe('learned models after the data folder moves', () => {
  beforeAll(setup);
  beforeEach(reset);

  it('points them at the same file in the new place', async () => {
    const file = join(config().LOCAL_AI_DIR, 'models', 'relink-test.safetensors');
    put(file);
    const old = 'C:\\Users\\someone\\AppData\\Local\\Photo Studio\\local-ai\\models\\relink-test.safetensors';
    const missing = 'C:\\Users\\someone\\AppData\\Local\\Photo Studio\\local-ai\\models\\gone.safetensors';
    const [photo] = await approvedActivePhotos(1);
    for (const lora of [old, missing])
      await db().query(
        `insert into studio.person_models (person_id, base_model, trigger_word, photo_ids, steps, status, lora_file)
         select id, 'base', trigger_word, array[$2::uuid], 100, 'failed', $1 from studio.people where id = '00000000-0000-4000-8000-000000000001'`,
        [lora, photo],
      );
    expect(await relinkModelFiles()).toBe(1);
    const rows = (await db().query(`select lora_file from studio.person_models order by lora_file`)).rows.map((r) => r.lora_file);
    expect(rows).toContain(file);
    expect(rows).toContain(missing);
  });
});
