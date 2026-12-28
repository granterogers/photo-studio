// Used by the Windows workflow to check, on real Windows, that the free AI works inside Photo Studio's
// folder and that what older versions left elsewhere comes back into it (see the "free AI" step in
// .github/workflows/windows-app.yml).
//   node place.mjs old <root>      what v1.4.72 to v1.4.177 did at start: keep the folder somewhere short
//                                  (%LOCALAPPDATA%\PSAI-xxxxxx), with a junction left in its place
//   node place.mjs find <data>     what Settings lists as outside Photo Studio's folder (JSON)
//   node place.mjs bring <data>    Bring everything into this folder (JSON result)
//   node place.mjs models <root>   the MODELS_PATH AI Toolkit is given
import { createHash } from 'node:crypto';
import { renameSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { bringTogether, findOutside, type HomeEnv } from '../../server/storage/oneFolder';
import { toolkitEnv } from '../../server/localai/toolkit';

const [cmd, arg] = process.argv.slice(2);
const env = (dataDir: string): HomeEnv => ({
  dataDir,
  localAppData: process.env.LOCALAPPDATA,
  appData: process.env.APPDATA,
  userProfile: process.env.USERPROFILE,
  temp: process.env.TEMP,
});
if (cmd === 'old') {
  const full = resolve(arg);
  const target = join(process.env.LOCALAPPDATA!, `PSAI-${createHash('sha1').update(full.toLowerCase()).digest('hex').slice(0, 6)}`);
  renameSync(full, target);
  symlinkSync(target, full, 'junction');
  console.log(target);
} else if (cmd === 'find') console.log(JSON.stringify(findOutside(env(arg)), null, 1));
else if (cmd === 'bring') console.log(JSON.stringify(bringTogether(env(arg), { log: (m) => console.error(m) }), null, 1));
else if (cmd === 'models') console.log(toolkitEnv(arg).MODELS_PATH);
else {
  throw new Error(`unknown command ${cmd}`);
}
