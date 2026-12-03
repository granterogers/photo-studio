import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CLOTHES, EXPRESSIONS, LIGHTS, lookText, pickLook, type Look } from '../shared/looks';
import { db } from '../server/db/pool';
import { api, approvedActivePhotos, reset, setup } from './helpers';

beforeAll(setup);
beforeEach(reset);

describe('every shot gets its own look', () => {
  it('spreads light, expression and clothes across a gallery before repeating any', () => {
    const looks: Look[] = [];
    for (let i = 0; i < 8; i++) looks.push(pickLook('portrait', looks));
    expect(new Set(looks.map((l) => l.light)).size).toBe(8);
    expect(new Set(looks.map((l) => l.expression)).size).toBe(Math.min(8, EXPRESSIONS.length));
    expect(new Set(looks.map((l) => l.clothes)).size).toBe(8);
    expect(LIGHTS.length).toBeGreaterThanOrEqual(8);
    expect(CLOTHES.length).toBeGreaterThanOrEqual(8);
    // Nothing about a person for a shot without one.
    expect(pickLook('no_person', [])).not.toHaveProperty('expression');
    expect(lookText(looks[0])).toMatch(/^This shot's look, unless the description above says otherwise: Light: /);
  });

  it("gives a new gallery's shots different looks and different main photos, and shuffles on request", async () => {
    await approvedActivePhotos(6);
    const tpl = await api('GET', '/api/gallery-template?template=default');
    const { gallery } = (await api('POST', '/api/galleries', { name: 'Coaching website', prompt: tpl.json.prompt, template: 'default' })).json;
    const shots = (await db().query(`select * from studio.shots where gallery_id = $1 and kind = 'portrait' order by position`, [gallery.id])).rows;
    expect(shots.length).toBeGreaterThan(3);
    expect(new Set(shots.map((s) => s.look.light)).size).toBe(shots.length);
    expect(new Set(shots.map((s) => s.look.clothes)).size).toBe(shots.length);
    // Six photos for more shots than that: each photo leads at most twice, and they all get a turn.
    const mains = shots.map((s) => s.primary_photo_id);
    const counts = [...new Set(mains)].map((id) => mains.filter((m) => m === id).length);
    expect(Math.max(...counts)).toBeLessThanOrEqual(Math.ceil(shots.length / 6));

    const before = shots[0].look;
    const r = await api('POST', `/api/shots/${shots[0].id}/look/shuffle`);
    expect(r.json.shot.look).not.toEqual(before);
    expect(r.json.shot.look.light).not.toBe(before.light);
  });

  it('gives shots made before looks existed one, and a main photo of their own', async () => {
    const ids = await approvedActivePhotos(4);
    const { gallery } = (await api('POST', '/api/galleries', { name: 'Old gallery', prompt: 'Gallery prompt.', template: 'empty' })).json;
    for (const n of ['One', 'Two', 'Three']) await api('POST', `/api/galleries/${gallery.id}/shots`, { name: n, prompt: 'A portrait.', engine_id: 'stub' });
    // As an older version left them: no looks, all leading with the same photo.
    await db().query(`update studio.shots set look = null, primary_photo_id = $2, supporting_photo_ids = '{}' where gallery_id = $1`, [gallery.id, ids[0]]);
    const shots = (await db().query(`select id from studio.shots where gallery_id = $1 order by position`, [gallery.id])).rows;
    for (const s of shots) {
      const plan = await api('POST', `/api/shots/${s.id}/plan`, { engineIds: ['stub'] });
      expect(plan.json.plans[0].finalPrompt).toContain("This shot's look");
      expect(plan.json.plans[0].finalPrompt).toContain('Avoid the glossy, evenly lit, golden look of AI images.');
    }
    const after = (await db().query(`select look, primary_photo_id from studio.shots where gallery_id = $1`, [gallery.id])).rows;
    expect(after.every((s) => s.look)).toBe(true);
    expect(new Set(after.map((s) => s.primary_photo_id)).size).toBe(3);
  });
});
