// Shared by the header's update button and Settings → Updates.

/** Waits for Photo Studio to come back as a different version, then reloads the page. */
export async function reloadWhenUpdated(from: string, onSlow: () => void) {
  const end = Date.now() + 4 * 60_000;
  await new Promise((r) => setTimeout(r, 4000));
  while (Date.now() < end) {
    try {
      const h = await fetch('/api/health', { cache: 'no-store' }).then((r) => r.json());
      if (h.version && h.version !== from) return window.location.reload();
    } catch {
      /* restarting */
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  onSlow();
}
