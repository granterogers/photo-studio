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
  await expect(page.getByRole('dialog', { name: 'Settings' }).getByText('Ready', { exact: true })).toBeVisible({ timeout: 30_000 });

  await page.goto(`/people/${ME}`);
  // No written description of the person: their photos are enough.
  await expect(page.getByRole('heading', { name: 'Face and body profile' })).toHaveCount(0);
  await page.getByRole('button', { name: /^Learn/ }).click();
  await expect(page.getByText('Learned', { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('In use')).toBeVisible();

  const { shots } = await seedGallery('Free images', photos.slice(0, 4));
  await api('PATCH', `/api/shots/${shots[0].id}`, { engine_id: 'local' });
  const plan = (await api('POST', `/api/shots/${shots[0].id}/plan`, { engineIds: ['local'] })).plans[0];
  expect(plan.errors).toEqual([]);
  expect(plan.estimateUsd).toBe(0);
  expect(plan.references).toEqual([]);
  expect(plan.finalPrompt).toMatch(/^A real, unretouched photograph of [a-z0-9]+\./);
  await generate(shots[0].id, ['local']);
  await waitForJobs();
  const shot = (await api('GET', `/api/galleries/${shots[0].gallery_id}`)).shots[0];
  expect(shot.candidates.length).toBe(1);
  expect(Number(shot.candidates[0].cost_usd ?? 0)).toBe(0);
  expect(Number((await api('GET', '/api/bootstrap')).monthSpend)).toBe(0);

  // Home shows the personal model and each engine at a glance.
  await page.getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(/\/home$/);
  const model = page.getByRole('article', { name: 'Personal model of you' });
  await expect(model.getByText('In use')).toBeVisible();
  await expect(model.locator('.home-thumbs img')).toHaveCount(1);
  const local = page.getByRole('article', { name: 'Personal model on this PC (free)' });
  await expect(local.getByText('Ready', { exact: true })).toBeVisible();
  await expect(local.getByText('Free', { exact: true }).first()).toBeVisible();
  // Engines switched off are folded away under one line.
  await expect(page.getByRole('article', { name: /OpenAI/ })).toBeHidden();
  await page.getByText(/^Switched off \(\d+\)$/).click();
  await expect(page.getByRole('article', { name: /OpenAI/ }).getByText('Switched off')).toBeVisible();
});
