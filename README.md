<p align="center">
  <img src="docs/assets/banner.png" alt="Photo Studio: realistic photos of you, made on your PC" width="100%">
</p>

<p align="center">
  <a href="https://github.com/granterogers/photo-studio/actions/workflows/windows-app.yml"><img src="https://github.com/granterogers/photo-studio/actions/workflows/windows-app.yml/badge.svg" alt="Windows build"></a>
  <a href="https://github.com/granterogers/photo-studio/actions/workflows/ci.yml"><img src="https://github.com/granterogers/photo-studio/actions/workflows/ci.yml/badge.svg" alt="Tests"></a>
  <a href="https://github.com/granterogers/photo-studio/releases/latest"><img src="https://img.shields.io/github/v/release/granterogers/photo-studio?color=7a9cc6&label=release" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-3a3a3a?logo=windows" alt="Windows 10 and 11">
  <img src="https://img.shields.io/badge/install-none%20needed-8db596" alt="Nothing to install">
  <img src="https://img.shields.io/badge/your%20photos-stay%20on%20your%20PC-8db596" alt="Your photos stay on your PC">
</p>

<p align="center">
  <b>A private studio for making realistic photos of yourself</b>: for a website, a profile, a campaign.<br>
  Upload real photos of you, make new ones free on your PC or with the best image engines side by side,
  and keep the ones that truly look like you.
</p>

<p align="center">
  <a href="docs/TOUR.md"><b>Tour of every screen</b></a> ·
  <a href="#get-started">Get started</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#image-engines">Image engines</a> ·
  <a href="#keeping-it-realistic">Keeping it realistic</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="#roadmap">Roadmap</a>
</p>

---

## Why Photo Studio

- **Likeness first.** Your real photos are the only evidence of what you look like. Every generation
  is sent with the photos you pick. Every image it makes is kept; open one, zoom in to 100%, and
  **Replace** or **Delete** any you don't like.
- **It learns your face and body, free.** On a PC with a 16 GB NVIDIA graphics card, Photo Studio learns
  a virtual model of you from your approved photos and makes images on your own PC: no charge per image, and
  no photos leave the PC.
- **The best engine for each shot.** OpenAI GPT Image, Google's Nano Banana, FLUX and Seedream, all in one
  place. Send the same shot to several at once and compare them side by side.
- **Yours, on your PC.** No account, no cloud, no subscription. Photos, prompts and results stay in a
  folder on your computer. The only thing that leaves it is what you send to the engine you choose, when
  you press Generate.
- **No silent spending.** Every paid button shows the estimated cost first, a monthly cap is enforced, and
  a request is never resent without you asking.
- **Nothing is ever overwritten.** Originals and generated images are kept byte for byte, with checksums.

<p align="center">
  <img src="docs/screenshots/11-loupe-1440.png" alt="The zoom view: one large generated image with Replace and Delete" width="49%">
  <img src="docs/screenshots/13-loupe-comparison-1440.png" alt="The same shot from three engines side by side" width="49%">
</p>
<p align="center"><sub>Screenshots use illustrated placeholder people, never real photos. <a href="docs/TOUR.md">See every screen →</a></sub></p>

## What you can do

| | |
| --- | --- |
| **Reference photos** | Upload real photos (JPEG, PNG, HEIC), tag angle, expression and light, approve the ones that look like you, and choose up to 16 to use as references. |
| **Your virtual model** | Your likeness comes from your approved photos alone: no written description of you is sent. **Build my virtual model** turns those photos into a personal model on this PC (free, a few hours). Add other people, each with their own photos and model. |
| **Gallery from a prompt** | Paste one prompt and get a gallery, optionally with a style suggestion. A numbered list makes one photo per item (name, tall/wide/square and "no people" are read from each); otherwise choose how many. The photos are made straight away (free engine) or after you see the cost (paid), and you browse them one at a time. |
| **Galleries and shots** | A gallery is a shoot: one overall prompt (light, wardrobe, mood) and a list of shots, each with its own scene, framing, engine, quality and aspect ratio. Add or edit shots inside any gallery. |
| **Three kinds of shot** | *New scene* (you, somewhere new), *Edit a real photo* (change part of a real photo; the rest is copied back pixel for pixel and verified) and *No person* (backgrounds, details). |
| **Choose photos for me** | Each shot gets reference photos matched to its framing (head and shoulders, waist up, full body) and covering different angles, within the engine's limit. |
| **Compare engines** | Send one shot to two to five engines at once, with the total estimate shown first. |
| **Replace or delete** | Every image is kept automatically. Open one to zoom in to 100%; **Replace** makes a new version that takes its place, **Delete** puts it in the trash for 30 days (with Undo). |
| **Say what's wrong** | **What's wrong?** on any photo: pick reasons ("Too young", "Skin too smooth", "Doesn't look like me"…) or write a note. The replacement fixes it, and every later photo of you is told to avoid it. Lessons are listed, and can be switched off, in **Settings → Feedback lessons**. |
| **Download** | Every image is kept byte-identical to what the engine made. Download one from the photo viewer, or a whole gallery as a ZIP from its menu. |
| **One main screen** | Your reference photos on the left, your galleries on the right (latest images, what's made and what's waiting for review). Click a gallery to open it; New gallery and Settings are top right. |
| **Spending** | Estimates before every request, real costs after, a monthly cap, and a per-engine scorecard of images made and average cost. |
| **Back up and restore** | One-click workspace export; restore it on any PC from the tray icon. |

<details>
<summary><b>More screenshots</b></summary>
<br>

| | |
| --- | --- |
| ![Main screen](docs/screenshots/02-home-1440.png) Reference photos and galleries | ![Error reports](docs/screenshots/20-settings-reports-1440.png) Settings → Error reports |
| ![Gallery](docs/screenshots/07-gallery-1440.png) Gallery | ![Shot editor](docs/screenshots/08-shot-editor-1440.png) Shot editor |
| ![Reference photos](docs/screenshots/05-library-1440.png) Reference photos | ![All images](docs/screenshots/15-finished-panel-1440.png) All images |
| ![New gallery](docs/screenshots/04-new-gallery-1440.png) New gallery | ![Compare engines](docs/screenshots/09-compare-dialog-1440.png) Compare engines |
| ![Engines](docs/screenshots/20-settings-engines-1440.png) Settings (a pop-up over your page) → Engines | ![Spending](docs/screenshots/19-settings-spending-1440.png) Settings → Spending |
| ![Updates](docs/screenshots/20d-settings-update-ready-1440.png) Settings → Updates: a new version is ready | ![Settings over a gallery](docs/screenshots/20b-settings-over-gallery-1440.png) Settings over a gallery |
| ![Building](docs/screenshots/24-people-learning-1440.png) Settings → Virtual model: building | ![Virtual model](docs/screenshots/21-settings-local-1440.png) Settings → Virtual model |

A guided [tour of every screen](docs/TOUR.md), and every state at 390, 1440 and 2560 pixels wide in [docs/screenshots](docs/screenshots/).
</details>

## Get started

You need Windows 10 or 11 (64-bit). Nothing is registered with Windows.

1. **Download and start it** with one line. Open **Command Prompt** or **PowerShell** (Start → type *cmd*
   or *PowerShell* → Enter), paste this and press Enter:

   ```
   powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/granterogers/photo-studio/main/install.ps1 | iex"
   ```

   It downloads **Photo Studio.exe** (one file, about 230 MB) into a **Photo Studio** folder in the folder
   the window is in (normally `C:\Users\<you>`; type `cd Documents` first to put it there instead), and
   starts it. No shortcuts, no administrator rights, nothing registered with Windows. Next time,
   double-click **Photo Studio.exe** in that folder. **It keeps itself up to date** (see
   [Updates](#update-or-remove)). ([What the script does](install.ps1).)
2. Photo Studio opens **in its own window**, like any Windows program. The first start of each version
   takes about a minute while it unpacks itself. If Windows says *"Windows protected your PC"*, click
   **More info → Run anyway** (it isn't code-signed; certificates cost money every year).
3. Prefer doing it by hand? Download **Photo-Studio.exe** from
   [Releases](https://github.com/granterogers/photo-studio/releases/latest), put it in a folder of its own
   (for example `C:\Photo Studio`) and double-click it.
4. **Upload 15–30 real photos** under **Reference photos**, then **Check them now**: one photo at a time, say
   yes to the ones that look like you (optionally tag head-and-shoulders, waist-up or full-body). The card
   at the top of Reference photos always says what to do next.
5. **Choose how images are made** (or both):
   - **Free, on this PC**: **Settings → Virtual model → Set it up**, then **Build my virtual model** on the same page. See
     [Your virtual model](#your-virtual-model).
   - **Online engines**: add API keys in **Settings → API keys**. You pay the provider per image.

6. **Optional: send error reports.** In **Settings → Error reports**, paste a GitHub fine-grained token
   (this repository only, *Contents: Read and write*). From then on every error is uploaded to the
   `error-reports` branch and analysed, so you don't need to copy and paste them. Keys and your user name
   are taken out first; no photos are ever sent.

Prefer a browser? The same studio is at `http://localhost:8080` while Photo Studio is running (tray icon →
**Open in your browser**). The window and the browser show exactly the same thing, and you can use both.

### Day to day

- **Open it when you need it** by double-clicking Photo Studio.exe. Nothing runs when you haven't
  started it. Starting it again while it's running brings its window to the front. It remembers the
  window's size and place.
- **Closing the window doesn't stop it**, so generations can finish. A small icon by the clock (it may be
  under the **^**) shows it's running. Click it to open the window again. Right-click it for **Open in your
  browser**, **Open the folder with your images**, **Restore from an export…**, **Open log folder**,
  **Check for updates…** and **Quit Photo Studio**. Quit asks first if images are still being generated.
- **Keys**: F5 reloads, Ctrl + / Ctrl − / Ctrl 0 zoom, F11 is full screen. Links to other websites open in
  your normal browser.
- **Queued work survives a restart.** It carries on the next time you open Photo Studio.

## Your virtual model

The most reliable way to get *you*, including your build and proportions, is a virtual model built from
your own photos. Photo Studio does this on your PC with [AI Toolkit](https://github.com/ostris/ai-toolkit)
(open source) and the Z-Image Turbo model (Apache 2.0). It costs nothing per image.

| | |
| --- | --- |
| **Graphics card** | NVIDIA with **16 GB** or more (for example RTX PRO 2000 Blackwell desktop, RTX 4060 Ti 16 GB, 4080, 5070 Ti, 5090). Photo Studio checks and tells you. With less (for example an 8 GB laptop card) you can press **Try anyway**: it runs in low-memory mode, much slower, and learning may run out of memory. |
| **Disk and memory** | About **50 GB** free, once. 32 GB of system memory recommended. |
| **Setup** | **Settings → Virtual model → Set it up (free)**. Downloads AI Toolkit, Python, PyTorch and the models into Photo Studio's own folder. Nothing is installed into Windows. 30–90 minutes. |
| **Building** | **Settings → Virtual model → Build my virtual model**: a few hours. It keeps going by itself: if Photo Studio closes or a run fails, it carries on from the last save on its own (only **Stop learning** stops it). |
| **Making images** | Choose the engine **Your virtual model on this PC (free)** on any shot. Under a minute per image once loaded. |

Steps:

1. Approve 15–30 photos: 5+ head-and-shoulders, and 5+ waist-up or full-body so it learns your build, not
   just your face. Tag them.
2. In **People**, press **Download** (once, 12.3 GB) while the internet is good.
3. Press **Learn**. When it's done, Photo Studio tells you.

## How it works

```mermaid
flowchart LR
  subgraph PC["Your PC"]
    direction LR
    B["Photo Studio window<br/>(or a browser at localhost:8080)"] <--> S["Photo Studio<br/>server"]
    S <--> DB[("Database<br/>prompts, history,<br/>encrypted keys")]
    S <--> F[("Image folders<br/>originals, results,<br/>finished")]
    W["Generation<br/>worker"] <--> DB
    W <--> F
  end
  W -- "your chosen photos + prompt,<br/>only when you press Generate" --> E["The one engine you picked<br/>OpenAI · Google · BFL · fal.ai"]
  E -- "the image, exactly as made" --> W
```

1. **You choose the evidence.** The real photos you say yes to are your likeness. For each shot Photo
   Studio picks the best of them (closest in framing, covering different angles); you can choose them
   yourself instead.
2. **Photo Studio writes the request.** It combines the reference labels, your *likeness instruction*
   (what must never change: face shape, hairline, age, skin texture…), the gallery prompt, the shot prompt
   and any engine-specific wording, and shows you exactly which photos go and what it will cost.
3. **The engine generates.** The photos and the prompt go to that one engine, which returns new images.
   Photo Studio keeps them byte for byte; it never re-encodes or "enhances" them.
4. **It's kept.** Each image goes straight into the gallery and All images. Don't like one? **Replace** it
   (a new version takes its place) or **Delete** it (the trash keeps it for 30 days).

> **How the likeness works, honestly.** Photo Studio doesn't train a model on your face. Each request
> carries your selected real photos, and today's best engines use them to reproduce you in the new scene.
> That gives good results with no training, but the likeness depends on choosing good reference photos
> for each shot. A virtual model is the main item on the [roadmap](#roadmap).

## Image engines

| Engine | Provider | Photos of you per request | Rough cost per image |
| --- | --- | --- | --- |
| **OpenAI GPT Image 2.6** (default) | OpenAI | up to 16 | $0.05–0.25 |
| **Nano Banana Pro** | Google | up to 5 | $0.13 (2K) |
| **Nano Banana 2.1** | Google | up to 4 | $0.03–0.05 |
| **FLUX 3 Image** | Black Forest Labs | up to 10 | $0.05–0.10 |
| **Seedream 5 Pro** | fal.ai | up to 10 | $0.07–0.14 |
| **Your virtual model on this PC** | Your graphics card | none: it has learned you | **free** |
| **On a website, with your own account** | ChatGPT, Google Gemini, Google AI Studio, Microsoft Copilot, Grok, Meta AI, or any other | up to 6 (you paste them in) | **free** (or within your plan) |

- **Default engine**: **Settings → Engines → Default engine**. New shots start with it.
- **Per shot**: every shot has an **Engine** menu.
- **Compare engines**: on a shot, sends the same photos and prompt to two to five engines.
- **Switch engines on or off**, and change model IDs, quality, parallel requests, prices and an optional
  per-engine prompt addition, in **Settings → Engines**. When a provider renames a model, you update the ID
  there; no new version of Photo Studio is needed.

Each engine needs its provider's API key (pay as you go, from your own account). Details, exact pricing and
how to add an engine: [docs/ENGINES.md](docs/ENGINES.md).

### Free: make it on a website with your own account

Pick an engine under **Free: on a website with your own account** (ChatGPT uses your ChatGPT plan; the
others have free daily limits) and press **Make it on the website**. Photo Studio gets everything ready and
waits:

1. **Open ChatGPT** (or Gemini, Copilot...). In the app it opens in Photo Studio's own website window, which
   remembers your sign-in. **Open in my browser** uses your normal browser instead.
2. **Copy** each photo and paste it into the chat (Ctrl+V), then **Copy the prompt**, paste it and send.
3. Bring the image back. In the website window, click the website's **Download** button (or right-click
   the image → **Use this image in Photo Studio**) and it arrives by itself. Anywhere else, right-click the
   image → **Copy image** and press Ctrl+V in Photo Studio, or drop the saved file on the box.

It becomes the shot's next version at $0, kept like any other. Photo Studio never controls the
website: you do the clicking, as their terms expect, so your account is never at risk from automation.
Google may refuse to sign in inside the website window; use **Open in my browser** if it does.

## Keeping it realistic

What makes the difference between "a photo of you" and AI slop, and how Photo Studio helps:

- **Better references beat longer prompts.** Use sharp, recent, well-lit photos without filters, in
  several angles, expressions and kinds of light. For a specific shot you can choose the main photo yourself (one with the same angle as the shot).
  Photo Studio flags low-resolution photos and blocks generated images from ever being used as references.
- **Say what must not change.** The *likeness instruction* (Settings → Likeness instruction, versioned)
  tells every engine to keep your facial proportions, hairline, beard, visible age, pores, fine lines and
  natural asymmetry, with no beauty retouching or smoothing.
- **Describe a real photograph, not an illustration.** The default gallery prompt asks for documentary
  photographs with natural light, honest colour, a full-frame camera and natural lens, real skin texture,
  and no heavy retouching or stock poses. Style suggestions (warm daylight, Mediterranean olive and stone,
  cool coastal daylight, documentary monochrome) swap in cleanly.
- **Compare engines** for the shots that matter: engines differ most on likeness, and the scorecard in
  Settings → Spending shows what each one has made and its average cost.
- **Every shot looks different.** Images that share the same warm light, the same half-smile and the same
  shirt give themselves away as AI. Each shot gets its own look: light (overcast, hard midday sun, window
  light, dusk...), camera (a friend's phone, a candid 35 mm, film...), colour, expression and clothes,
  chosen so a gallery's shots differ, and each leads with a different one of your photos where it can.
  **Shuffle the look** on a shot for another. Your shot prompt wins where they disagree. Every prompt
  also asks for the cues AI images miss: unflattering real light, pores and marks, stray hairs, creases,
  imperfect focus and noise.
- **Judge at 100%.** Open any image and zoom in on eyes, teeth, hands and skin, where AI tells
  usually show. Replace the ones that miss.

## Your photos stay yours

| What connects to the internet | When | What is sent |
| --- | --- | --- |
| The image engine you choose | Only when you press a paid button or **Test key** | The photos selected for that shot and the prompt. For fal.ai the photos go to fal's file storage first, under fal's retention policy. |
| GitHub, Python's package index, PyTorch and Hugging Face | Only during **Settings → Virtual model → Set it up** | Nothing of yours: they're downloads of AI Toolkit, Python, PyTorch and the models. Learning and making images then run offline; your photos never leave the PC. |
| The website you choose (ChatGPT, Gemini...) | Only when you open it from a shot and paste things in yourself | What you paste: the photos and prompt for that shot. Photo Studio sends nothing there itself; the website window is an ordinary browser with its own sign-in. |
| GitHub | When you download Photo Studio, and to look for updates: once an hour while it runs, and when you press **Check for updates** | Nothing of yours. It asks GitHub for the newest version's number and, if there is one, downloads it (`server/updates.ts`). |

Nothing else: no account, no analytics, no tracking, no cloud storage. The app's code contacts only the
engines' API addresses (all in `server/engines/*.ts`) and GitHub for updates. Photo Studio only answers on your
own PC (127.0.0.1). It refuses requests addressed to any other name and changes sent from any other site,
so websites open in the same browser can't use it. API keys are encrypted on disk and never shown back,
logged or included in exports. See [SECURITY.md](SECURITY.md).

There's no sign-in: anyone who can use your Windows account can open Photo Studio, like any program on your
PC.

## What it costs

| | |
| --- | --- |
| Photo Studio | **Free.** No subscription, hosting or account. |
| Disk space | Your own. A finished 2K image is about 3–8 MB; 1,000 images ≈ 5 GB. |
| Your virtual model on this PC | **Free.** Your electricity and about 50 GB of disk. Needs an NVIDIA card: 16 GB recommended, less works in a slower low-memory mode. |
| Websites with your own account | **Free** within their limits (ChatGPT: within your plan). About 10 seconds of clicking per image. |
| Online engines (optional) | Pay per image from your own provider accounts (table above). 100 images a month is roughly **$5–15**. Every paid button shows the estimate first. |

## Where everything is stored

Next to Photo Studio.exe there are two folders:

- **Saved Photos**: a copy of every photo you upload (`Saved Photos\Uploaded`) and every image Photo
  Studio creates (`Saved Photos\Created\<gallery>\<shot> v1.png`, `v2`, ...), added automatically within
  a few seconds. Open, copy or back them up like any other files (tray icon → **Open Saved Photos**).
  Photo Studio never changes or deletes anything in it, and a file you delete there isn't put back.
- **Photo Studio Data**: Photo Studio's own library, database and settings. Leave this one to Photo Studio.

Keep them together: to move Photo Studio, move both. Avoid a folder
OneDrive syncs (it would upload gigabytes, and syncing can damage the database); Photo Studio warns you.
Versions before the single file kept everything in `%LOCALAPPDATA%\Photo Studio`; the first start of the
single file moves it here.

| Folder | What's in it |
| --- | --- |
| `library\originals` | Your uploaded photos, exactly as uploaded. Never changed. |
| `library\candidates` | Every generated image, exactly as the engine made it. |
| `library\finished` | Every kept image, byte-identical copies, checksum-verified. |
| `library\working` | Thumbnails, previews and JPEG copies of HEIC photos. |
| `database` | Galleries, prompts, history, settings and encrypted API keys. |
| `settings.json` | The app's own keys, encrypted by Windows for your account only. |
| `logs` | For troubleshooting. Never contain keys or image data. |
| `program` | Photo Studio itself, unpacked from Photo Studio.exe. Replaced by each update. |

## Back up, move, restore

- **Download**: one image, a gallery or everything as ZIP files (not recompressed; files are identical).
- **Export workspace** (Settings → Storage & backup): one ZIP with the database, every original photo and
  every image (optionally every earlier version you replaced or deleted too). Keep recent exports somewhere safe, such as
  OneDrive or an external drive. API keys are never included.
- **Restore or move to a new PC**: start Photo Studio there, then right-click the tray icon → **Restore
  from an export…**. Every file is checked against its checksum, and anything that was still generating
  comes back cancelled, so a restore can never spend money. Then add your API keys again.

## Update or remove

- **Updates are automatic.** Every change merged into this repository's `main` branch is built and
  published as a new version (v1.4.*N*) about 15 minutes later. Photo Studio checks GitHub every hour and
  downloads a new version in the background; a coloured **Update available** button appears at the top
  (it turns green once the new version is downloaded, and **What's new** next to it lists the changes). Press
  it to install and restart (or quit from the tray icon, which installs it then). To get a
  change straight away, press **Check for updates** there. The page reloads by itself on the new version.
  Nothing is installed while images are being made. A virtual model being built pauses for the update and
  carries on from its last save (every 100 steps) when the new version starts. Your photos, galleries and
  settings are never touched; a failed update leaves the old version in place (details in the log
  folder's `update.log`).
- **By hand**: run the install line again from the same place, or replace Photo Studio.exe with a newer
  one from Releases.
- **Remove**: quit it, then delete Photo Studio.exe and, when you no longer want your photos, the Photo
  Studio Data folder.

## FAQ

<details>
<summary><b>Windows says "Windows protected your PC".</b></summary>

Photo Studio isn't code-signed. Click **More info → Run anyway**, or unblock the file first
(right-click → Properties → Unblock). If Windows blocks it outright with no "Run anyway" (Smart App Control
on some Windows 11 PCs), it can't run on that PC as it stands.
</details>

<details>
<summary><b>Something else is using port 8080.</b></summary>

Photo Studio picks another free port automatically and opens the right address. The port it chose is in
`Photo Studio Data\settings.json` (`"port"`) and stays the same from then on.
</details>

<details>
<summary><b>It says "Photo Studio couldn't start".</b></summary>

Click **Open log folder** and look at the end of `database.log` and `server.log`. Starting it again usually
recovers from a previous crash on its own.
</details>

<details>
<summary><b>Can I use it from my phone?</b></summary>

Not at the moment: Photo Studio only answers on the PC it runs on, which is what keeps it private without a
sign-in. The layout does work at phone sizes, including Replace and Delete in the photo viewer.
</details>

<details>
<summary><b>Can I make photos of someone else?</b></summary>

Technically yes, by using their photos as your photos, but only with their permission. Realistic images of
a real person can mislead, and the engines' terms require consent. Photo Studio currently holds one set of
Reference photos; separate people are on the [roadmap](#roadmap).
</details>

<details>
<summary><b>An image says "Status unknown".</b></summary>

The engine didn't answer in time or the connection dropped, so the provider may have made, and charged for,
the image. Photo Studio never resends automatically. Choose **Send again (may be charged twice)** or **Mark
as settled**.
</details>

## Roadmap

- [x] **Virtual model**, built free on your own PC (1.2.0).
- [x] **More than one person**, each with their own photos, profile and virtual model (1.2.0).
- [x] **A face-and-body profile** in every prompt (1.2.0; removed again in 1.4: the photos alone are the likeness).
- [x] **Automatic reference choice** by framing and angle (1.2.0).
- [ ] **Virtual model on Edit a real photo** shots, and with reference photos as well.
- [ ] **Realism tuning per engine**: tested prompt additions, OpenAI's input-fidelity option, and a
      likeness check that flags results that drift from your face.

## Development

Photo Studio is TypeScript throughout: a React (Vite) app, a Fastify server, a Postgres-backed generation
worker, and Electron to run them on Windows. See [CONTRIBUTING.md](CONTRIBUTING.md) for setting up, running
and testing it.

```text
web/       the studio (React)                   server/   API, storage, engines, generation
worker/    the generation worker                desktop/  Photo Studio.exe (Electron, embedded Postgres)
shared/    constants shared by all of them      tests/    unit, integration and browser tests
```

## Documentation

| | |
| --- | --- |
| [docs/ENGINES.md](docs/ENGINES.md) | Engines, models, limits, costs; adding an engine |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Why things are the way they are |
| [docs/engine-research.md](docs/engine-research.md) | Provider documentation checked for each engine |
| [docs/design-plan.md](docs/design-plan.md) | The visual design |
| [docs/screenshot-review.md](docs/screenshot-review.md) | Screen-by-screen review |
| [docs/cowork-deploy-prompt.md](docs/cowork-deploy-prompt.md) | A prompt for Claude Cowork to set Photo Studio up for you |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version |
| [SECURITY.md](SECURITY.md) | How Photo Studio protects your photos and keys |
