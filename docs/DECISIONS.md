# Decisions

Choices the brief left open, or that changed along the way, and why. Newest thinking wins: where an
earlier decision was reversed, the entry says so.

## Running it

1. **Runs on your own Windows PC, free, with nothing to install.** Unzip and double-click
   Photo Studio.exe. It runs Postgres, the server and the worker in the background and opens the studio in
   your browser. An earlier Supabase + Railway deployment was dropped because both cost money beyond their
   free tiers (Supabase Free: 1 GB of files, pauses when idle), and a later Docker version was dropped
   because you want a plain Windows program with nothing else to set up.
2. **The browser is the interface.** The studio is a web app, so it opens in Edge or your default browser
   (bookmarks, Edge's "install as app", zoom and spell-check all work). Photo Studio.exe is Electron used
   headless: it runs the server and worker as background processes (`ELECTRON_RUN_AS_NODE`), shows a tray
   icon for opening and quitting cleanly, and encrypts the app's own secrets with Windows. (Since 1.4: it
   also shows that same page in its own window; see 43.)
3. **Only runs when you open it.** No "start with Windows", no background service (updates: see 39–41).
   Closing the window or browser tab doesn't stop it (a generation can take minutes and quitting mid-request would leave it
   **Status unknown**); the tray icon's **Quit** stops everything and asks first if anything is in flight.
4. **No installer**: a plain folder (`electron-builder` `dir` target) that can live anywhere and is never
   written to. Data lives in `%LOCALAPPDATA%\Photo Studio` (local, not roaming: the library can be large),
   so updating is replacing the folder.
5. **Not code-signed**: a certificate costs money every year, so Windows SmartScreen may ask once
   ("More info → Run anyway"). Unblocking the ZIP before extracting avoids it. Builds come only from this
   repository's GitHub Actions.

## Privacy and access

6. **No sign-in** (reversed: earlier versions had a password and an authenticator app). Photo Studio
   listens only on 127.0.0.1, so nothing else on the network can reach it, and it's used by whoever is at
   the PC, like any desktop program. Two checks keep websites open in the same browser out: the `Host`
   header must be `localhost`, `127.0.0.1` or `[::1]` (defeats DNS rebinding), and any request that changes
   something must come from the studio's own page (`Origin`). Tested in `tests/security.test.ts`.
7. **Secrets** (the master key that encrypts your API keys, and the database password) are generated on
   first run and encrypted with Windows' data protection for your account (Electron `safeStorage`), so
   moving to a new PC uses an export rather than copying the data folder. API keys are encrypted with
   AES-256-GCM and only decrypted on the server at the moment of a request.
8. **Files on disk** behind a storage interface (`server/storage`). Links to files are HMAC-signed, expire,
   and are relative so they work at any port.
9. **Row-level security** stays enabled and forced on every table with an owner-only policy, as defence in
   depth; the app's own server connects as the database owner.

## The database

10. **Built-in Postgres** (the `embedded-postgres` binaries, Postgres 17) rather than SQLite, so the job
    queue, constraints and triggers are the same as in development and tests. It's created with `initdb`
    on first run, which must create its own folder (on Windows it drops administrator rights and couldn't
    take over a folder the app made), and started and stopped with Postgres's own `pg_ctl`, which shuts
    down cleanly and works even when Windows runs the app with administrator rights. It listens only on
    127.0.0.1, on a free port, with a random password. A database left running after a crash is stopped
    cleanly at the next start.
11. **Microsoft's Visual C++ runtime** is shipped next to Postgres inside the folder, so nothing else has to
    be installed.
12. **Job queue**: a Postgres table claimed with `FOR UPDATE SKIP LOCKED`. Jobs survive restarts; a job row
    with the request hash is written before any engine call; an identical request in flight is reused.
13. **One active worker** via a session advisory lock. After a crash, mid-request jobs become **Status
    unknown** (never resent automatically) and unsent jobs go back to the queue.

## Likeness and engines

14. **Likeness comes from your real photos, sent with each request** (in-context references). No model is
    trained and no face data is extracted; generated images can never become references (upload of an
    identical file is refused, shot references must be approved real photos, and a database trigger
    rejects it). Since 1.2.0 a personal model can also be learned from them (decision 33).
15. **fal.ai references** are uploaded to fal's own storage first (fal's documented two-step upload),
    because Photo Studio has no public address and data URIs aren't confirmed for Seedream.
16. **Gemini** uses `generateContent` (documented, labelled legacy) rather than the newer Interactions API,
    because its request and usage fields are stable and fully documented.
17. **Seedream needs at least one image**, so **No person** shots can't use it; the app says so before
    sending.
18. **Over an engine's photo limit, the request is blocked** with how many to remove; your selection is
    never trimmed silently.
19. **Draft models** are a per-request toggle, recorded on each candidate.
20. **Stub engines** exist only with `ENABLE_STUB_ENGINES=1`, for development and tests.

## Review and library

21. **Matched face scale** in the Likeness Loupe: both images fitted to the same height; no face detection
    (it would be another model touching your photos). Zoom and pan are synchronized.
22. **Edit a real photo**: the protected area is copied back from your original pixels and checked byte for
    byte ("Protected area verified"); engine masks are only guidance.
23. **Uniform 4:5 tile frames** in grids; images are never cropped.
24. **HEIC** uploads keep the original; a JPEG working copy is made for display and for engines.
25. **ZIP downloads** use 2-minute download tickets and are streamed without recompression.
26. **Copy link** is valid for 7 days. **Trash** keeps items 30 days.

## Money

27. **Spending cap** is checked on the server when a job is queued, including **Send again**.
28. **Paid requests are never retried automatically.** Timeouts and dropped connections become **Status
    unknown** with an explicit **Send again (may be charged twice)**.
29. **Restore** brings in-flight jobs back as cancelled, so restoring can never trigger spending.

## Working on it

30. **Theme** is stored per browser; everything else (panel state, drafts) in the database.
31. **Screenshots** use generated placeholder portraits, never real photos.
32. **Verified on Windows by GitHub Actions** on every push: the folder is built, started twice from the
    folder (database, server, worker and page checked, then a clean quit), and the run fails if any process
    is left running or anything was written into the app folder.

## Learning a face and body (1.2.0)

33. **Personal models are learned on the user's own PC, free**, with AI Toolkit (MIT) and Z-Image Turbo
    (Apache 2.0) as a LoRA, instead of paying a cloud trainer. Chosen for: no charge per image, photos
    never leave the PC, and a 16 GB card is enough (8-bit quantization, low-VRAM mode, the Turbo training
    adapter). AI Toolkit is pinned to one commit and run from Photo Studio's own folder; nothing is
    installed into Windows. The app checks the card with `nvidia-smi` and explains when it's too small.
34. **Only approved real photos of that person** can be learned from (a database trigger enforces it, as for
    references), and they're checked again when learning starts.
35. **A face-and-body profile per person** goes into every prompt, for every engine, because reference
    photos alone don't reliably carry height and build. It can be drafted from the photos by Qwen3-VL on
    the PC; the user checks it. No paid vision API is used.
36. **People**: photos, shots and personal models belong to a person; "Me" always exists. A shot's
    references must be of the shot's person.
37. **Reference photos are chosen by framing** (head and shoulders, waist up, full body; from the shot or
    worked out from its prompt) and spread across angles, within the engine's limit. The user can still
    change them, and nothing is trimmed later.
38. **Learning and making images share the graphics card**, so local image jobs wait while a model learns.
    An interrupted local job is marked failed (it was free) rather than "status unknown".

## Updating itself (1.4.0)

39. **Every merge to main is a release**, numbered major.minor.<Windows build number>, so the user never
    publishes by hand and versions only go up. Manual tags still work.
40. **The server checks and downloads; the Windows app installs.** The server (which the web page talks to)
    asks GitHub's latest-release API hourly and on request, downloads the ZIP to the data folder and checks
    it contains Photo Studio.exe. Installing needs the app's own process to quit, so the server asks its
    parent over the IPC channel. The app then hands over to `apply-update.ps1`, which reuses `install.ps1`
    (already tested on Windows) to swap the folder in place, keeping the old one until the new one is in.
    No auto-updater framework: the app ships as a plain folder, and this keeps one code path for install
    and update.
41. **Updates install only when the user says so** (Update and restart, or Quit), never in the middle of
    making images, learning or setting up the local AI. Data lives outside the app folder, so an update
    can't touch it.
42. **Settings is a pop-up over the current page** rather than a page of its own, so it's quick to dip into
    and close. The page behind keeps its route; Settings has its own URL (`/settings/<tab>`) so links to it
    still work.
43. **An app window, the same page.** Photo Studio.exe shows the studio in its own Electron window loading
    `http://localhost:<port>`, the exact page a browser gets, so there is one interface and nothing to keep
    in step. The browser keeps working. The window is sandboxed (no Node in the page); other sites open in
    the default browser. Closing the window leaves it running in the tray, as closing the tab did.
