# Photo Studio

A private, single-user studio for making realistic photos of yourself for a wellness coaching website.
You upload real photos, approve the ones that look like you, and generate new images with several image
engines, side by side. Nothing is approved by software: you decide in the **Likeness Loupe**, and every
approved image is kept byte for byte in your finished library.

**It runs on your own Windows PC, for free.** No hosting, no cloud database, no accounts with web services
beyond the image providers you choose: Docker runs the app and its database on your PC, and every photo
stays in a folder on your disk. The only thing that costs money is each image you choose to generate,
paid to that image provider. Opening it from your phone is optional (Tailscale, free).

### What connects to the internet

| What | When | Why |
| --- | --- | --- |
| The image provider you choose (OpenAI, Google, Black Forest Labs, fal.ai) | Only when you press a paid button or **Test key** | Generation. Your selected photos and the prompt go to that one provider. |
| Docker Hub, npm, GitHub | Installing and updating | Downloading the app's building blocks and code. Nothing of yours is sent. |
| Tailscale (optional) | If you set up phone access | A private link between your own devices. |

Nothing else: no hosting, no analytics, no email, no cloud storage. The app's own code contacts only the
providers' API addresses (checked: `server/engines/*.ts` holds the only external addresses).

Version 1.0.0 · TypeScript · React (Vite) + Fastify · Postgres · Docker Compose.

![Gallery](docs/screenshots/07-gallery-1440.png)

- [Run it on your Windows PC](#run-it-on-your-windows-pc)
- [Optional: open it from your phone (Tailscale)](#open-it-from-your-phone-tailscale)
- [Keep it running, update it](#keep-it-running-update-it)
- [Optional: an always-on free server](#optional-an-always-on-free-server)
- [Settings (.env)](#settings-env)
- [What it costs](#what-it-costs)
- [Where images are stored](#where-images-are-stored)
- [Download, export, back up and restore](#download-export-back-up-and-restore)
- [Engines: adding one, updating a retired model ID](#engines)
- [Cost model per engine](#cost-model-per-engine)
- [Privacy and sign-in](#privacy-and-sign-in)
- [Development and tests](#development-and-tests)
- [Decisions](#decisions)
- [Screenshots](#screenshots)

---

## Run it on your Windows PC

You need, all free:

1. **Docker Desktop** (docker.com; free for personal use). Install, start it, and let it finish starting.
2. **Git** (git-scm.com), to download the code.
3. **An authenticator app** on your phone (Google Authenticator, Microsoft Authenticator, 1Password…).

Then in **PowerShell**:

```powershell
git clone https://github.com/granterogers/photo-studio.git
cd photo-studio
copy .env.example .env
notepad .env
```

Make two random keys (the first line is `MASTER_KEY`, the second `POSTGRES_PASSWORD`):

```powershell
docker run --rm node:22-alpine node -e "const c=require('crypto');console.log(c.randomBytes(32).toString('base64'));console.log(c.randomBytes(24).toString('hex'))"
```

In `.env`, set:

| Setting | Value |
| --- | --- |
| `ALLOWED_EMAIL` | your email address (it's your username; no email is ever sent) |
| `MASTER_KEY` | the first line. **Save a copy in your password manager.** |
| `POSTGRES_PASSWORD` | the second line |

Leave everything else as it is. Then:

```powershell
docker compose up -d --build                          # first time: builds the app (a few minutes)
docker compose exec -it app node dist/create-user.js  # choose your password (12+ characters)
```

Open **http://localhost:8080**, sign in with your email and password, scan the QR code with your
authenticator app and type the 6-digit code. You're in. Add your API keys in **Settings → API keys**.

**From then on**, double-click **`windows\Start Photo Studio.cmd`**: it starts Docker Desktop if needed,
starts Photo Studio and opens it in your browser. Right-click it → **Send to → Desktop (create shortcut)**
for a desktop icon. `Stop Photo Studio.cmd` stops it; `Update Photo Studio.cmd` installs a newer version.

Forgot your password? Run the `create-user` command again. It sets a new password, removes the
authenticator (you scan a new QR code at the next sign-in) and signs out every device.

## Open it from your phone (Tailscale)

Optional. Skip this if you only use Photo Studio on the PC.

Photo Studio only listens on your PC; nothing on the internet can reach it. To use it from your phone or
laptop, use **Tailscale**, a free private network between your own devices (the free Personal plan is
enough).

1. Install Tailscale on your PC (tailscale.com/download) and sign in.
2. Install the Tailscale app on your phone and sign in with the **same account**.
3. On the PC, in PowerShell: `tailscale serve --bg 8080`. The first time, it asks you to turn on HTTPS for
   your tailnet; follow the link it prints. It then shows your address, like
   `https://my-pc.tail1234.ts.net`. (If your Tailscale version's command differs, see `tailscale serve --help`.)
4. Put that address in `.env` as `APP_URL`, then run `docker compose up -d` so the app picks it up.
5. On your phone (with Tailscale switched on), open that address and sign in. Add it to your home screen.

Only devices signed in to your Tailscale account can open it. Don't use **Tailscale Funnel** for this: that
would put the app on the public internet.

## Keep it running, update it

- Photo Studio is available whenever your PC is on and awake. In Docker Desktop → Settings → General, turn
  on **Start Docker Desktop when you sign in**; the app containers restart by themselves after that. If
  you want to use it from your phone while away, set Windows not to sleep while plugged in.
- Generation jobs survive restarts: anything queued continues when the PC comes back; a request that was
  mid-flight is marked **Status unknown** and is never resent automatically.
- **Start / Stop / Update**: the three files in the `windows` folder, or in PowerShell
  `docker compose up -d`, `docker compose stop`, and `git pull` then `docker compose up -d --build`.
  Your photos and settings are kept in every case.

## Optional: an always-on free server

Not needed for normal use; this is only for using Photo Studio while your PC is off. It adds an external
service (a cloud server), so skip it if you'd rather keep everything on your PC.

If you want it reachable while your PC is off, the same setup runs on a free Linux server. The most
generous option is **Oracle Cloud's Always Free** tier (an Arm VM; Oracle reportedly reduced it to
2 cores / 12 GB RAM in June 2026, which is still plenty, plus 200 GB of disk). Caveats: sign-up asks for a
card to verify identity (Always Free resources aren't charged), Oracle may reclaim VMs it considers idle,
and you look after the server's updates yourself. Steps, once you have an Ubuntu VM:

```bash
curl -fsSL https://get.docker.com | sh                # Docker
curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up   # same Tailscale account as your phone
git clone https://github.com/granterogers/photo-studio.git && cd photo-studio
cp .env.example .env && nano .env                      # same settings; keys: openssl rand -base64 32 / openssl rand -hex 24
mkdir -p data && sudo chown 10001:10001 data           # the app runs as user 10001
sudo docker compose up -d --build
sudo docker compose exec -it app node dist/create-user.js
sudo tailscale serve --bg 8080                         # then set APP_URL and `sudo docker compose up -d`
```

Don't open port 8080 in the cloud firewall; Tailscale is the only way in.

## Settings (.env)

| Setting | Required | Meaning |
| --- | --- | --- |
| `ALLOWED_EMAIL` | yes | The only account. It's the sign-in username; nothing is emailed. |
| `REQUIRE_MFA` | yes (`1`) | Authenticator-app code at every sign-in. |
| `MASTER_KEY` | yes | 32 random bytes, base64. Encrypts API keys at rest (AES-256-GCM) and signs file links. Losing it means re-entering API keys. |
| `POSTGRES_PASSWORD` | yes | Password for the bundled database (only reachable from this computer). |
| `APP_URL` | yes | The address you open the app at (`http://localhost:8080`, or your Tailscale `https://…ts.net` address). Used for **Copy link** and published-image addresses. |
| `DATA_DIR` | no | Folder for every image. Default `./data` inside the photo-studio folder. |
| `DATABASE_URL`, `LOCAL_BLOB_DIR`, `UPLOAD_TMP_DIR` | dev only | Used by `npm run dev`; Docker sets its own. |
| `ENGINE_TIMEOUT_MS` | no | Default 240000. After this a request is marked **Status unknown** (never resent automatically). |
| `STORAGE_LIMIT_BYTES` | no | Disk space you're willing to use, for the usage bar in Settings. |
| `ENABLE_STUB_ENGINES` | no | `0`. `1` adds free test engines (development only). |
| `LOG_LEVEL` | no | `info`. Logs never contain keys, passwords, session tokens, signed links or image bytes. |

## What it costs

| Item | Cost |
| --- | --- |
| Running the app (Docker Desktop, Postgres, Tailscale Personal) | **$0** |
| Disk space | Your own. Generated PNGs at 2K are about 3–8 MB each; 1,000 images ≈ 5 GB. |
| Image engines | Pay per image, from your own provider accounts (table below). 100 generations a month at the default engines is roughly **$5–15**. |

Every paid button shows an estimate before anything is sent, and an optional monthly cap in
**Settings → Spending** is enforced on the server.

## Where images are stored

Everything is on the computer running Photo Studio, in `DATA_DIR` (default `photo-studio\data`):

| Kind | Folder | Notes |
| --- | --- | --- |
| Your uploaded photos (originals) | `data/blobs/originals` | Exact uploaded bytes, never overwritten or re-encoded. |
| HEIC working copies, thumbnails, previews | `data/blobs/working` | Made with sharp for display. |
| Generated candidates (every version) | `data/blobs/candidates` | Exact engine output. |
| Approved images | `data/blobs/finished` | Byte-identical copy of the approved candidate, hash-verified. |
| "Published" images | `data/blobs/public-website` | See note below. |
| Settings, prompts, history, encrypted API keys | Docker volume `photo-studio_db` (Postgres) | Included in **Export workspace**. |

Files are only ever served through links that are signed and expire. Generated images live in their own
folders and tables and can never be added as likeness references (upload of an identical file is
refused, shot references must be approved real photos, and a database trigger rejects it).

**Publishing for your website:** because Photo Studio is private to your devices, a "published" address
only opens on devices in your Tailscale network. To put an image on your website, **Download** it and
upload the file to your website builder. The file is byte-identical to the approved image.

## Download, export, back up and restore

- **One image**: Finished → select → **Download** (original file), or **Copy link** (works for 7 days, on
  your devices).
- **A gallery**: Gallery → **Download gallery**. **Everything**: header → **Download all**. ZIPs are stored
  without recompression; every file is byte-identical. File names:
  `<gallery>_<shot>_v<version>_<engine>_<shortId>.<ext>`.
- **Export workspace** (Settings → Storage & backup): one ZIP with the database (`db.json`), every original
  photo and every finished image, optionally the unapproved candidates. API keys, your password and the
  authenticator are never included.

**Back up** by keeping recent exports somewhere safe, e.g. a free OneDrive (5 GB) or Google Drive (15 GB)
folder or an external drive. Copying the whole `data` folder as well is a good extra; files in it are
never modified after they're written.

**Restore** onto a fresh install (new PC or server): set up as above, copy the export ZIP into the `data`
folder, then:

```powershell
docker compose exec -it app node dist/restore.js /data/photo-studio-export.zip
docker compose exec -it app node dist/create-user.js
```

The restore checks every file against its recorded SHA-256, regenerates thumbnails and previews, and
brings back any job that was still queued or running as **cancelled**, so a restore can never send a paid
request. Then sign in, set up the authenticator, and add your API keys again. It refuses to run where
photos already exist unless you add `--force`.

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
  Data URIs for `image_urls` are unconfirmed, so reference photos are uploaded to fal's own storage
  first (the same two-step upload fal's official client uses), which also means Photo Studio needs no
  public address.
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


## Privacy and sign-in

- **What leaves your computer**: only when you press a paid button, the selected reference photos (exact
  bytes) and the prompt text go to the one engine you chose. For fal.ai the photos are first uploaded to
  fal's own file storage (that's how fal receives files), under fal's retention policy. Nothing else is
  sent anywhere: no analytics, no third-party scripts, fonts are bundled, and no email is ever sent.
- **Who can get in**: one account (`ALLOWED_EMAIL`), its password and an authenticator-app code. There's
  no sign-up page; the account exists only because you created it on the computer itself. Five wrong
  passwords or codes lock sign-in for 15 minutes; a code can't be used twice. The app is only reachable
  from this computer and, through Tailscale, your own devices.
- **Sessions**: an HttpOnly, SameSite=Strict cookie; 30 days, ended after 7 days unused. Requests that
  change anything must come from the app's own address. **Settings → Security** lists sessions and has
  **Sign out everywhere**.
- **Passwords** are stored as scrypt hashes; the authenticator secret and API keys are encrypted with
  AES-256-GCM using `MASTER_KEY`. API keys are decrypted only on the server at the moment of a request and
  are never sent to the browser, logged, exported or put in prompts.
- The providers' own data policies apply to what you send them; check each account's settings.

## Development and tests

For working on the code (not needed to use the app): install **Node.js 22**, then

```powershell
npm install
docker compose up -d db        # just the database, on 127.0.0.1:5432
# in .env: put POSTGRES_PASSWORD into DATABASE_URL, and ENABLE_STUB_ENGINES=1 for free test engines
npm run create-user
npm run dev                    # API :8080, worker, web app with hot reload on http://localhost:5173
```

```powershell
npm test               # 52 unit and integration tests (needs Postgres; uses a separate photo_studio_test database)
npm run test:e2e       # browser tests: real sign-in, loupe keyboard and swipe, synchronized zoom, style suggestions
npm run screenshots    # screenshot review at 390, 1440 and 2560 wide → docs/screenshots/
```

Tests expect Postgres at `127.0.0.1:5432` with user/password `postgres`/`postgres` (or set
`TEST_DATABASE_URL`, `E2E_DATABASE_URL`, `E2E_ADMIN_DATABASE_URL`). Acceptance tests from the brief: 1, 2,
4–15 in `tests/*.test.ts`; 3 and 16 in `tests/e2e/review.spec.ts`. Browser tests sign in through the real
password + authenticator path and use stub engines; nothing is ever sent to a paid engine.

The **real likeness trial** (three demanding shots compared across the default engines, about 2 candidates
each, scored in the loupe) needs your photos and your authorisation to spend; it hasn't been run.

## Decisions

Choices the brief left open, and why.

1. **Runs on your own computer, free.** Docker Compose with two containers (Postgres, and the app: API +
   worker). The earlier Supabase + Railway deployment was replaced because both cost money beyond their
   free tiers, which are too small for a photo library (Supabase Free: 1 GB of files, pauses when idle).
   Free app hosts that sleep or lack a persistent disk can't run a background worker or keep images.
2. **Tailscale for remote access**: private to your own devices, free, automatic HTTPS, no ports opened,
   nothing exposed to the internet. Oracle Cloud Always Free is documented as the always-on alternative.
3. **Built-in sign-in** (password + authenticator app) instead of emailed magic links: no email service to
   set up or pay for, works offline. scrypt password hashes, TOTP (RFC 6238, ±30 s, no code reuse), lockout
   after 5 failures, HttpOnly SameSite=Strict session cookie, origin check on every change. The password
   can only be set or reset on the computer itself.
4. **Files on disk** behind a storage interface (`server/storage`); links are HMAC-signed, expire, and are
   relative so they work at any address (localhost or Tailscale).
5. **Job queue**: a Postgres table claimed with `FOR UPDATE SKIP LOCKED`. Jobs survive restarts; a job row
   with the request hash is written before any engine call; an identical request in flight is reused.
6. **One active worker** via a session advisory lock. After a crash, mid-request jobs become **Status
   unknown** (never resent automatically) and unsent jobs go back to the queue.
7. **Row-level security** is enabled and forced on every table with an owner-only policy, as defence in
   depth; the server itself connects as the database owner after checking the session.
8. **fal.ai references** are uploaded to fal's storage, because the app has no public address and data URIs
   aren't confirmed for Seedream.
9. **Gemini** uses `generateContent` (documented, labelled legacy) rather than the newer Interactions API,
   because its request and usage fields are stable and fully documented.
10. **Seedream needs at least one image**, so **No person** shots can't use it; the app says so before sending.
11. **Matched face scale** in the loupe: both images fitted to the same height; no face detection (it would
    be another model touching your photos). Zoom and pan are synchronized.
12. **Uniform 4:5 tile frames** in grids; images are never cropped.
13. **ZIP downloads** use 2-minute download tickets and are streamed without recompression.
14. **Copy link** is valid for 7 days. **Trash** keeps items 30 days.
15. **Spending cap** is checked on the server at enqueue time, including **Send again**.
16. **Theme** is stored per device; everything else (panel state, drafts) on the server.
17. **Restore** brings in-flight jobs back as cancelled, so restoring can never trigger spending.
18. **HEIC** uploads keep the original; a JPEG working copy is made for display and for engines.
19. **Edit a real photo**: the protected area is copied back from your original pixels and checked byte for
    byte ("Protected area verified"); engine masks are only guidance.
20. **Draft models** are a per-request toggle, recorded on each candidate.
21. **Stub engines** exist only with `ENABLE_STUB_ENGINES=1`, for development and tests.
22. **Screenshots** use generated placeholder portraits, never real photos.
23. **Verified in the development container**: the Docker image was built and the Compose stack run end to
    end (account created inside the container, sign-in with an authenticator code, upload, files written to
    the data folder).

## Screenshots

Every screen in its key states at phone (390), laptop (1440) and 4K (2560) widths is in
[docs/screenshots](docs/screenshots/); the review notes and fixes are in
[docs/screenshot-review.md](docs/screenshot-review.md). The design plan is
[docs/design-plan.md](docs/design-plan.md).

| | |
| --- | --- |
| ![Likeness Loupe](docs/screenshots/11-loupe-1440.png) Likeness Loupe | ![Engine comparison](docs/screenshots/13-loupe-comparison-1440.png) Engine comparison |
| ![Shot editor](docs/screenshots/08-shot-editor-1440.png) Shot editor | ![Finished](docs/screenshots/15-finished-panel-1440.png) Finished library |
| ![Core photos](docs/screenshots/05-library-1440.png) Core photos | ![Sign in](docs/screenshots/01-sign-in-1440.png) Sign in |
| ![Loupe on a phone](docs/screenshots/11-loupe-390.png) Loupe on a phone | ![New gallery](docs/screenshots/04-new-gallery-1440.png) New gallery |
