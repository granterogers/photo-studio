import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { STYLE_SUGGESTIONS, currentStyle } from '../shared/constants';
import { db } from '../server/db/pool';
import { stubCalls } from '../server/engines/stub';
import { api, approvedActivePhotos, drain, key, reset, setup } from './helpers';

beforeAll(setup);
beforeEach(reset);

const make = async (text: string, style?: string) => (await api('POST', '/api/galleries/from-prompt', { text, engineId: 'stub', style })).json.gallery;
const detail = async (id: string) => (await api('GET', `/api/galleries/${id}`)).json;

describe('updating a whole gallery', () => {
  it('a new prompt updates its photos in place, adds new ones, removes dropped ones and keeps the style', async () => {
    await approvedActivePhotos(3);
    const g = await make('Short brown hair.\n1. At a desk, head and shoulders\n2. Walking in a park, full body\n3. Coffee cup on a table, no people', 'warm-daylight');
    const before = await detail(g.id);
    expect(before.shots).toHaveLength(3);

    const r = await api('POST', `/api/galleries/${g.id}/reprompt`, { text: 'Long curly red hair.\n1. At a desk, head and shoulders\n2. On a beach at sunset, full body' });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ added: 0, removed: 1, changed: 1 });
    const after = await detail(g.id);
    expect(after.gallery.source_prompt).toContain('Long curly red hair');
    expect(after.gallery.prompt).toContain('Long curly red hair');
    expect(currentStyle(after.gallery.prompt)).toBe('warm-daylight');
    expect(after.gallery.prompt).toContain(STYLE_SUGGESTIONS.find((s) => s.id === 'warm-daylight')!.text);
    expect(after.shots.map((s: any) => s.id)).toEqual(before.shots.slice(0, 2).map((s: any) => s.id));
    expect(after.shots[1].prompt).toContain('beach');

    const more = await api('POST', `/api/galleries/${g.id}/reprompt`, { text: 'Long curly red hair.\n1. At a desk\n2. On a beach\n3. Reading in a library\n4. Cooking in a kitchen' });
    expect(more.json.added).toBe(2);
    expect((await detail(g.id)).shots).toHaveLength(4);
    expect((await api('GET', '/api/prompt-history')).json.prompts[0].text).toContain('Cooking in a kitchen');
    expect((await api('POST', `/api/galleries/${g.id}/reprompt`, { text: '  ' })).status).toBe(400);
    // A different style, or none.
    await api('POST', `/api/galleries/${g.id}/reprompt`, { text: 'Long curly red hair.\n1. At a desk', style: 'coastal' });
    expect(currentStyle((await detail(g.id)).gallery.prompt)).toBe('coastal');
    await api('POST', `/api/galleries/${g.id}/reprompt`, { text: 'Long curly red hair.\n1. At a desk', style: null });
    expect(currentStyle((await detail(g.id)).gallery.prompt)).toBeNull();
  });

  it('remakes every photo, each replacing the current image once it is ready', async () => {
    await approvedActivePhotos(3);
    const g = await make('1. At a desk, head and shoulders\n2. Walking in a park, full body');
    await api('POST', `/api/galleries/${g.id}/generate-missing`, { clientKey: key(), confirm: true });
    await drain();
    const first = await detail(g.id);
    const old = first.shots.map((s: any) => s.candidates.find((c: any) => !c.deleted_at).id);

    const plan = await api('GET', `/api/galleries/${g.id}/remake`);
    expect(plan.json.shots.map((s: any) => s.replaces)).toEqual(old);
    expect((await api('POST', `/api/galleries/${g.id}/remake`, { clientKey: key() })).status).toBe(400);
    const k = key();
    const r = await api('POST', `/api/galleries/${g.id}/remake`, { clientKey: k, confirm: true });
    expect(r.json.jobs).toHaveLength(2);
    // A second click with the same key makes nothing more.
    expect((await api('POST', `/api/galleries/${g.id}/remake`, { clientKey: k, confirm: true })).json.reused).toBe(true);
    // Photos already being made are left alone.
    expect((await api('GET', `/api/galleries/${g.id}/remake`)).json).toMatchObject({ shots: [], busy: 2 });
    await drain();
    const live = (await db().query(
      `select c.id from studio.candidates c join studio.shots s on s.id = c.shot_id where s.gallery_id = $1 and c.deleted_at is null`,
      [g.id],
    )).rows.map((x) => x.id);
    expect(live).toHaveLength(2);
    expect(live.some((id) => old.includes(id))).toBe(false);
  });

  it('lists its reference photos, and an unticked photo is never chosen or sent for it', async () => {
    const ids = await approvedActivePhotos(4);
    const g = await make('1. At a desk, head and shoulders\n2. Walking in a park, full body');
    const refs = await api('GET', `/api/galleries/${g.id}/references`);
    expect(refs.json.portraitCount).toBe(2);
    const used = refs.json.photos.map((p: any) => p.id);
    expect(used.length).toBeGreaterThan(0);
    expect(refs.json.photos.every((p: any) => p.uses > 0 && !p.excluded && p.thumb_url)).toBe(true);

    const off = used[0];
    const put = await api('PUT', `/api/galleries/${g.id}/references`, { excluded: [off] });
    expect(put.status).toBe(200);
    expect(put.json.photos.find((p: any) => p.id === off)).toMatchObject({ excluded: true, uses: 0 });
    const shots = (await detail(g.id)).shots;
    for (const s of shots) {
      expect(s.primary_photo_id).not.toBe(off);
      expect(s.supporting_photo_ids).not.toContain(off);
    }
    // A shot set to the photo by hand is chosen again when it's made, never sent with it.
    await db().query('update studio.shots set primary_photo_id = $2 where id = $1', [shots[0].id, off]);
    await api('POST', `/api/galleries/${g.id}/generate-missing`, { clientKey: key(), confirm: true });
    await drain();
    const sent = await db().query(`select request_snapshot from studio.jobs j join studio.shots s on s.id = j.shot_id where s.gallery_id = $1`, [g.id]);
    expect(sent.rows).toHaveLength(2);
    for (const r of sent.rows) expect(JSON.stringify(r.request_snapshot)).not.toContain(off);
    expect(stubCalls.length).toBe(2);
    // Other galleries still use it.
    expect(ids).toContain(off);
    expect((await api('PUT', `/api/galleries/${g.id}/references`, { excluded: ['nope'] })).status).toBe(400);
    // Ticked again: it can be chosen again (it's listed once a photo uses it).
    const back = await api('PUT', `/api/galleries/${g.id}/references`, { excluded: [] });
    expect(back.json.photos.some((p: any) => p.excluded)).toBe(false);
  });
});
