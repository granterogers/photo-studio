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

  // The virtual model is built in Settings → Virtual model, right below the setup. No written description.
  await expect(page.getByRole('heading', { name: 'Face and body profile' })).toHaveCount(0);
  await page.getByRole('button', { name: /^Build my virtual model/ }).click();
  await expect(page.getByRole('banner').getByText(/Building virtual model/)).toBeVisible();
  const card = page.getByRole('region', { name: 'Virtual model' });
  await expect(card.getByText('Ready', { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(card.getByRole('button', { name: /^Rebuild/ })).toBeVisible();
  // Man or woman, read from the photos (simulated) and shown here, where it can be changed (decision 105).
  const youAre = card.getByRole('group', { name: 'You are' });
  await expect(youAre.getByRole('button', { name: 'From the photos: a man' })).toHaveAttribute('aria-pressed', 'true');

  const { shots } = await seedGallery('Free images', photos.slice(0, 4));
  await api('PATCH', `/api/shots/${shots[0].id}`, { engine_id: 'local' });
  const plan = (await api('POST', `/api/shots/${shots[0].id}/plan`, { engineIds: ['local'] })).plans[0];
  expect(plan.errors).toEqual([]);
  expect(plan.estimateUsd).toBe(0);
  expect(plan.references).toEqual([]);
  // Read from the photos (simulated): a man, so drawn as one (decision 105).
  expect(plan.finalPrompt).toMatch(/^A real, unretouched photograph of [a-z0-9]+, a man\./);
  await generate(shots[0].id, ['local']);
  await waitForJobs();
  const shot = (await api('GET', `/api/galleries/${shots[0].gallery_id}`)).shots[0];
  expect(shot.candidates.length).toBe(1);
  expect(Number(shot.candidates[0].cost_usd ?? 0)).toBe(0);
  expect(Number((await api('GET', '/api/bootstrap')).monthSpend)).toBe(0);

  // The main screen: reference photos on the left, galleries on the right. No engines, no menu links.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Reference photos', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Galleries', level: 1 })).toBeVisible();
  await expect(page.getByText(/OpenAI|Image engines/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'My photos' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Free images' }).click();
  await expect(page).toHaveURL(/\/galleries\//);
  // The old address of the virtual model page opens it in Settings.
  await page.goto(`/people/${ME}`);
  await expect(page).toHaveURL(/\/settings\/local$/);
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
  await page.goto('/settings/local');
  const card = page.getByRole('region', { name: 'Virtual model' });
  await expect(card.getByText("Didn't finish")).toBeVisible();
  await expect(card.getByText(/The last build stopped at 40%/)).toBeVisible();
  await expect(page.getByText(/python\.exe/)).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Resume' })).toBeEnabled();
  await card.getByRole('button', { name: 'Start over' }).click();
  await expect(card.getByText('Ready', { exact: true })).toBeVisible({ timeout: 60_000 });
  expect((await api('GET', '/api/people')).people[0].models.map((m: any) => m.status)).toEqual(['ready']);
});

test("a build in progress shows one time left: the trainer's own, not an average since it first started", async ({ page }) => {
  test.setTimeout(120_000);
  await resetData();
  await seedPhotos(10, { approve: 10, active: 4 });
  await api('POST', '/api/local-ai/install');
  await until(async () => (await api('GET', '/api/local-ai')).status === 'ready');
  // Started 3 days ago and stopped in between: an average would say hours; the trainer says 27 minutes.
  await sql(
    `insert into studio.person_models (person_id, base_model, trigger_word, photo_ids, steps, progress_step, status, stage, detail, started_at)
     select id, 'Tongyi-MAI/Z-Image-Turbo', trigger_word, (select array_agg(id) from studio.photos where status = 'approved'), 2500, 2326, 'training',
            'Learning (this takes a few hours; you can keep using Photo Studio)', 'Step 2325 of 2500 (93%) · about 27 min left', now() - interval '3 days'
     from studio.people where id = $1`,
    [ME],
  );
  await page.goto('/settings/local');
  const card = page.getByRole('region', { name: 'Virtual model' });
  await expect(card.getByText('Step 2326 of 2500 · 93% · about 27 min left')).toBeVisible();
  await expect(card.getByText(/min left/)).toHaveCount(1);
  await sql(`delete from studio.person_models`);
});

test('remove the free AI from this PC to get the space back; the virtual model is kept unless asked', async ({ page }) => {
  test.setTimeout(120_000);
  await resetData();
  await seedPhotos(10, { approve: 10, active: 4 });
  await api('POST', '/api/local-ai/install');
  await until(async () => (await api('GET', '/api/local-ai')).status === 'ready');
  await api('POST', '/api/local-ai/learning-files');
  await until(async () => (await api('GET', '/api/local-ai')).learnFiles.ready);
  await api('POST', `/api/people/${ME}/learn`);
  await until(async () => (await api('GET', '/api/people')).people[0].models.some((m: any) => m.in_use), 60_000);

  await page.goto('/settings/local');
  const remove = page.getByRole('region', { name: 'Remove it from this PC' });
  await expect(remove.getByText(/^Using /)).toBeVisible();
  await remove.getByRole('button', { name: 'Remove from this PC' }).click();
  const confirm = page.getByRole('dialog', { name: 'Remove the free image AI from this PC?' });
  await expect(confirm.getByRole('checkbox')).not.toBeChecked();
  await confirm.getByRole('button', { name: 'Remove', exact: true }).click();
  await until(async () => (await api('GET', '/api/local-ai')).status === 'not_installed');
  await expect(page.getByRole('button', { name: 'Set it up (free)' })).toBeVisible();
  expect((await api('GET', '/api/local-ai')).learnFiles.ready).toBe(false);
  // The virtual model was kept (it's small); it's ready to use again once the AI is set up again.
  expect((await api('GET', '/api/people')).people[0].models.map((m: any) => m.status)).toEqual(['ready']);
});
