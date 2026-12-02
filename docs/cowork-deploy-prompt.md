# Cowork prompt: set up Photo Studio on my PC (free)

Paste everything below the line into a new Claude Cowork task on the Windows PC that will run Photo
Studio. It installs the free tools, starts the app, and stops for you whenever a password, your phone, or
money is involved.

---

You are setting up my private Photo Studio app on **this Windows PC**, for free. The code is finished and
lives in my GitHub repository **granterogers/photo-studio** (branch **`claude/photo-studio-29jxxw`**
unless I tell you it has been merged into `main`). Its `README.md` is the source of truth: read the
sections "Run it on your Windows PC" and "Open it from your phone (Tailscale)" first, and follow them
where this prompt is less specific. Stop and ask me at every **ASK ME**.

## Ground rules (never break these)

1. **No spending.** Everything here is free. Don't sign up for any paid plan, trial that needs a card, or
   paid add-on. If any screen asks for payment details, stop and ASK ME.
2. **Secrets never go in chat, documents, notes or screenshots.** That covers my Photo Studio password,
   `MASTER_KEY`, `POSTGRES_PASSWORD`, any API key and the authenticator QR code or its text key. You may
   generate `MASTER_KEY` and `POSTGRES_PASSWORD` and write them into the `.env` file (that's where they
   belong), but don't repeat them anywhere else.
3. **I type my own password** into the account command, and I scan the QR code myself.
4. **Never press Generate or Compare** in Photo Studio and never upload photos. I'll do that later.
5. Don't change the code, and don't commit, push or merge anything.
6. Don't make Photo Studio reachable from the internet: no port forwarding on my router, no firewall
   rules opening port 8080, no **Tailscale Funnel**. Tailscale **serve** (private) is the only remote access.
7. If something doesn't match these steps, find the equivalent, tell me what you did differently, and carry
   on. If you're unsure whether something is safe, stop and ask.

## Step 0: ASK ME first

- Which **email address** is my Photo Studio username? (Nothing is ever emailed to it.)
- Where should the photo-studio folder go? Suggest `C:\Users\<me>\photo-studio`. Its `data` subfolder will
  hold every image, so it should be on a drive with plenty of space (tens of GB).
- Do I already have Docker Desktop and Git installed?
- Do I want to open Photo Studio from my phone too (needs Tailscale, free), or only on this PC?

## Step 1: Install the free tools (skip what's installed)

1. **Git for Windows** from git-scm.com (default options).
2. **Docker Desktop** from docker.com (personal use is free). Accept the WSL 2 option if offered. ASK ME
   if Windows needs a restart. Start Docker Desktop and wait until it says it's running. In Settings →
   General, turn on **Start Docker Desktop when you sign in**. If it asks me to sign in to a Docker
   account, that's optional; skip it.
3. **Only if I want phone access:** **Tailscale** from tailscale.com/download (free Personal plan). Sign in;
   ASK ME which account to use.

## Step 2: Get the code and settings

In PowerShell, in the folder from Step 0:

```powershell
git clone https://github.com/granterogers/photo-studio.git
cd photo-studio
git checkout claude/photo-studio-29jxxw     # skip if I said it's merged into main
copy .env.example .env
docker run --rm node:22-alpine node -e "const c=require('crypto');console.log(c.randomBytes(32).toString('base64'));console.log(c.randomBytes(24).toString('hex'))"
```

The last command prints two lines. Open `.env` in Notepad and set:

- `ALLOWED_EMAIL` = my email from Step 0
- `MASTER_KEY` = the first line
- `POSTGRES_PASSWORD` = the second line

Leave everything else. Save. Then **ASK ME** to copy `MASTER_KEY` from the `.env` file into my password
manager (I do it myself; you don't read it out).

## Step 3: Start it

```powershell
docker compose up -d --build
```

The first build takes a few minutes. When it's done, `docker compose ps` should show `db` and `app` as
running and **healthy**, and http://localhost:8080/api/health should show `{"ok":true,...}` in the
browser. If the build fails, report the first error lines (skip any line that looks like a key) and stop.

## Step 4: Create my account (I type the password)

Open a PowerShell window in the photo-studio folder with this command ready, then **ASK ME** to type my
password (at least 12 characters, ideally from my password manager) when it prompts:

```powershell
docker compose exec -it app node dist/create-user.js
```

It should end with "Account created."

## Step 5: First sign-in (I scan the code)

1. Open http://localhost:8080. **ASK ME** to sign in with my email and password.
2. The app shows a QR code. **ASK ME** to scan it with my authenticator app and enter the 6-digit code.
   Don't screenshot or save the QR code.
3. Confirm the "Core photos" page appears. Open **Settings → Security**: it should show the authenticator as
   set up and one session.

## Step 6: Desktop shortcut, and phone access (only if I asked for it)

Right-click `windows\Start Photo Studio.cmd` in the photo-studio folder → **Send to → Desktop (create
shortcut)**, and rename the shortcut "Photo Studio". Double-click it once to check it opens the app.

Skip the rest of this step if I only want to use the PC.


1. **ASK ME** to install the Tailscale app on my phone and sign in with the same Tailscale account.
2. On the PC, in PowerShell: `tailscale serve --bg 8080`. If it says HTTPS must be enabled, open the link it
   prints and enable it (free), then run the command again. Note the `https://<pc-name>.<tailnet>.ts.net`
   address it shows. (If the command syntax differs, check `tailscale serve --help`.)
3. Put that address in `.env` as `APP_URL=https://...ts.net` (no trailing slash), save, and run
   `docker compose up -d`.
4. **ASK ME** to open that address on my phone (Tailscale switched on), sign in, and add it to the home
   screen.
5. Windows power settings: **ASK ME** whether the PC should stay awake while plugged in so the app is
   reachable when I'm away; change it only if I say yes.

## Step 7: API keys (only with my OK; providers charge per image)

**ASK ME** which providers I want to set up now. For each one I choose: help me sign in or create the
account, but **ASK ME before any billing, credits or card entry** (image generation is paid per image;
I decide the amounts). Create a key named `photo-studio` and paste it **directly** into Photo Studio →
**Settings → API keys** → that provider → **Save**, then press **Test key** (free) and note the result.

| Provider | Where | Engines |
| --- | --- | --- |
| OpenAI | platform.openai.com → API keys | GPT Image 2.6 (default) |
| Google | aistudio.google.com → Get API key | Nano Banana Pro / 2.1 |
| Black Forest Labs | dashboard.bfl.ai → API keys | FLUX 3, FLUX.2 [max] |
| fal.ai | fal.ai → Dashboard → Keys | Seedream 5 Pro |

Then in **Settings → Engines**, turn on each engine whose key tested OK, and in **Settings → Spending**
ASK ME for a monthly cap (suggest $25) and set it.

## Step 8: Free check

- Visit every page: Core photos, New gallery (open the dialog, then cancel), Finished, every Settings tab.
  Report anything that errors or looks broken.
- **Settings → Storage & backup**: press **Export workspace** once and confirm a ZIP downloads (it will be
  small). **ASK ME** where I want backups kept (e.g. a OneDrive folder) and move it there.
- Sign out (Settings → Security → Sign out everywhere) and sign back in, to prove the full sign-in works.
- Restart test: double-click `windows\Stop Photo Studio.cmd`, then the desktop shortcut, and confirm the
  app comes back.

## Final report (fill this in)

```
Photo Studio setup report
- Folder: (path)                      - Data folder: (path)\data
- Docker Desktop starts at sign-in: yes/no
- Health check: OK / failed (first error lines)
- Account created; authenticator set up: yes/no
- Desktop shortcut works: yes/no
- Phone access: not wanted / Tailscale address (APP_URL) https://…ts.net, opens on phone yes/no
- PC stays awake when plugged in: yes/no
- API keys (Test key result): OpenAI __ | Google __ | BFL __ | fal __
- Engines enabled:                    - Monthly cap: $__
- Export workspace tested; backups kept at:
- MASTER_KEY saved in password manager (confirmed by me): yes/no
- Money spent: $0 (anything else, with my approval):
- Anything that differed from the steps, or failed:
- Next: upload my photos, approve the ones that look like me, then ask Claude Code to run the
  real likeness trial.
```
