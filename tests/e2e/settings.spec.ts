// Settings is a page in the window; the top bar has Home, New gallery, Check for updates, the theme and Settings.
import { expect, test } from '@playwright/test';
import { api, resetData, seedGallery, seedPhotos } from './seed';

test('settings is a page in the window, with five sections; Home goes back', async ({ page }) => {
  await resetData();
  await seedPhotos(3, { approve: 3, active: 1 });
  await page.goto('/finished');
  await page.getByRole('link', { name: 'Settings' }).click();
  const settings = page.getByRole('region', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/engines$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(settings.getByRole('navigation', { name: 'Settings sections' }).getByRole('link')).toHaveText(['Engines', 'Virtual model', 'API keys', 'Spending', 'Storage & backup']);
  // Sections that went: trash is a button in Storage now; the rest go to Engines.
  await page.goto('/settings/trash');
  await expect(page).toHaveURL(/\/settings\/storage$/);
  await page.goto('/settings/likeness');
  await expect(page).toHaveURL(/\/settings\/engines$/);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(/:\d+\/$/);
  await expect(page.getByRole('heading', { name: 'Galleries' })).toBeVisible();
});

test('check for updates and the theme, from the top bar', async ({ page }) => {
  await resetData();
  await page.goto('/');
  await page.getByRole('button', { name: 'Check for updates' }).click();
  // A pretend newer version; this isn't the Windows app, so it says it can't install itself.
  await expect(page.getByText(/v9\.9\.9 is available\. Updates install themselves only in the Windows app/)).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Switch to the light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Switch to the dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('empty trash: one button removes everything deleted', async ({ page }) => {
  await resetData();
  const photos = await seedPhotos(3, { approve: 3, active: 1 });
  await seedGallery('Old gallery', photos.slice(0, 1)).then((r) => api('DELETE', `/api/galleries/${r.gallery.id}`));
  await api('DELETE', `/api/items/photo/${photos[2]}`);
  await page.goto('/settings/storage');
  const card = page.getByRole('region', { name: 'Trash' });
  await expect(card.getByText(/^2 items/)).toBeVisible();
  await card.getByRole('button', { name: 'Empty trash' }).click();
  await page.getByRole('dialog', { name: 'Empty the trash?' }).getByRole('button', { name: 'Empty trash' }).click();
  await expect(card.getByText('Empty', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Empty trash' })).toBeDisabled();
  expect((await api('GET', '/api/trash')).items).toHaveLength(0);
});

test('one folder for everything: where it all is, and a check that every file is there', async ({ page }) => {
  await resetData();
  await seedPhotos(2, { approve: 2, active: 1 });
  await page.goto('/library');
  await page.goto('/settings/storage');
  const card = page.getByRole('region', { name: 'One folder for everything' });
  await expect(card.getByText('All in one folder')).toBeVisible();
  await expect(card.getByText(/are all kept in/)).toBeVisible();
  // Nothing elsewhere here, so nothing to bring together.
  await expect(card.getByRole('button', { name: 'Bring everything into this folder' })).toHaveCount(0);
  await expect(card.getByText('Quick check')).toBeVisible();
  await expect(card.locator('.check-list li', { hasText: 'Photos and images' })).toContainText('OK');
  await card.getByRole('button', { name: 'Check everything' }).click();
  await expect(card.getByText('Every file checked')).toBeVisible();
  await expect(card.locator('.check-list li', { hasText: 'Photos and images' })).toContainText(/All \d+ files the library lists are here/);
  await expect(card.getByRole('button', { name: 'Check again' })).toBeVisible();
});
