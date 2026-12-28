// Home: the getting-started guide, right-clicking a gallery, and New gallery as a page in the window.
import { expect, test } from '@playwright/test';
import { api, resetData, seedGallery, seedPhotos, sql } from './seed';

test('a new user sees how it works, step by step, until the first gallery', async ({ page }) => {
  await resetData();
  await sql('delete from studio.api_keys');
  await page.goto('/');
  const guide = page.getByRole('region', { name: 'How Photo Studio works' });
  await expect(guide.getByRole('listitem').first()).toHaveAttribute('aria-current', 'step');
  await expect(guide.getByRole('button', { name: 'Upload photos' })).toBeVisible();
  await seedPhotos(2);
  await page.reload();
  await expect(guide.locator('li[aria-current="step"]')).toContainText('Choose how images are made');
  await expect(guide.getByRole('link', { name: 'Set up the free AI' })).toHaveAttribute('href', '/settings/local');
  await expect(guide.getByRole('link', { name: 'Add an API key' })).toHaveAttribute('href', '/settings/keys');
  await seedGallery('First', []);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Galleries' })).toBeVisible();
  await expect(guide).toHaveCount(0);
});

test('right-click a gallery to rename it or delete it (with Undo)', async ({ page }) => {
  await resetData();
  const photos = await seedPhotos(2);
  await seedGallery('Website', photos);
  await page.goto('/');
  const card = page.getByRole('link', { name: 'Website', exact: true });
  await card.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Website actions' });
  await expect(menu.getByRole('menuitem')).toHaveText(['Open', 'Rename', 'Delete']);
  await menu.getByRole('menuitem', { name: 'Rename' }).click();
  const input = page.getByLabel('Gallery name');
  await input.fill('Coaching website');
  await input.press('Enter');
  await expect(page.getByRole('link', { name: 'Coaching website' })).toBeVisible();
  expect((await api('GET', '/api/galleries')).galleries[0].name).toBe('Coaching website');

  // Escape closes the menu; the ⋯ button opens the same one.
  await page.getByRole('link', { name: 'Coaching website' }).click({ button: 'right' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.getByRole('link', { name: 'Coaching website' }).hover();
  await page.getByRole('button', { name: 'More for Coaching website' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog', { name: 'Delete “Coaching website”?' }).getByRole('button', { name: 'Delete gallery' }).click();
  await expect(page.getByRole('link', { name: 'Coaching website' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('link', { name: 'Coaching website' })).toBeVisible();
});

test('new gallery is a page in the window, and the photo count can be typed freely', async ({ page }) => {
  await resetData();
  await seedPhotos(3);
  await page.goto('/');
  await page.getByRole('button', { name: 'New gallery' }).first().click();
  await expect(page).toHaveURL(/\/new$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const form = page.getByRole('region', { name: 'New gallery' });
  await form.getByLabel('What photos do you want?').fill('6 photos of me walking by the sea.');
  const count = form.getByLabel('How many photos');
  await expect(count).toHaveValue('6');
  // Cleared, it stays empty while you type; any number then counts.
  await count.fill('');
  await expect(count).toHaveValue('');
  await count.pressSequentially('25');
  await expect(count).toHaveValue('25');
  await expect(form.getByText('25 photos · ')).toBeVisible();
  // Left empty, it goes back to what the prompt asks for.
  await count.fill('');
  await count.blur();
  await expect(count).toHaveValue('6');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/:\d+\/$/);
});
