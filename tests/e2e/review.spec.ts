import { expect, test, type Page } from '@playwright/test';
import { api, clientKey, generate, resetData, seedGallery, seedPhotos, sql, waitForJobs } from './seed';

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

test('acceptance 3: a style suggestion goes with every photo, another replaces it, and the draft follows you to another browser', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New gallery' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New gallery' });
  await expect(dialog.getByRole('button', { name: 'Shot by shot' })).toHaveCount(0);
  await dialog.getByLabel('What photos do you want?').fill('Photos of me for my website, walking by the sea. Keep wardrobe in soft blues.');
  await dialog.getByRole('button', { name: /^Warm natural daylight/ }).click();
  await dialog.getByRole('button', { name: /^Cool coastal daylight/ }).click();
  await expect(dialog.getByRole('button', { name: /^Cool coastal daylight/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('button', { name: /^Warm natural daylight/ })).toHaveAttribute('aria-pressed', 'false');

  // the unsaved draft is on the server, so another browser sees it
  await expect.poll(async () => (await api('GET', '/api/drafts/new-gallery-prompt')).data?.style).toBe('coastal');
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await p2.goto('/');
  await p2.getByRole('button', { name: 'New gallery' }).first().click();
  const d2 = p2.getByRole('dialog', { name: 'New gallery' });
  // It's offered, never filled in by itself: a new gallery starts empty.
  await expect(d2.getByLabel('What photos do you want?')).toHaveValue('');
  const offer = d2.getByRole('region', { name: 'Unfinished prompt' });
  await expect(offer).toContainText('soft blues');
  await offer.getByRole('button', { name: 'Carry on with it' }).click();
  await expect(d2.getByLabel('What photos do you want?')).toHaveValue(/soft blues/);
  await expect(d2.getByRole('button', { name: /^Cool coastal daylight/ })).toHaveAttribute('aria-pressed', 'true');
  await other.close();

  await dialog.getByRole('button', { name: 'Make images' }).click();
  await expect(page).toHaveURL(/\/galleries\//);
  const id = new URL(page.url()).pathname.split('/')[2];
  const g = (await api('GET', `/api/galleries/${id}`)).gallery;
  expect(g.prompt).toContain('Cool coastal daylight');
  expect(g.prompt).not.toContain('Warm natural daylight');

  // Once made, the prompt is gone: the next New gallery is empty, with nothing offered.
  await page.goto('/');
  await page.getByRole('button', { name: 'New gallery' }).first().click();
  const again = page.getByRole('dialog', { name: 'New gallery' });
  await expect(again.getByLabel('What photos do you want?')).toHaveValue('');
  await expect(again.getByRole('region', { name: 'Unfinished prompt' })).toHaveCount(0);
});

test('an unfinished prompt can be discarded, and typing a new one replaces it', async ({ page }) => {
  await api('PUT', '/api/drafts/new-gallery-prompt', { data: { text: 'Two photos of me and one of water.', name: 'Old', count: 1, engineId: '', style: null } });
  await page.goto('/');
  await page.getByRole('button', { name: 'New gallery' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New gallery' });
  const offer = dialog.getByRole('region', { name: 'Unfinished prompt' });
  await expect(offer).toContainText('Two photos of me and one of water.');
  await expect(dialog.getByLabel('Name')).toHaveValue('');
  await offer.getByRole('button', { name: 'Discard' }).click();
  await expect(offer).toHaveCount(0);
  await expect.poll(async () => (await api('GET', '/api/drafts/new-gallery-prompt')).data).toBeNull();

  await api('PUT', '/api/drafts/new-gallery-prompt', { data: { text: 'Two photos of me and one of water.', name: 'Old', count: 1, engineId: '', style: null } });
  await page.reload();
  await page.getByRole('button', { name: 'New gallery' }).first().click();
  await dialog.getByLabel('What photos do you want?').fill('Me on a mountain at sunrise.');
  await expect(offer).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Make images' }).click();
  await expect(page).toHaveURL(/\/galleries\//);
  const id = new URL(page.url()).pathname.split('/')[2];
  const g = (await api('GET', `/api/galleries/${id}`)).gallery;
  expect(g.source_prompt).toBe('Me on a mountain at sunrise.');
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
  await page.goto('/settings/lessons');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Lessons from your feedback' }) });
  await expect(card.getByText('Too young, Skin too smooth')).toBeVisible();
  await expect(card.getByText('1 in use')).toBeVisible();
  await card.locator('.toggle').click();
  await expect(card.getByRole('switch')).not.toBeChecked();
  await expect(card.getByText('None in use')).toBeVisible();
  await card.locator('.toggle').click();
  await expect(card.getByText('1 in use')).toBeVisible();
});

test('past prompts: every prompt a gallery was made from is offered in New gallery, and can be removed', async ({ page }) => {
  await api('POST', '/api/galleries/from-prompt', { text: 'Me on a mountain at sunrise.', engineId: 'stub', style: 'coastal' });
  await api('POST', '/api/galleries/from-prompt', { text: 'Me at my desk on a video call.', engineId: 'stub' });
  await page.goto('/');
  await page.getByRole('button', { name: 'New gallery' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New gallery' });
  await dialog.getByRole('button', { name: /Past prompts/ }).click();
  const menu = dialog.getByRole('list', { name: 'Past prompts' });
  await expect(menu.getByRole('listitem')).toHaveCount(2);
  await expect(menu.getByRole('listitem').first()).toContainText('video call');
  await menu.getByRole('button', { name: /mountain at sunrise/ }).click();
  await expect(menu).toHaveCount(0);
  await expect(dialog.getByLabel('What photos do you want?')).toHaveValue('Me on a mountain at sunrise.');
  await expect(dialog.getByRole('button', { name: /^Cool coastal daylight/ })).toHaveAttribute('aria-pressed', 'true');

  await dialog.getByRole('button', { name: /Past prompts/ }).click();
  await menu.getByRole('listitem').first().getByRole('button', { name: 'Remove from past prompts' }).click();
  await expect(menu.getByRole('listitem')).toHaveCount(1);
  expect((await api('GET', '/api/prompt-history')).prompts.map((p: any) => p.text)).toEqual(['Me on a mountain at sunrise.']);
});

test('the reference photos fold away so the galleries get the whole width, and stay folded', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Reference photos' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide reference photos' }).click();
  await expect(page.getByRole('heading', { name: 'Reference photos' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Galleries' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Reference photos' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show reference photos' }).click();
  await expect(page.getByRole('heading', { name: 'Reference photos' })).toBeVisible();
});

test('update a gallery: change its prompt, untick a reference photo, and remake every photo', async ({ page }) => {
  await seedPhotos(4);
  const { gallery } = await api('POST', '/api/galleries/from-prompt', { text: 'Short brown hair.\n1. At a desk, head and shoulders\n2. Walking in a park, full body', engineId: 'stub' });
  await api('POST', `/api/galleries/${gallery.id}/generate-missing`, { clientKey: clientKey(), confirm: true });
  await waitForJobs();
  const before = await api('GET', `/api/galleries/${gallery.id}`);
  const old = before.shots.map((s: any) => s.candidates[0].id);

  await page.goto(`/galleries/${gallery.id}`);
  await page.getByRole('button', { name: 'Update gallery' }).click();
  const dialog = page.getByRole('dialog', { name: 'Update gallery' });
  const prompt = dialog.getByLabel('Your prompt for this gallery');
  await expect(prompt).toHaveValue(/Short brown hair/);
  await prompt.fill('Long curly red hair.\n1. At a desk, head and shoulders\n2. Walking in a park, full body');

  await dialog.getByRole('button', { name: /^Reference photos/ }).click();
  const ticks = dialog.getByRole('group', { name: 'Reference photos for this gallery' }).getByRole('checkbox');
  expect(await ticks.count()).toBeGreaterThan(0);
  await ticks.first().uncheck();
  await expect(ticks.first()).not.toBeChecked();

  await dialog.getByRole('button', { name: 'Save and remake all photos' }).click();
  const confirm = page.getByRole('dialog', { name: 'Remake every photo' });
  await expect(confirm.getByRole('row')).toHaveCount(3);
  await confirm.getByRole('button', { name: 'Remake 2 photos' }).click();
  await expect(confirm).toHaveCount(0);
  await waitForJobs();

  const after = await api('GET', `/api/galleries/${gallery.id}`);
  expect(after.gallery.source_prompt).toContain('Long curly red hair');
  expect(after.gallery.excluded_photo_ids).toHaveLength(1);
  const live = after.shots.flatMap((s: any) => s.candidates.filter((c: any) => !c.deleted_at).map((c: any) => c.id));
  expect(live).toHaveLength(2);
  expect(live.some((id: string) => old.includes(id))).toBe(false);
  for (const s of after.shots) expect([s.primary_photo_id, ...s.supporting_photo_ids]).not.toContain(after.gallery.excluded_photo_ids[0]);
});

test('change a prompt and remake: one photo from its editor, the whole gallery from Edit', async ({ page }) => {
  await seedPhotos(4);
  const { gallery } = await api('POST', '/api/galleries/from-prompt', { text: '1. At a desk, head and shoulders\n2. Walking in a park, full body', engineId: 'stub' });
  await api('POST', `/api/galleries/${gallery.id}/generate-missing`, { clientKey: clientKey(), confirm: true });
  await waitForJobs();
  const before = await api('GET', `/api/galleries/${gallery.id}`);
  const shot = before.shots[0];
  const old = shot.candidates[0].id;

  // One photo: change what it shows, then Remake replaces its image.
  await page.goto(`/galleries/${gallery.id}/shots/${shot.id}`);
  const editor = page.getByRole('complementary', { name: 'Shot editor' });
  await editor.getByLabel('Describe this photo').fill('At a desk with short grey hair, head and shoulders');
  await expect(editor.getByText('Saved')).toBeVisible();
  await editor.getByRole('button', { name: /^Remake this photo/ }).click();
  await waitForJobs();
  await expect.poll(async () => {
    const g = await api('GET', `/api/galleries/${gallery.id}`);
    return g.shots[0].candidates.map((c: any) => c.id);
  }).not.toContain(old);
  const after = await api('GET', `/api/galleries/${gallery.id}`);
  expect(after.shots[0].candidates).toHaveLength(1);

  // The whole gallery: Edit on the gallery prompt opens Update gallery.
  await page.goto(`/galleries/${gallery.id}`);
  await page.getByRole('button', { name: 'Edit gallery prompt' }).click();
  await expect(page.getByRole('dialog', { name: 'Update gallery' }).getByRole('button', { name: 'Save and remake all photos' })).toBeVisible();
});

test('free engine: photos are made, replaced and remade straight away, with no cost windows', async ({ page }) => {
  await sql(`update studio.engine_configs set pricing = jsonb_set(pricing, '{per_image_usd}', '0') where engine_id = 'stub'`);
  await seedPhotos(4);
  const { gallery } = await api('POST', '/api/galleries/from-prompt', { text: '1. At a desk, head and shoulders\n2. Walking in a park, full body', engineId: 'stub' });
  await page.goto(`/galleries/${gallery.id}`);
  // Make the missing photos: no window, they start.
  await page.getByRole('button', { name: /^Make 2 missing photos/ }).click();
  await expect(page.getByText(/Making 2 photos/)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await waitForJobs();

  // Replace one: no window.
  const g = await api('GET', `/api/galleries/${gallery.id}`);
  const old = g.shots[0].candidates[0].id;
  await page.goto(`/galleries/${gallery.id}/photos/${old}`);
  await page.getByRole('button', { name: 'Replace' }).click();
  await expect(page.getByText(/takes this one's place/)).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Replace this photo?' })).toHaveCount(0);
  await waitForJobs();

  // Remake the whole gallery: straight from Update gallery, no cost window.
  await page.goto(`/galleries/${gallery.id}`);
  await page.getByRole('button', { name: 'Update gallery' }).click();
  await page.getByRole('dialog', { name: 'Update gallery' }).getByRole('button', { name: 'Save and remake all photos' }).click();
  await expect(page.getByText(/Remaking 2 photos/)).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Remake every photo' })).toHaveCount(0);
  await waitForJobs();
  const after = await api('GET', `/api/galleries/${gallery.id}`);
  expect(after.shots.every((s: any) => s.candidates.length === 1)).toBe(true);
  expect(after.shots[0].candidates[0].id).not.toBe(old);
  // And no "≈ $0.00" on buttons.
  await expect(page.getByText('≈ $0.00')).toHaveCount(0);
});

test('"6 photos of me…" makes 6 photos, and the button just says Make images', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New gallery' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New gallery' });
  await dialog.getByLabel('What photos do you want?').fill('6 photos of me in different yoga poses, each one wearing different clothes\n\nKeep the clothing and settings natural.');
  await expect(dialog.getByLabel('How many photos')).toHaveValue('6');
  await expect(dialog.getByText('As your prompt says.', { exact: false })).toBeVisible();
  await expect(dialog.getByText(/^6 photos ·/)).toBeVisible();
  // "Only me in the photos" starts ticked; mentioning friends unticks it, and you can tick it again.
  const onlyMe = dialog.getByRole('checkbox', { name: /Only me in the photos/ });
  await expect(onlyMe).toBeChecked();
  const prompt = dialog.getByLabel('What photos do you want?');
  await prompt.fill('6 photos of me with friends in different yoga poses');
  await expect(onlyMe).not.toBeChecked();
  await prompt.fill('6 photos of me in different yoga poses, each one wearing different clothes\n\nKeep the clothing and settings natural.');
  await expect(onlyMe).toBeChecked();
  await dialog.getByRole('button', { name: 'Make images' }).click();
  await expect(page).toHaveURL(/\/galleries\//);
  const id = page.url().match(/galleries\/([0-9a-f-]{36})/)![1];
  const g = await api('GET', `/api/galleries/${id}`);
  expect(g.shots).toHaveLength(6);
  expect(g.shots[0].prompt).not.toMatch(/6 photos/);
  // A language model plans each photo first (simulated here), then they're made from its plan.
  await expect(page.locator('.tile-name').first()).toHaveText('Online pose 1');
  await expect(page.locator('.gallery-prompt')).toContainText('Each photo planned by Gemini');
  const planned = await api('GET', `/api/galleries/${id}`);
  expect(planned.shots[5].prompt).toMatch(/online pose 6/);
  expect(planned.gallery.only_me).toBe(true);
  // Update gallery shows it too (after closing the cost check for the missing photos).
  await page.getByRole('dialog', { name: 'Make the missing photos' }).getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Update gallery' }).click();
  await expect(page.getByRole('dialog', { name: 'Update gallery' }).getByRole('checkbox', { name: /Only me in the photos/ })).toBeChecked();
});
