import { expect, test, type Page } from '@playwright/test';
import { api, generate, resetData, seedGallery, seedPhotos, waitForJobs } from './seed';

test.beforeEach(async () => {
  await resetData();
});

async function madeCandidates(n: number) {
  const photos = await seedPhotos(4);
  const { gallery, shots } = await seedGallery('Website — Spring', photos);
  const shot = shots[0];
  // one at a time: an identical request already in flight is reused, never sent twice
  for (let i = 0; i < n; i++) {
    await generate(shot.id);
    await waitForJobs();
  }
  const g = await api('GET', `/api/galleries/${gallery.id}`);
  const candidates = [...g.shots[0].candidates].sort((a: any, b: any) => a.version - b.version);
  return { gallery, shot, candidates: candidates as { id: string; status: string }[] };
}

const imgWidth = (page: Page, pane: string) => page.locator(`${pane} img`).first().evaluate((el) => el.getBoundingClientRect().width);
const imgCenter = (page: Page, pane: string) =>
  page.locator(`${pane} img`).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const p = el.parentElement!.getBoundingClientRect();
    return { x: r.left + r.width / 2 - (p.left + p.width / 2), y: r.top + r.height / 2 - (p.top + p.height / 2) };
  });

test('acceptance 16a: every image is kept; Replace and Delete work from the keyboard too', async ({ page }) => {
  const { gallery, candidates } = await madeCandidates(2);
  // Nothing to approve: both are kept and already in All images.
  expect(candidates.map((c) => c.status)).toEqual(['approved', 'approved']);
  expect((await api('GET', '/api/finished')).images).toHaveLength(2);

  await page.goto(`/review/${candidates[0].id}`);
  const loupe = page.getByRole('dialog', { name: 'Likeness loupe' });
  await expect(loupe).toHaveAttribute('data-candidate', candidates[0].id);
  await expect(page.locator('.loupe-pane').first().locator('img')).toBeVisible();

  // Just the generated image: no comparison, and no approve or reject.
  await expect(page.locator('.loupe-pane')).toHaveCount(1);
  await expect(page.getByText('Compare with')).toHaveCount(0);
  await expect(loupe.getByRole('button', { name: /^(Approve|Reject)/ })).toHaveCount(0);

  // Replace asks before spending, then makes one new version that takes this one's place.
  await loupe.getByRole('button', { name: 'Replace' }).click();
  const confirm = page.getByRole('dialog', { name: 'Replace this photo?' });
  await expect(confirm.getByRole('button', { name: /Make a new one/ })).toContainText('$0.01');
  await confirm.getByRole('button', { name: /Make a new one/ }).click();
  await expect(page.getByText(/It takes this one's place when it's ready/)).toBeVisible();
  await waitForJobs();
  const after = (await api('GET', `/api/galleries/${gallery.id}`)).shots[0].candidates.map((c: any) => c.id);
  expect(after).not.toContain(candidates[0].id);
  expect(after).toHaveLength(2);
  expect((await api('GET', '/api/finished')).images).toHaveLength(2);

  // Delete (the key) puts it in the trash; Undo brings it back.
  await page.goto(`/review/${candidates[1].id}`);
  await expect(loupe).toHaveAttribute('data-candidate', candidates[1].id);
  await expect(page.locator('.loupe-pane img')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(page.getByText('Deleted.', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/galleries/${gallery.id}$`));
  expect((await api('GET', '/api/finished')).images).toHaveLength(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await api('GET', '/api/finished')).images.length).toBe(2);
});

test('acceptance 16b: zoom and pan the image to look closely', async ({ page }) => {
  const { candidates } = await madeCandidates(1);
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

  test('acceptance 16c: on a phone, Replace and Delete are big, easy buttons', async ({ page }) => {
    const { candidates } = await madeCandidates(1);
    await page.goto(`/review/${candidates[0].id}`);
    await expect(page.locator('.loupe-pane img')).toBeVisible();
    const loupe = page.getByRole('dialog', { name: 'Likeness loupe' });
    for (const name of ['Replace', 'Delete']) {
      const box = (await loupe.getByRole('button', { name, exact: true }).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    await loupe.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByText('Deleted.', { exact: true })).toBeVisible();
    expect((await api('GET', '/api/finished')).images).toHaveLength(0);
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

test('16d: say what is wrong with a photo; it fixes that one and becomes a lesson for later ones', async ({ page }) => {
  const { gallery, candidates } = await madeCandidates(1);
  await page.goto(`/galleries/${gallery.id}/photos/${candidates[0].id}`);
  const viewer = page.getByRole('dialog', { name: 'Photos' });
  await viewer.getByRole('button', { name: "What's wrong?" }).click();
  const dlg = page.getByRole('dialog', { name: "What's wrong with this photo?" });
  await expect(dlg.getByRole('button', { name: 'Save and replace' })).toBeDisabled();
  await dlg.getByRole('button', { name: 'Too young' }).click();
  await expect(dlg.getByRole('button', { name: 'Too young' })).toHaveAttribute('aria-pressed', 'true');
  await dlg.getByRole('button', { name: 'Skin too smooth' }).click();
  await dlg.getByRole('textbox').fill('My beard is greyer than that');
  await expect(dlg.getByRole('textbox')).toBeFocused();
  await expect(dlg.getByRole('button', { name: 'Save and replace' })).toContainText('$0.01');
  await dlg.getByRole('button', { name: 'Save and replace' }).click();
  await expect(page.getByText(/that fixes it/)).toBeVisible();
  await waitForJobs();

  // The new version was asked to fix it; the old one is gone.
  const g = await api('GET', `/api/galleries/${gallery.id}`);
  const ids = g.shots[0].candidates.map((c: any) => c.id);
  expect(ids).not.toContain(candidates[0].id);
  const fixed = await api('GET', `/api/candidates/${ids[0]}`);
  expect(fixed.candidate.final_prompt).toContain('Fix in this version');
  expect(fixed.candidate.final_prompt).toContain('"My beard is greyer than that"');

  // The lesson, on the People page: switch it off and on.
  await page.goto('/people');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Lessons from your feedback' }) });
  await expect(card.getByText('Too young, Skin too smooth')).toBeVisible();
  await expect(card.getByText('1 in use')).toBeVisible();
  await card.locator('.toggle').click();
  await expect(card.getByRole('switch')).not.toBeChecked();
  await expect(card.getByText('None in use')).toBeVisible();
  await card.locator('.toggle').click();
  await expect(card.getByText('1 in use')).toBeVisible();
});
