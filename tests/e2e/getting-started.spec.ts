// The first minutes: add photos, see what to do next, check them one at a time, and be told the next step.
import { expect, test } from '@playwright/test';
import { api, resetData, seedPhotos, sql } from './seed';

test('a new user is always told what to do next', async ({ page }) => {
  await resetData();
  await sql(`delete from studio.api_keys`);
  await page.goto('/library');
  // Nothing yet: step 1 is adding photos.
  await expect(page.getByRole('heading', { name: 'Step 1 of 4: Add 10–20 photos of yourself' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Upload photos' })).toBeVisible();

  // Photos added but not checked: the card says so, in plain words, with one button.
  await seedPhotos(4, { approve: 0, active: 0 });
  await page.reload();
  const card = page.getByRole('region', { name: /Check your 4 new photos/ });
  await expect(card).toBeVisible();
  await expect(card.getByRole('list', { name: 'Getting started' })).toContainText('Add photos of yourself');
  await expect(page.getByText('Not checked yet').first()).toBeVisible();
  await card.getByRole('button', { name: 'Check them now' }).click();

  // One at a time: yes, no, and the framing chips (by mouse and by keyboard).
  const check = page.getByRole('dialog', { name: 'Check your photos' });
  await expect(check.getByText('1 of 4')).toBeVisible();
  await expect(check.getByText('Is this a good, recent photo of you?')).toBeVisible();
  await check.getByRole('button', { name: 'Waist up' }).click();
  await expect(check.getByRole('button', { name: 'Waist up' })).toHaveAttribute('aria-pressed', 'true');
  await check.getByRole('button', { name: /Yes, use it/ }).click();
  await expect(check.getByText('2 of 4')).toBeVisible();
  await check.getByRole('button', { name: /No, skip it/ }).click();
  await expect(check.getByText('3 of 4')).toBeVisible();
  await page.keyboard.press('1');
  await expect(check.getByRole('button', { name: 'Head and shoulders' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('y');
  await expect(check.getByText('4 of 4')).toBeVisible();
  await page.keyboard.press('y');

  // Done: a summary and the next step (choose how images are made).
  await expect(check.getByRole('heading', { name: 'All checked' })).toBeVisible();
  await expect(check.getByText('3 photos will be used; 1 set aside', { exact: false })).toBeVisible();
  await expect(check.getByRole('heading', { name: /Choose how images are made/ })).toBeVisible();
  await expect(check.getByRole('link', { name: 'Set up Free on this PC' })).toBeVisible();

  // Yes means approved and used for making images; the framing was saved.
  const { photos } = await api('GET', '/api/photos');
  expect(photos.filter((p: any) => p.status === 'approved' && p.active)).toHaveLength(3);
  expect(photos.filter((p: any) => p.status === 'rejected')).toHaveLength(1);
  expect(photos.some((p: any) => p.tags.includes('half-body'))).toBe(true);

  await check.getByRole('button', { name: 'Back to my photos' }).click();
  await expect(check).toBeHidden();
  await expect(page.getByRole('region', { name: /Choose how images are made/ })).toBeVisible();
});
