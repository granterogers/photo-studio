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
4. **No installer, one file** (since 1.4; see 44): Photo Studio.exe, with everything it keeps in a
   **Photo Studio Data** folder next to it. (Before: a plain folder of program files, with data in
   `%LOCALAPPDATA%\Photo Studio`.)
5. **Not code-signed**: a certificate costs money every year, so Windows SmartScreen may ask once
   ("More info → Run anyway"). Builds come only from this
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
    asks GitHub's latest-release API hourly and on request, downloads Photo-Studio.exe to the data folder
    and checks it's a Windows program carrying Photo Studio's name. Installing needs the app's own process
    to quit, so the server asks its parent over the IPC channel; the app then swaps the new exe in place of
    the old one (keeping the old one until the new one is in) and starts it. No auto-updater framework.
    (Until 1.4.36 the app was a folder and `apply-update.ps1` swapped the folder; see 44.)
41. **Updates install only when the user says so** (Update and restart, or Quit), never in the middle of
    making images or setting up the local AI (learning no longer holds it back; see 75). Data lives outside
    the app folder, so an update can't touch it.
42. **Settings is a pop-up over the current page** rather than a page of its own, so it's quick to dip into
    and close. The page behind keeps its route; Settings has its own URL (`/settings/<tab>`) so links to it
    still work.
43. **An app window, the same page.** Photo Studio.exe shows the studio in its own Electron window loading
    `http://localhost:<port>`, the exact page a browser gets, so there is one interface and nothing to keep
    in step. The browser keeps working. The window is sandboxed (no Node in the page); other sites open in
    the default browser. Closing the window leaves it running in the tray, as closing the tab did.
44. **One file, with the data beside it.** You asked for a single exe you download, with your photos next
    to it. Photo Studio.exe is a small NSIS launcher (`desktop/launcher.nsi`) carrying the app folder,
    LZMA-compressed. Electron with Postgres, the server, worker and sharp can't run from inside one file,
    so the launcher unpacks the app into `Photo Studio Data\program\<version>` the first time each version
    starts (about a minute, with a progress window) and afterwards starts it straight away with no window
    of its own. electron-builder's "portable" target was rejected: it unpacks to a temp folder on every
    start. Data lives in `Photo Studio Data` beside the exe, so the two move together.
    - **Moving from the old place**: the first single-file start moves `%LOCALAPPDATA%\Photo Studio` into
      the new folder (a rename on the same drive; a copy to another drive), database first so a still-running
      older Photo Studio is noticed before anything moves, and settings last so an interrupted move carries on.
      Learned models (stored with full paths) and the private Python's `pyvenv.cfg` are repointed.
    - **Poor places**: the first start warns before using a OneDrive-synced folder (it would upload
      gigabytes and can damage a database in use), Downloads or the Desktop, and refuses a folder it can't
      write to (Program Files).
    - **Folder versions update into the single file**: each release also carries a ZIP holding just
      Photo Studio.exe, because v1.4.36 and before can only install a ZIP. Their own update scripts
      (kept in `tests/fixtures/legacy-update` and tested in CI) swap their folder for one holding the exe,
      which then moves the data. The ZIP can be dropped once no folder versions are left.
45. **The profile is written from the photos at the press of a button.** Typing a description of yourself
    is exactly the manual work the studio should do, but it's a paid call, so it waits for **Write it from
    the photos** (an automatic version was tried and reversed: no silent spending). The server describes
    the person from up to six approved photos (768 px, "low detail") with Google if there's a key (its free
    tier costs nothing, though Google may use free-tier inputs to improve its products), else OpenAI (about
    a cent). Recorded in Spend as an estimate, within the monthly cap; never overwrites a typed field. The
    free on-this-PC AI can still draft it. Text models change faster than image models, so it tries the
    newest first and falls back (`gemini-flash-latest`, `gemini-2.5-flash`; `gpt-5-mini`, `gpt-4.1-mini`,
    `gpt-4o-mini`).

46. **Saved Photos: plain copies next to the exe.** You asked for a folder beside Photo Studio.exe that
    holds every uploaded and created image. It is a copy, not the library itself: the library is keyed by
    checksum and its files must never change, while a folder of named files is something you'll open, rename,
    edit and tidy. Copies (not links) mean editing one can never alter an original. Each image is copied
    once (recorded in the database), named for people (`<gallery>\<shot> v<version>`), never overwritten
    (`name (2).png` instead), and never deleted or re-added by Photo Studio. It costs disk space: one more
    copy of each image.

47. **Free images through websites, by hand, never by automation.** You have a ChatGPT plan and asked for
    the free options. Driving ChatGPT (or Gemini, Copilot...) from a hidden browser would break their terms
    and put the account at risk, and would break whenever the page changed. So Photo Studio does everything
    around the website and nothing on it: a job waits (`waiting`, migration 010) with the prompt (told to make
    an image, in the shot's shape) and the photos ready to copy; you paste and send; the image comes back by
    paste, drop, file, or a download in Photo Studio's website window (its own browser profile, which keeps
    the sign-in). It's stored byte-for-byte as the next version at $0, through the same code as engine
    results (`storeCandidate`), and refused if it's one of your own photos or a thumbnail.

48. **A look per shot, against the "same face, same light" tell.** Your first real gallery was good image by
    image but read as AI side by side: one warm light, one half-smile, one green shirt, one angle. The cause
    is in what we sent: the same gallery prompt and the same main photo for every shot. Now each shot has a
    look (`shots.look`, migration 011) of light, camera, colour, expression and clothes, picked least-used
    across the gallery so shots differ; main photos rotate across shots (`chooseReferences(usedAsMain)`);
    reference photos are no longer copied for lighting or expression; and a fixed REALISM line asks for the
    imperfections real photos have. The look is a paragraph after the shot prompt, which wins on conflict.

49. **Your prompt, visibly yours.** A gallery made from a pasted prompt splits it (numbered items become
    shots, the rest the gallery prompt, chat instructions dropped) and wraps it in added text when sending,
    so "the prompt used" looked nothing like what was written. The original is now kept verbatim
    (`galleries.source_prompt`, migration 012) and shown on the gallery page, and each image's details split
    the text sent into your gallery prompt, your shot prompt and labelled added parts (`shared/promptParts.ts`,
    which works on older images too, from the two saved prompts). The shot's look also drops whatever your
    prompts already decide (`openLook`): shared gallery wording counts for clothes and colour, only the shot's
    own wording for light, camera and expression. A "make N photos of…" sentence keeps its picture.

50. **Updates: one button, no notifications.** Update notifications piled up ("v1.4.29 is ready", "v1.4.44
    is ready"...) and went stale. Now the header shows a coloured **Update available** button (green and
    one click to install once downloaded) with **What's new** beside it; the notes combine every release
    newer than the running version, and releases carry their pull request's "What and why". Update
    notifications are no longer written, and old ones are removed (migration 013). Only shown in the
    Windows app, the only place that can install.

51. **Colour for meaning, neutral for photos.** The first design kept everything grey so nothing tinted skin,
    which made the app hard to read: statuses were small dots and every button looked the same. Surfaces
    stay neutral (the reason still holds), but meaning now has colour: one status palette (amber needs
    you, green approved, blue being made, red failed, violet waiting) on pills, image badges, sidebar
    counts and the review decisions (green Approve, red Reject), and a teal accent for the main action.
    Each screen leads with one next step and folds the rest away (the gallery "⋯" menu, the editor's
    More options). Words follow what you do, not how it works: no "core photos", "loupe", "shots" or
    "generate" in the main paths.

52. **Learning doesn't wait for a click.** Learning was marked "interrupted" whenever Photo Studio closed and
    "failed" on any error, and both waited for **Continue**: on a run that takes hours, it kept stopping.
    Now a restart puts it back in the queue (AI Toolkit resumes from its last checkpoint, and the captions
    from "Reading your photos" are kept so that step isn't repeated), and a failure is retried by itself
    up to three times, a minute apart (`person_models.attempts`, migration 014), before it waits for you.
    Stop is the only way to stop it.

53. **A short way in to the free AI.** Windows limits paths to 259 characters unless long paths are switched
    on, which needs an administrator. A copy in `Downloads\Photo Studio` put AI Toolkit's model download
    at 251 characters, and huggingface_hub then adds a random 9-character suffix to its temporary file
    without re-checking the length (fixed in later versions, which we can't safely force on AI Toolkit),
    so the download failed with "No such file or directory". The runtime now reaches `Photo Studio
    Data\local-ai` through a junction, `%LOCALAPPDATA%\PSAI-<hash of the folder>` (about 24 characters
    shorter), made without administrator rights and re-pointed if Photo Studio moves. Data stays next to
    the exe; saved paths (learned models) use the real folder. Migration 015 restarts the run that failed.

54. **Updates unpack ahead of time.** The single-file Photo Studio.exe unpacks each new version on its first
    start, which showed an NSIS "getting ready" window for about a minute after every update. Now, once
    the server has downloaded an update, it runs the downloaded exe with `PHOTO_STUDIO_PREPARE=<data
    folder>`: the launcher goes silent, unpacks into `Photo Studio Data\program\<version>` and exits without
    starting anything. Installing is then a swap of the exe and a restart that finds the version ready.
    The running version leaves newer folders in `program` alone. If unpacking ahead fails, the update still
    installs and unpacks on first start, as before.

55. **The worker restarts itself and reports in.** The desktop app starts the worker again if it exits
    unexpectedly (after 2 s, doubling up to a minute if it keeps stopping). The worker writes a heartbeat
    and what it's busy with to `local_ai` every 5 s, so a queued model can say what it's waiting for, or
    that the worker isn't running. Progress bars in the AI's output (downloads, steps) are turned into one
    plain line (`describeBar`) instead of filling the log; the last 40 lines are kept per model.

56. **No installer-looking windows.** Photo Studio.exe (NSIS) is now silent: it never shows its own dialog.
    While it unpacks a new version it runs a small start-up window (`desktop/splash/Splash.cs`, built in CI
    with the C# compiler that ships with Windows, so nothing extra is needed to run it) drawn to match the
    app's start-up window pixel for pixel, with "Getting Photo Studio ready" as the first step. The app is
    started with `--prepared-in=<seconds>` and its own start-up window continues the same list; the small
    window closes once the app's window is up. Compression is no longer solid, so the start-up window
    comes out of the file straight away instead of after the whole archive is unpacked.

57. **The free AI's folder itself is kept short (replaces the junction-only part of 53).** huggingface_hub
    1.23.0 (pinned by AI Toolkit) calls `Path.resolve()` on the download folder, which follows junctions,
    so decision 53's short junction led straight back to the long path. Its own long-path check looks at
    the lock file, not the longer temporary file (`<28>.<etag>.<uuid>.incomplete`). Passing MODELS_PATH in
    `\\?\` form was ruled out: AI Toolkit joins forward-slash paths onto it, which Windows rejects in that
    form. So at start, before anything runs from it, the desktop app moves `Photo Studio Data\local-ai`
    (a rename on the same drive, instant) to `%LOCALAPPDATA%\PSAI-<hash>`, or `<drive>:\PSAI-<hash>` if
    that's on another drive, when it's longer than 60 characters, and leaves a junction in its place so
    every path that pointed into it still works. The Python environment is repointed. The Windows workflow
    reproduces the failure with AI Toolkit's own resolver and huggingface_hub 1.23.0 (long paths off), shows
    the junction-only fix failing too, then shows the download working after the move.
58. **Learning never downloads: its one big download is a separate, resumable step.** The 12.3 GB
    transformer AI Toolkit fetches for Z-Image learning (`Comfy-Org/Z-Image-Turbo`, bf16, pinned to a commit
    with its SHA-256) used to download inside the learning run, through huggingface_hub's xet client, so a
    dropped connection failed hours of work ("CAS Client Error"). Photo Studio now downloads it itself
    (`server/localai/download.ts`: HTTP Range resume after drops, pauses and restarts, a stall timeout,
    retries with back-off, then a SHA-256 check) into AI Toolkit's models folder in its ComfyUI layout,
    where AI Toolkit's resolver always prefers a local file. It runs in the worker beside other tasks (it
    uses the network, not the graphics card) and only when the person presses Download. Learning refuses
    to start until it's there and runs with `HF_HUB_OFFLINE=1`, so nothing in it can wait on the internet.
    Setup also fetches it, so a fresh setup is ready to learn. The Windows workflow checks, with AI
    Toolkit's own resolver and the internet off, that it picks up the file.
59. **Photos are tagged by the vision model on this PC, not by hand.** Learning and reference choice need
    framing tags (head-and-shoulders, waist-up, full-body), and people didn't add them. Once the free AI
    is set up, the worker runs Qwen3-VL (already downloaded for describing people) over approved photos
    that haven't been tagged automatically yet (`photos.auto_tagged_at`), 40 at a time, with a fixed
    four-line answer format (`TAG_PROMPT`) read leniently by `parseTags`. Each of the four groups (framing,
    angle, expression, light) is filled only if the person hasn't tagged that group themselves, so a
    manual tag always wins. It runs before learning, never while this PC is making an image, and after a
    failure waits half an hour before trying again. A photo is marked done even when the answer was
    unclear, so it's never asked again in a loop. Without the free AI, tags stay manual.
60. **Every generated image is kept; there's no approve or reject (replaces the review step in "Review
    and library").** Images were already stored, so asking for a decision on each one was a step with no
    payoff. A finished image now goes straight into the gallery and All images (`keepImage` right after
    `storeCandidate`; images still waiting from before are kept when the worker starts, by `keepAll`).
    **Replace** sends the shot again with the same engine, photos and prompt and records
    `jobs.replaces_candidate_id`; once the new image is stored the old one goes to the trash, unless it's
    published on the website, in which case it stays. **Delete** moves the version and its finished copy
    to the trash for 30 days, with Undo. Rejected versions from before stay hidden. The scorecard shows
    images made and average cost instead of approval rates. Dialogs now sit above the photo viewer and
    zoom view (they sat underneath, so the Replace question couldn't be answered there).
61. **Feedback on an image becomes a lesson for every later prompt of that person.** "What's wrong?" saves
    quick reasons (`FEEDBACK_REASONS` in `shared/feedback.ts`, each with a written correction) and an
    optional note into `studio.feedback`, tied to the person the shot is of. Every switched-on piece of
    feedback for that person goes into later portrait prompts as one paragraph ("Corrections from feedback
    on earlier images of this person…"), after the shot's look and before the realism line: reasons
    de-duplicated, at most the six latest notes, notes kept to one line and quoted. **Save and replace**
    (and Replace on an image that has feedback) adds that image's own feedback as "Fix in this version…"
    instead. Lessons are per person, not per gallery, because the mistakes we saw (younger, smoother,
    wrong beard) are about the person; no-person shots get none. Text rather than weights or negative
    prompts, because every engine takes text and the person can read exactly what was sent. Lessons can
    be switched off or deleted on the People page if one makes things worse; nothing is learned silently.
    The old reject reasons stay for the scorecard of images made before approve/reject was removed.
62. **Galleries are the only place images are browsed; All images leaves the side bar.** With every
    image kept automatically, All images was a second copy of what each gallery already shows, and the
    owner works per gallery. The page stays at `/finished` (website publishing and links use it) but has
    no side-bar link. Deleting a gallery now puts its images in the trash too by default, as there's no
    longer an obvious place where kept images would be found.
63. **Learning switches offline mode on inside Python, not only in the environment.** A learning run on
    the owner's PC tried to download the 12.3 GB model file again (AI Toolkit's resolver calling
    `hf_hub_download`) and failed on Hugging Face's Xet connection, although learning is started with
    `HF_HUB_OFFLINE=1` and the file had been downloaded beforehand. Captioning and learning now start
    Python with `offlineRunArgs`, which sets the offline variables in `os.environ` before running `run.py`,
    so no download can happen whatever the process was given. Output showing an attempt to reach the
    internet turns into a plain message (`TRIED_INTERNET_MESSAGE`).
64. **No written description of the person in prompts (replaces items 35 and 45).**
    The owner's view: the likeness must come from the photos, not from a text approximation of them. The
    profile sentence ("About this person: …", and the words after the trigger word for a personal model)
    is no longer added, the profile card and "Write it from the photos" (online or on this PC) are gone,
    with their routes (`/auto-profile`, `/describe`) and the worker's describe step. `people.profile` stays
    in the database, unused, so nothing is lost if this is ever revisited. Feedback lessons (item 61) are
    still text, as they correct what the images got wrong rather than describe the person.
65. **Learning reads the model's tokenizer, text encoder, VAE and training adapter from their downloaded
    folders, not by repo id.** Offline (item 63), transformers 5.5.3 couldn't load Z-Image's tokenizer by
    repo id: `AutoTokenizer` asks for `tokenizer/config.json`, which the repo doesn't have; online the
    404 is ignored, offline the same miss is an error ("We couldn't connect to huggingface.co"),
    reproduced with the pinned versions. The learning job now sets `extras_name_or_path` to the model's
    folder in the local cache (`hfSnapshot`, from `refs/main`) and `assistant_lora_path` to the adapter's
    cached file. `name_or_path` stays the repo id, so the transformer still comes from the 12.3 GB file
    downloaded for learning. If those folders are missing, learning says to set the free AI up again.
66. **Every error is written up and uploaded to the repository's `error-reports` branch, where it is
    analysed.** The owner asked that each error's log goes to the repo and is analysed without them
    pasting it. Failures in learning, setup, downloads, tagging, image jobs, updates and server 500s call
    `reportError`, which never throws, and writes a Markdown report to `studio.error_reports` (message,
    context, last lines of the log). Before saving, `redact` removes keys (the log scrubber, now also
    GitHub tokens) and the Windows user name. The same error (kind plus the first line with numbers, ids
    and paths taken out) counts once per 6 hours; at most 25 a day. The worker uploads waiting reports
    each minute with the GitHub Contents API to `reports/YYYY-MM-DD/HHMMSS-kind-id.md` on `error-reports`
    (created from the default branch the first time), so nothing lands on `main` and no release is made;
    CI ignores pushes to that branch. The token is a fine-grained one limited to this repository with
    Contents read and write, saved encrypted like API keys and never sent to the browser (last 4 only).
    Without a token, reports stay on the PC and are listed in Settings. A scheduled Claude Code task
    reads new reports on that branch and analyses them; fixes still go through a normal PR.
67. **A failed learning attempt stays listed only until it's superseded.** It is kept after a restart
    because **Continue learning** resumes it from its last checkpoint. Once you press **Learn** (a fresh
    start) or another model finishes, it can no longer be useful, so failed and cancelled entries for that
    person are deleted. Their errors are kept in the error reports (item 66), not in the list.
68. **Photo Studio opens on Home: galleries first, with my photos beside them.** The owner wants the core
    of the app on one screen, not the image engines (engines are chosen per shot; a first version showing
    a card per engine was wrong and is replaced). One `GET /api/overview` returns each gallery (shots
    made, images to review or being made, a cover of up to four images, approved first, ordered by latest
    activity), photo counts with a strip of six (approved and in use first), one line per person with the
    virtual model that matters (the one building, else the one in use, else the latest attempt), and
    active feedback lessons per person. Galleries take the main column; photos, the virtual model (only
    when used, see 70) and lessons sit in a side column that moves above them on a narrow window.
69. **The places are across the top, not in a side bar.** With Home listing every gallery, the side bar
    held only three links and took 264 px from every page. The top bar now has Home, My photos (with the
    count to check), Galleries (a menu of every gallery with how far each is) and My virtual model (with
    build progress), plus New gallery, Spend, notifications and Settings. On a narrow window the brand
    hides and the links scroll sideways, so nothing folds into a drawer. The menu is positioned `fixed`
    so the scrolling strip can't clip it.
70. **"My likeness" becomes "My virtual model", optional, with one state and one choice.** The owner found
    the page illogical: old errors piled up, and it wasn't clear what to do. It now shows exactly one
    state (Not built yet, Building, Didn't finish, Ready). For Didn't finish: how far it got, whether the
    problem was sent for analysis, and **Resume** (from the last save) or **Start over**; no error text,
    since the error reports carry it (66). Only the newest unfinished attempt counts, and only if newer
    than the model in use; earlier ready versions fold under "Earlier versions". Migration 023 deletes
    older failed, stopped and paused attempts. "My virtual model" is in the top bar only once the free AI
    is set up or a model exists, as it's only for building one on this PC. The engine is renamed "Your
    virtual model on this PC (free)". Routes keep `/people` and the code keeps `person_models`.
71. **One main screen with no navigation links: reference photos left, galleries right.** The owner wants
    the photos and the galleries to be the app itself, not places in a menu. `/` shows the library
    (renamed **Reference photos**) in the left half and the gallery tiles from `GET /api/overview` (now
    only `{ galleries }`) in the right half; they stack below 1024 px. The top bar keeps the brand (a link
    home), New gallery, Spend, notifications and Settings. `/library`, `/home` and `/people` redirect, so
    old links still land somewhere sensible. This replaces the top links of item 69 and the side column
    of item 68.
72. **The virtual model and feedback lessons move into Settings.** The virtual model is only for building
    one on this PC, and the engine is chosen when making a gallery, so it doesn't need a place of its own.
    **Settings → Virtual model** holds setup, the one-state model card (item 70) and other people's tabs;
    **Settings → Feedback lessons** holds the lessons. A chip in the top bar shows build progress.
73. **New gallery is one prompt; "shot by shot" is removed.** Shot by shot made an empty or template gallery
    to fill in yourself, which the prompt already covers (a numbered list makes one photo per item), and
    shots can still be added and edited inside a gallery. The style suggestions stay: the chosen one is
    saved in the shared draft and applied to the gallery prompt with `applyStyle` on the server. **Made
    with** offers only engines that can run: the virtual model when built and in use, paid engines with a
    key, website engines, grouped by cost. The dialog is `size="large"` (80% of the window, full screen
    below 900 px) over a blurred page.
74. **Removing the free image AI frees its disk space, and keeps the virtual model unless asked.** The
    runtime and downloaded models take tens of GB. `POST /api/local-ai/remove` sets the status to
    `removing` (migration 024), and the worker uninstalls the runtime, deletes the downloads and resets the
    state to not installed; with `models: true` it also deletes the learned models and their rows. It is
    refused while a model is building or a local job is running, and `GET /api/local-ai/disk` shows the
    size first. The learned model is small and costs hours to rebuild, so it's kept by default.
75. **An update can be installed while a virtual model is building; learning carries on afterwards.** The
    owner was blocked from updating for the 7+ hours a model takes. Learning already survives a restart:
    on quit the worker stops it (status `interrupted`), and at the next start `recoverLocal` queues it
    again and AI Toolkit resumes from its last checkpoint. So `installUpdate` no longer refuses while
    learning; it still waits for images being made (they can't be collected after a restart), setup and
    removal. Checkpoints are now saved every 100 steps instead of 250, so a restart loses at most about
    15 minutes of learning.
76. **Learning saves on demand before it stops.** AI Toolkit only saves on its schedule (every 100 steps,
    item 75) and its own "save now" and "stop" go through the SQLite database of its web UI, which Photo
    Studio doesn't run. So the Python launcher (`offlineRunArgs`) wraps each training process's
    `end_step_hook`: after every step it checks for a `save-and-stop` file in the model's training folder
    and, once it's there, saves the model and optimizer state at that step and raises `KeyboardInterrupt`,
    which run.py treats as "Job stopped". Aborting learning (quit, update, Stop learning) writes the file
    and gives it 90 s to finish the step and save before the process is killed; the worker and the desktop
    app wait that long when closing. A leftover file is deleted before each run. The scheduled saves stay,
    for power cuts and crashes.
77. **An unfinished New gallery prompt is offered, never filled in.** The draft is kept on the server so
    it follows you to another browser (acceptance 3), but filling it in silently made a gallery from an
    old prompt the owner hadn't meant to use. The dialog now always opens empty; a saved draft with text
    is shown above the box (with how long ago) and is used only on **Carry on with it**. **Discard**
    deletes it, typing new text replaces it, and creating a gallery clears it as before.
78. **The time left while learning is the trainer's own estimate.** AI Toolkit's progress bar works it out
    from its current speed and Photo Studio already turns that into "Step N of M (x%) · about T left"
    (`describeBar`). The card used to also average time per step since `started_at`, which counts stops,
    restarts and model loading, so after a resume it disagreed by hours. The card now shows one line, the
    step and the trainer's estimate, and no second detail line for steps. Once steps are counting the stage
    is set to Learning, since "Caching latents" ("Reading your photos") runs again on every resume.
79. **A gallery's cover is its current photos, in gallery order.** It used to take any image in the gallery
    that wasn't deleted or rejected, so photos whose shot had been taken out of the gallery stayed on the
    cover. It now takes, for each shot still in the gallery, its newest live image, in shot order, up to
    four; to-review and being-made counts also ignore removed shots.
80. **Past prompts live in their own table, not only on galleries.** `studio.prompt_history` (migration
    025, with the same owner-only row-level security as every table) keeps each prompt once (unique on its
    md5), with the style, the last gallery's name, a use count and when it was last used, so it survives
    the gallery being deleted and can be removed on its own. It is filled when a gallery is made from a
    prompt and back-filled from existing galleries' `source_prompt`.
81. **Folding the reference photos is remembered per computer (localStorage).** It's a view preference,
    not data. Folded, the left column becomes a 44 px strip with the count; on a narrow window it's a bar
    above the galleries. Large dialogs now scroll only their body, so Cancel and Create stay in view.
82. **Updating a gallery re-plans it in place and remakes with Replace.** A new prompt for a gallery made
    from a prompt goes through the same `planFromPrompt` as New gallery; its items are matched to the
    existing photos by position, so each keeps its history, extras are added and surplus ones removed
    (trash). Photos whose text changed choose their reference photos again. Remake is one Replace per
    photo (`replaces` = its newest live image), so nothing is lost until the new image is ready; photos
    already being made are skipped, it shows the estimate first and the spend cap applies, and one click
    key covers the batch (`<key>:r<i>`).
83. **Unticked reference photos are stored per gallery and checked when a request is built.**
    `galleries.excluded_photo_ids` (migration 026) is applied in `pickReferences` for that gallery, and
    `planRequest` re-picks a shot's photos if any of them is excluded, so an unticked photo can never be
    sent even if a shot was set to it by hand. Ticking it again doesn't switch photos back; it just makes
    it eligible again.
84. **A photo is used as soon as it's added; deleting is how you stop using it.** The owner found
    Approved / In use / To check irrelevant. Uploads are stored as `approved` (migration 027 approves any
    still waiting), the check-them step and the filter tabs are gone, and `pickReferences` / `planRequest`
    no longer look at `active`, so the 16-in-use cap no longer limits which photos are chosen (the column,
    trigger and API stay for now, unused by the app). `status` stays as the gate for what may be sent:
    photos rejected earlier remain unused and are shown as Not used with Use it again. Deleting a photo
    removes it from shots' main and supporting photos (they re-pick when next made); it's still refused
    when a shot is an edit of that photo.
85. **Editing a prompt leads to a remake, never to "new versions only".** The gallery prompt's Edit opens
    Update gallery (one place to change a gallery's prompt, style and reference photos, with Remake all).
    In the shot editor, a photo that has an image is made again as a Replace (`replaces` = its current
    image), so the gallery holds one image per photo. Website hand-offs still add a version, because the
    image only arrives when the owner brings it back.
86. **A ready update installs itself when no images are being made.** `autoInstall` runs when a download
    becomes ready and then every minute while `installUpdate` answers BUSY (images queued, sending or
    generating; the free AI being set up or removed). It uses the same install path as the button, so the
    desktop app swaps and restarts the same way. Learning isn't a reason to wait (it saves and resumes).
    Website hand-offs waiting for the owner aren't "being made" and don't hold it back.
87. **A request that costs nothing isn't confirmed.** The cost windows exist to stop surprise charges. When
    every photo in the request can be made and the estimate is exactly $0 (the engine on this PC), the
    client sends it straight away (the server still requires `confirm: true`, which the client sets) and
    shows a toast. If any photo can't be made, the window still opens to say why. Buttons hide a $0 cost.
88. **The number of photos comes from the prompt unless you choose one.** `countIn` reads the first
    "N [up to three words] photos/images/pictures/shots" (figures or number words). `planFromPrompt(text,
    count, fallback)` uses your choice, then the prompt's number, then the fallback (1 in New gallery, the
    current number of photos when a gallery's prompt is changed). A numbered list still wins: one photo per
    item. A sentence that starts with the count has the count taken out of what's sent with each photo.
89. **One graphics card: images first, and no time limit on the connection.** The image server is called
    with plain `http.request` and no timeout (fetch's 5-minute header limit cut off slow first images). The
    engine's own 20-minute limit still applies. Tagging and learning don't start while a local image job
    is queued or running, local image jobs aren't claimed while tagging or describing runs, and anything
    that must free the card waits for images in progress (`freeCard`). The idle stop never fires mid-image.
90. **Free images are retried by themselves; paid ones never are.** A local job that fails with a provider
    error or a timeout goes back to the queue up to twice (`jobs.auto_retries`), with "Trying again by
    itself (n of 2). Last time: …" on the photo. Each failure is reported. A paid job is never resent
    automatically (it could charge twice). Failure messages come from the image AI's log, mapped to plain
    words for known causes (out of graphics memory, old NVIDIA driver), with the original kept.
91. **Every new photo of a person asks for one photo with them in it once** (`ONE_OF_YOU`, after the
    feedback lines, before the realism cues; not for edits of a photo). It stops "different poses" becoming
    several copies in one image, and asks for others in the scene to look different, which a personal model
    otherwise tends to blur into the person's face.
92. **No GitHub key ships inside the app.** The repository and its releases are public, so a key built into
    the installer could be pulled out by anyone and used to write to the repository. Error reports keep
    using a token the owner makes once; Settings links to GitHub's token page pre-filled (`name`,
    `target_name`, `expires_in=none`, `contents=write`). GitHub has no parameter for the repository, so that
    one choice is made by hand. Reports wait on the PC until a token is saved, then all go up.
93. **A gallery made from a prompt is named after its picture.** `suggestName` takes the first sentence that
    describes something, with a "make N photos of…" request reduced to what it pictures (`pictureIn`), and
    keeps up to ten words, ending where a phrase starts and never on a word that leaves it hanging.
94. **A gallery made from a prompt shows that prompt, not its internal gallery prompt.** Update gallery edits
    the prompt as you wrote it, so the gallery page shows the same text (and the style by name). The
    internal split (gallery prompt, one prompt per photo) is still shown part by part with each image.
95. **Updates are checked on starting.** The first check runs three seconds after the server starts (was a
    minute), then hourly; a failed check, or a version published but not built yet, is looked at again after
    five minutes. Installing stays automatic and still waits for images being made (decision 86).
96. **A description of a set is split into one share per photo** (`shared/variety.ts`). "each one", "every
    photo" and "each of them" are taken out; "a different / various X" becomes "a X". For poses (yoga or
    everyday) each photo is also given one from a fixed list, in order, so the set varies even on an engine
    that would draw the same pose every time. Other kinds (places, outfits) aren't listed: the photo's own
    look already varies clothes, light and angle. "each other" and "each hand" are left alone.
97. **"Nobody else" unless other people are mentioned.** `ONE_OF_YOU_ALONE` is used when the gallery and
    photo prompts have no word that brings people in (`OTHER_PEOPLE`); otherwise `ONE_OF_YOU` asks for others
    to look different. Either goes right after the person's lines, before the prompt.
98. **A failed connection to the image server stops it.** Whether it exited or not, the server is killed and
    forgotten, so the next try (automatic or yours) starts a new one. `lastError` skips native and Python
    stack frames and prefers a named error ("…Error: …", "Windows fatal exception: …"); the log tail goes to
    the error report through `EngineError.detail`, never onto the photo.
99. **Progress is estimated from your own history, not reported by the engine.** No engine tells us how far
    along an image is (the image AI on this PC answers only when done). `progressFor` takes the median of the
    last 40 finished images per engine, with "cold" ones (nothing finished on that engine in the ten minutes
    before) counted apart, since on this PC those also load the AI. A running image shows elapsed / expected,
    capped at 95%; the queue is played forward one slot per image the engine makes at once. Before there's
    history: 4 min cold and 1 min warm on this PC, about 40 s elsewhere.
100. **Prompts say only what we want.** Z-Image Turbo runs without guidance, so it has no negative prompt and
     treats every word as something to draw: "not a collage, grid or set of panels" produced grids. Every
     line Photo Studio adds (one photo, realism, looks, feedback fixes, no-person, the default gallery
     prompt) is phrased positively, with no word for the thing to leave out. Your own words are sent as you
     wrote them.
101. **A set description is split when a photo is made, and remaking all re-plans.** `planRequest` rewrites a
     shot prompt that still talks about the set (`aboutTheSet`) into that photo's share (`forPhoto`, by its
     place in the gallery) and saves it, so older galleries and every path (Remake, Make missing, Replace)
     get it. Save and remake all photos on a gallery made from a prompt always calls `reprompt`, which
     replaces per-photo edits with what the prompt makes now; that's what "remake every photo from the
     prompt" means.
102. **A language model plans each photo of a prompt-made gallery.** The image AIs see one photo's text at a
     time and take every word literally, so a request about a set ("each one in a different yoga posture")
     needs turning into one complete description per photo first; rules (`variety.ts`) can't know what a
     yoga pose looks like. The planner (`shared/planner.ts`, `server/planning/planner.ts`) gets the prompt
     and the number of photos and answers JSON: a name and a 40–90-word description for each, in positive
     words, with the pose named and described, full-length framing for poses, place, light and clothes.
     For the engine on this PC it's Qwen3-VL-4B-Instruct (already downloaded for tagging), run text-only by
     `PLAN_SCRIPT` with the venv's Python, offline, after the image server is stopped; it's a `localTick`
     task, so it never shares the graphics card. For online engines it's Gemini's `gemini-flash-latest`
     (then `-lite-latest`) with the saved Gemini key; no key means the simple rules. A gallery waits with
     `plan_status` set and `claimJob` holds its jobs; when the plan is in, the shots get its names and
     descriptions (reference photos are chosen again), the queued jobs' requests are rebuilt
     (`refreshWaiting`), and only then are they released. Any failure falls back to the rules'
     descriptions with `planned_by = 'rules'` and an error report, so a gallery is never stuck. Numbered
     lists and no-person prompts aren't planned. Save and remake all plans again.
103. **Photo Studio's window has its own right-click menu.** Electron shows none by default, and the app menu is
     switched off, so right-clicking did nothing. `desktop/contextMenu.ts` builds a browser-like menu from
     the click (edit roles with Chromium's own enabled flags, spell-check suggestions since spellcheck is on,
     copy image, copy link); it's pure so it's tested without Electron. The website windows keep their own.
104. **"Only me in the photos" is a tick box kept with the gallery (`galleries.only_me`).** Guessing from the
     words wasn't enough: the guess ran on the planned descriptions too, where "the person" and "palms
     together" looked like other people. Now the tick decides (null for older galleries: their source prompt
     decides, never a planned description). Ticked, `ONE_OF_YOU_ALONE` comes early and `ALONE_AGAIN` near
     the end, since the image AI weighs the start and end most; the planner gets `ALONE_REQUEST` and
     sentences about anyone else are dropped from its answer. A personal model tends to put its face on
     every person in the picture, so alone is the default unless the prompt brings people in.
105. **Every photo says whether the person is a man or a woman.** A personal model learned from face photos
     carries the face but not the body, and "the person" in a planned description leaves the rest to the
     image AI, which drew yoga as women in crop tops. The gender comes from `profile.gender` when set
     (Settings → Virtual model, "You are"), else `people.detected_gender`, read once per person by the
     photo-reading model on this PC (`describe` on three approved photos, the most common answer; a
     `localTick` task that runs before planning, holding local images like tagging). It goes into the
     trigger-word line (", a man"), a `GENDER_LINE` right after it (also for online engines), and the
     planner's request (`GENDER_REQUEST`: "call him the man"). Not read: no line, as before. It is the one
     fact about the person written into prompts besides the trigger word (decision 64 keeps the rest out).
106. **Everything stays in Photo Studio Data; older versions' leftovers are brought back on request.** The
     free AI used to be moved to `%LOCALAPPDATA%\PSAI-<hash>` (decisions 53 and 55) to stay under Windows'
     path limit, and uv (run with its defaults) left its cache in `%LOCALAPPDATA%\uv\cache`, a
     `python3.12.exe` link in `~\.local\bin` and an `HKCU\Software\Python\Astral` entry. Now nothing is put
     outside: `placeLocalAi`/`shortRoot` are gone, `toolkitEnv` points every cache and temporary folder into
     the AI's folder and turns off uv's link and registry entry (`UV_PYTHON_INSTALL_BIN/REGISTRY=0`), and the
     desktop app gives its own processes `Photo Studio Data\temp` and keeps crash reports in `app`.
     `findOutside` (`server/storage/oneFolder.ts`) lists what older versions left, recognising ours by what
     it points at (the AI's folder, or a `PSAI-xxxxxx\ai-toolkit` path), so someone else's uv or Python is
     never touched. Bringing it together runs in the desktop app at start (`bring-together.json`, written by
     the server, which then asks for a restart), when nothing is using the files: the AI's folder is renamed
     into place (a copy that replaces the original only once complete if it's on another drive), small files
     that record its path are rewritten (`pyvenv.cfg`, `sitecustomize.py`, `.pth`, job files) and links in it
     re-pointed, and `uv venv --allow-existing --offline` makes the Python's launchers again, because uv
     writes the base Python's full path into them (a PE resource) and they'd point at the old place. Its
     other launchers (pip.exe and such) still do; Photo Studio never uses them. Learned models' saved paths
     are fixed by `relinkModelFiles` at server start. Caches, links, registry entries and `aitk_*` temporary
     folders are removed; older versions' folders are moved into `old-files`. The path limit is handled
     instead by Windows' long paths: the card offers to turn them on (an elevated `reg add`, Windows asks),
     setup refuses to start in a folder deeper than 60 characters while they're off, and an AI already set
     up moves with them off only if its deepest file stays under 250 characters (`deepest`). The Windows
     workflow builds a PC as v1.4.177 left it with real uv and checks all of it. **Check everything**
     (`server/storage/checkup.ts`) reads each `.safetensors` header and compares the size it promises, checks
     each index's parts, starts the AI's Python offline and checks every file the library lists.

107. **One window: New gallery and Settings are pages, the top bar does the rest.** The owner asked for
     fewer pop-ups, a Home button and a clearer first run. New gallery (`/new`) and Settings
     (`/settings/:tab`) are routes rendered in `main`, so Home and the browser's Back work and nothing is
     covered; dialogs stay for confirmations and the photo viewers. The top bar holds what used to be
     settings sections (Check for updates, theme) and drops what wasn't used (spend, the notifications
     bell). Settings keeps only what someone sets: Engines, Virtual model, API keys, Spending, Storage &
     backup. The removed sections' features carry on (feedback lessons still go into prompts, error reports
     still upload with a saved token, the default likeness instruction is used); old addresses redirect
     (`/settings/trash` to Storage, the rest to Engines). The trash is one **Empty trash** button
     (`DELETE /api/trash`, galleries first so their versions go with them); deletes offer Undo instead of a
     trash list. Getting started moved from a card above the reference photos to the empty galleries side
     and disappears once a gallery exists, whichever steps were skipped. Galleries get a context menu
     (right-click or ⋯) built in React, since Electron's own menu is for text. How many photos is a text box
     holding what you type, tidied up on blur, because a number box tied straight to the count snapped back
     as soon as it was cleared.
