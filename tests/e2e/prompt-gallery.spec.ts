// A gallery from one pasted prompt: one photo per numbered item, made straight away on a free engine,
// then browsed one photo at a time. Placeholder images only.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { api, resetData, seedPhotos, until } from './seed';

const PROMPT = readFileSync('tests/fixtures/coaching-prompt.txt', 'utf8');

test('paste a prompt, get a gallery of photos, and browse them', async ({ page }) => {
  test.setTimeout(120_000);
  await resetData();
  await seedPhotos(8, { approve: 8, active: 6 });

  await page.goto('/library');
  await page.getByRole('button', { name: 'New gallery' }).first().click();
  const d = page.getByRole('dialog', { name: 'New gallery' });
  await d.getByLabel('Prompt', { exact: true }).fill(PROMPT);
  const list = d.getByRole('region', { name: 'Photos in this gallery' });
  await expect(list.getByRole('listitem')).toHaveCount(8);
  await expect(list).toContainText('about-profile-bw');
  await expect(list).toContainText('Wide · no people');
  await expect(d).toContainText('Left out');
  await d.getByLabel('Engine').selectOption('stub');
  await d.getByRole('button', { name: 'Create and make 8 photos' }).click();

  // A priced engine (the test engine pretends $0.01 an image): the estimate is shown before anything is sent.
  await expect(page.getByRole('heading', { name: 'Coaching website' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Generate all missing shots' }).getByRole('button', { name: /Generate 8 shots/ }).click();
  const g = (await api('GET', '/api/galleries')).galleries.find((x: any) => x.name === 'Coaching website');
  const { gallery, shots } = await until(async () => {
    const r = await api('GET', `/api/galleries/${g.id}`);
    return r.shots.every((s: any) => s.candidates.length > 0) ? r : null;
  });
  expect(shots.map((s: any) => s.name)).toEqual(['about-portrait', 'about-profile-bw', 'work-call', 'pillar-breathe', 'pillar-move', 'pillar-restore', 'pillar-vitality', 'texture-water']);
  expect(shots.map((s: any) => s.aspect)).toEqual(['portrait', 'portrait', 'landscape', 'square', 'square', 'square', 'square', 'landscape']);
  expect(shots[7].kind).toBe('no_person');
  expect(shots[1].prompt).toMatch(/^Black and white\./);
  expect(gallery.prompt).toContain('real documentary photograph');
  expect(gallery.prompt).not.toContain('one at a time');
  expect(shots.every((s: any) => s.candidates.length === 1)).toBe(true);

  // Browse them one at a time.
  await page.getByRole('button', { name: 'View photos' }).click();
  const viewer = page.getByRole('dialog', { name: 'Photos' });
  await expect(viewer).toContainText('about-portrait');
  await expect(viewer).toContainText('1 of 8');
  await page.keyboard.press('ArrowRight');
  await expect(viewer).toContainText('about-profile-bw');
  await expect(viewer).toContainText('2 of 8');
  await viewer.getByRole('button', { name: 'Previous photo' }).click();
  await page.keyboard.press('ArrowLeft');
  await expect(viewer).toContainText('texture-water');
  await viewer.getByRole('button', { name: 'Keep' }).click();
  await expect(viewer).toContainText('Kept');
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
});
