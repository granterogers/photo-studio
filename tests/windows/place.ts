// Used by the Windows workflow to check, on real Windows, that the free AI's model downloads fit in the
// path limit (see the "model downloads" step in .github/workflows/windows-app.yml).
//   node place.mjs old <root>     what v1.4.65 to v1.4.71 did: a short junction to the folder
//   node place.mjs place <root>   what the app does at start now: keep the folder somewhere short
//   node place.mjs models <root>  the MODELS_PATH AI Toolkit is given (the runtime's folder)
import { placeLocalAi, shortRoot } from '../../server/localai/shortPath';
import { toolkitEnv } from '../../server/localai/toolkit';

const [cmd, root] = process.argv.slice(2);
const log = (m: string) => console.error(m);
if (cmd === 'old') console.log(shortRoot(root, { log }));
else if (cmd === 'place') console.log(placeLocalAi(root, { log }));
else if (cmd === 'models') console.log(toolkitEnv(shortRoot(root, { log })).MODELS_PATH);
else throw new Error(`unknown command ${cmd}`);
