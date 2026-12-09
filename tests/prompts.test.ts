import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_GALLERY_PROMPT, STYLE_SUGGESTIONS, applyStyle, cleanPrompt, currentStyle } from '../shared/constants';
import { parseKeyText } from '../shared/keyfile';
import { api, reset, setup } from './helpers';

describe('style suggestions', () => {
  it('a second suggestion replaces the first and preserves other edits', () => {
    let p = DEFAULT_GALLERY_PROMPT + '\n\nMy own edit at the end.';
    p = applyStyle(p, STYLE_SUGGESTIONS[0].text);
    expect(currentStyle(p)).toBe('warm-daylight');
    p = p.replace('My own edit at the end.', 'My own edit, changed after the style.');
    p = applyStyle(p, STYLE_SUGGESTIONS[2].text);
    expect(currentStyle(p)).toBe('coastal');
    const clean = cleanPrompt(p);
    expect(clean).toContain('My own edit, changed after the style.');
    expect(clean).toContain(STYLE_SUGGESTIONS[2].text);
    expect(clean).not.toContain(STYLE_SUGGESTIONS[0].text);
    expect(clean.startsWith(DEFAULT_GALLERY_PROMPT)).toBe(true);
    expect(cleanPrompt(applyStyle(p, null))).not.toContain(STYLE_SUGGESTIONS[2].text);
  });
});

describe('key file parsing', () => {
  it('parses plain, .env and JSON files', () => {
    expect(parseKeyText('openai', 'sk-abc123456789\n')).toBe('sk-abc123456789');
    expect(parseKeyText('openai', 'A=1\nOPENAI_API_KEY=sk-x123456789')).toBe('sk-x123456789');
    expect(parseKeyText('bfl', '{"BFL_API_KEY":"bfl-1234567890"}')).toBe('bfl-1234567890');
    expect(() => parseKeyText('bfl', '{"OTHER":"x"}')).toThrow(/BFL_API_KEY/);
  });
});

describe('gallery prompt persistence (acceptance 3, server side)', () => {
  beforeAll(setup);
  beforeEach(reset);

  it('the exact prompt with style markers survives and is returned to another session', async () => {
    const prompt = applyStyle(applyStyle(DEFAULT_GALLERY_PROMPT + '\nEdited.', STYLE_SUGGESTIONS[1].text), STYLE_SUGGESTIONS[3].text);
    const draft = await api('PUT', '/api/drafts/new-gallery', { data: { name: 'Spring', prompt, template: 'default' } });
    expect(draft.status).toBe(200);
    expect((await api('GET', '/api/drafts/new-gallery')).json.data.prompt).toBe(prompt);
    const g = await api('POST', '/api/galleries', { name: 'Spring', prompt, template: 'default' });
    const got = await api('GET', `/api/galleries/${g.json.gallery.id}`);
    expect(got.json.gallery.prompt).toBe(prompt);
    expect(got.json.shots).toHaveLength(8);
    expect(got.json.shots[7].kind).toBe('no_person');
    // Draft is cleared once the gallery is created.
    expect((await api('GET', '/api/drafts/new-gallery')).json.data).toBeNull();
  });

  it('an existing-gallery template makes fresh shots with empty history', async () => {
    const g1 = await api('POST', '/api/galleries', { name: 'One', prompt: 'P', template: 'default' });
    const g2 = await api('POST', '/api/galleries', { name: 'Two', prompt: 'P', template: g1.json.gallery.id });
    const a = await api('GET', `/api/galleries/${g1.json.gallery.id}`);
    const b = await api('GET', `/api/galleries/${g2.json.gallery.id}`);
    expect(b.json.shots.map((s: any) => s.name)).toEqual(a.json.shots.map((s: any) => s.name));
    expect(b.json.shots.every((s: any) => s.candidates.length === 0 && s.status === 'missing')).toBe(true);
    expect(new Set([...a.json.shots, ...b.json.shots].map((s: any) => s.id)).size).toBe(16);
  });
});

describe('past prompts', () => {
  beforeAll(setup);
  beforeEach(reset);

  it('keeps every prompt a gallery was made from, newest first, once each, even after the gallery goes', async () => {
    const make = async (text: string, style?: string) => (await api('POST', '/api/galleries/from-prompt', { text, engineId: 'stub', style })).json.gallery;
    const first = await make('Me walking on a beach at sunrise.', 'coastal');
    await make('Me at my desk on a video call.');
    await make('Me walking on a beach at sunrise.', 'coastal');
    let h = (await api('GET', '/api/prompt-history')).json.prompts;
    expect(h.map((p: any) => [p.text, p.used_count])).toEqual([
      ['Me walking on a beach at sunrise.', 2],
      ['Me at my desk on a video call.', 1],
    ]);
    expect(h[0]).toMatchObject({ style: 'coastal', gallery_name: expect.any(String) });
    await api('DELETE', `/api/galleries/${first.id}`);
    expect((await api('GET', '/api/prompt-history')).json.prompts).toHaveLength(2);
    expect((await api('DELETE', `/api/prompt-history/${h[1].id}`)).status).toBe(200);
    expect((await api('DELETE', `/api/prompt-history/${h[1].id}`)).status).toBe(404);
    expect((await api('DELETE', '/api/prompt-history/not-an-id')).status).toBe(404);
    h = (await api('GET', '/api/prompt-history')).json.prompts;
    expect(h.map((p: any) => p.text)).toEqual(['Me walking on a beach at sunrise.']);
  });
});
