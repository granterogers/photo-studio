// Bundles the Windows app's main process into dist/desktop (Electron, Postgres and pg stay external).
import { build } from 'esbuild';

await build({
  entryPoints: { main: 'desktop/main.ts' },
  outdir: 'dist/desktop',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  packages: 'external',
  sourcemap: false,
  logLevel: 'info',
});
