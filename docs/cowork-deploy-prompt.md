# Cowork prompt: set up Photo Studio on my PC (free)

Paste everything below the line into a new Claude Cowork task on the Windows PC that will run Photo
Studio. It downloads and starts the app (there's nothing to install), and stops for you whenever a
password, your phone, or money is involved.

---

You are setting up my private **Photo Studio** app on **this Windows PC**. Nothing gets installed: it's a
folder with **Photo Studio.exe** in it. Double-clicking that starts its database, server and worker in the
background (a tray icon by the clock) and opens the studio in my browser at `http://localhost:8080`. It's
built from my GitHub repository **granterogers/photo-studio**; its `README.md` (sections "Get it running on
Windows", "Using it day to day" and "Optional: open it from your phone") is the source of truth where this
prompt is less specific. Stop and
ask me at every **ASK ME**.

## Ground rules (never break these)

1. **No spending.** Everything here is free. Don't sign up for any paid plan, trial that needs a card, or
   paid add-on. If any screen asks for payment details, stop and ASK ME.
2. **Secrets never go in chat, documents, notes or screenshots.** That covers my Photo Studio password,
   any API key, and the authenticator QR code or its text key.
3. **I type my own password** into Photo Studio, and I scan the QR code myself.
4. **Never press Generate or Compare** in Photo Studio and never upload photos. I'll do that later.
5. Don't change the code, and don't commit, push or merge anything.
6. Don't make Photo Studio reachable from the internet: no port forwarding on my router, no firewall
   rules, no **Tailscale Funnel**. Tailscale **serve** (private) is the only remote access.
7. Only download Photo Studio from my repository's GitHub Actions page, nowhere else.
8. If something doesn't match these steps, find the equivalent, tell me what you did differently, and carry
   on. If you're unsure whether something is safe, stop and ask.

## Step 0: ASK ME first

- Where should the **Photo Studio folder** live? Suggest my Documents folder. (Photos and the database go
  in `%LOCALAPPDATA%\Photo Studio` regardless, so the drive with that needs room for tens of GB over time.)
- Do I want to open Photo Studio from my phone too (needs Tailscale, free), or only on this PC?
- Should Photo Studio start by itself when I sign in to Windows? (Recommended: yes, so queued work finishes.)

## Step 1: Download it

1. Open https://github.com/granterogers/photo-studio/actions/workflows/windows-app.yml in the browser.
   **ASK ME** to sign in to GitHub if needed (the repository is private).
2. Open the newest run with a **green tick** (on branch `claude/photo-studio-29jxxw`, or `main` if I say it's
   been merged). Scroll to **Artifacts** and download **Photo-Studio-Windows** (a ZIP, about 220 MB).

## Step 2: Unzip and start it

1. Right-click the ZIP → **Properties** → tick **Unblock** (if shown) → **OK**.
2. Right-click the ZIP → **Extract All…** → the place from Step 0. You get a folder called **Photo Studio**.
3. Right-click **Photo Studio.exe** in it → **Send to → Desktop (create shortcut)**; rename the shortcut
   "Photo Studio".
4. Double-click the shortcut. If Windows shows **"Windows protected your PC"** (it isn't code-signed;
   certificates cost money), click **More info → Run anyway**. If Windows blocks it completely (no "Run
   anyway", e.g. Smart App Control), stop and ASK ME.
5. A small "Starting…" box appears, then the browser opens on **Welcome to Photo Studio**. The first start
   can take up to a minute while it creates its database.

If it shows **"Photo Studio couldn't start"**, click **Open log folder**, report the last lines of
`server.log` and `database.log` (skip any line that looks like a key or password), and stop.

## Step 3: Create my sign-in (I type the password)

The browser shows **Welcome to Photo Studio**.

1. **ASK ME** to type my email address (it's only my username; nothing is ever emailed) and a password of at
   least 12 characters, ideally from my password manager, twice, then click **Create account**.
2. **ASK ME** to scan the QR code with my authenticator app and enter the 6-digit code. Don't screenshot or
   save the QR code.
3. Confirm the **Core photos** page appears. Open **Settings → Security**: it should show the authenticator
   as set up and one session.

## Step 4: Background running

1. Bookmark `http://localhost:8080` in the browser (in Edge, optionally **… → Apps → Install this site as an
   app**; ASK ME whether I want that).
2. Close the browser tab. Find the Photo Studio icon by the clock (it may be under the **^**; **ASK ME**
   whether to pin it so it's always visible). Click it: the page opens again.
3. Right-click the tray icon. If I said yes in Step 0, tick **Start Photo Studio when I sign in to Windows**.

## Step 5: Phone access (only if I asked for it)

1. Install **Tailscale** from tailscale.com/download (free Personal plan) and sign in; **ASK ME** which
   account to use. **ASK ME** to install the Tailscale app on my phone and sign in with the same account.
2. Check which port Photo Studio uses: open `%LOCALAPPDATA%\Photo Studio\settings.json` in Notepad and note
   `"port"` (normally 8080). Don't copy anything else from that file.
3. In PowerShell: `tailscale serve --bg 8080` (with that port). If it says HTTPS must be enabled, open the
   link it prints and enable it (free), then run the command again. Note the
   `https://<pc-name>.<tailnet>.ts.net` address it shows. (If the syntax differs, check `tailscale serve --help`.)
4. Quit Photo Studio (tray → **Quit Photo Studio**). In `settings.json`, add the line
   `"appUrl": "https://<that address>",` right after the first `{` (no trailing slash), save, and start
   Photo Studio again from the desktop shortcut.
5. **ASK ME** to open that address on my phone (Tailscale switched on), sign in, and add it to the home
   screen.
6. **ASK ME** whether the PC should stay awake while plugged in so the app is reachable when I'm away;
   change the Windows power setting only if I say yes.

## Step 6: API keys and engines (only with my OK; providers charge per image)

**ASK ME** which providers I want to set up now. For each one I choose: help me sign in or create the
account, but **ASK ME before any billing, credits or card entry** (image generation is paid per image; I
decide the amounts). Create a key named `photo-studio` and paste it **directly** into Photo Studio →
**Settings → API keys** → that provider → **Save**, then press **Test key** (free) and note the result.

| Provider | Where | Engines |
| --- | --- | --- |
| OpenAI | platform.openai.com → API keys | GPT Image 2.6 (default) |
| Google | aistudio.google.com → Get API key | Nano Banana Pro / 2.1 |
| Black Forest Labs | dashboard.bfl.ai → API keys | FLUX 3, FLUX.2 [max] |
| fal.ai | fal.ai → Dashboard → Keys | Seedream 5 Pro |

Then in **Settings → Engines**: turn on each engine whose key tested OK, turn off the others, and **ASK ME**
which one should be the **Default engine**. In **Settings → Spending**, ASK ME for a monthly cap (suggest
$25) and set it.

## Step 7: Free check

- Visit every page: Core photos, New gallery (open the dialog, then cancel), Finished, every Settings tab.
  Report anything that errors or looks broken.
- **Settings → Storage & backup**: press **Export workspace** once and confirm a ZIP downloads (it will be
  small). **ASK ME** where I want backups kept (e.g. a OneDrive folder or an external drive) and move it
  there.
- Sign out (Settings → Security → Sign out everywhere) and sign back in, to prove the full sign-in works.
- Restart test: tray → **Quit Photo Studio** (the tray icon disappears), then start it from the desktop
  shortcut and confirm the page comes back signed in.

## Final report (fill this in)

```
Photo Studio setup report
- Downloaded from GitHub Actions run: (link)   - Folder: (path)
- SmartScreen "Run anyway" needed: yes/no      - First start OK: yes/no (if not: last log lines)
- Account created; authenticator set up: yes/no
- Keeps running after closing the tab: yes/no     - Starts with Windows: yes/no     - Bookmarked / Edge app: 
- Phone access: not wanted / address https://…ts.net, opens on phone yes/no
- PC stays awake when plugged in: yes/no
- API keys (Test key result): OpenAI __ | Google __ | BFL __ | fal __
- Engines on:                 - Default engine:                - Monthly cap: $__
- Export workspace tested; backups kept at:
- Money spent: $0 (anything else, with my approval):
- Anything that differed from the steps, or failed:
- Next: upload my photos, approve the ones that look like me, then ask Claude Code to run the
  real likeness trial.
```
