// Renders scripts/banner.html into docs/assets/banner.png (README) and docs/assets/social-preview.png
// (GitHub's social preview, the picture shown when the repository link is shared). Run after re-shooting the screenshots:
//   node scripts/make-banner.cjs
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');

(async () => {
  // CHROMIUM_PATH: use an already-installed Chromium instead of Playwright's own download.
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const url = pathToFileURL(resolve(__dirname, 'banner.html')).href;
  for (const [file, width, height, hash] of [
    ['docs/assets/banner.png', 1280, 460, ''],
    ['docs/assets/social-preview.png', 1280, 640, '#social'],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
    await page.goto(url + hash, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: resolve(__dirname, '..', file) });
    await page.close();
    console.log('wrote', file);
  }
  await browser.close();
})();
