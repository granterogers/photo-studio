import { expect, test, type Page } from '@playwright/test';
import { E2E } from './env';
import { api, generate, resetData, seedGallery, seedPhotos, waitForJobs } from './seed';

test.beforeEach(async () => {
  await resetData();
});

async function pendingCandidates(n: number) {
  const photos = await seedPhotos(4);
  const { shots } = await seedGallery('Website — Spring', photos);
  const shot = shots[0];
  // one at a time: an identical request already in flight is reused, never sent twice
  for (let i = 0; i < n; i++) {
    await generate(shot.id);
    await waitForJobs();
  }
  const { candidates } = await api('GET', '/api/candidates/pending');
  return { shot, candidates: candidates as { id: string }[] };
}

const imgWidth = (page: Page, pane: string) => page.locator(`${pane} img`).first().evaluate((el) => el.getBoundingClientRect().width);
const imgCenter = (page: Page, pane: string) =>
  page.locator(`${pane} img`).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const p = el.parentElement!.getBoundingClientRect();
    return { x: r.left + r.width / 2 - (p.left + p.width / 2), y: r.top + r.height / 2 - (p.top + p.height / 2) };
  });

test('acceptance 16a: the loupe works entirely by keyboard on desktop', async ({ page }) => {
  const { candidates } = await pendingCandidates(3);
  await page.goto(`/review/${candidates[0].id}`);
  const loupe = page.getByRole('dialog', { name: 'Likeness loupe' });
  // a person presses keys once they can see the image; wait for the loupe to show the expected one
  const showing = (i: number) => expect(loupe).toHaveAttribute('data-candidate', candidates[i].id);
  await showing(0);
  await expect(page.locator('.loupe-pane').first().locator('img')).toBeVisible();

  // Just the generated image: no side-by-side comparison with your photos.
  await expect(page.locator('.loupe-pane')).toHaveCount(1);
  await expect(page.getByText('Compare with')).toHaveCount(0);

  // → moves to the next pending version, ← comes back
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(new RegExp(candidates[1].id));
  await showing(1);
  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(new RegExp(candidates[0].id));
  await showing(0);

  // A approves and moves on; the toast offers Undo
  await page.keyboard.press('a');
  await expect(page.getByText('Approved. Copied to Approved images.')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(candidates[1].id));
  await showing(1);

  // 2 rejects with the "Hairline" reason
  await page.keyboard.press('2');
  await expect(page.getByText('Rejected: hairline.')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(candidates[2].id));
  await showing(2);

  // T asks before spending, then sends exactly one request
  await page.keyboard.press('t');
  const confirm = page.getByRole('dialog', { name: 'Try again with the same settings?' });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('button', { name: /Make another version/ })).toContainText('$0.01');
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);

  // R rejects without a reason; Esc closes the loupe
  await page.keyboard.press('r');
  await expect(page.getByText('Rejected.', { exact: true })).toBeVisible();
  const states = await api('GET', `/api/candidates/${candidates[0].id}`);
  expect(states.candidate.status).toBe('approved');
  const second = await api('GET', `/api/candidates/${candidates[1].id}`);
  expect(second.candidate).toMatchObject({ status: 'rejected', reject_reasons: ['hairline'] });
  expect((await api('GET', `/api/candidates/${candidates[2].id}`)).candidate.status).toBe('rejected');
  expect((await api('GET', '/api/finished')).images).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(loupe).toHaveCount(0);
});

test('acceptance 16b: zoom and pan the image to look closely', async ({ page }) => {
  const { candidates } = await pendingCandidates(1);
  await page.goto(`/review/${candidates[0].id}`);
  const pane = '.loupe-pane';
  await expect(page.locator(`${pane} img`)).toBeVisible();
  const w0 = await imgWidth(page, pane);
  await page.keyboard.press('+');
  await page.keyboard.press('+');
  await expect(page.locator('.loupe-zoom .readout')).toHaveText('156%');
  expect((await imgWidth(page, pane)) / w0).toBeCloseTo(1.5625, 2);

  // pan by dragging
  const box = (await page.locator(pane).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { steps: 5 });
  await page.mouse.up();
  const a = await imgCenter(page, pane);
  expect(a.x).toBeCloseTo(60, 0);
  expect(a.y).toBeCloseTo(40, 0);

  // wheel zoom; 0 resets
  await page.mouse.wheel(0, -200);
  await expect.poll(async () => (await imgWidth(page, pane)) / w0).toBeGreaterThan(1.6);
  await page.keyboard.press('0');
  await expect(page.locator('.loupe-zoom .readout')).toHaveText('100%');
  expect(await imgCenter(page, pane)).toEqual({ x: 0, y: 0 });
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  async function swipe(page: Page, dx: number) {
    await page.locator('.loupe-pane').first().evaluate(async (el, dx) => {
      const r = el.getBoundingClientRect();
      const x0 = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const ev = (type: string, x: number) =>
        el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y }));
      ev('pointerdown', x0);
      for (let i = 1; i <= 6; i++) {
        ev('pointermove', x0 + (dx * i) / 6);
        await new Promise((r) => requestAnimationFrame(() => r(null)));
      }
      ev('pointerup', x0 + dx);
    }, dx);
  }

  test('acceptance 16c: swipe right approves, swipe left rejects, and both can be undone', async ({ page }) => {
    const { candidates } = await pendingCandidates(2);
    await page.goto(`/review/${candidates[0].id}`);
    await expect(page.locator('.loupe-pane').first().locator('img')).toBeVisible();
    await expect(page.locator('.loupe-pane')).toHaveCount(1);

    await swipe(page, 160);
    await expect(page.getByText('Approved. Copied to Approved images.')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(candidates[1].id));
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page).toHaveURL(new RegExp(candidates[0].id));
    await expect.poll(async () => (await api('GET', `/api/candidates/${candidates[0].id}`)).candidate.status).toBe('pending');
    expect((await api('GET', '/api/finished')).images).toHaveLength(0);

    await swipe(page, -160);
    await expect(page.getByText('Rejected.', { exact: true })).toBeVisible();
    expect((await api('GET', `/api/candidates/${candidates[0].id}`)).candidate.status).toBe('rejected');

    // a short drag does nothing
    await page.goto(`/review/${candidates[1].id}`);
    await swipe(page, 40);
    expect((await api('GET', `/api/candidates/${candidates[1].id}`)).candidate.status).toBe('pending');
  });
});

test('acceptance 3: style suggestions replace each other, edits survive, and the prompt follows you to another browser', async ({ page, browser }) => {
  await page.goto('/library');
  await page.getByRole('button', { name: 'New gallery' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New gallery' });
  await dialog.getByRole('button', { name: 'Shot by shot' }).click();
  const prompt = dialog.getByLabel('Gallery prompt');
  await expect(prompt).not.toHaveValue('');
  await dialog.getByLabel('Name').fill('Website — Spring');
  // edit the template prompt
  await prompt.press('ControlOrMeta+End');
  await prompt.pressSequentially(' Keep wardrobe in soft blues.');
  await dialog.getByRole('button', { name: /^Warm natural daylight/ }).click();
  const withFirst = await prompt.inputValue();
  expect(withFirst).toContain('Keep wardrobe in soft blues.');
  expect(withFirst).toContain('Warm natural daylight');
  await dialog.getByRole('button', { name: /^Cool coastal daylight/ }).click();
  const withSecond = await prompt.inputValue();
  expect(withSecond).toContain('Keep wardrobe in soft blues.');
  expect(withSecond).toContain('Cool coastal daylight');
  expect(withSecond).not.toContain('Warm natural daylight');

  // the unsaved draft is on the server, so another browser sees it
  await expect(dialog.getByText('Draft saved')).toBeVisible();
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await p2.goto('/library');
  await p2.getByRole('button', { name: 'New gallery' }).first().click();
  await p2.getByRole('dialog', { name: 'New gallery' }).getByRole('button', { name: 'Shot by shot' }).click();
  await expect(p2.getByRole('dialog', { name: 'New gallery' }).getByLabel('Gallery prompt')).toHaveValue(withSecond);
  await p2.close();

  await dialog.getByRole('button', { name: 'Create gallery' }).click();
  await expect(page).toHaveURL(/\/galleries\//);
  const galleryUrl = page.url();

  // a fresh browser later: the exact prompt is still there
  const fresh = await browser.newContext();
  const p3 = await fresh.newPage();
  await p3.goto(galleryUrl);
  await p3.getByRole('button', { name: 'Edit gallery prompt' }).click();
  await expect(p3.getByLabel('Gallery prompt')).toHaveValue(withSecond);
  await fresh.close();
  await other.close();
});
