# Security

Photo Studio holds photos of a real person's face and API keys that can spend money, so it's built to
keep both on the owner's PC.

## How it protects your photos and keys

- **Only this computer can reach it.** The server listens on `127.0.0.1` only. There's no sign-in: anyone
  who can use the Windows account can open it, like any desktop program.
- **Websites in the same browser can't use it.** Requests must be addressed to `localhost`, `127.0.0.1` or
  `[::1]` (which defeats DNS rebinding), and anything that changes data must come from Photo Studio's own
  page (`Origin` check). Tested in `tests/security.test.ts`.
- **Files are only served through signed, expiring links.** ZIP downloads use two-minute tickets.
- **API keys** are encrypted at rest with AES-256-GCM. The master key is generated on first run and itself
  encrypted with Windows' data protection for the user's account. Keys are decrypted only on the server
  at the moment of a request, and never sent to the browser, logged, exported or included in prompts.
- **The database** (embedded Postgres) listens only on `127.0.0.1`, on a random port, with a random
  password. Row-level security is enabled and forced on every table as defence in depth.
- **What leaves the PC**: only the photos and prompt for a shot, to the one engine chosen, when a paid
  button is pressed. No analytics or telemetry. The update check asks GitHub's public releases API for the
  newest version (hourly, and on **Check for updates**) and downloads the release ZIP from GitHub; it sends
  nothing of yours. The download is checked to contain Photo Studio.exe and is installed only when the user
  presses **Update and restart** or quits.
- **Generated images can never become likeness references** (refused at upload, in the API and by a
  database trigger).

## Reporting a problem

Please report security problems privately, using GitHub's **Security → Report a vulnerability** on this
repository, rather than in a public issue. Include what you found, how to reproduce it and what it would
let someone do. Never include real photos or keys in a report.

## Supported versions

Only the latest release is maintained.
