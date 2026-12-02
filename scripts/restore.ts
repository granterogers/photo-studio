// npm run restore -- path/to/photo-studio-export.zip [--force]
//
// Restores a workspace export into a fresh deployment: database rows, original photos and finished
// images (plus generated images when the export includes them). Working copies, thumbnails and
// previews are regenerated from the originals. API keys are never in an export: add them again in
// Settings → API keys. Jobs that were still queued or running are restored as cancelled so a restore
// can never send a paid request.
import { loadConfig } from '../server/config';
import { closeDb } from '../server/db/pool';
import { restoreWorkspace } from '../server/finished/restore';

const file = process.argv[2];
const force = process.argv.includes('--force');
if (!file || file.startsWith('--')) {
  console.error('Usage: npm run restore -- path/to/export.zip [--force]');
  process.exit(1);
}
loadConfig();
try {
  const r = await restoreWorkspace(file, { force });
  console.log(`Restored ${r.files} files: ${Object.entries(r.counts).map(([t, n]) => `${n} ${t}`).join(', ')}.`);
  console.log('Next: add your API keys again in Settings → API keys (they are never in an export).');
} catch (e) {
  console.error(`Restore failed: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
