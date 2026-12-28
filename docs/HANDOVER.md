# Handover: carrying on Photo Studio development

This page brings a new development session up to speed. It reflects the state as of **v1.4.90**
(4 December 2026). The repository is the source of truth: read this page, then
[CONTRIBUTING.md](../CONTRIBUTING.md) and [DECISIONS.md](DECISIONS.md).

## What Photo Studio is

It's a private app for one person, running on Windows. It makes realistic photos of the owner for a
wellness coaching website. It's built with Electron, Fastify (API), a separate worker process, an
embedded Postgres database and React, and it runs entirely on the owner's PC. Image engines:

- **Paid:** OpenAI, Gemini, FLUX and Seedream.
- **Free, by hand-off:** websites such as ChatGPT and Gemini.
- **Free, on this PC:** the local AI (AI Toolkit with Z-Image Turbo, plus Qwen3-VL for describing and
  tagging photos, and for planning each photo of a prompt-made gallery; online galleries are planned by
  Gemini, decision 102).

## Working with the owner

- **Updates:** keep them short. Use 🟢🟡🔴 traffic lights, not long explanations.
- **Tell them when it's live.** "Live" means the release is published and the app can update to it.
- **In the app, use plain words.** Write "Replace", "Reference photos" and "Virtual model", not technical terms.
  Button and toast text are part of the product.
- **Automatic merge and release are approved** for normal feature work. Open a PR, wait for green
  checks, merge, wait for the release, then report back.

## Rules that always apply

- **Paid API calls:** make real ones only after the owner explicitly says so, each time. Everything
  else uses the free stub engines (`ENABLE_STUB_ENGINES=1`). Engine adapters are tested with a mocked
  `fetch`.
- **Never commit:** photos, generated images, `.env` files or keys. Only `.env.example` goes in git.
- **Keys** never reach the browser, the logs or a prompt. `tests/security.test.ts` checks this.
- **Placeholder images only** in tests and screenshots, never the owner's photos.
- **Images** are never overwritten or re-encoded. They're stored byte for byte, with checksums.
- **Privacy:** don't put the owner's personal details in code, commits or requests to outside
  services.
- **Model names:** don't put AI model identifiers in commits, PRs or code comments.

## Starting a fresh cloud session

The cloud container already has Node 22, Postgres 16 and Chromium with Playwright. Run this once:

```bash
service postgresql start            # it also stops now and then mid-session: run it again on "connection refused"
PGPASSWORD=postgres psql -h 127.0.0.1 -U postgres -tc 'select 1' \
  || sudo -u postgres psql -c "alter user postgres password 'postgres'"
npm ci
```

You don't need `.env` for tests. They default to
`postgresql://postgres:postgres@127.0.0.1:5432/photo_studio_test` (unit tests) and `…/photo_studio_e2e`
(browser tests), and they create those databases themselves.

| Check | Command | Notes |
| --- | --- | --- |
| Types | `npm run -s typecheck` | Also covers `tests/e2e`. Run it after **every** edit, test names included. |
| Unit and integration | `npm test` | About 70 s, 118 tests. |
| Web build | `npm run -s build:web` | |
| Browser tests | `npx playwright test --project=e2e --trace off` | About 40 s, 12 tests. Builds first. |
| Screenshots | `npx playwright test --project=screens --trace off` | About 3 min. Writes `docs/screenshots/`. |

Don't run `playwright install`. The Chromium already in the container is the one to use.

## Branches, PRs and releases

- **Branch:** work on a `claude/…` branch and push with `git push -u origin <branch>`. Never push to
  `main` directly.
- **PR checks:** the `test` check (it shows twice, one per push and pull-request event) and `app`
  (Windows: builds the exe, smoke-tests it and checks updates and install). All must pass.
- **GitHub access:** only `gh api` (REST) works in the cloud. `gh pr` and GraphQL are refused.
  - Open a PR with
    `gh api repos/granterogers/photo-studio/pulls -f title=… -f head=<branch> -f base=main -F body=@file`.
  - PR bodies use the headings **What and why** and **Checks**.
  - Merge with
    `gh api -X PUT repos/granterogers/photo-studio/pulls/<n>/merge -f merge_method=merge -f sha=<head sha>`.
- **Releases:** every merge to `main` publishes the next version, numbered `1.4.<build number>`, through
  `.github/workflows/windows-app.yml`. The app's own update check installs it. Find the run with
  `actions/runs?branch=main&event=push&head_sha=<merge sha>`. When `CI` and `Windows app` both succeed,
  `releases/latest` shows the new tag.
- **Changelog:** add every change to `CHANGELOG.md` under **Unreleased**. Record design choices as a
  numbered item in `docs/DECISIONS.md`; the next one is **61**.

To wait for the checks, merge and wait for the release in one go, run something like this in the
background. Set `PR` and `SHA` first.

```bash
R=repos/granterogers/photo-studio
until gh api "$R/commits/$SHA/check-runs" --jq '[.check_runs[]|select(.status!="completed")]|length' | grep -qx 0; do sleep 30; done
gh api "$R/commits/$SHA/check-runs" --jq '.check_runs[]|"\(.name) \(.conclusion)"'   # all must be success
M=$(gh api -X PUT $R/pulls/$PR/merge -f merge_method=merge -f sha=$SHA --jq .sha)
until gh api "$R/actions/runs?branch=main&event=push&head_sha=$M" --jq '[.workflow_runs[]|select(.status!="completed")]|length' | grep -qx 0; do sleep 30; done
gh api "$R/releases/latest" --jq .tag_name
```

## Where things are

The folder layout is in [CONTRIBUTING.md](../CONTRIBUTING.md#where-things-are). The parts touched most
recently:

| Area | Files |
| --- | --- |
| Making images (queue, runner, storing) | `server/generation/jobs.ts`, `server/generation/runner.ts` |
| Kept images, delete and restore, publish | `server/finished/service.ts` |
| Local AI: install, download, learn, tag | `server/localai/{real,fake,toolkit,worker,service}.ts`, `server/library/people.ts` |
| Galleries and shots | `server/library/galleries.ts`, `web/src/features/{Gallery,ShotEditor}.tsx` |
| Planning each photo (LLM) | `shared/planner.ts`, `server/planning/planner.ts`, `PLAN_SCRIPT` in `server/localai/toolkit.ts` |
| Photo viewer and zoom view | `web/src/features/{GalleryViewer,Loupe}.tsx` |
| Migrations | `server/db/migrations/0NN_*.sql`; the latest is `031_person_gender.sql` |
| One folder for everything, file check | `server/storage/{oneFolder,checkup}.ts`, `bringTogetherIfAsked` in `desktop/main.ts` |
| Windows-only checks | `.github/workflows/windows-app.yml`, `tests/windows/` |
| README banner and tour | `scripts/banner.html` and `scripts/make-banner.cjs`; `docs/TOUR.md` |
| Placeholder people | `server/engines/stub-art.ts` (stub engines, simulated local AI, test photos) |

## Recent work (v1.4.80 to v1.4.90)

- **v1.4.80:** the 12.3 GB learning download is its own resumable step (People → Learn: Download, then
  Learn). Learning then runs offline. Copy buttons were added to error and debug text.
- **v1.4.83:** the zoom view shows just the generated image, without the side-by-side comparison.
- **v1.4.86:** photos are tagged automatically by the local vision model (framing, angle, expression,
  light). A tag set by hand always wins.
- **v1.4.90:** approve and reject are gone. Every image is kept the moment it's made.
  - **Replace** makes a new version and sends the old one to the trash once the new one is stored
    (`jobs.replaces_candidate_id`).
  - **Delete** sends an image to the trash, with Undo.
  - "Approved images" is now **All images**.
  - Dialogs now sit above the viewer and zoom view (`.overlay` z-index 70).

## Open items

- 🟡 **Auto-tagging hasn't run on the real model yet.** It's tested with the simulation only; there's
  no GPU in the cloud. The first real run on the owner's PC is the real test. If it goes wrong, the
  People page shows the error with a Copy button. Ask the owner to paste it.
- 🟡 **Two Dependabot PRs are open.**
  - **#2:** GitHub Actions versions. Probably safe; merge once checks pass.
  - **#3:** embedded-postgres 17 → 18 beta. Don't merge without a plan: a major Postgres version
    can't open the owner's existing data folder without an upgrade step.
- ⚪ **Leftovers from the review flow, harmless:**
  - `GET /api/candidates/pending` and `usePending` (`web/src/lib/queries.ts`) are unused.
  - The zoom view's route is still `/review/:candidateId`.
  - Old versions marked `rejected` stay hidden.
- ⚪ **Roadmap** (README): a personal model on "Edit a real photo" shots, and realism tuning per engine.

## Lessons learned

- **Postgres** in the container stops without warning. On `ECONNREFUSED`, run
  `service postgresql start`.
- **Test names** in single quotes can't contain an apostrophe ("it's"). Typecheck after renaming
  anything. v1.4.90 needed a second push because of this.
- **Screenshots:** a full run rewrites about 90 files. Keep the ones your change really affects and
  revert the rest:
  `git diff --name-only docs/screenshots | grep -v -E '<pattern>' | xargs -r git checkout --`.
  Changes to the top bar affect almost every screen.
- **Quick visual checks:** write a throwaway `tests/e2e/zz-tmp.spec.ts`, then delete it before
  committing.
- **Local AI status** is throttled (`localTick`, 1.5 s). Tests that pause or resume must wait longer
  than that.
- **Zoom view:** the wheel zoom needs `ref={stage}` on `.loupe-stage`. It was lost once in a rewrite.
- **Windows-only behaviour** (long paths, junctions, the real Hugging Face download, the exe itself) can
  only be proved in the `app` check on Windows CI. Add a step to `windows-app.yml` rather than guessing.
