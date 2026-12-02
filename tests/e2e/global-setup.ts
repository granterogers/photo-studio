// Signs in for real through the app's own sign-in: password, then authenticator enrolment and a
// 6-digit code, giving a full session cookie the browser tests reuse. A second session stops after
// the password step, for the "enter your code" screen.
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { codeAt, currentStep } from '../../server/auth/totp';
import { E2E } from './env';

const PASSWORD = 'e2e placeholder passphrase';

async function post(path: string, body: unknown, cookie?: string) {
  const res = await fetch(`${E2E.origin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${path} → ${res.status} ${JSON.stringify(json)}`);
  const set = res.headers.get('set-cookie');
  return { json, cookie: set ? set.split(';')[0] : cookie };
}

const token = (cookie: string) => decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1));
const state = (cookie: string) => ({
  cookies: [{ name: 'ps_session', value: token(cookie), domain: 'localhost', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Strict' as const }],
  origins: [],
});

export default async function globalSetup() {
  // (Re)create the account with a known password; this also clears any earlier authenticator.
  execFileSync(process.execPath, ['dist/create-user.js'], { env: { ...process.env, ...E2E.serverEnv(), PHOTO_STUDIO_PASSWORD: PASSWORD }, stdio: 'pipe' });

  const signIn = await post('/api/auth/sign-in', { email: E2E.email, password: PASSWORD });
  if (signIn.json.stage !== 'mfa-enroll') throw new Error(`Expected enrolment, got ${signIn.json.stage}`);
  const { json: factor } = await post('/api/auth/authenticator', {}, signIn.cookie);
  const full = await post('/api/auth/verify', { code: codeAt(factor.secret, currentStep()) }, signIn.cookie);

  // A second session that has passed only the password step.
  const aal1 = await post('/api/auth/sign-in', { email: E2E.email, password: PASSWORD });

  await mkdir(dirname(E2E.stateFile), { recursive: true });
  await writeFile(E2E.stateFile, JSON.stringify(state(full.cookie!)));
  await writeFile(E2E.aal1StateFile, JSON.stringify(state(aal1.cookie!)));
  await writeFile(E2E.tokenFile, JSON.stringify({ accessToken: token(full.cookie!), totpSecret: factor.secret }));
}
