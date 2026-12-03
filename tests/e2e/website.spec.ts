// Making an image on a website with your own account (ChatGPT, Gemini...): Photo Studio gets the prompt
// and photos ready, waits, and takes the image back. Placeholder images only.
import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { api, placeholder, resetData, seedGallery, seedPhotos, sql } from './seed';

test.beforeEach(async () => {
  await resetData();
  // The test setup turns off everything but the stub engines; these are on by default in the app.
  await sql(`update studio.engine_configs set enabled = true where engine_id like 'web-%'`);
});

test('make it on ChatGPT: copy the prompt, bring the image back, review it as usual', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const photos = await seedPhotos(4);
  const { gallery, shots } = await seedGallery('Website — Spring', photos);
  const shot = shots[0];
  await api('PATCH', `/api/shots/${shot.id}`, { engine_id: 'web-chatgpt' });
  await page.goto(`/galleries/${gallery.id}/shots/${shot.id}`);
  const go = page.getByRole('button', { name: /Make it on the website/ });
  await expect(go).toBeEnabled();
  await expect(go).not.toContainText('$');
  await go.click();

  const panel = page.getByRole('region', { name: 'Make this image on ChatGPT' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Open ChatGPT' })).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Copy photo / })).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Waiting for the image', exact: true })).toBeDisabled();

  await panel.getByRole('button', { name: 'Copy the prompt' }).click();
  await expect(panel.getByRole('button', { name: 'Copied' })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^Create a new photograph \(generate the image itself, don't describe it\), using the 4 photos I've attached/);

  mkdirSync('docs/screenshots', { recursive: true });
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `docs/screenshots/08b-shot-website-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // Bring the image back: the file saved from the website.
  await panel.locator('input[type=file]').setInputFiles({ name: 'chatgpt-image.png', mimeType: 'image/jpeg', buffer: await placeholder(99) });
  await expect(page.getByText('Added the image from ChatGPT as a new version.')).toBeVisible();
  await expect(panel).toHaveCount(0);
  const g = await api('GET', `/api/galleries/${gallery.id}`);
  const s = g.shots.find((x: any) => x.id === shot.id);
  expect(s.status).toBe('pending');
  expect(s.candidates[0]).toMatchObject({ engine_id: 'web-chatgpt', version: 1 });
  expect(Number(s.candidates[0].cost_usd)).toBe(0);
});

test('a waiting shot says so in the gallery, and can be cancelled', async ({ page }) => {
  const photos = await seedPhotos(2);
  const { gallery, shots } = await seedGallery('Website — Spring', photos);
  await api('PATCH', `/api/shots/${shots[0].id}`, { engine_id: 'web-gemini' });
  await api('POST', `/api/shots/${shots[0].id}/generate`, { engineIds: ['web-gemini'], clientKey: `e2e-${Date.now()}` });
  await page.goto(`/galleries/${gallery.id}`);
  const cont = page.getByRole('button', { name: 'Waiting for the image from Google Gemini: continue' });
  await expect(cont).toBeVisible();
  await cont.click();
  const panel = page.getByRole('region', { name: 'Make this image on Google Gemini' });
  await panel.getByRole('button', { name: 'Cancel this one' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Make it on the website/ })).toBeEnabled();
});
