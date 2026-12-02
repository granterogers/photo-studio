# Photo Studio

A private, single-user studio for making realistic photos of yourself for a wellness coaching website.
You upload real photos, approve the ones that look like you, and generate new images with several image
engines, side by side. Nothing is approved by software: you decide in the **Likeness Loupe**, and every
approved image is kept byte for byte in your finished library.

Version 1.0.0 · TypeScript · React (Vite) + Fastify · Supabase (Postgres, Auth, Storage) · one Docker image.

![Gallery](docs/screenshots/07-gallery-1440.png)

- [Local setup on Windows](#local-setup-on-windows)
- [Deployment](#deployment)
- [Environment variables](#environment-variables)
- [Monthly running cost](#monthly-running-cost)
- [Where images are stored](#where-images-are-stored)
- [Download, export, back up and restore](#download-export-back-up-and-restore)
- [Engines: adding one, updating a retired model ID](#engines)
- [Cost model per engine](#cost-model-per-engine)
- [Privacy](#privacy)
- [Tests](#tests)
- [Decisions](#decisions)
- [Screenshots](#screenshots)

---

## Local setup on Windows

You need:

1. **Node.js 22 LTS** (or newer) from nodejs.org. Check with `node -v`.
2. **Docker Desktop** (the Supabase CLI runs the local database, auth and storage in containers). Start it
   before step 5.
3. **Git**.

Then, in PowerShell:

```powershell
git clone https://github.com/<you>/photo-studio.git
cd photo-studio
npm install
copy .env.example .env
npx supabase start          # first run downloads the images; takes a few minutes
npx supabase status -o env  # shows the local URL and keys
```

Fill in `.env`:

| Variable | Local value |
| --- | --- |
| `ALLOWED_EMAIL` | any address, e.g. `me@example.test` (local email is caught by Mailpit, nothing is sent) |
| `MASTER_KEY` | run `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | `ANON_KEY` and `SERVICE_ROLE_KEY` from `supabase status` |
| `SUPABASE_JWT_SECRET` | `JWT_SECRET` from `supabase status` (only used for older HS256 tokens; safe to leave empty) |
| `ENABLE_STUB_ENGINES` | `1` (free test engines; never enable in production) |

```powershell
npm run create-user   # creates the one allowed account in local Supabase Auth
npm run dev           # API on :8080, worker, and the web app on http://localhost:5173
```

Open http://localhost:5173, enter your email, then open **Mailpit** at http://127.0.0.1:54324 to click the
sign-in link. Scan the QR code with an authenticator app (1Password, Google Authenticator, Authy…) and
enter the 6-digit code. From then on every sign-in asks for the link and a code.

Stop with `Ctrl+C`; `npx supabase stop` stops the local Supabase containers (your data is kept).

> If you have `SUPABASE_*` variables set globally in Windows, they take precedence over `.env`
> (Node's `--env-file` doesn't override existing variables). Remove them, or set them per session.

## Deployment

The default deployment is **Supabase** (database, sign-in, file storage) plus **one container** on
**Railway** running the API and the generation worker together. Any container host works (Fly.io, Render…):
the image is a plain Dockerfile.

### 1. Supabase project

1. Create a project at supabase.com. Pick a region near you. Save the database password.
2. **Authentication → Sign In / Providers → Email**: keep Email enabled; turn **off** "Allow new users to
   sign up". (The app also rejects any email other than `ALLOWED_EMAIL`, so this is a second lock.)
3. **Authentication → Multi-Factor**: make sure **TOTP (App Authenticator)** is enabled.
4. **Authentication → URL Configuration**: set **Site URL** to your app address (e.g.
   `https://photo-studio.up.railway.app`) and add the same address to **Redirect URLs**.
5. **Project Settings → API Keys**: copy the project URL, the `anon` (publishable) key and the
   `service_role` (secret) key.
6. **Connect → Session pooler**: copy the connection string (port **5432**, not the 6543 transaction
   pooler: the worker uses a session-level lock). You'll set it as `DATABASE_URL` with `DATABASE_SSL=1`.

You don't create tables or buckets by hand: the app runs its migrations and creates its private buckets
on start.

### 2. Railway service

1. Create a project at railway.com → **Deploy from GitHub repo** → choose this repository. Railway finds
   the `Dockerfile` and `railway.json`.
2. Add the variables from [Environment variables](#environment-variables) under **Variables**.
3. **Settings → Networking → Generate domain**. Put that address in `APP_URL`, and in Supabase's Site URL
   and Redirect URLs (step 1.4).
4. Deploy. The health check is `/api/health`.
5. Create your account once, from your computer, pointing at the hosted project:
   ```powershell
   $env:SUPABASE_URL="https://<ref>.supabase.co"; $env:SUPABASE_SERVICE_ROLE_KEY="<service role key>"; $env:ALLOWED_EMAIL="you@yourdomain.com"; $env:MASTER_KEY="<same as Railway>"; $env:DATABASE_URL="<session pooler URL>"
   npm run create-user
   ```
   (Or in the Railway shell: `node dist/create-user.js`.)
6. Open the app, sign in with the emailed link, set up your authenticator app, then add API keys in
   **Settings → API keys**.

### 3. Deploy on push to main (optional)

`.github/workflows/ci.yml` runs type checks, the test suite (against a Postgres service) and the build on
every push. `.github/workflows/deploy.yml` deploys `main` to Railway after CI passes. To enable it:

- In Railway: **Project Settings → Tokens** → create a project token.
- In GitHub: **Settings → Secrets and variables → Actions** → secret `RAILWAY_TOKEN`, variable
  `RAILWAY_SERVICE` (the service name).

Or simply leave Railway's own GitHub integration on (it redeploys on every push to the connected branch)
and don't add the secret; the deploy job then fails harmlessly. One command from your computer also works:
`npx @railway/cli up`.

### Splitting the worker (optional)

The container runs `node start-all.mjs`, which starts `dist/server.js` and `dist/worker.js`. To run them as
two services, create a second Railway service from the same repository and set the start commands to
`node dist/server.js` and `node dist/worker.js`. Only one worker is ever active (a database lock); a second
copy waits as a standby.

## Environment variables

| Variable | Required | Meaning |
| --- | --- | --- |
| `ALLOWED_EMAIL` | yes | The only address that may sign in. Changing it is the only way to change who can sign in. |
| `REQUIRE_MFA` | yes (`1`) | Authenticator-app code required at every sign-in. |
| `MASTER_KEY` | yes | 32 random bytes, base64. Encrypts API keys at rest (AES-256-GCM). Losing it means re-entering keys; nothing else depends on it. |
| `DATABASE_URL` | yes | Supabase session pooler connection string (port 5432). |
| `DATABASE_SSL` | yes (`1` hosted) | TLS to Postgres. |
| `SUPABASE_URL` | yes | `https://<ref>.supabase.co`. |
| `SUPABASE_ANON_KEY` | yes | Public key the browser uses for sign-in only. |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Server-only; used for file storage and account admin. Never sent to the browser. |
| `SUPABASE_JWT_SECRET` | no | Only for projects still on the legacy HS256 secret. Current projects use signing keys (JWKS), which need nothing here. |
| `APP_URL` | yes | Public address of the app. |
| `PORT` / `HOST` | no | Default `8080` / `0.0.0.0` in the container. |
| `BLOB_STORE` | no | `supabase` (default). `local` stores files on disk; development and tests only. |
| `ENABLE_STUB_ENGINES` | no | `0` in production. `1` adds free test engines. |
| `ENGINE_TIMEOUT_MS` | no | Default 240000. After this, a request is marked **Status unknown** (never resent automatically). |
| `STORAGE_LIMIT_BYTES` | no | Your plan's storage, for the usage bar in Settings. |
| `LOG_LEVEL` | no | `info` by default. Logs never contain keys, auth headers, signed URLs or image bytes. |

## Monthly running cost

Prices as published at the time of writing (December 2026); check the providers' pricing pages before
relying on them.

| Item | Free tier | What it costs |
| --- | --- | --- |
| Supabase | 500 MB database, 1 GB file storage, 5 GB egress; free projects **pause after a week without activity** (you unpause in the dashboard) | **Pro $25/month**: 8 GB database, 100 GB storage, 250 GB egress, no pausing |
| Railway | none for always-on services | **Hobby $5/month**, which includes $5 of usage. One small container (API + worker, ~200–300 MB RAM) usually fits inside it |
| Image engines | none | Pay per image, from your own provider accounts (see below) |

Typical month for this app:

- **Lean**: Supabase Free + Railway Hobby = **about $5/month** plus images. Fine to start; watch the 1 GB
  storage limit (generated PNGs at 2K are 3–8 MB each, so roughly 150–250 candidates) and the weekly pause.
- **Comfortable**: Supabase Pro + Railway Hobby = **about $30/month** plus images.
- **Images**: 100 generations a month at the default engines is roughly **$5–15** (e.g. 50 × Nano Banana
  Pro at $0.134 + 50 × gpt-image-2.6 high at ~$0.10–0.20 depending on size and references).

To keep storage down, delete rejected versions (**Gallery → Delete rejected** or **Settings → Trash**):
they go to the trash and are removed for good after 30 days.

## Where images are stored

All buckets are **private** Supabase Storage buckets, except `public-website`.

| Kind | Bucket | Notes |
| --- | --- | --- |
| Your uploaded photos (originals) | `originals` | Exact uploaded bytes, never overwritten or re-encoded. Named by SHA-256. |
| HEIC working copies, thumbnails, previews | `working` | Made with sharp for display (and a JPEG copy of HEIC for engines that need it). |
| Generated candidates (every version) | `candidates` | Exact engine output. In **Edit a real photo** mode the raw output is kept too. |
| Approved images | `finished` | Byte-identical copy of the approved candidate, hash-verified. |
| Published for website | `public-website` | Only images you explicitly publish. Unpublish deletes the public copy. |
| Workspace exports | streamed to you | Not stored on the server. |

Generated images live in their own tables and buckets and can never be added as likeness references:
upload of an identical file is refused, shot references must be approved real photos, and the database
itself rejects it (a trigger), all covered by tests.

The database (Supabase Postgres, schema `studio`) holds settings, prompts, every job and candidate record,
the spending ledger and encrypted API keys. Row-level security is on for every table.

## Download, export, back up and restore

- **One image**: Finished → select → **Download** (original file) or **Copy link** (a private link that
  expires after 7 days).
- **A gallery**: Gallery → **Download gallery**, or the button beside each gallery in Finished.
- **Everything**: header → **Download all**. ZIPs are built on the server as you download them, stored
  without recompression, so every file is byte-identical to the finished image.
- File names: `<gallery>_<shot>_v<version>_<engine>_<shortId>.<ext>`, stable and unique.
- **Export workspace** (Settings → Storage & backup): one ZIP with `db.json` (settings, prompts, history),
  every original photo and every finished image, optionally the unapproved candidates too. API keys are
  never included.

**Backups.** Supabase Pro takes daily database backups. Files in Storage aren't covered by those, so make
a habit of **Export workspace** (e.g. monthly, or after a big session) and keep the ZIP somewhere safe.

**Restore into a fresh deployment.** Deploy as above (new Supabase project, same or new Railway service),
then from your computer with `.env` pointing at the new project:

```powershell
npm run restore -- C:\path\to\photo-studio-export.zip
```

(In the container: `node dist/restore.js /path/to/export.zip`.) The restore checks every file against its
recorded SHA-256, regenerates thumbnails and previews from the originals, re-publishes images that were
public (at the new address), and brings back any job that was still queued or running as **cancelled**, so a
restore can never send a paid request. Then sign in and add your API keys again. It refuses to run on a
deployment that already has photos unless you add `--force`.

## Engines

Every engine is one adapter implementing `ImageEngine` (`server/engines/types.ts`) plus one line in
`server/engines/registry.ts`. Model IDs, defaults, concurrency, pricing and prompt adapters live in
**Settings → Engines**, not in code.

| Engine | Provider | Default model | Photos of a person |
| --- | --- | --- | --- |
| OpenAI GPT Image 2.6 (default) | OpenAI | `gpt-image-2.6-sunburst` (draft: `gpt-image-2.6-flare`) | 16 |
| Nano Banana Pro | Google Gemini API | `gemini-3-pro-image` | 5 |
| Nano Banana 2.1 | Google Gemini API | `gemini-nano-banana-2.1` | 4 |
| FLUX 3 Image | Black Forest Labs | `flux-3-image` (FLUX.2 [max]: `flux-2-max`) | 10 (FLUX.2: 8) |
| Seedream 5 Pro | fal.ai | `bytedance/seedream/v5/pro/edit` (draft: `bytedance/seedream/v5.5/edit`) | 10 |
| Personal model (LoRA) | fal.ai | `fal-ai/flux-2/lora` (off; hooks only) | — |

If a shot has more photos than an engine accepts, the app **blocks** the request and says how many to
remove. It never trims your selection.

**Updating a retired model ID.** Settings → Engines → the engine → **Model ID** → Save. Existing candidates
keep the model they were made with. If the new model has different limits, update `capabilities()` in the
adapter.

**Adding an engine.**

1. Create `server/engines/<name>.ts` exporting an `ImageEngine`: `capabilities()` (reference limits,
   sizes, qualities), `validate()`, `estimateCost()`, `generate()` (send the exact bytes, return the exact
   output bytes plus usage and cost) and optionally a free `testKey()`.
2. Add it to `REAL_ENGINES` in `server/engines/registry.ts` and, if it needs a new key, a provider in
   `PROVIDERS` (`shared/constants.ts`).
3. Add a request-shape test in `tests/engines.test.ts` with a mocked `fetch`.

Paid requests are never retried automatically. Timeouts and dropped connections become **Status unknown**
with an explicit **Send again (may be charged twice)**.

### Differences from the brief, found in the providers' live docs (December 2026)

Full notes with sources: [docs/engine-research.md](docs/engine-research.md).

- **OpenAI**: confirmed IDs, 16 images, image 1 / mask behaviour, `usage` billing; don't send
  `input_fidelity`. The mask must be a PNG under 4 MB. Docs disagree on `xhigh`/`max` quality for 2.6;
  they're offered and a live call will confirm. Flare costs the same per token as sunburst (it's faster,
  not cheaper).
- **Gemini**: IDs have no `-preview` suffix. Nano Banana 2.1 is `gemini-nano-banana-2.1`. Pro takes up to
  5 people (14 images total), 2.1 up to 4. The 20 MB limit covers the whole request; larger requests use the
  Files API. Google now leads with the Interactions API and labels `generateContent` "legacy" but supported;
  the adapter uses `generateContent` (see Decisions).
- **BFL**: FLUX 3 takes one `images` array (up to 10), not `input_image_N`; those fields are FLUX.2, which
  caps at 8 and bills references ($0.03/MP). FLUX 3 doesn't bill references.
- **fal / Seedream**: IDs have no `fal-ai/` prefix; latest Pro is v5 Pro, 5.5 is the newest non-Pro.
  Data URIs for `image_urls` are unconfirmed, so references go as short-lived signed URLs.
- **LoRA**: the FLUX.2 equivalents are `fal-ai/flux-2-trainer-v2` (training) and `fal-ai/flux-2/lora`
  (inference). Hooks are in place; training is phase 10, only when you ask.

## Cost model per engine

Every paid button shows an estimate first; totals in **Settings → Spending** come from what each provider
reports (estimates are marked when a provider doesn't report cost). An optional monthly cap is enforced on
the server.

| Engine | How it's billed | Rough per image |
| --- | --- | --- |
| OpenAI GPT Image 2.6 | Tokens: text in $5/M, image in $8/M, image out $30/M (same for sunburst and flare) | ~$0.05–0.25, rising with size, quality and number of reference photos |
| Nano Banana Pro | Tokens: input $2/M (≈$0.0011 per reference), image out $120/M | **$0.134** at 1K/2K, $0.24 at 4K |
| Nano Banana 2.1 | Tokens: input $1.50/M, image out $30/M | $0.034 (1K), $0.050 (2K), $0.113 (4K) |
| FLUX 3 Image | Per image by resolution; references free; exact cost returned per request | $0.048 (1K), $0.07 (1.5K), $0.10 (2K) |
| FLUX.2 [max] | $0.07 first MP + $0.03 per extra MP; references $0.03/MP | ~$0.10–0.25 |
| Seedream 5 Pro | Per image; first reference free, $0.0045 per extra | $0.0675 (≤1536²), $0.135 (≤2048²) |
| LoRA (later) | Training $6.40 per 1000 steps once; inference $0.021/MP | ~$0.02–0.05 |

## Privacy

- **What leaves the app**: only when you press a paid button, the selected reference photos (exact bytes)
  and the prompt text go to the one engine you chose. For fal.ai, the engine fetches the photos from signed
  links that expire within minutes. Nothing else is sent anywhere: no analytics, no third-party scripts,
  fonts are bundled.
- **What is public**: only images you explicitly **Publish for website**. They're labelled Public and
  **Unpublish** deletes the public copy. Everything else, including copy links, is private and expires.
- **Who can get in**: one email address (set on the server), a sign-in link plus an authenticator code,
  sign-ups disabled, and a server check of every request (email, MFA level, session not signed out).
  **Settings → Security** lists sessions and has **Sign out everywhere**.
- **API keys**: encrypted with AES-256-GCM before they're stored, decrypted only on the server at the moment
  of a request, never sent to the browser, logged, exported or put in prompts.
- The providers' own data policies apply to what you send them (OpenAI, Google, BFL and fal each offer
  API terms where inputs aren't used for training by default; check each account's settings).

## Tests

```powershell
npm test                # 48 unit and integration tests (needs local Supabase running, uses a separate test database)
npm run test:e2e        # browser tests: sign-in, loupe keyboard and swipe, synchronized zoom, style suggestions
npm run screenshots     # screenshot review at 390, 1440 and 2560 wide → docs/screenshots/
```

Acceptance tests from the brief: 1, 2, 4–15 in `tests/*.test.ts`; 3 and 16 in `tests/e2e/review.spec.ts`
(3's server half is also in `tests/prompts.test.ts`). Browser tests sign in for real against local Supabase
Auth (magic link and TOTP) and use stub engines; nothing is ever sent to a paid engine.

The **real likeness trial** (three demanding shots compared across the default engines, about 2 candidates
each, scored in the loupe) needs your photos and your authorisation to spend; it hasn't been run.

## Decisions

Choices the brief left open, and why.

1. **Stack**: Vite + React SPA and a Fastify API in one TypeScript package, served from one container.
   Simplest to run locally on Windows and to deploy.
2. **Job queue**: a Postgres table claimed with `FOR UPDATE SKIP LOCKED`, not a queue library. Jobs survive
   restarts; a job row with the request hash is written before any engine call; an identical request in
   flight is reused instead of sent twice (double clicks, second tabs).
3. **One active worker** via a session advisory lock; others wait as standbys. After a crash, jobs that were
   mid-request become **Status unknown** (never resent automatically) and jobs not yet sent go back to the
   queue.
4. **API and worker in one container** by default (cheapest); splitting them is one setting.
5. **Database access**: the server connects to Postgres directly with a privileged role, and the `studio`
   schema isn't exposed through Supabase's REST API. RLS is still enabled and forced on every table, with an
   owner-only policy (allow-listed email at MFA level aal2) as defence in depth; a test proves other users
   and aal1 sessions see nothing.
6. **Token checks**: the server verifies Supabase tokens by their algorithm: asymmetric (ES256/RS256)
   against the project's published keys, HS256 against the legacy secret only if one is configured. It also
   checks the email, `aal2`, and that the session hasn't been signed out.
7. **Gemini**: uses `generateContent` (documented and supported, labelled legacy) rather than the new
   Interactions API, because its request and usage fields are stable and fully documented; switching is one
   adapter.
8. **fal references** go as signed URLs that expire in minutes, because data URIs aren't confirmed.
9. **Seedream needs at least one image**, so **No person** shots can't use it; the app says so before sending.
10. **Matched face scale** in the loupe: both images are fitted to the same height. Portraits framed alike then
    show the face at about the same size; no face detection runs (it would be another model touching your
    photos). Zoom and pan are synchronized.
11. **Uniform 4:5 tile frames** in grids so mixed aspect ratios line up; images are never cropped.
12. **ZIP downloads** use short-lived download tickets (2 minutes) and are streamed without recompression.
13. **Copy link** creates a signed URL valid for 7 days (the maximum offered).
14. **Trash**: 30 days, then files are deleted and a tombstone row is kept so history stays consistent.
15. **Spending cap** is checked on the server at enqueue time, including **Send again**.
16. **Theme** is stored per device (browser storage); everything else, including panel collapse state and
    drafts, is stored on the server so it follows you between devices.
17. **Restore** brings in-flight jobs back as cancelled, so restoring can never trigger spending.
18. **HEIC** uploads keep the original; a JPEG working copy is made for display and for engines that can't
    read HEIC.
19. **Edit a real photo**: the protected area is copied back from your original pixels on the server and
    checked byte for byte ("Protected area verified"); engine masks are only labelled as guidance.
20. **Draft models** are a per-request toggle in the shot editor, recorded on each candidate.
21. **Stub engines** (three, with different reference limits) exist only when `ENABLE_STUB_ENGINES=1`, for
    development and tests.
22. **Screenshots** use generated placeholder portraits, never real photos.
23. **Docker image not built in the development container** (Docker Hub rate-limited it); the production
    bundle was verified by running the built `dist/` server and worker in the browser tests.

## Screenshots

Every screen in its key states at phone (390), laptop (1440) and 4K (2560) widths is in
[docs/screenshots](docs/screenshots/); the review notes and fixes are in
[docs/screenshot-review.md](docs/screenshot-review.md). The design plan is
[docs/design-plan.md](docs/design-plan.md).

| | |
| --- | --- |
| ![Likeness Loupe](docs/screenshots/11-loupe-1440.png) Likeness Loupe | ![Engine comparison](docs/screenshots/13-loupe-comparison-1440.png) Engine comparison |
| ![Shot editor](docs/screenshots/08-shot-editor-1440.png) Shot editor | ![Finished](docs/screenshots/15-finished-panel-1440.png) Finished library |
| ![Core photos](docs/screenshots/05-library-1440.png) Core photos | ![Spending](docs/screenshots/19-settings-spending-1440.png) Spending cap reached |
| ![Loupe on a phone](docs/screenshots/11-loupe-390.png) Loupe on a phone | ![New gallery](docs/screenshots/04-new-gallery-1440.png) New gallery |
