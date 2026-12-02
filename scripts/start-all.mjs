// Runs the API server and the generation worker side by side in one container (the default deploy).
// Either process exiting stops the other, so the platform restarts the container as a whole.
import { spawn } from 'node:child_process';

const procs = ['dist/server.js', 'dist/worker.js'].map((f) => spawn(process.execPath, [f], { stdio: 'inherit' }));
let stopping = false;
const stop = (code = 0) => {
  if (stopping) return;
  stopping = true;
  for (const p of procs) p.kill('SIGTERM');
  setTimeout(() => process.exit(code), 30_000).unref();
};
process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));
let exited = 0;
for (const p of procs)
  p.on('exit', (code) => {
    exited++;
    if (!stopping) stop(code ?? 1);
    if (exited === procs.length) process.exit(code ?? 0);
  });
