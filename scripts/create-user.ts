// npm run create-user — creates the one account (ALLOWED_EMAIL) and sets its password.
// Run it again to reset a forgotten password: that also removes the authenticator app (you set it up
// again at the next sign-in) and signs out every device. There is no sign-up page; this is the only way in.
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { setPassword } from '../server/auth/account';
import { MIN_PASSWORD_LENGTH } from '../server/auth/password';
import { loadConfig } from '../server/config';
import { migrate } from '../server/db/migrate';
import { closeDb } from '../server/db/pool';

function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: stdin, output: stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let muted = false;
    out._writeToOutput = (s: string) => {
      if (!muted) stdout.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

const cfg = loadConfig();
try {
  await migrate();
  let password = process.env.PHOTO_STUDIO_PASSWORD ?? '';
  if (!password) {
    if (!stdin.isTTY) throw new Error('Run this in a terminal (with docker: docker compose exec -it app node dist/create-user.js).');
    if (!cfg.ALLOWED_EMAIL) throw new Error('Set ALLOWED_EMAIL in .env first.');
    console.log(`Setting the password for ${cfg.ALLOWED_EMAIL} (at least ${MIN_PASSWORD_LENGTH} characters; a passphrase from your password manager is ideal).`);
    password = await askHidden('Password: ');
    const again = await askHidden('Same password again: ');
    if (password !== again) throw new Error("The two passwords didn't match. Nothing was changed.");
  }
  const r = await setPassword(password);
  console.log(
    r === 'created'
      ? 'Account created. Open Photo Studio, sign in, and set up your authenticator app.'
      : 'Password reset. Every device was signed out; you will set up your authenticator app again at the next sign-in.',
  );
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await closeDb();
}
