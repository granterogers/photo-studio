// Learning a face and body on this PC (simulated runtime), then making a free image with it.
import { expect, test } from '@playwright/test';
import { api, generate, resetData, seedGallery, seedPhotos, waitForJobs } from './seed';

const ME = '00000000-0000-4000-8000-000000000001';

test('set up the free AI, learn a face and body, and make a free image with it', async ({ page }) => {
  test.setTimeout(120_000);
  await resetData();
  const photos = await seedPhotos(10, { approve: 10, active: 4 });

  await page.goto('/settings/local');
  await page.getByRole('button', { name: 'Set it up (free)' }).click();
  await expect(page.getByText('Ready', { exact: true })).toBeVisible({ timeout: 30_000 });

  await page.goto(`/people/${ME}`);
  // The profile is written from the photos at the press of a button (with an online key); typing it is
  // optional and tucked away.
  await expect(page.getByText(/a Google or OpenAI key/)).toBeVisible();
  await page.getByRole('button', { name: 'Change it yourself (optional)' }).click();
  await page.getByLabel('Height', { exact: true }).fill('about 183 cm');
  await page.getByLabel('Build', { exact: true }).fill('lean, athletic build');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.locator('.prompt-preview')).toContainText('about 183 cm tall, lean, athletic build');

  await page.getByRole('button', { name: /Draft it from the photos/ }).click();
  await expect(page.getByRole('region', { name: 'Draft from photos' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Fill in the empty fields' }).click();
  // Fields already typed in are kept.
  await expect(page.getByLabel('Build', { exact: true })).toHaveValue('lean, athletic build');
  await expect(page.getByLabel('Hair', { exact: true })).not.toHaveValue('');
  await page.getByRole('button', { name: 'Save profile' }).click();

  await page.getByRole('button', { name: /^Learn/ }).click();
  await expect(page.getByText('Learned', { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('In use')).toBeVisible();

  const { shots } = await seedGallery('Free images', photos.slice(0, 4));
  await api('PATCH', `/api/shots/${shots[0].id}`, { engine_id: 'local' });
  const plan = (await api('POST', `/api/shots/${shots[0].id}/plan`, { engineIds: ['local'] })).plans[0];
  expect(plan.errors).toEqual([]);
  expect(plan.estimateUsd).toBe(0);
  expect(plan.references).toEqual([]);
  expect(plan.finalPrompt).toContain('about 183 cm tall');
  await generate(shots[0].id, ['local']);
  await waitForJobs();
  const shot = (await api('GET', `/api/galleries/${shots[0].gallery_id}`)).shots[0];
  expect(shot.candidates.length).toBe(1);
  expect(Number(shot.candidates[0].cost_usd ?? 0)).toBe(0);
  expect(Number((await api('GET', '/api/bootstrap')).monthSpend)).toBe(0);
});
