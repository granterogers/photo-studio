// Bundles the API server and the worker into dist/ (dependencies stay in node_modules).
import { build } from 'esbuild';

await build({
  entryPoints: { server: 'server/index.ts', worker: 'worker/index.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  packages: 'external',
  sourcemap: true,
  outExtension: { '.js': '.js' },
  loader: { '.sql': 'text' },
  logLevel: 'info',
});

// Migrations are read at runtime from dist/migrations.
import { cp } from 'node:fs/promises';
await cp('server/db/migrations', 'dist/migrations', { recursive: true });
