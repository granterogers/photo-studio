// Stamps a version into the app before it's built: node scripts/set-version.mjs 1.4.27
// Used by the Windows build, which numbers every version published from main as major.minor.<build number>.
import { readFileSync, writeFileSync } from 'node:fs';

const v = process.argv[2] ?? '';
if (!/^\d+\.\d+\.\d+$/.test(v)) {
  console.error(`Not a version: "${v}" (expected something like 1.4.27)`);
  process.exit(1);
}
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
pkg.version = v;
writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`);
const file = 'shared/constants.ts';
const src = readFileSync(file, 'utf8');
const next = src.replace(/export const APP_VERSION = '[^']*';/, `export const APP_VERSION = '${v}';`);
if (next === src && !src.includes(`APP_VERSION = '${v}'`)) {
  console.error(`APP_VERSION not found in ${file}`);
  process.exit(1);
}
writeFileSync(file, next);
console.log(`Version ${v}`);
