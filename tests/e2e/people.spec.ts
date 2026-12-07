// Learning a face and body on this PC (simulated runtime), then making a free image with it.
import { expect, test } from '@playwright/test';
import { api, generate, resetData, seedGallery, seedPhotos, sql, until, waitForJobs } from './seed';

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
  await expect(page.getByRole('heading', { name: 'My virtual model', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: /^Build my virtual model/ }).click();
  const card = page.getByRole('region', { name: 'Virtual model' });
  await expect(card.getByText('Ready', { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(card.getByRole('button', { name: /^Rebuild/ })).toBeVisible();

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

  // Home shows my photos, my likeness and my galleries at a glance (no engines).
  await page.getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('region', { name: 'My virtual model' }).getByText('Ready', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'My photos' }).locator('.home-strip img')).toHaveCount(6);
  await expect(page.getByRole('link', { name: 'Free images' })).toBeVisible();
  await expect(page.getByText(/OpenAI|Image engines/)).toHaveCount(0);
  await page.getByRole('link', { name: 'Free images' }).click();
  await expect(page).toHaveURL(/\/galleries\//);
});

test('a build that did not finish shows one clear choice: resume or start over', async ({ page }) => {
  test.setTimeout(120_000);
  await resetData();
  await seedPhotos(10, { approve: 10, active: 4 });
  await api('POST', '/api/local-ai/install');
  await until(async () => (await api('GET', '/api/local-ai')).status === 'ready');
  await api('POST', '/api/local-ai/learning-files');
  await until(async () => (await api('GET', '/api/local-ai')).learnFiles.ready);
  // Two old failures and a newer one stopped at 40%: only the newest counts, and no error text is shown.
  for (const [ago, step] of [['2 days', 0], ['1 day', 0], ['1 hour', 1000]] as const) {
    await sql(
      `insert into studio.person_models (person_id, base_model, trigger_word, photo_ids, steps, progress_step, status, error_message, created_at, updated_at)
       select id, 'Tongyi-MAI/Z-Image-Turbo', trigger_word, (select array_agg(id) from studio.photos where status = 'approved'), 2500, $1, 'failed',
              'python.exe stopped with an error (code 1). The log has the details.', now() - $2::interval, now() - $2::interval
       from studio.people where id = $3`,
      [step, ago, ME],
    );
  }
  await page.goto(`/people/${ME}`);
  const card = page.getByRole('region', { name: 'Virtual model' });
  await expect(card.getByText("Didn't finish")).toBeVisible();
  await expect(card.getByText(/The last build stopped at 40%/)).toBeVisible();
  await expect(page.getByText(/python\.exe/)).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Resume' })).toBeEnabled();
  await card.getByRole('button', { name: 'Start over' }).click();
  await expect(card.getByText('Ready', { exact: true })).toBeVisible({ timeout: 60_000 });
  expect((await api('GET', '/api/people')).people[0].models.map((m: any) => m.status)).toEqual(['ready']);
});
