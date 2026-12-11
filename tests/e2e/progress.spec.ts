// Images being made show how far along they are and about how long is left; waiting ones say where they are in line.
import { expect, test } from '@playwright/test';
import { resetData, seedGallery, seedPhotos, sql } from './seed';

test('each image being made shows % done and time left; the gallery says when all will be ready', async ({ page }) => {
  await resetData();
  const photos = await seedPhotos(3, { approve: 3, active: 3 });
  const { gallery, shots } = await seedGallery('Progress', photos);
  const [prev] = await sql(`select max_concurrency from studio.engine_configs where engine_id = 'stub'`);
  // One at a time, and the image on the go holds that one slot: the queue stands still for the test.
  await sql(`update studio.engine_configs set max_concurrency = 1 where engine_id = 'stub'`);
  try {
    const job = (shot: string, status: string, started: string | null, finished: string | null, created: string) =>
      sql(
        `insert into studio.jobs (shot_id, engine_id, model_id, client_key, request_hash, request_snapshot, status, started_at, finished_at, created_at)
         values ($1, 'stub', 'stub', gen_random_uuid()::text, gen_random_uuid()::text, '{}', $2, now() + $3::interval, now() + $4::interval, now() + $5::interval)`,
        [shot, status, started, finished, created],
      );
    // Recent images took 40 s each.
    for (let i = 0; i < 3; i++) await job(shots[0].id, 'done', `-${600 - i * 45} seconds`, `-${560 - i * 45} seconds`, `-${600 - i * 45} seconds`);
    await job(shots[0].id, 'generating', '-10 seconds', null, '-12 seconds');
    await job(shots[1].id, 'queued', null, null, '-11 seconds');
    await job(shots[2].id, 'queued', null, null, '-10 seconds');

    await page.goto(`/galleries/${gallery.id}`);
    const tiles = page.locator('.shot-tile');
    await expect(tiles.nth(0)).toContainText(/Making with .* · 2\d%/);
    await expect(tiles.nth(0)).toContainText(/about 30 s left/);
    await expect(tiles.nth(0).getByRole('progressbar')).toHaveAttribute('aria-valuenow', /^2\d$/);
    await expect(tiles.nth(1)).toContainText('Waiting its turn · 1 ahead');
    await expect(tiles.nth(1)).toContainText(/Ready in about 1 min/);
    await expect(tiles.nth(2)).toContainText('Waiting its turn · 2 ahead');
    await expect(page.locator('.summary')).toContainText(/all ready in about 2 min/);
    await page.screenshot({ path: 'docs/screenshots/31-progress-1440.png' });
  } finally {
    await sql(`update studio.engine_configs set max_concurrency = $1 where engine_id = 'stub'`, [prev?.max_concurrency ?? 2]);
    await sql(`update studio.jobs set status = 'cancelled' where status in ('queued','generating')`);
  }
});
