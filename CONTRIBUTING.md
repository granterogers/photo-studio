# Working on Photo Studio

Photo Studio is a personal project, but it's set up so anyone (or any coding agent) can run, change and
test it confidently. This page covers everything needed to do that.

## Ground rules

- **Real photos are never committed.** Tests and screenshots use generated placeholder portraits only.
  No generated images, `.env` files or keys in the repository either (see `.gitignore`).
- **No paid API calls without the owner's explicit go-ahead.** Development and tests use the free stub
  engines (`ENABLE_STUB_ENGINES=1`); engine adapters are tested with a mocked `fetch`.
- **Keys never reach the browser, logs or prompts.** `tests/security.test.ts` checks this.
- **Images are never overwritten or re-encoded.** Originals and engine output are stored byte for byte.

## Setting up

You need **Node.js 22** and a local **Postgres** (16 or 17) with user and password `postgres`/`postgres`
on `127.0.0.1:5432`.

```bash
npm install
cp .env.example .env     # then set MASTER_KEY (the command is in the file)
npm run dev              # API on :8080, worker, and the web app with hot reload on http://localhost:5173
```

`npm run app` builds everything and starts the Windows app itself (Electron, with its own embedded
Postgres in `%LOCALAPPDATA%\Photo Studio`, or `PHOTO_STUDIO_DATA_DIR` if set).

## Tests

```bash
npm run typecheck
npm test               # unit and integration tests (uses a separate photo_studio_test database)
npm run test:e2e       # browser tests: loupe keyboard and swipe, synchronized zoom, style suggestions
npm run screenshots    # every screen at 390, 1440 and 2560 wide → docs/screenshots/
```

The website (GitHub Pages) is built from `site/`, the screenshots and `CHANGELOG.md`:

```bash
node scripts/build-site.mjs    # → _site/ (open _site/index.html); published by .github/workflows/pages.yml
node scripts/make-banner.cjs   # README banner and social preview, from scripts/banner.html
```

Placeholder people in tests and screenshots are drawn by `server/engines/stub-art.ts` (an illustration of a
made-up person, never a real photo).

Set `TEST_DATABASE_URL`, `E2E_DATABASE_URL` or `E2E_ADMIN_DATABASE_URL` if your Postgres differs.

## Building the Windows app

GitHub Actions does this on every push (`.github/workflows/windows-app.yml`): it builds the folder,
starts Photo Studio.exe from it twice on a clean Windows machine with `--smoke-test`, fails if anything is
left running or written into the app folder, and uploads the folder as **Photo-Studio-Windows**. Pushing a
tag like `v1.1.0` also publishes it as a GitHub release. Locally on Windows: `npm run dist:win`
(output in `release/win-unpacked`).

## Where things are

| Folder | What |
| --- | --- |
| `web/` | The studio (React, Vite). Design tokens in `web/src/styles.css`; see `docs/design-plan.md`. |
| `server/` | Fastify API, file storage, engine adapters (`server/engines`), prompt building and the job queue (`server/generation`), migrations (`server/db/migrations`). |
| `worker/` | The generation worker (one active at a time, via an advisory lock). |
| `desktop/` | Photo Studio.exe: Electron main process, embedded Postgres, tray icon. |
| `shared/` | Constants and helpers used by the web app and the server. |
| `tests/` | Vitest suites and Playwright browser tests (`tests/e2e`). |

Adding an image engine: [docs/ENGINES.md](docs/ENGINES.md#adding-an-engine). Why things are built the way
they are: [docs/DECISIONS.md](docs/DECISIONS.md).

## Commits and pull requests

Small, focused commits with a plain-English subject line. Before opening a pull request, run
`npm run typecheck`, `npm test` and `npm run test:e2e`, and update the README or docs when behaviour
changes. Add an entry to `CHANGELOG.md` under **Unreleased**.
