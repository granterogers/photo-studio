// Signs in for real against local Supabase Auth: magic link (via the admin API, no email needed),
// then TOTP enrolment + verification, giving an aal2 session that the SPA picks up from localStorage.
import { createHmac } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createClient, type Session } from '@supabase/supabase-js';
import { E2E, localEnv } from './env';

function base32(s: string) {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of s.replace(/=+$/, '').toUpperCase()) bits += a.indexOf(ch).toString(2).padStart(5, '0');
  const out: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
export function totp(secret: string, at = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac('sha1', base32(secret)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0');
}

async function magicLinkSession(url: string, anon: string, service: string) {
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: link, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email: E2E.email });
  if (error) throw error;
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const v = await client.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
  if (v.error) throw v.error;
  return { admin, client, userId: link.user.id };
}

const state = (session: Session) => ({
  cookies: [],
  origins: [{ origin: E2E.origin, localStorage: [{ name: 'sb-127-auth-token', value: JSON.stringify(session) }] }],
});

export default async function globalSetup() {
  const l = localEnv();
  const url = l.SUPABASE_URL;
  const anon = l.SUPABASE_ANON_KEY;
  const service = l.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anon || !service) throw new Error('Start local Supabase (npx supabase start) and fill .env first.');

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: users } = await admin.auth.admin.listUsers();
  if (!users.users.some((u) => u.email === E2E.email)) {
    const { error } = await admin.auth.admin.createUser({ email: E2E.email, email_confirm: true });
    if (error) throw error;
  }

  // Fresh TOTP factor each run (local test account only).
  const first = await magicLinkSession(url, anon, service);
  const { data: factors } = await first.admin.auth.admin.mfa.listFactors({ userId: first.userId });
  for (const f of factors?.factors ?? []) await first.admin.auth.admin.mfa.deleteFactor({ id: f.id, userId: first.userId });
  const fresh = await magicLinkSession(url, anon, service);
  const enrolled = await fresh.client.auth.mfa.enroll({ factorType: 'totp', friendlyName: `e2e-${Date.now()}` });
  if (enrolled.error) throw enrolled.error;
  const verified = await fresh.client.auth.mfa.challengeAndVerify({ factorId: enrolled.data.id, code: totp(enrolled.data.totp.secret) });
  if (verified.error) throw verified.error;
  const { data: s } = await fresh.client.auth.getSession();
  if (!s.session) throw new Error('No session after MFA');

  // A second, aal1-only session for the "enter your code" screen.
  const aal1 = await magicLinkSession(url, anon, service);
  const { data: s1 } = await aal1.client.auth.getSession();

  await mkdir(dirname(E2E.stateFile), { recursive: true });
  await writeFile(E2E.stateFile, JSON.stringify(state(s.session)));
  await writeFile(E2E.aal1StateFile, JSON.stringify(state(s1.session!)));
  await writeFile(E2E.tokenFile, JSON.stringify({ accessToken: s.session.access_token, totpSecret: enrolled.data.totp.secret }));
}
