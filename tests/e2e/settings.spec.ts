// Settings is a pop-up over the page you were on; Updates checks for a new version (a pretend one here).
import { expect, test } from '@playwright/test';
import { resetData, seedPhotos } from './seed';

test('settings opens as a pop-up and closes back to the same page', async ({ page }) => {
  await resetData();
  await seedPhotos(3, { approve: 3, active: 1 });
  await page.goto('/finished');
  await page.getByRole('link', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/engines$/);
  // The page behind is still there (blurred).
  await expect(page.locator('.settings-overlay')).toHaveCSS('backdrop-filter', /blur/);
  await expect(page.locator('main').getByRole('heading', { name: 'All images', exact: true })).toBeAttached();

  // Switching sections stays in the pop-up; Escape closes it, back to the same page.
  await settings.getByRole('link', { name: 'Appearance' }).click();
  await expect(settings.getByRole('heading', { name: 'Appearance' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await expect(page).toHaveURL(/\/finished$/);

  // Clicking outside closes it too.
  await page.goto('/settings/updates');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
  await expect(page).toHaveURL(/:\d+\/$/);
});

test('check for updates', async ({ page }) => {
  await resetData();
  await page.goto('/library');
  await page.goto('/settings/updates');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings.getByText(/You have Photo Studio v\d+\.\d+\.\d+/)).toBeVisible();
  await settings.getByRole('button', { name: 'Check for updates' }).click();
  await expect(settings.getByText("What's new in v9.9.9")).toBeVisible();
  await expect(settings.getByText('Settings opens as a pop-up.', { exact: false })).toBeVisible();
  // This isn't the Windows app, so it can't install itself (and says so plainly).
  await expect(settings.getByRole('button', { name: 'Update and restart' })).toHaveCount(0);
});

test('error reports: one link opens GitHub with the token filled in', async ({ page }) => {
  await resetData();
  await page.goto('/settings/reports');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const link = settings.getByRole('link', { name: 'Make the token on GitHub' });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', /target_name=granterogers/);
  const href = new URL((await link.getAttribute('href'))!);
  expect(href.origin + href.pathname).toBe('https://github.com/settings/personal-access-tokens/new');
  expect(Object.fromEntries(href.searchParams)).toMatchObject({ target_name: 'granterogers', expires_in: 'none', contents: 'write' });
  await expect(settings.getByText('Only select repositories')).toBeVisible();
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
