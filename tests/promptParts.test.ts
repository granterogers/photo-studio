import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { REFERENCE_LABELS } from '../shared/constants';
import { lookText, ONE_OF_YOU, ONE_OF_YOU_ALONE, openLook, REALISM, type Look } from '../shared/looks';
import { explainPrompt } from '../shared/promptParts';
import { planFromPrompt } from '../shared/promptPlan';
import { db } from '../server/db/pool';
import { api, approvedActivePhotos, reset, setup } from './helpers';

beforeAll(setup);
beforeEach(reset);

const LOOK: Look = { light: 'flat, cloudy-day daylight', camera: 'A candid 35 mm documentary photo', colour: 'muted colour', expression: 'mid-laugh', clothes: 'a grey hoodie' };

describe('the prompt you wrote, and the prompt used', () => {
  it('keeps the prompt a gallery was made from, exactly as written', async () => {
    const text = readFileSync('tests/fixtures/coaching-prompt.txt', 'utf8');
    const { gallery } = (await api('POST', '/api/galleries/from-prompt', { text, engineId: 'stub' })).json;
    const g = (await api('GET', `/api/galleries/${gallery.id}`)).json.gallery;
    expect(g.source_prompt).toBe(text);
    // Galleries made shot by shot have none.
    const other = (await api('POST', '/api/galleries', { name: 'By hand', prompt: 'p', template: 'empty' })).json.gallery;
    expect((await api('GET', `/api/galleries/${other.id}`)).json.gallery.source_prompt).toBe('');
  });

  it('shows each part of the text sent as yours or as added, with all of your words in it', async () => {
    await approvedActivePhotos(3);
    const text = readFileSync('tests/fixtures/coaching-prompt.txt', 'utf8');
    const { gallery } = (await api('POST', '/api/galleries/from-prompt', { text, engineId: 'stub' })).json;
    const shot = (await db().query(`select * from studio.shots where gallery_id = $1 order by position limit 1`, [gallery.id])).rows[0];
    const plan = (await api('POST', `/api/shots/${shot.id}/plan`, { engineIds: ['stub'] })).json.plans[0];
    const gp = (await db().query('select prompt from studio.galleries where id = $1', [gallery.id])).rows[0].prompt;
    const parts = explainPrompt(plan.finalPrompt, gp, shot.prompt);
    expect(parts.find((p) => p.source === 'gallery')?.text).toBe(gp);
    expect(parts.find((p) => p.source === 'shot')?.text).toBe(shot.prompt);
    expect(parts[0]).toMatchObject({ source: 'added', label: 'How to use your photos', text: REFERENCE_LABELS });
    expect(parts.some((p) => p.label === 'Make it look like a real photo' && p.text === REALISM)).toBe(true);
    expect(parts.some((p) => p.label === 'One photo, you in it once' && [ONE_OF_YOU, ONE_OF_YOU_ALONE].includes(p.text))).toBe(true);
    expect(parts.some((p) => p.label === "This shot's look")).toBe(true);
    // Nothing lost or invented: the parts are the whole text sent.
    expect(parts.map((p) => p.text).join('\n\n')).toBe(plan.finalPrompt);
  });

  it("leaves out the parts of a shot's look that your prompt already decides", () => {
    // Clothes and colour set for the whole gallery; light set by the shot.
    const l = openLook(LOOK, { gallery: 'Plain clothes in dark ink, stone or olive tones.', shot: 'Me at a desk. Natural window light.' });
    expect(l).toEqual({ camera: LOOK.camera, expression: LOOK.expression });
    expect(lookText(LOOK, { shot: 'Me from the chest up, slight smile.' })).not.toContain('mid-laugh');
    expect(lookText(LOOK)).toContain('mid-laugh');
    // Light in the gallery prompt alone ("natural light") leaves each shot its own light.
    expect(openLook(LOOK, { gallery: 'Natural light, real places.' }).light).toBe(LOOK.light);
  });

  it('keeps what a "make 8 photos of…" sentence asks to see', () => {
    expect(planFromPrompt('Create 8 photos of me doing yoga on a beach at sunrise.').shots[0].prompt).toBe('Me doing yoga on a beach at sunrise.');
    expect(planFromPrompt('Make 5 photos showing a calm kitchen at dawn, no people.').shots[0].prompt).toBe('A calm kitchen at dawn, no people.');
    // Only the count: left out, as before.
    const p = planFromPrompt('I need 8 placeholder photos of me for my site. Me on a beach.');
    expect(p.shots[0].prompt).toBe('Me on a beach.');
    expect(p.dropped).toEqual(['I need 8 placeholder photos of me for my site.']);
  });
});
