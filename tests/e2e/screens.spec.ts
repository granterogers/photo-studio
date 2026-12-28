// Screenshot review (§3.7): every screen in its key states at phone, laptop and 4K sizes.
// Output: docs/screenshots/<state>-<width>.png. Placeholder images only.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { E2E } from './env';
import { api, clientKey, generate, resetData, seedGallery, seedPhotos, sql, until, waitForJobs } from './seed';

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

test('empty workspace', async ({ page }) => {
  await resetData();
  await shoot(page, '03-library-empty', '/');
});

test('getting started: what to do next', async ({ page }) => {
  await resetData();
  await sql(`delete from studio.api_keys`);
  await seedPhotos(6, { approve: 0, active: 0 });
  await shoot(page, '03c-next-step', '/library', undefined, [390, 1440]);
});

test('populated workspace', async ({ page }) => {
  test.setTimeout(240_000);
  await resetData();
  // Reference photos: 12 uploaded, 9 approved, 6 active, the last one low resolution.
  const photos = await seedPhotos(12, { approve: 9, active: 6, lowRes: true });
  const { gallery, shots } = await seedGallery('Website — Spring', photos.slice(0, 6));
  await api('PATCH', `/api/galleries/${gallery.id}`, { prompt: (await api('GET', `/api/galleries/${gallery.id}`)).gallery.prompt });

  // Shot 1: three versions, one deleted; shots 2–5 and 8 (no person) made once. Every image is kept.
  for (let i = 0; i < 3; i++) {
    await generate(shots[0].id);
    await waitForJobs();
  }
  const c1 = (await api('GET', `/api/galleries/${gallery.id}`)).shots[0].candidates;
  await api('DELETE', `/api/candidates/${c1[1].id}`);
  for (const i of [1, 2, 3, 4, 7]) {
    await generate(shots[i].id);
    await waitForJobs();
  }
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
  const shown = (await api('GET', `/api/galleries/${gallery.id}`)).shots[0].candidates.find((c: any) => !c.deleted_at && c.id !== c1[1].id);
  const compare = (await api('GET', `/api/galleries/${gallery.id}`)).shots[5].candidates[0];

  await shoot(page, '05-library', '/library');
  await shoot(page, '06-photo-panel', `/library/${photos[0]}`);
  await shoot(page, '06b-photo-low-res', `/library/${photos[11]}`, undefined, [1440]);
  await shoot(page, '07-gallery', g);
  await shoot(page, '08-shot-editor', `${g}/shots/${shots[0].id}`);
  // Two photos not made yet, to show what "Make missing photos" asks before spending anything.
  for (const name of ['Garden stretch', 'Team workshop']) await api('POST', `/api/galleries/${gallery.id}/shots`, { name, prompt: 'Me outdoors, candid.', engine_id: 'stub' });
  await shoot(page, '10-generate-missing', g, async (p) => {
    await p.getByRole('button', { name: /missing photo/ }).click();
  }, [390, 1440]);
  await shoot(page, '11-loupe', `/review/${shown.id}`);
  await shoot(page, '11c-loupe-zoom', `/review/${shown.id}`, async (p) => {
    for (let i = 0; i < 4; i++) await p.keyboard.press('+');
  }, [1440, 2560]);
  await shoot(page, '12-loupe-details', `/review/${shown.id}`, async (p) => {
    await p.keyboard.press('i');
  });
  await shoot(page, '11d-whats-wrong', `/review/${shown.id}`, async (p) => {
    await p.getByRole('button', { name: "What's wrong?" }).click();
    const dlg = p.getByRole('dialog', { name: "What's wrong with this photo?" });
    await dlg.getByRole('button', { name: 'Too young' }).click();
    await dlg.getByRole('button', { name: 'Skin too smooth' }).click();
    await dlg.getByRole('textbox').fill('My beard is greyer than that');
  }, [390, 1440]);
  // Feedback given on two photos: lessons on the People page.
  await api('POST', `/api/candidates/${shown.id}/feedback`, { reasons: ['age', 'skin'], note: 'My beard is greyer than that' });
  await api('POST', `/api/candidates/${compare.id}/feedback`, { reasons: ['hands', 'posed'] });
  const lessons = (await api('GET', '/api/people/00000000-0000-4000-8000-000000000001/lessons')).lessons;
  await api('PATCH', `/api/feedback/${lessons[0].id}`, { active: false });
  await shoot(page, '11e-people-lessons', '/settings/lessons', async (p) => {
    await p.getByRole('heading', { name: 'Lessons from your feedback' }).scrollIntoViewIfNeeded();
  }, [390, 1440]);
  await shoot(page, '13-loupe-comparison', `/review/${compare.id}`);
  await shoot(page, '14-finished', '/finished');
  await shoot(page, '15-finished-panel', `/finished/${fin[1].id}`);

  // Errors: an engine that can't take this many photos (blocked, never trimmed)
  await api('PATCH', `/api/shots/${shots[1].id}`, { engine_id: 'stub-compact', supporting_photo_ids: photos.slice(1, 6) });
  await shoot(page, '16-shot-error-limit', `${g}/shots/${shots[1].id}`, async (p) => {
    await p.getByText('More options').click();
  });
  await shoot(page, '09-compare-dialog', `${g}/shots/${shots[1].id}`, async (p) => {
    await p.getByRole('button', { name: 'Compare engines' }).click();
    await expect(p.getByRole('dialog', { name: /Compare engines/ })).toBeVisible();
    await p.getByLabel(/Stub engine B/).check();
    await expect(p.getByText(/can't take this selection/)).toBeVisible();
  });
  // Spending cap reached
  await api('PATCH', '/api/settings', { monthly_cap_usd: 0.05 });
  await shoot(page, '18-cap-reached', g);
  await shoot(page, '19-settings-spending', '/settings/spending');
  await api('PATCH', '/api/settings', { monthly_cap_usd: null });

  for (const tab of ['engines', 'keys', 'reports', 'likeness', 'storage', 'trash']) {
    await shoot(page, `20-settings-${tab}`, `/settings/${tab}`, undefined, tab === 'engines' || tab === 'keys' ? undefined : [390, 1440]);
  }
  // Settings opens over the page you were on.
  await shoot(page, '20b-settings-over-gallery', g, async (p) => {
    await p.getByRole('link', { name: 'Settings' }).click();
    await expect(p.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  }, [1440, 2560]);
  await api('POST', '/api/updates/check');
  await shoot(page, '20c-settings-updates', '/settings/updates', async (p) => {
    await expect(p.getByText("What's new in v9.9.9")).toBeVisible();
  }, [390, 1440]);
  // How it looks in the Windows app once a new version has downloaded (that state is only reachable there).
  await page.route('**/api/updates', (r) =>
    r.fulfill({
      json: {
        current: '1.4.0', latest: 'v1.4.31', available: true, status: 'ready', downloadedBytes: 224_095_981, totalBytes: 224_095_981,
        notes: 'Settings opens as a pop-up; check for updates in Settings → Updates (#8)', url: null, publishedAt: null,
        checkedAt: new Date().toISOString(), error: null, canInstall: true,
      },
    }),
  );
  await shoot(page, '20d-settings-update-ready', '/settings/updates', async (p) => {
    await expect(p.getByRole('button', { name: 'Update and restart' })).toBeVisible();
  }, [390, 1440]);
  await page.unroute('**/api/updates');
  // A PC as v1.4.177 left it (only the Windows app finds these): the free AI and uv's leftovers elsewhere.
  const L = 'C:\\Users\\someone\\AppData\\Local';
  await page.route('**/api/one-folder*', (r) =>
    r.fulfill({
      json: {
        home: 'C:\\Users\\someone\\Downloads\\Photo Studio\\Photo Studio Data',
        freeBytes: 412_000_000_000,
        outside: [
          { id: 'ai', kind: 'ai', label: 'The free AI on this PC (its models, Python and what it learned of you)', path: `${L}\\PSAI-3bf0ef`, bytes: 41_800_000_000, action: 'move' },
          { id: 'uv-cache', kind: 'cache', label: "Downloads kept while setting up the free AI's Python (only a cache)", path: `${L}\\uv\\cache`, bytes: 6_100_000_000, action: 'remove' },
          { id: 'bin', kind: 'python-link', label: "A link to the free AI's Python", path: 'C:\\Users\\someone\\.local\\bin\\python3.12.exe', bytes: null, action: 'remove' },
          { id: 'reg', kind: 'registry', label: "The free AI's Python, listed in the Windows registry", path: 'HKEY_CURRENT_USER\\Software\\Python\\Astral\\CPython3.12.11', bytes: null, action: 'remove' },
        ],
        longPaths: { needed: true, on: false },
        canBringTogether: true,
        checks: [
          { id: 'library', label: 'Photos and images', status: 'ok', detail: 'All 214 files the library lists are here.' },
          { id: 'ai-place', label: 'Free AI on this PC', status: 'warn', detail: `Kept outside Photo Studio's folder, at ${L}\\PSAI-3bf0ef.`, fix: 'Bring everything into this folder (above).' },
          { id: 'ai-models', label: "The free AI's models", status: 'ok', detail: 'Every model file is there.' },
          { id: 'ai-learning', label: 'The download learning needs', status: 'ok', detail: 'Downloaded.' },
          { id: 'ai-python', label: "The free AI's Python", status: 'ok', detail: 'It is there (Check everything starts it).' },
          { id: 'ai-learned', label: 'Virtual models', status: 'ok', detail: '1 virtual model, there.' },
        ],
        last: null,
        checkedAt: new Date().toISOString(),
      },
    }),
  );
  await shoot(page, '20e-settings-one-folder', '/settings/storage', async (p) => {
    await expect(p.getByRole('button', { name: 'Bring everything into this folder' })).toBeVisible();
  }, [390, 1440]);
  await page.unroute('**/api/one-folder*');
});

test('people and the free image AI on this PC', async ({ page }) => {
  test.setTimeout(240_000);
  await resetData();
  const photos = await seedPhotos(12, { approve: 12, active: 6 });
  for (const [i, id] of photos.entries()) await api('PATCH', `/api/photos/${id}`, { tags: [i < 5 ? 'close-up' : i < 9 ? 'half-body' : 'full-body'] });
  await shoot(page, '21-settings-local', '/settings/local', undefined, [390, 1440]);
  await shoot(page, '22-people-start', '/settings/local', undefined, [390, 1440]);
  await api('POST', '/api/local-ai/install');
  await until(async () => (await api('GET', '/api/local-ai')).status === 'ready');
  await shoot(page, '21b-settings-local-ready', '/settings/local', undefined, [1440]);
  // Learning is two steps: the download it needs (while the internet is good), then learning (no internet).
  const learnFiles = join(E2E.dataDir, 'local-ai', 'learning-files.simulated');
  rmSync(learnFiles, { force: true });
  await shoot(page, '23a-people-download', '/settings/local', undefined, [390, 1440]);
  writeFileSync(learnFiles, String(4_210_000_000));
  await sql(
    `update studio.local_ai set learn_files_status = 'failed', learn_files_error = 'The download keeps failing (ENOTFOUND). Check the internet connection and press Download again; it carries on from where it got to.'`,
  );
  await shoot(page, '23b-people-download-failed', '/settings/local', undefined, [1440]);
  await api('POST', '/api/local-ai/learning-files');
  await until(async () => (await api('GET', '/api/local-ai')).learnFiles.ready);
  await api('POST', '/api/people/00000000-0000-4000-8000-000000000001/learn');
  await until(async () => (await api('GET', '/api/people')).people[0].models.some((m: any) => m.in_use), 60_000);
  await api('PATCH', '/api/people/00000000-0000-4000-8000-000000000001', {
    profile: { gender: 'man', age: 'late 40s', height: 'about 183 cm', build: 'lean, athletic build', hair: 'short dark-brown hair', facialHair: 'short beard' },
  });
  // A second, half-learned model to show progress (state only; nothing runs).
  await sql(
    `insert into studio.person_models (person_id, base_model, trigger_word, photo_ids, steps, progress_step, status, stage, started_at)
     select id, 'Tongyi-MAI/Z-Image-Turbo', trigger_word, $1::uuid[], 2500, 1130, 'training', 'Learning your face and body', now() - interval '52 minutes'
     from studio.people where id = '00000000-0000-4000-8000-000000000001'`,
    [photos],
  );
  await shoot(page, '24-people-learning', '/settings/local', undefined, [390, 1440, 2560]);
  await sql(`delete from studio.person_models where status = 'training'`);
  await shoot(page, '25-people-learned', '/settings/local', undefined, [1440]);

  // A shot made with the personal model: nothing is sent and it's free.
  const { gallery, shots } = await seedGallery('Website — Coaching', photos.slice(0, 6));
  await api('PATCH', `/api/shots/${shots[0].id}`, { engine_id: 'local' });
  await shoot(page, '26-shot-personal-model', `/galleries/${gallery.id}/shots/${shots[0].id}`, async (p) => {
    await p.getByText('More options').click();
  }, [390, 1440]);
  await api('PATCH', `/api/shots/${shots[1].id}`, { framing: 'full-body' });
  await shoot(page, '27-shot-choose-photos', `/galleries/${gallery.id}/shots/${shots[1].id}`, async (p) => {
    if (!(await p.getByRole('button', { name: 'Pick again' }).isVisible())) await p.getByText('More options').click();
    await p.getByRole('button', { name: 'Pick again' }).click();
    await expect(p.getByText(/Main photo:/)).toBeVisible();
  }, [1440]);

  // Home: every engine and personal model at a glance, with a few images made.
  await generate(shots[0].id, ['local', 'stub']);
  await generate(shots[1].id, ['local', 'stub']);
  await generate(shots[2].id, ['stub-b']);
  await waitForJobs();
  await shoot(page, '02-home', '/', undefined, [390, 1440, 2560]);
  // The reference photos folded away: the galleries take the whole width.
  await shoot(page, '02b-home-photos-hidden', '/', async (p) => {
    // Remembered after the first size, so only the first one needs the click.
    const hide = p.getByRole('button', { name: 'Hide reference photos' });
    if (await hide.isVisible()) await hide.click();
    await expect(p.getByRole('button', { name: 'Show reference photos' })).toBeVisible();
  }, [390, 1440]);
  await page.evaluate(() => localStorage.removeItem('ps-reference-photos-collapsed'));
});

test('a gallery from one prompt', async ({ page }) => {
  test.setTimeout(180_000);
  await resetData();
  await seedPhotos(8, { approve: 8, active: 6 });
  const text = readFileSync('tests/fixtures/coaching-prompt.txt', 'utf8');
  await shoot(page, '04-new-gallery', '/', async (p, w) => {
    await p.getByRole('button', { name: 'New gallery' }).first().click();
    const d = p.getByRole('dialog', { name: 'New gallery' });
    await d.getByLabel('What photos do you want?').fill(text);
    await d.getByLabel('Made with').selectOption('stub');
    await d.getByRole('button', { name: /^Cool coastal daylight/ }).click();
    await expect(d.getByRole('region', { name: 'Photos in this gallery' }).getByRole('listitem')).toHaveCount(8);
  });
  await api('PUT', '/api/drafts/new-gallery-prompt', { data: null });
  const { gallery } = await api('POST', '/api/galleries/from-prompt', { text, engineId: 'stub' });
  await api('POST', `/api/galleries/${gallery.id}/generate-missing`, { clientKey: clientKey(), confirm: true });
  await waitForJobs();
  await until(async () => (await api('GET', `/api/galleries/${gallery.id}`)).shots.every((s: any) => s.candidates.length > 0));
  const { shots } = await api('GET', `/api/galleries/${gallery.id}`);
  await api('POST', '/api/galleries/from-prompt', { text: 'Me at my desk on a video call, laptop open, warm lamp light.', engineId: 'stub', name: 'Work calls' });
  await shoot(page, '04b-past-prompts', '/', async (p) => {
    await p.getByRole('button', { name: 'New gallery' }).first().click();
    await p.getByRole('dialog', { name: 'New gallery' }).getByRole('button', { name: /Past prompts/ }).click();
  }, [1440]);
  await shoot(page, '29-prompt-gallery', `/galleries/${gallery.id}`);
  await shoot(page, '29b-update-gallery', `/galleries/${gallery.id}`, async (p) => {
    await p.getByRole('button', { name: 'Update gallery' }).click();
  }, [1440, 390]);
  await shoot(page, '29c-update-gallery-photos', `/galleries/${gallery.id}`, async (p) => {
    await p.getByRole('button', { name: 'Update gallery' }).click();
    const d = p.getByRole('dialog', { name: 'Update gallery' });
    await d.getByRole('button', { name: /^Reference photos/ }).click();
    await d.getByRole('group', { name: 'Reference photos for this gallery' }).getByRole('checkbox').first().uncheck();
  }, [1440, 390]);
  await shoot(page, '30-photo-viewer', `/galleries/${gallery.id}/photos/${shots[0].candidates[0].id}`);
  await shoot(page, '30b-photo-viewer-wide', `/galleries/${gallery.id}/photos/${shots[2].candidates[0].id}`, undefined, [1440]);
});
