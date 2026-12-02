# Cowork prompt: install Photo Studio on my PC (free)

Paste everything below the line into a new Claude Cowork task on the Windows PC that will run Photo
Studio. It downloads and installs the app, and stops for you whenever a password, your phone, or money is
involved.

---

You are installing my private **Photo Studio** app on **this Windows PC**. It's a normal Windows program
with a one-click installer: the database, server and worker run inside the app, so there's nothing else to
install and no commands to run. The installer is built from my GitHub repository
**granterogers/photo-studio**; its `README.md` (sections "Install it on Windows", "Using it day to day" and
"Optional: open it from your phone") is the source of truth where this prompt is less specific. Stop and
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
7. Only download the installer from my repository's GitHub Actions page, nowhere else.
8. If something doesn't match these steps, find the equivalent, tell me what you did differently, and carry
   on. If you're unsure whether something is safe, stop and ask.

## Step 0: ASK ME first

- Do I want to open Photo Studio from my phone too (needs Tailscale, free), or only on this PC?
- Should Photo Studio start by itself when I sign in to Windows? (Recommended: yes, so queued work finishes.)

## Step 1: Download the installer

1. Open https://github.com/granterogers/photo-studio/actions/workflows/windows-app.yml in the browser.
   **ASK ME** to sign in to GitHub if needed (the repository is private).
2. Open the newest run with a **green tick** (on branch `claude/photo-studio-29jxxw`, or `main` if I say it's
   been merged). Scroll to **Artifacts** and download **Photo-Studio-Setup**.
3. Unzip it. Inside is `Photo-Studio-Setup-1.0.0.exe` (about 150 MB).

## Step 2: Install

1. Double-click `Photo-Studio-Setup-1.0.0.exe`.
2. Windows shows **"Windows protected your PC"** because the installer isn't code-signed (expected; signing
   certificates cost money). Click **More info → Run anyway**. If Windows blocks it completely (no "Run
   anyway"), stop and ASK ME.
3. It installs without asking anything (no administrator prompt), puts **Photo Studio** on the desktop and
   in the Start menu, and opens it. The first start takes up to a minute while it creates its database.

If it shows **"Photo Studio couldn't start"**, click **Open log folder**, report the last lines of
`server.log` and `database.log` (skip any line that looks like a key or password), and stop.

## Step 3: Create my sign-in (I type the password)

The window shows **Welcome to Photo Studio**.

1. **ASK ME** to type my email address (it's only my username; nothing is ever emailed) and a password of at
   least 12 characters, ideally from my password manager, twice, then click **Create account**.
2. **ASK ME** to scan the QR code with my authenticator app and enter the 6-digit code. Don't screenshot or
   save the QR code.
3. Confirm the **Core photos** page appears. Open **Settings → Security**: it should show the authenticator
   as set up and one session.

## Step 4: Background running

1. Close the Photo Studio window with the **X**. A tray message should say it's still running. Find the
   Photo Studio icon by the clock (it may be under the **^**; **ASK ME** whether to pin it so it's always
   visible).
2. Right-click the tray icon. If I said yes in Step 0, tick **Start Photo Studio when I sign in to Windows**.
3. Click the tray icon to bring the window back.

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
   Photo Studio again from the desktop icon.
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
- Restart test: tray → **Quit Photo Studio**, then open it from the desktop icon and confirm it comes back
  signed in.

## Final report (fill this in)

```
Photo Studio setup report
- Installer: run (name, from which GitHub Actions run) / SmartScreen "Run anyway" needed: yes/no
- First start OK: yes/no (if not: last log lines)
- Account created; authenticator set up: yes/no
- Closes to tray: yes/no     - Starts with Windows: yes/no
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
