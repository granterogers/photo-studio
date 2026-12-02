# Cowork prompt: set up Photo Studio on my PC (free)

Paste everything below the line into a new Claude Cowork task on the Windows PC that will run Photo
Studio. It downloads and starts the app (there's nothing to install) and stops for you whenever an API key
or money is involved.

---

You are setting up my private **Photo Studio** app on **this Windows PC**. Nothing gets installed: it's a
folder with **Photo Studio.exe** in it. Double-clicking that starts its database, server and worker in the
background (a tray icon by the clock) and opens the studio in my browser at `http://localhost:8080`. There
is no sign-in. It's built from the GitHub repository **granterogers/photo-studio**; its `README.md` is the
source of truth where this prompt is less specific. Stop and ask me at every **ASK ME**.

## Ground rules (never break these)

1. **No spending.** Don't sign up for any paid plan, trial that needs a card, or paid add-on. If any screen
   asks for payment details, stop and ASK ME.
2. **API keys never go in chat, documents, notes or screenshots.**
3. **Never press Generate or Compare** in Photo Studio and never upload photos. I'll do that later.
4. Don't change the code, and don't commit, push or merge anything.
5. Only download Photo Studio from the repository's GitHub Releases or Actions pages, nowhere else.
6. If something doesn't match these steps, find the equivalent, tell me what you did differently, and carry
   on. If you're unsure whether something is safe, stop and ask.

## Step 1: Download and unzip

1. ASK ME where the **Photo Studio folder** should live (suggest Documents).
2. Open https://github.com/granterogers/photo-studio/releases/latest. If there's a release, download
   `Photo-Studio-Windows-….zip`. If not, open
   https://github.com/granterogers/photo-studio/actions/workflows/windows-app.yml, open the newest run with
   a **green tick**, and download **Photo-Studio-Windows** under **Artifacts** (ASK ME to sign in to GitHub
   if needed).
3. Right-click the ZIP → **Properties** → tick **Unblock** (if shown) → **OK**. Then right-click →
   **Extract All…** → the place I chose. You get a folder called **Photo Studio**.
4. Right-click **Photo Studio.exe** in it → **Send to → Desktop (create shortcut)**; rename the shortcut
   "Photo Studio".

## Step 2: Start it

1. Double-click the shortcut. If Windows shows **"Windows protected your PC"**, click **More info → Run
   anyway**. If Windows blocks it completely (no "Run anyway", e.g. Smart App Control), stop and ASK ME.
2. A small "Starting…" box appears, then the browser opens on Photo Studio's **Core photos** page. The
   first start can take up to a minute while it creates its database.
3. Bookmark `http://localhost:8080`. ASK ME whether I'd like Edge's **… → Apps → Install this site as an
   app**.

If it shows **"Photo Studio couldn't start"**, click **Open log folder**, report the last lines of
`server.log` and `database.log`, and stop.

## Step 3: Check it runs in the background

1. Close the browser tab. Find the Photo Studio icon by the clock (it may be under the **^**; ASK ME whether
   to pin it so it's always visible). Click it: the page opens again.
2. Right-click the icon and check the menu shows **Open Photo Studio**, **Open the folder with your
   images**, **Restore from an export…**, **Open log folder** and **Quit Photo Studio**.

## Step 4: API keys and engines (only with my OK; providers charge per image)

ASK ME which providers I want to set up now. For each one I choose: help me sign in or create the account,
but **ASK ME before any billing, credits or card entry** (image generation is paid per image; I decide the
amounts). Create a key named `photo-studio` and paste it **directly** into Photo Studio → **Settings → API
keys** → that provider → **Save**, then press **Test key** (free) and note the result.

| Provider | Where | Engines |
| --- | --- | --- |
| OpenAI | platform.openai.com → API keys | GPT Image 2.6 (default) |
| Google | aistudio.google.com → Get API key | Nano Banana Pro / 2.1 |
| Black Forest Labs | dashboard.bfl.ai → API keys | FLUX 3, FLUX.2 [max] |
| fal.ai | fal.ai → Dashboard → Keys | Seedream 5 Pro |

Then in **Settings → Engines**: turn on each engine whose key tested OK, turn off the others, and ASK ME
which should be the **Default engine**. In **Settings → Spending**, ASK ME for a monthly cap (suggest $25)
and set it.

## Step 5: Free check

- Visit every page: Core photos, New gallery (open the dialog, then cancel), Finished, every Settings tab.
  Report anything that errors or looks broken.
- **Settings → Storage & backup**: press **Export workspace** once and confirm a ZIP downloads (it will be
  small). ASK ME where I want backups kept (e.g. OneDrive or an external drive) and move it there.
- Restart test: tray icon → **Quit Photo Studio** (the icon disappears), then start it from the desktop
  shortcut and confirm the page comes back with my settings.

## Final report (fill this in)

```
Photo Studio setup report
- Downloaded from: (release or Actions run link)      - Folder: (path)
- SmartScreen "Run anyway" needed: yes/no               - First start OK: yes/no (if not: last log lines)
- Keeps running after closing the tab: yes/no           - Bookmarked / Edge app:
- API keys (Test key result): OpenAI __ | Google __ | BFL __ | fal __
- Engines on:                 - Default engine:                - Monthly cap: $__
- Export workspace tested; backups kept at:
- Money spent: $0 (anything else, with my approval):
- Anything that differed from the steps, or failed:
- Next: upload my photos, approve the ones that look like me, then ask Claude Code to run the
  real likeness trial.
```
