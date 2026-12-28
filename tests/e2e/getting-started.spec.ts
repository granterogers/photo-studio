// The first minutes: add photos, see what to do next. Photos are used as soon as they're added; you delete
// the ones you don't want.
import { expect, test } from '@playwright/test';
import { api, resetData, seedPhotos, sql } from './seed';

test('a new user is always told what to do next, and photos are used as soon as they are added', async ({ page }) => {
  await resetData();
  await sql(`delete from studio.api_keys`);
  await page.goto('/library');
  // Nothing yet: step 1 is adding photos.
  const guide = page.getByRole('region', { name: 'How Photo Studio works' });
  await expect(guide.locator('li[aria-current="step"]')).toContainText('Add photos of yourself');
  await expect(guide.getByRole('button', { name: 'Upload photos' })).toBeVisible();

  // Photos added: no checking step, they're used straight away, and the next step is how images are made.
  await seedPhotos(4, { approve: 0, active: 0 });
  await page.reload();
  await expect(guide.locator('li[aria-current="step"]')).toContainText('Choose how images are made');
  await expect(guide.getByRole('link', { name: 'Set up the free AI' })).toBeVisible();
  await expect(page.getByText('4 photos', { exact: true })).toBeVisible();
  const grid = page.getByLabel('Photos', { exact: true });
  await expect(grid.getByRole('button')).toHaveCount(4);
  // Nothing to say about each photo: no Approved, In use or To check.
  for (const word of ['Approved', 'In use', 'To check']) await expect(page.getByText(word, { exact: true })).toHaveCount(0);
  expect((await api('GET', '/api/photos')).photos.every((p: any) => p.status === 'approved')).toBe(true);

  // Don't want one? Delete it.
  await grid.getByRole('button').first().click();
  const panel = page.getByRole('complementary', { name: 'Photo details' });
  await expect(panel.getByRole('button', { name: /use this photo|use it/i })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog', { name: 'Delete this photo?' }).getByRole('button', { name: 'Move to trash' }).click();
  await expect(page.getByText('3 photos', { exact: true })).toBeVisible();
  await expect(grid.getByRole('button')).toHaveCount(3);
});
