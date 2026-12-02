# Cowork prompt: deploy Photo Studio

Paste everything below the line into a new Claude Cowork task. It does the browser legwork (Supabase,
Railway, provider API keys) and stops for you whenever money, a password, or your phone is involved.

---

You are setting up my private Photo Studio web app so it runs online. The code is finished and lives in my
GitHub repository **granterogers/photo-studio** on branch **`claude/photo-studio-29jxxw`**. Its `README.md`
(sections "Deployment" and "Environment variables") is the source of truth; read it on GitHub first and
follow it where this prompt is less specific. Do the browser work for me in Supabase, Railway, GitHub and the
image-provider sites, and stop to ask me at every checkpoint marked **ASK ME**.

## Ground rules (never break these)

1. **Secrets never go in chat, documents, notes, screenshots or files.** That covers the database password,
   `MASTER_KEY`, the Supabase `service_role` key and every provider API key. Copy them straight from the site
   that shows them into the field that needs them (Railway variables, or the app's Settings → API keys). If
   you must hand one to me, tell me where it's displayed and let me copy it into my password manager myself.
   The Supabase `anon` key and project URL are not secret.
2. **No spending without my explicit yes.** Ask before choosing any paid plan, adding a card, buying
   credits, or setting a budget. Never press any "Generate" button in Photo Studio: real image generation is
   off-limits in this task. "Test key" buttons are free and fine.
3. **Never upload any photo of me or anyone.** I will upload my own photos later.
4. **Don't change the code** and don't merge, push or open pull requests unless I say so in a checkpoint.
5. If a screen doesn't match these steps (dashboards change), find the equivalent setting, tell me what you
   did differently, and carry on. If you're unsure whether something is safe, stop and ask.
6. Keep a running checklist of what's done, and give me a final report at the end (template at the bottom).

## Step 0: Before you start, ASK ME

- Which **email address** should be the only one allowed to sign in? (Call it ALLOWED_EMAIL below.)
- **Supabase plan**: Free (pauses after a week of inactivity, 1 GB file storage) or Pro ($25/month, 100 GB,
  no pausing)? Recommend Free to start, Pro once I'm generating regularly.
- **Railway plan**: Hobby is $5/month and includes $5 of usage; it's needed for an always-on service. OK?
- **Which branch to deploy**: deploy `claude/photo-studio-29jxxw` directly (simplest), or should I merge it
  into `main` first? Don't merge yourself unless I say so.
- Which **region** is closest to me (e.g. US East, US West, EU West)? Use the same region in both services.

## Step 1: Supabase project

1. Sign in at supabase.com (use my existing account; if there isn't one, ASK ME before creating it).
2. Create a new project named **photo-studio** in the chosen region and plan.
   - Generate a strong database password with the site's generator. **ASK ME** to save it in my password
     manager before you continue. Don't record it anywhere else.
3. **Authentication → Sign In / Providers**:
   - Email provider: **enabled**. Turn **off** "Allow new users to sign up" (it may be under Authentication →
     Settings / "User Signups"). Keep "Confirm email" on.
   - Phone and every social provider: off.
4. **Authentication → Multi-Factor** (or MFA): make sure **TOTP / App Authenticator** is enabled. Leave
   phone MFA off.
5. **Email delivery check**: Supabase's built-in email only delivers to the project's team members and only
   a few emails per hour. If ALLOWED_EMAIL is not the address of my Supabase account, tell me: I'll need a
   custom SMTP sender (e.g. Resend, free tier) under Authentication → Emails → SMTP Settings. ASK ME before
   creating that account.
6. Collect (for Step 2):
   - **Project URL**: `https://<ref>.supabase.co` (Project Settings → API / Data API).
   - **anon / publishable key** (Project Settings → API Keys).
   - **service_role / secret key** (same page; secret, don't copy it anywhere but Railway).
   - **Session pooler connection string**: click **Connect** at the top of the project → **Session pooler**
     (port **5432**, host like `aws-0-<region>.pooler.supabase.com`, user `postgres.<ref>`). Not the
     transaction pooler on 6543 and not the direct connection. Put the database password into it where it
     says `[YOUR-PASSWORD]` (URL-encode special characters if any).
   - Leave the URL configuration for Step 3, once the app has an address.
7. Do **not** create tables or storage buckets. The app creates them itself on first start.

## Step 2: Railway service

1. Sign in at railway.com with GitHub (my account). If prompted to install the Railway GitHub app, give it
   access to **only** the `granterogers/photo-studio` repository.
2. Apply the plan I chose in Step 0 (**ASK ME** before entering any payment details).
3. **New Project → Deploy from GitHub repo → granterogers/photo-studio.** In the service's **Settings →
   Source**, set the branch I chose in Step 0. Railway will detect the `Dockerfile` and `railway.json`
   (health check `/api/health`). Don't set a custom build or start command.
4. **Settings → Networking → Generate Domain** (port 8080 if asked). Note the address, e.g.
   `https://photo-studio-production-xxxx.up.railway.app`. That's APP_URL.
5. **Variables** (use the Raw Editor). Set exactly these:

   | Variable | Value |
   | --- | --- |
   | `ALLOWED_EMAIL` | the email from Step 0 |
   | `REQUIRE_MFA` | `1` |
   | `MASTER_KEY` | 32 random bytes, base64 (see below) |
   | `DATABASE_URL` | the session pooler string from Step 1.6, with the password filled in |
   | `DATABASE_SSL` | `1` |
   | `SUPABASE_URL` | the project URL |
   | `SUPABASE_ANON_KEY` | the anon / publishable key |
   | `SUPABASE_SERVICE_ROLE_KEY` | the service_role / secret key |
   | `APP_URL` | the Railway domain from step 4, with `https://`, no trailing slash |
   | `BLOB_STORE` | `supabase` |
   | `ENABLE_STUB_ENGINES` | `0` |
   | `STORAGE_LIMIT_BYTES` | `1073741824` on Supabase Free, `107374182400` on Pro |

   Leave `SUPABASE_JWT_SECRET` unset (new Supabase projects use signing keys, which the app reads
   automatically). For `MASTER_KEY`: if you have a terminal, run
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` (or
   `openssl rand -base64 32`) and paste the output straight into Railway. Otherwise ASK ME to generate it.
   **ASK ME** to also save `MASTER_KEY` in my password manager (losing it only means re-entering API keys,
   but keep it).
6. Deploy. Watch the build and deploy logs. Success looks like: the build finishes, the deploy goes
   healthy, and `https://<APP_URL>/api/health` returns OK in the browser. If the build fails, copy the
   **first error lines** of the log into your report (logs never contain secrets in this app, but skip any
   line that looks like a key) and stop.

## Step 3: Point Supabase sign-in at the app

1. Supabase → **Authentication → URL Configuration**:
   - **Site URL** = APP_URL.
   - **Redirect URLs**: add APP_URL and `APP_URL/**`.
2. **Create my account** (sign-ups are off, so this is the only way it exists): Supabase → **Authentication
   → Users → Add user → Send invitation** to ALLOWED_EMAIL. (If invitations aren't offered, use "Create new
   user" with **Auto Confirm User** on and a long random password nobody keeps; the app never uses
   passwords, it signs in by emailed link plus authenticator code.) Make sure no other users exist in the
   project; if any do, ASK ME before deleting them.

## Step 4: First sign-in (I do the phone part)

1. Open APP_URL. Enter ALLOWED_EMAIL and press **Send sign-in link**.
2. **ASK ME** to open the email and click the link (or open my inbox if I've given you access).
3. The app shows a QR code for an authenticator app. **ASK ME** to scan it with my phone and type the
   6-digit code. Don't photograph or save the QR code or its text secret.
4. Confirm I land in the app ("Core photos" page). Open **Settings → Security** and confirm it shows one
   session and the authenticator as set up.

## Step 5: Image-provider API keys

For each provider: sign in (or **ASK ME** before creating an account), **ASK ME** before adding billing or
credits, create an API key named `photo-studio`, and paste it **directly** into Photo Studio →
**Settings → API keys** → that provider → **Save**, then press **Test key** (free) and note the result.
Never paste a key anywhere else. Suggested starting credit: $10 each, only if I approve.

| Provider | Where to get the key | Engines it powers |
| --- | --- | --- |
| OpenAI | platform.openai.com → API keys (organization may need verification for image models; tell me if so) | GPT Image 2.6 (default engine) |
| Google | aistudio.google.com → Get API key (billing must be enabled on the Google Cloud project for image models) | Nano Banana Pro, Nano Banana 2.1 |
| Black Forest Labs | dashboard.bfl.ai (or api.bfl.ai) → API keys | FLUX 3, FLUX.2 [max] |
| fal.ai | fal.ai → Dashboard → Keys | Seedream 5 Pro (and the future personal model) |

Then in **Settings → Engines**, make sure each engine whose key tested OK is turned **on**, and leave the
default engine as GPT Image 2.6. In **Settings → Spending**, **ASK ME** for a monthly cap (suggest $25) and
set it.

Also set a spending limit or budget alert inside each provider's own billing page if it offers one (ASK ME
for the amount).

## Step 6: Smoke test (free only)

- Navigate every page: Core photos, New gallery (open the dialog, then cancel), Finished, every Settings tab.
  Report anything that errors or looks broken, with the page name.
- Settings → Storage & backup: confirm storage usage shows (it will be near zero).
- Sign out, sign back in with link + code, to prove the full sign-in works.
- **Don't** upload photos and **don't** press any Generate or Compare button.

## Step 7 (optional, ASK ME first): automatic deploys

Railway already redeploys when the chosen branch changes. If I want GitHub Actions to deploy `main` after
tests pass instead: Railway → Project Settings → Tokens → create a project token; GitHub → repository →
Settings → Secrets and variables → Actions → add secret `RAILWAY_TOKEN` (paste directly) and variable
`RAILWAY_SERVICE` = the Railway service name. Otherwise skip.

## Final report (fill this in)

```
Photo Studio deployment report
- App address (APP_URL):
- Supabase project name / region / plan:
- Railway project / service / region / plan:
- Branch deployed:
- Health check: OK / failed (first error lines if failed)
- Sign-ups disabled: yes/no | TOTP enabled: yes/no | Site URL + redirects set: yes/no
- Custom SMTP needed: yes/no (set up: yes/no)
- First sign-in with authenticator: done / not done
- API keys (Test key result): OpenAI __ | Google __ | BFL __ | fal __
- Engines enabled:
- Monthly cap in app: $__ | Provider budgets set: __
- Money committed (plans, credits), with my approval:
- Secrets I was asked to save in my password manager: DB password, MASTER_KEY (confirm saved: yes/no)
- Anything that differed from the steps, or failed:
- Next for me: upload my photos, approve the ones that look like me, then ask Claude Code to run the
  real likeness trial.
```
