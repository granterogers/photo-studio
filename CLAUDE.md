# Photo Studio: notes for coding sessions

Start with [docs/HANDOVER.md](docs/HANDOVER.md). It covers the current state, setup in a fresh
container, the PR and release flow, and open items. Then read [CONTRIBUTING.md](CONTRIBUTING.md) and
[docs/DECISIONS.md](docs/DECISIONS.md).

Always:

- **Paid API calls:** make real ones only with the owner's explicit go-ahead. Use the stub engines
  otherwise.
- **Never commit** photos, generated images, `.env` files or keys. Use placeholder images in tests and
  screenshots.
- **Keys** never reach the browser, the logs or a prompt.
- **Updates to the owner:** short, with 🟢🟡🔴 traffic lights. Say when a change is live.
- **Before a PR:** `service postgresql start`, then `npm run -s typecheck`, `npm test`, and
  `npx playwright test --project=e2e --trace off`.
- **Every PR:** update `CHANGELOG.md` (Unreleased). Add a numbered item to `docs/DECISIONS.md` for any
  design choice.
- **Releases:** every merge to `main` publishes a release.
