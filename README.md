# Photo Studio

A private, single-user studio for making realistic photos of yourself for a wellness coaching website.
You upload real photos, approve the ones that look like you, and generate new images with several image
engines, side by side. Nothing is approved by software: you decide in the **Likeness Loupe**, and every
approved image is kept byte for byte in your finished library.

**Nothing to install.** Unzip the Photo Studio folder anywhere on your Windows PC and double-click
**Photo Studio.exe**. Its database, server and generation worker start in the background and the studio
opens in your browser (Edge, or whichever is your default) at `http://localhost:8080`. No installer, no
commands to type, no hosting and no cloud database. Every photo stays in a folder on your PC. The only thing that costs money is each image you choose to generate, paid to that image provider.

### What connects to the internet

| What | When | Why |
| --- | --- | --- |
| The image provider you choose (OpenAI, Google, Black Forest Labs, fal.ai) | Only when you press a paid button or **Test key** | Generation. Your selected photos and the prompt go to that one provider. |
| GitHub | When you download the app | Getting the app. Nothing of yours is sent. |
| Tailscale (optional) | If you set up phone access | A private link between your own devices. |

Nothing else: no hosting, no analytics, no email, no cloud storage, no automatic updates. The app's own
code contacts only the providers' API addresses (checked: `server/engines/*.ts` holds the only external
addresses).

Version 1.0.0 · TypeScript · React (Vite) + Fastify · Postgres (built in) · Electron (only to run the background parts and the tray icon on Windows).

![Gallery](docs/screenshots/07-gallery-1440.png)

- [Get it running on Windows](#get-it-running-on-windows)
- [Using it day to day](#using-it-day-to-day)
- [Choosing an image engine](#choosing-an-image-engine)
- [Optional: open it from your phone (Tailscale)](#optional-open-it-from-your-phone-tailscale)
- [Update or remove](#update-or-remove)
- [What it costs](#what-it-costs)
- [Where images are stored](#where-images-are-stored)
- [Download, export, back up and restore](#download-export-back-up-and-restore)
- [Engines: adding one, updating a retired model ID](#engines)
- [Cost model per engine](#cost-model-per-engine)
- [Privacy and sign-in](#privacy-and-sign-in)
- [Alternative: run it on a server with Docker](#alternative-run-it-on-a-server-with-docker)
- [Development and tests](#development-and-tests)
- [Decisions](#decisions)
- [Screenshots](#screenshots)

---

## Get it running on Windows

You need Windows 10 or 11 (64-bit), Edge or another browser, and an **authenticator app** on your phone
(Google Authenticator, Microsoft Authenticator, 1Password…).

1. **Download it.** On GitHub, open this repository → **Actions** → **Windows app** → the newest run with a
   green tick → **Artifacts** → **Photo-Studio-Windows** (a ZIP of about 220 MB; about 510 MB unzipped). Every download there has
   been started and checked automatically on a clean Windows machine before it's offered.
2. **Unblock and unzip.** Right-click the ZIP → **Properties** → tick **Unblock** → **OK** (this stops
   Windows asking about every file). Then right-click → **Extract All…** and pick a permanent place, e.g.
   your Documents folder. You get a folder called **Photo Studio**.
3. **Start it.** Open that folder and double-click **Photo Studio.exe**. It isn't code-signed (a
   certificate costs money every year), so if Windows shows **"Windows protected your PC"**, click
   **More info → Run anyway**. Tip: right-click Photo Studio.exe → **Send to → Desktop (create shortcut)**.
4. **Create your sign-in.** Your browser opens on **Welcome to Photo Studio**. Enter your email address
   (it's your username; nothing is ever emailed) and a password of 12 or more characters.
5. **Add your authenticator.** Scan the QR code with your authenticator app and type the 6-digit code.
6. **Add API keys** for the engines you want in **Settings → API keys**, then add your real photos under
   **Core photos**.

The first start takes a little longer while the database is created. The account can only be created
from the page Photo Studio itself opens on this PC (it carries a one-time key), never from another device.
Bookmark `http://localhost:8080`; in Edge you can also use **… → Apps → Install this site as an app** for a
window and taskbar icon of its own.

![First start: Welcome to Photo Studio](docs/screenshots/desktop-welcome.png)

## Using it day to day

- **Start it** by double-clicking Photo Studio.exe (or your shortcut). If it's already running, that just
  opens the page again.
- **Closing the browser tab doesn't stop it**: Photo Studio keeps running in the background, with a small
  icon in the system tray (bottom-right, by the clock; it may be under the **^**), so generations you
  started can finish. Click the icon to open the page again.
- **Right-click the tray icon** for:
  - **Open Photo Studio**
  - **Open the folder with your images**
  - **Start Photo Studio when I sign in to Windows**: it then starts quietly in the background at sign-in
    (if you move the Photo Studio folder later, turn this off and on again)
  - **Restore from an export…** (see [back up and restore](#download-export-back-up-and-restore))
  - **Reset sign-in…**: if you forget your password or lose your authenticator. Removes the password and
    authenticator and signs out every device, then opens the page to create a new sign-in. Your photos,
    galleries, keys and settings are kept.
  - **Open log folder**, for troubleshooting
  - **Quit Photo Studio**. If images are still being generated it asks first: quitting then means the
    result can't be collected (it's marked **Status unknown** and never sent again automatically).
- **Jobs survive restarts.** Anything queued carries on the next time Photo Studio runs.

## Choosing an image engine

Engine choice is built into the app; there's nothing to configure outside it.

- **Default engine**: **Settings → Engines → Default engine**. New shots start with it.
- **Per shot**: every shot has an **Engine** menu; change it any time before generating.
- **Compare engines**: on a shot, **Compare engines** sends the same prompt and photos to two to five
  engines at once (with the total estimate shown first), and the loupe shows the results side by side.
- **Switch engines on or off** in **Settings → Engines**; each also has its model ID, quality, how many
  requests it runs at once, an optional prompt adapter and its prices.

Included: OpenAI GPT Image 2.6, Nano Banana Pro, Nano Banana 2.1 (Google), FLUX 3 Image (Black Forest Labs)
and Seedream 5 Pro (fal.ai). Each needs that provider's API key. Details in [Engines](#engines).

![Settings → Engines](docs/screenshots/desktop-engines.png)

## Optional: open it from your phone (Tailscale)

Skip this if you only use Photo Studio on the PC.

Photo Studio only listens on your PC; nothing on the internet can reach it. To use it from your phone or
laptop, use **Tailscale**, a free private network between your own devices (the free Personal plan is
enough).

1. Install Tailscale on your PC (tailscale.com/download) and sign in.
2. Install the Tailscale app on your phone and sign in with the **same account**.
3. On the PC, in PowerShell: `tailscale serve --bg 8080`. The first time, it asks you to turn on HTTPS for
   your tailnet; follow the link it prints. It then shows your address, like
   `https://my-pc.tail1234.ts.net`.
4. So that **Copy link** gives that address: quit Photo Studio, open `%LOCALAPPDATA%\Photo Studio\settings.json`
   in Notepad, add a line `"appUrl": "https://my-pc.tail1234.ts.net",` after the first `{`, save, and
   start Photo Studio again.
5. On your phone (with Tailscale switched on), open that address and sign in. Add it to your home screen.

Photo Studio uses port 8080 unless something else has it; `settings.json` shows the port it chose (`"port"`).
Only devices signed in to your Tailscale account can open it, and only while the PC is on and Photo Studio
is running (turn on **Start Photo Studio when I sign in to Windows**, and set Windows not to sleep while
plugged in). Don't use **Tailscale Funnel**: that would put the app on the public internet.

## Update or remove

- **Update**: wait until nothing is generating, quit Photo Studio from the tray, download the newer ZIP the
  same way, and replace the old Photo Studio folder with the new one. Your photos, database and settings
  aren't in that folder, so they're kept. There are no automatic updates.
- **Remove**: quit it and delete the Photo Studio folder (and your shortcut). Your data folder,
  `%LOCALAPPDATA%\Photo Studio`, is **kept**; delete it too only if you really want everything gone.

## What it costs

| Item | Cost |
| --- | --- |
| The app, its built-in database, Tailscale Personal (optional) | **$0** |
| Disk space | Your own. Generated PNGs at 2K are about 3–8 MB each; 1,000 images ≈ 5 GB. |
| Image engines | Pay per image, from your own provider accounts (table below). 100 generations a month at the default engines is roughly **$5–15**. |

Every paid button shows an estimate before anything is sent, and an optional monthly cap in
**Settings → Spending** is enforced on the server.

## Where images are stored

Everything is on your PC, in **`%LOCALAPPDATA%\Photo Studio`** (paste that into File Explorer's address
bar, or use the tray's **Open the folder with your images**):

| Kind | Folder | Notes |
| --- | --- | --- |
| Your uploaded photos (originals) | `library\originals` | Exact uploaded bytes, never overwritten or re-encoded. |
| HEIC working copies, thumbnails, previews | `library\working` | Made with sharp for display. |
| Generated candidates (every version) | `library\candidates` | Exact engine output. |
| Approved images | `library\finished` | Byte-identical copy of the approved candidate, hash-verified. |
| "Published" images | `library\public-website` | See note below. |
| Settings, prompts, history, encrypted API keys | `database` (Postgres) | Included in **Export workspace**. |
| The app's own keys | `settings.json` | The database password and the key that encrypts your API keys, both encrypted by Windows for your Windows account only. |
| Logs | `logs` | Never contain keys, passwords, session tokens, signed links or image bytes. |

The program is just the Photo Studio folder you unzipped; it never writes into it, so replacing it to
update never touches your data. (With the Docker version, the same folders are under `data` and the database is the
`photo-studio_db` volume.)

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
folder or an external drive. Copying the `library` folder as well is a good extra; files in it are never
modified after they're written.

**Moving to a new PC, or restoring**: use an export, not a copy of the whole data folder (`settings.json`
can only be read by your Windows account on the PC that made it). Start Photo Studio on the new PC, create
your sign-in, then right-click the tray icon → **Restore from an export…** and choose the ZIP. If the
library already has photos, it asks before adding to it; nothing already there is changed.

The restore checks every file against its recorded SHA-256, regenerates thumbnails and previews, and
brings back any job that was still queued or running as **cancelled**, so a restore can never send a paid
request. Add your API keys again afterwards (they're never in an export). With the Docker version:
`docker compose exec -it app node dist/restore.js /data/photo-studio-export.zip` (add `--force` to add to
a library that already has photos).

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
- **Who can get in**: one account, its password and an authenticator-app code. There's no sign-up page:
  on Windows the account can only be created from the page Photo Studio opens on the PC itself (it carries
  a one-time key that changes every time Photo Studio starts) and reset only from its tray icon; on a Docker server, only with
  a command run on the server (`ALLOWED_EMAIL`). Five wrong
  passwords or codes lock sign-in for 15 minutes; a code can't be used twice. The app is only reachable
  from this computer and, through Tailscale, your own devices.
- **Sessions**: an HttpOnly, SameSite=Strict cookie; 30 days, ended after 7 days unused. Requests that
  change anything must come from the app's own address. **Settings → Security** lists sessions and has
  **Sign out everywhere**.
- **Passwords** are stored as scrypt hashes; the authenticator secret and API keys are encrypted with
  AES-256-GCM using a master key (in the Windows app, generated on first run and kept in `settings.json`,
  itself encrypted by Windows for your account). API keys are decrypted only on the server at the moment of a request and
  are never sent to the browser, logged, exported or put in prompts.
- The providers' own data policies apply to what you send them; check each account's settings.

## Alternative: run it on a server with Docker

Not needed for the Windows app. This is for running Photo Studio on an always-on Linux server (or with
Docker Desktop), for example to use it from your phone while your PC is off. It's the same app, packaged as
two containers: Postgres, and the app (server + worker).

On any machine with Docker and Git:

```bash
git clone https://github.com/granterogers/photo-studio.git && cd photo-studio
cp .env.example .env                                   # then edit it, see the table below
mkdir -p data && sudo chown 10001:10001 data           # Linux only: the app runs as user 10001
docker compose up -d --build                           # first time: builds the app (a few minutes)
docker compose exec -it app node dist/create-user.js   # choose your password; run again to reset it
```

Make the two keys with `openssl rand -base64 32` (`MASTER_KEY`; keep a copy in your password manager) and
`openssl rand -hex 24` (`POSTGRES_PASSWORD`). Open `http://localhost:8080` or, on a server, use Tailscale:
`sudo tailscale serve --bg 8080`, then put the address it prints in `APP_URL` and run
`docker compose up -d` again. Don't open port 8080 in a cloud firewall; Tailscale is the only way in.
Update with `git pull` then `docker compose up -d --build`.

A free always-on option is **Oracle Cloud's Always Free** tier (an Arm VM; reportedly 2 cores / 12 GB RAM
since June 2026, plus 200 GB of disk). Caveats: sign-up asks for a card to verify identity (Always Free
resources aren't charged), Oracle may reclaim VMs it considers idle, and you look after the server's updates
yourself. It adds an external service, so skip it if you'd rather keep everything on your PC.

| Setting (`.env`) | Required | Meaning |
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

## Development and tests

For working on the code (not needed to use the app): install **Node.js 22**, then

```powershell
npm install
docker compose up -d db        # just the database, on 127.0.0.1:5432
# in .env: put POSTGRES_PASSWORD into DATABASE_URL, and ENABLE_STUB_ENGINES=1 for free test engines
npm run create-user
npm run dev                    # API :8080, worker, web app with hot reload on http://localhost:5173
npm run app                    # or: build and start the Windows app itself (built-in database, tray icon, opens the browser)
```

The Windows folder is built by GitHub Actions (`.github/workflows/windows-app.yml`) on every push: it runs
`npm run build` and `electron-builder --win` (a plain folder, no installer), starts Photo Studio.exe from it
twice on a clean Windows machine with `--smoke-test` (database, server, worker and page all checked, then a
clean quit), fails if any process is left running or anything was written into the app folder, and keeps
the folder as the download. `npm run dist:win` builds it locally on Windows.

```powershell
npm test               # 53 unit and integration tests (needs Postgres; uses a separate photo_studio_test database)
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

1. **Runs on your own PC, free, with nothing to install.** Unzip and run; Photo Studio.exe runs Postgres,
   the server and the worker in the background and the studio opens in your browser. The earlier Supabase + Railway deployment was replaced because both cost
   money beyond their free tiers, which are too small for a photo library (Supabase Free: 1 GB of files,
   pauses when idle), and you asked for everything to be local. A Docker Compose version of the same app
   remains for an always-on server.
2. **Tailscale for remote access**: private to your own devices, free, automatic HTTPS, no ports opened,
   nothing exposed to the internet. Oracle Cloud Always Free is documented as the always-on alternative.
3. **Built-in sign-in** (password + authenticator app) instead of emailed magic links: no email service to
   set up or pay for, works offline. scrypt password hashes, TOTP (RFC 6238, ±30 s, no code reuse), lockout
   after 5 failures, HttpOnly SameSite=Strict session cookie, origin check on every change. The account
   can only be created or reset on the computer itself (tray icon and the page it opens, or the server's command line).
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
    end, and the Windows app's own code (Electron, built-in Postgres, server, worker) was run on Linux:
    first start, second start (reopens the page), recovery after being killed, account creation from the
    page it opens, restore, and a clean quit that leaves nothing running. The Windows build itself is verified by the GitHub Actions run above.
24. **The browser is the interface; Electron only runs the background.** The studio is already a web
    app, so it opens in your own browser (bookmarks, Edge's "install as app", zoom, password manager all
    work). Photo Studio.exe is Electron used headless: it runs the existing server and worker as background
    processes (`ELECTRON_RUN_AS_NODE`), provides the tray icon for opening and quitting cleanly, and
    encrypts the app's secrets with Windows. It shows no window of its own except a brief "Starting…".
25. **Built-in Postgres** (the `embedded-postgres` binaries, Postgres 17) rather than SQLite, so the queue,
    row-level security and every query are the same as on a server. It's created with `initdb` on first
    run and started and stopped with Postgres's own `pg_ctl`, which shuts it down cleanly and works when
    Windows runs the app with administrator rights (Postgres refuses to run as an administrator; `pg_ctl`
    drops those rights). It listens only on 127.0.0.1, on a free port chosen at each start, with a random
    password. A database left running after a crash is stopped cleanly at the next start.
26. **Microsoft's Visual C++ runtime** is shipped next to Postgres inside the app, so nothing else has to
    be installed on the PC.
27. **No installer**: a plain folder (`electron-builder` `dir` target) that can live anywhere and is never
    written to. Data lives in `%LOCALAPPDATA%\Photo Studio` (local, not roaming: the library can be large),
    so updating is replacing the folder.
28. **Not code-signed**: a certificate costs money every year, so Windows SmartScreen asks once
    ("More info → Run anyway"), or not at all if the ZIP is unblocked first. Downloads come only from this
    repository's GitHub Actions.
29. **First-run account from the page Photo Studio opens**: Photo Studio.exe opens the browser with a
    one-time key, new at every start, in the address fragment (`#setup=…`), which browsers never send to a
    server; the page keeps it for that tab only and removes it from the address bar. Only a request
    carrying that key can create the account, and only the tray icon can reset it, so no other device can.
30. **Closing the tab doesn't stop it**, because a generation can take minutes and quitting mid-request
    would leave it **Status unknown**. The tray icon quits cleanly, and asks first when anything is in
    flight.
31. **Secrets in the Windows app** (master key, database password) are generated on first run and encrypted
    with Windows' data protection for your account (Electron `safeStorage`), so moving PCs uses an export.
32. **No automatic updates**: an updater would contact a server in the background. You download newer
    versions yourself.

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
