// Screenshot review (§3.7): every screen in its key states at phone, laptop and 4K sizes.
// Output: docs/screenshots/<state>-<width>.png. Placeholder images only.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { E2E } from './env';
import { api, clientKey, generate, resetData, seedGallery, seedPhotos, sql, waitForJobs } from './seed';

const SIZES = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
];
const OUT = 'docs/screenshots';
mkdirSync(OUT, { recursive: true });

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  // Wait for visible images (lazy ones below the fold never load, so they're skipped), fonts, then a frame.
  await page.evaluate(async () => {
    await document.fonts.ready;
    const visible = [...document.images].filter((i) => {
      const r = i.getBoundingClientRect();
      return r.bottom > 0 && r.top < innerHeight && r.width > 0;
    });
    const loads = visible.map((i) => (i.complete ? null : new Promise((r) => { i.addEventListener('load', r); i.addEventListener('error', r); })));
    await Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, 5000))]);
  });
  await page.waitForTimeout(200);
}

/** Visit `path` at each size (optionally only some), run `prepare`, and save a screenshot. */
async function shoot(page: Page, name: string, path: string, prepare?: (page: Page, w: number) => Promise<void>, only?: number[]) {
  for (const size of SIZES.filter((s) => !only || only.includes(s.width))) {
    await page.setViewportSize(size);
    await page.goto(path);
    await settle(page);
    if (prepare) await prepare(page, size.width);
    await settle(page);
    await page.screenshot({ path: `${OUT}/${name}-${size.width}.png` });
  }
}

test.describe.configure({ mode: 'serial' });

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test('sign in', async ({ page }) => {
    await shoot(page, '01-sign-in', '/', async (p) => {
      await expect(p.getByRole('button', { name: 'Continue' })).toBeVisible();
    });
    await shoot(page, '01b-sign-in-wrong-password', '/', async (p) => {
      await p.getByLabel('Email').fill(E2E.email);
      await p.getByLabel('Password').fill('not the password');
      await p.getByRole('button', { name: 'Continue' }).click();
      await expect(p.getByText(/don't match/)).toBeVisible();
    }, [390, 1440]);
  });
});

test.describe('two-step code', () => {
  test.use({ storageState: E2E.aal1StateFile });
  test('enter code', async ({ page }) => {
    await shoot(page, '02-two-step-code', '/', async (p) => {
      await expect(p.getByText(/authenticator/i).first()).toBeVisible();
    }, [390, 1440]);
  });
});

test('empty workspace', async ({ page }) => {
  await resetData();
  await shoot(page, '03-library-empty', '/library');
  await shoot(page, '03b-menu-drawer', '/library', async (p) => {
    await p.getByRole('button', { name: 'Open menu' }).click();
  }, [390]);
  await shoot(page, '04-new-gallery', '/library', async (p, w) => {
    if (w < 1024) {
      await p.getByRole('button', { name: 'Open menu' }).click();
    }
    await p.getByRole('button', { name: 'New gallery' }).first().click();
    const d = p.getByRole('dialog', { name: 'New gallery' });
    await d.getByLabel('Name').fill('Website — Spring');
    await d.getByRole('button', { name: /^Cool coastal daylight/ }).click();
    await expect(d.getByText('Draft saved')).toBeVisible();
  });
});

test('populated workspace', async ({ page }) => {
  test.setTimeout(240_000);
  await resetData();
  // Core photos: 12 uploaded, 9 approved, 6 active, the last one low resolution.
  const photos = await seedPhotos(12, { approve: 9, active: 6, lowRes: true });
  const { gallery, shots } = await seedGallery('Website — Spring', photos.slice(0, 6));
  await api('PATCH', `/api/galleries/${gallery.id}`, { prompt: (await api('GET', `/api/galleries/${gallery.id}`)).gallery.prompt });

  // Shot 1: three versions — one approved, one rejected, one pending
  for (let i = 0; i < 3; i++) {
    await generate(shots[0].id);
    await waitForJobs();
  }
  let c1 = (await api('GET', `/api/galleries/${gallery.id}`)).shots[0].candidates;
  await api('POST', `/api/candidates/${c1[0].id}/approve`);
  await api('POST', `/api/candidates/${c1[1].id}/reject`, { reasons: ['hairline', 'age'] });
  // Shots 2–4: approved; shot 5 pending; shot 8 (no person) approved
  for (const i of [1, 2, 3, 7]) {
    await generate(shots[i].id);
    await waitForJobs();
    const c = (await api('GET', `/api/galleries/${gallery.id}`)).shots[i].candidates[0];
    await api('POST', `/api/candidates/${c.id}/approve`);
  }
  await generate(shots[4].id);
  await waitForJobs();
  // Shot 6: comparison across three stub engines
  await api('PATCH', `/api/shots/${shots[5].id}`, { supporting_photo_ids: photos.slice(1, 4) });
  await generate(shots[5].id, ['stub', 'stub-b', 'stub-compact'], true);
  await waitForJobs();
  // Shot 7: one generating, and a failed job on shot 5 to show the error state
  await sql(
    `insert into studio.jobs (shot_id, engine_id, model_id, client_key, request_hash, request_snapshot, status, estimated_cost_usd, started_at)
     values ($1, 'stub', 'stub-1', $2, 'hash-gen-demo', '{}', 'generating', 0.01, now())`,
    [shots[6].id, clientKey()],
  );
  // Publish one finished image
  const fin = (await api('GET', '/api/finished')).images;
  await api('POST', `/api/finished/${fin[1].id}/publish`);

  const g = `/galleries/${gallery.id}`;
  const pendingOne = (await api('GET', `/api/galleries/${gallery.id}`)).shots[0].candidates.find((c: any) => c.status === 'pending');
  const compare = (await api('GET', `/api/galleries/${gallery.id}`)).shots[5].candidates[0];

  await shoot(page, '05-library', '/library');
  await shoot(page, '06-photo-panel', `/library/${photos[0]}`);
  await shoot(page, '06b-photo-low-res', `/library/${photos[11]}`, undefined, [1440]);
  await shoot(page, '07-gallery', g);
  await shoot(page, '08-shot-editor', `${g}/shots/${shots[0].id}`);
  await shoot(page, '10-generate-missing', g, async (p) => {
    await p.getByRole('button', { name: /Generate all missing/ }).click();
  }, [390, 1440]);
  await shoot(page, '11-loupe', `/review/${pendingOne.id}`);
  await shoot(page, '11b-loupe-flip', `/review/${pendingOne.id}`, async (p) => {
    await p.keyboard.down(' ');
  }, [1440]);
  await page.keyboard.up(' ');
  await shoot(page, '11c-loupe-zoom', `/review/${pendingOne.id}`, async (p) => {
    for (let i = 0; i < 4; i++) await p.keyboard.press('+');
  }, [1440, 2560]);
  await shoot(page, '12-loupe-details', `/review/${pendingOne.id}`, async (p) => {
    await p.keyboard.press('i');
  });
  await shoot(page, '13-loupe-comparison', `/review/${compare.id}`);
  await shoot(page, '14-finished', '/finished');
  await shoot(page, '15-finished-panel', `/finished/${fin[1].id}`);

  // Errors: an engine that can't take this many photos (blocked, never trimmed)
  await api('PATCH', `/api/shots/${shots[1].id}`, { engine_id: 'stub-compact', supporting_photo_ids: photos.slice(1, 6) });
  await shoot(page, '16-shot-error-limit', `${g}/shots/${shots[1].id}`);
  await shoot(page, '09-compare-dialog', `${g}/shots/${shots[1].id}`, async (p) => {
    await p.getByRole('button', { name: 'Compare engines' }).click();
    await expect(p.getByRole('dialog', { name: /Compare engines/ })).toBeVisible();
    await p.getByLabel(/Stub engine B/).check();
    await expect(p.getByText(/can't take this selection/)).toBeVisible();
  });
  // Limit reached: 16 active and an attempt at a 17th
  const more = await seedPhotos(11, { approve: 11, active: 0, offset: 20 });
  for (const id of [...photos.slice(6, 9), ...more.slice(0, 7)]) await api('PATCH', `/api/photos/${id}`, { active: true });
  await shoot(page, '17-active-limit', `/library/${more[8]}`, async (p) => {
    await p.locator('label.toggle', { hasText: 'Active for generation' }).click();
    await expect(p.getByText(/16 of 16 photos are active/)).toBeVisible();
    await p.getByText(/16 of 16 photos are active/).scrollIntoViewIfNeeded();
  });
  // Spending cap reached
  await api('PATCH', '/api/settings', { monthly_cap_usd: 0.05 });
  await shoot(page, '18-cap-reached', g);
  await shoot(page, '19-settings-spending', '/settings/spending');
  await api('PATCH', '/api/settings', { monthly_cap_usd: null });

  for (const tab of ['engines', 'keys', 'likeness', 'storage', 'trash', 'security']) {
    await shoot(page, `20-settings-${tab}`, `/settings/${tab}`, undefined, tab === 'engines' || tab === 'keys' ? undefined : [390, 1440]);
  }
});
