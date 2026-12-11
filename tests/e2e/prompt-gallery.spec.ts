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
  await d.getByLabel('What photos do you want?').fill(PROMPT);
  const list = d.getByRole('region', { name: 'Photos in this gallery' });
  await expect(list.getByRole('listitem')).toHaveCount(8);
  await expect(list).toContainText('about-profile-bw');
  await expect(list).toContainText('Wide · no people');
  await expect(d).toContainText('Left out');
  await d.getByLabel('Made with').selectOption('stub');
  await d.getByRole('button', { name: 'Make images' }).click();

  // A priced engine (the test engine pretends $0.01 an image): the estimate is shown before anything is sent.
  await expect(page.getByRole('heading', { name: 'Coaching website' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Make the missing photos' }).getByRole('button', { name: /Make 8 photos/ }).click();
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

  // The prompt as written is kept with the gallery, and each image shows which parts of the text sent are yours.
  await expect(page.locator('.gallery-prompt').getByText('Your prompt', { exact: true })).toBeVisible();
  await page.locator('.gallery-prompt').getByRole('button', { name: 'Show all' }).click();
  await expect(page.locator('.gallery-prompt .prompt-text')).toHaveText(PROMPT.replace(/\r\n?/g, '\n').trim());
  await page.goto(`/review/${shots[0].candidates[0].id}`);
  if (!(await page.getByText('Prompt used').isVisible())) await page.keyboard.press('i');
  const yours = page.locator('.prompt-part.shot .prompt-block');
  await expect(yours).toHaveText(shots[0].prompt);
  await expect(page.locator('.prompt-part.gallery .prompt-block')).toHaveText(gallery.prompt);
  await expect(page.getByText('Added by Photo Studio: how to use your photos')).toBeVisible();
  await page.locator('.prompt-parts').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'docs/screenshots/09b-prompt-used-1440.png' });
  await page.goto(`/galleries/${g.id}`);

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
  // Every image is kept: just Replace or Delete, right here (nothing to approve, no comparison screen).
  await expect(viewer.getByRole('button', { name: 'Replace' })).toBeVisible();
  await expect(viewer).not.toContainText('Compare with');
  await expect(viewer.getByRole('button', { name: /^(Approve|Reject)/ })).toHaveCount(0);
  await viewer.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText(/Deleted “.*”\./)).toBeVisible();
  await expect(viewer).toContainText('of 7');
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
});

test('a new version: one coloured button installs it, with what\'s new beside it', async ({ page }) => {
  await resetData();
  // As the Windows app sees it once the new version is downloaded (the test server can't install updates).
  const ready = { current: '1.4.0', latest: 'v1.4.99', available: true, status: 'ready', downloadedBytes: 1, totalBytes: 1, notes: 'Every shot gets its own look.\nThe prompt you wrote is kept with the gallery.', url: null, publishedAt: null, checkedAt: null, error: null, canInstall: true, waitingFor: '1 image is still being made. Update once it\'s done.' };
  let installed = false;
  await page.route('**/api/updates', (r) => r.fulfill({ json: installed ? { ...ready, status: 'installing' } : ready }));
  await page.route('**/api/updates/install', (r) => {
    installed = true;
    return r.fulfill({ json: { ...ready, status: 'installing' } });
  });
  await page.goto('/library');
  const button = page.getByRole('button', { name: 'Update v1.4.99 · installs when images are done' });
  await expect(button).toBeVisible();
  await page.getByRole('button', { name: "What's new" }).click();
  await expect(page.getByRole('dialog', { name: "What's new in v1.4.99" })).toContainText('Every shot gets its own look.');
  await page.screenshot({ path: 'docs/screenshots/01b-update-available-1440.png', clip: { x: 0, y: 0, width: 1440, height: 300 } });
  await page.keyboard.press('Escape');
  await button.click();
  expect(installed).toBe(true);
  await expect(page.getByRole('button', { name: 'Restarting on the new version…' })).toBeDisabled();
});
