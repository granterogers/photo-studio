// Builds the GitHub Pages website into _site/: the home page (site/), a tour of every screen made from
// docs/screenshots, and the changelog made from CHANGELOG.md. Screenshots become WebP. Run:
//   node scripts/build-site.mjs        (then open _site/index.html, or serve _site/)
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const OUT = '_site';
const SHOTS = 'docs/screenshots';
const REPO = 'https://github.com/granterogers/photo-studio';

await rm(OUT, { recursive: true, force: true });
await mkdir(join(OUT, 'shots'), { recursive: true });

// Static files.
for (const f of await readdir('site')) await copyFile(join('site', f), join(OUT, f));
await sharp('desktop/build/icon.png').resize(192, 192).png().toFile(join(OUT, 'icon.png'));
await copyFile('docs/assets/social-preview.png', join(OUT, 'social-preview.png'));
await writeFile(join(OUT, '.nojekyll'), '');

// Screenshots → WebP (same name, same size).
const pngs = (await readdir(SHOTS)).filter((f) => f.endsWith('.png'));
const have = new Set();
await Promise.all(
  pngs.map(async (f) => {
    const name = f.replace(/\.png$/, '');
    have.add(name);
    await sharp(join(SHOTS, f)).webp({ quality: 84, effort: 5 }).toFile(join(OUT, 'shots', `${name}.webp`));
  }),
);

// ------------------------------------------------------------------------------------------ layout
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const page = ({ title, description, current, body }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#0f1112">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="https://granterogers.github.io/photo-studio/social-preview.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="style.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="nav scrolled" id="nav">
  <div class="wrap">
    <a class="brand" href="./"><img src="icon.png" alt="" width="30" height="30">Photo Studio</a>
    <button class="menu-btn" aria-label="Menu" aria-expanded="false" data-menu><svg width="20" height="20" viewBox="0 0 20 20"><path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
    <nav class="nav-links" data-links>
      <a href="./#features">Features</a>
      <a href="./#how">How it works</a>
      <a href="tour.html"${current === 'tour' ? ' aria-current="page"' : ''}>Tour</a>
      <a href="./#install">Install</a>
      <a href="changelog.html"${current === 'changelog' ? ' aria-current="page"' : ''}>What's new</a>
      <a href="${REPO}">GitHub</a>
    </nav>
    <a class="btn primary nav-cta" href="./#install">Get it free</a>
  </div>
</header>
<main id="main">
${body}
</main>
<footer>
  <div class="wrap">
    <span>Photo Studio <span data-version-plain></span> · Made for one person, shared for anyone</span>
    <nav>
      <a href="tour.html">Tour</a>
      <a href="changelog.html">What's new</a>
      <a href="${REPO}#readme">Documentation</a>
      <a href="${REPO}/releases">Releases</a>
      <a href="${REPO}/blob/main/SECURITY.md">Security</a>
    </nav>
  </div>
</footer>
<div class="lightbox" data-lightbox role="dialog" aria-modal="true" aria-label="Screenshot">
  <button class="x" aria-label="Close" data-lb-close>×</button>
  <button class="prev" aria-label="Previous" data-lb-prev>‹</button>
  <img alt="">
  <button class="next" aria-label="Next" data-lb-next>›</button>
  <div class="cap"></div>
</div>
<script src="site.js" defer></script>
</body>
</html>
`;

// -------------------------------------------------------------------------------------------- tour
const TOUR = [
  {
    id: 'start', title: 'Getting started', text: 'A card at the top of My photos always says what to do next, from the first photo to the first gallery.',
    items: [
      ['03-library-empty', 'An empty studio', 'One clear first step: add photos of yourself.'],
      ['03c-next-step-check', 'What to do next', 'The four steps, and where you are.'],
      ['03d-photo-check', 'Check your photos', 'One photo at a time: is this a good, recent photo of you?'],
      ['03e-photo-check-done', 'All checked', 'Only the photos you said yes to are ever used.'],
      ['03b-menu-drawer', 'The menu on a narrow window', 'The side bar folds away.'],
      ['01b-update-available', 'A new version', 'One coloured button installs it, with what\'s new beside it.'],
    ],
  },
  {
    id: 'photos', title: 'My photos', text: 'Your real photos are the only evidence of what you look like. They are kept byte for byte and tag themselves.',
    items: [
      ['05-library', 'My photos', 'Approved, to check, and in use, with guidance on good references.'],
      ['06-photo-panel', 'One photo', 'Framing, angle, expression and light, set automatically or by you.'],
      ['06b-photo-low-res', 'A low-resolution photo', 'Flagged, so it doesn\'t weaken the likeness.'],
      ['17-active-limit', 'The 16-photo limit', 'Says what to do instead of silently dropping one.'],
    ],
  },
  {
    id: 'likeness', title: 'My likeness and the free image AI', text: 'A face-and-body profile for every engine, and a personal model learned free on your own graphics card.',
    items: [
      ['22-people-start', 'My likeness', 'Start here: a profile and, optionally, a personal model.'],
      ['22a-people-write-button', 'Write it from the photos', 'One button writes the profile.'],
      ['22b-people-auto-profile', 'The written profile', 'Build, height, hair and features, in every prompt.'],
      ['23-people-draft', 'Change it yourself', 'Optional: every word is editable.'],
      ['21-settings-local', 'Set up the free AI', 'Checks your graphics card first.'],
      ['21b-settings-local-ready', 'Ready on this PC', 'Everything in Photo Studio\'s own folder.'],
      ['23a-people-download', 'One big download', 'Resumable: carries on after a dropped connection.'],
      ['23b-people-download-failed', 'If the download fails', 'A plain reason, and a Copy button for the details.'],
      ['24-people-learning', 'Learning', 'A few hours, offline, and it carries on after a restart.'],
      ['25-people-learned', 'Learned', 'Your personal model, ready to use on any shot.'],
    ],
  },
  {
    id: 'galleries', title: 'Galleries', text: 'A gallery is a photo shoot: one overall prompt and a shot per photo you need.',
    items: [
      ['28-new-gallery-prompt', 'A gallery from one prompt', 'Paste a list; each line becomes a photo.'],
      ['04-new-gallery', 'Or shot by shot', 'Start from a template, with style suggestions.'],
      ['29-prompt-gallery', 'The finished gallery', 'Every image is kept the moment it\'s made.'],
      ['07-gallery', 'A gallery in progress', 'Made, being made, and not made yet.'],
      ['10-generate-missing', 'Make the missing photos', 'The estimate first, always.'],
      ['30-photo-viewer', 'Browse one at a time', 'Replace or Delete right there.'],
      ['30b-photo-viewer-wide', 'Wide photos', 'Shown whole, never cropped.'],
    ],
  },
  {
    id: 'shots', title: 'Shots', text: 'Each shot has its own scene, framing, engine and look, and shows exactly what will be sent.',
    items: [
      ['08-shot-editor', 'A shot', 'The photos and prompt that will be sent, and the cost.'],
      ['26-shot-personal-model', 'With your personal model', 'Free, on your PC, nothing sent.'],
      ['27-shot-choose-photos', 'Choose photos for me', 'Matched to the framing, covering different angles.'],
      ['08b-shot-website', 'Make it on ChatGPT', 'Copy, make it there, bring it back.'],
      ['09-compare-dialog', 'Compare engines', 'Up to five at once; problems flagged before sending.'],
      ['16-shot-error-limit', 'Too many photos for an engine', 'Blocked with the reason, never trimmed.'],
      ['09b-prompt-used', 'The prompt that was used', 'Which parts are yours and which Photo Studio added.'],
    ],
  },
  {
    id: 'closely', title: 'Looking closely', text: 'Zoom to 100% and beyond. Replace what misses, delete what you don\'t need.',
    items: [
      ['11-loupe', 'One image, large', 'Replace or Delete, nothing else in the way.'],
      ['11c-loupe-zoom', 'Zoomed in', 'Wheel, keys or pinch; drag to pan.'],
      ['12-loupe-details', 'Details', 'Engine, model, cost, the photos and the prompt.'],
      ['13-loupe-comparison', 'Engines side by side', 'The same shot from three engines.'],
    ],
  },
  {
    id: 'images', title: 'All images', text: 'Everything made, byte-identical to what the engine returned. Download one, a gallery, or everything.',
    items: [
      ['14-finished', 'All images', 'By gallery, with filters.'],
      ['15-finished-panel', 'One image', 'Download, copy a link, or mark it published.'],
    ],
  },
  {
    id: 'settings', title: 'Spending and settings', text: 'A cap you set, keys that never leave the PC, and a trash that keeps things for 30 days.',
    items: [
      ['18-cap-reached', 'The monthly cap', 'Spending stops until you raise it.'],
      ['19-settings-spending', 'Spending', 'Estimates, real costs and a per-engine scorecard.'],
      ['20-settings-engines', 'Engines', 'Models, quality and prices, editable.'],
      ['20-settings-keys', 'API keys', 'Encrypted, never shown again in full.'],
      ['20-settings-likeness', 'The likeness instruction', 'What must never change, in every prompt.'],
      ['20-settings-storage', 'Storage and backup', 'One-click export of the whole workspace.'],
      ['20-settings-trash', 'Trash', 'Thirty days to change your mind.'],
      ['20b-settings-over-gallery', 'Settings over any page', 'A pop-up, so you never lose your place.'],
      ['20c-settings-updates', 'Updates', 'Checks hourly and downloads in the background.'],
      ['20d-settings-update-ready', 'Ready to install', 'With what\'s new.'],
    ],
  },
];

const SIZES = [
  { w: 1440, label: 'Laptop' },
  { w: 2560, label: '4K' },
  { w: 390, label: 'Phone width' },
];
let missing = 0;
const tourBody = `
<section class="page-head">
  <div class="wrap">
    <p class="kicker">Tour</p>
    <h1>Every screen, every state.</h1>
    <p>Photo Studio at laptop, 4K and phone width. Click any screen to see it full size, then use the arrow keys. All people shown are illustrated placeholders.</p>
  </div>
</section>
<div class="toolbar">
  <div class="wrap">
    <div class="seg" role="group" aria-label="Screen size">
      ${SIZES.map((s, i) => `<button type="button" data-size-btn="${s.w}" aria-pressed="${i === 0}">${s.label}</button>`).join('')}
    </div>
    <nav class="chips" aria-label="Sections">${TOUR.map((g) => `<a href="#${g.id}">${esc(g.title)}</a>`).join('')}</nav>
  </div>
</div>
<div class="wrap" data-tour data-size="1440">
${TOUR.map((g) => {
  const grids = SIZES.map(({ w }) => {
    const figs = g.items
      .filter(([n]) => have.has(`${n}-${w}`))
      .map(([n, t, c]) => `<figure><div class="tile" data-zoom="shots/${n}-${w}.webp" data-cap="${esc(`${t}: ${c}`)}"><img loading="lazy" src="shots/${n}-${w}.webp" alt="${esc(t)}" width="${w}" height="${w === 390 ? 844 : w === 1440 ? 900 : 1440}"></div><figcaption><b>${esc(t)}</b>${esc(c)}</figcaption></figure>`);
    return figs.length ? `<div class="grid${w === 390 ? ' phone-grid' : w === 2560 ? ' big-grid' : ''}" data-for="${w}">${figs.join('')}</div>` : '';
  }).join('');
  g.items.forEach(([n]) => SIZES.some(({ w }) => have.has(`${n}-${w}`)) || (missing++, console.warn('no screenshot for', n)));
  return `<section class="tour-group reveal" id="${g.id}"><h2>${esc(g.title)}</h2><p>${esc(g.text)}</p>${grids}<p class="none" data-none>Not shown at this size; try Laptop.</p></section>`;
}).join('\n')}
</div>
<style>
  [data-tour] .grid { display: none; }
  [data-tour] .none { display: none; color: var(--text-3); }
  ${SIZES.map(({ w }) => `[data-tour][data-size="${w}"] .grid[data-for="${w}"] { display: grid; }`).join('\n  ')}
  ${SIZES.map(({ w }) => `[data-tour][data-size="${w}"] .tour-group:not(:has(.grid[data-for="${w}"])) .none { display: block; }`).join('\n  ')}
  .big-grid { grid-template-columns: repeat(auto-fill, minmax(min(560px, 100%), 1fr)) !important; }
</style>
<script>
  document.querySelectorAll('[data-size-btn]').forEach((b) => b.addEventListener('click', () => {
    document.querySelector('[data-tour]').dataset.size = b.dataset.sizeBtn;
    document.querySelectorAll('[data-size-btn]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
</script>`;
await writeFile(
  join(OUT, 'tour.html'),
  page({ title: 'Tour · Photo Studio', description: 'Every screen of Photo Studio at laptop, 4K and phone width.', current: 'tour', body: tourBody }),
);

// --------------------------------------------------------------------------------------- changelog
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t, u) => `<a href="${u.startsWith('http') ? u : `${REPO}/blob/main/${u.replace(/^\.\//, '')}`}">${t}</a>`);
}
function markdown(md) {
  const out = [];
  let list = null; // current list item text
  let inList = false;
  let para = [];
  const flushItem = () => list !== null && (out.push(`<li>${inline(list)}</li>`), (list = null));
  const flushPara = () => para.length && (out.push(`<p>${inline(para.join(' '))}</p>`), (para = []));
  const closeList = () => (flushItem(), inList && (out.push('</ul>'), (inList = false)));
  for (const line of md.split('\n')) {
    if (/^## /.test(line)) {
      closeList(); flushPara();
      const m = line.match(/^## \[?([^\]]+?)\]?(?: - (.+))?$/);
      const name = m[1] === 'Unreleased' ? 'Latest' : `v${m[1].replace(/^v/, '')}`;
      out.push(`<h2 id="${esc(m[1].toLowerCase().replace(/[^a-z0-9]+/g, '-'))}">${esc(name)}${m[2] ? ` <small style="color:var(--text-3);font-size:15px;font-weight:500">${esc(m[2])}</small>` : ''}</h2>`);
    } else if (/^### /.test(line)) {
      closeList(); flushPara();
      out.push(`<h3>${esc(line.slice(4))}</h3>`);
    } else if (/^- /.test(line)) {
      flushPara(); flushItem();
      if (!inList) (out.push('<ul>'), (inList = true));
      list = line.slice(2);
    } else if (/^\s+\S/.test(line) && list !== null) {
      list += ' ' + line.trim();
    } else if (line.trim() === '') {
      flushItem(); flushPara();
    } else if (!/^# /.test(line)) {
      closeList();
      para.push(line.trim());
    }
  }
  closeList(); flushPara();
  return out.join('\n');
}
const changelog = (await readFile('CHANGELOG.md', 'utf8')).split(/\n(?=## )/).slice(1).join('\n');
await writeFile(
  join(OUT, 'changelog.html'),
  page({
    title: "What's new · Photo Studio",
    description: 'Every change to Photo Studio, newest first.',
    current: 'changelog',
    body: `<section class="page-head"><div class="wrap"><p class="kicker">What's new</p><h1>Every change, newest first.</h1><p>Photo Studio checks for a new version every hour and installs it with one click. Here's what each one brought.</p></div></section>
<div class="wrap"><article class="log">${markdown(changelog)}</article></div>`,
  }),
);

// Check that every screenshot the home page uses exists.
const home = await readFile(join(OUT, 'index.html'), 'utf8');
for (const [, f] of home.matchAll(/shots\/([\w-]+)\.webp/g)) if (!existsSync(join(OUT, 'shots', `${f}.webp`))) (missing++, console.warn('home page: missing', f));
if (missing) process.exitCode = 1;
console.log(`Built ${OUT}/: ${have.size} screenshots, ${TOUR.reduce((n, g) => n + g.items.length, 0)} tour entries.`);
