// The single account: password, authenticator app, sessions and lockout.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import { config } from '../config';
import { db, maybe, many } from '../db/pool';
import { decryptSecret, encryptSecret } from '../settings/crypto';
import { checkPassword, dummyHash, hashPassword, MIN_PASSWORD_LENGTH } from './password';
import { newTotpSecret, otpauthUri, verifyCode } from './totp';

export const SESSION_COOKIE = 'ps_session';
const SESSION_DAYS = 30;
const IDLE_DAYS = 7;
const AAL1_MINUTES = 15;
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

export class AuthError extends Error {
  constructor(public code: string, message: string, public statusCode = 401) {
    super(message);
  }
}

export interface Principal {
  userId: string;
  email: string;
  sessionId: string;
  aal: 'aal1' | 'aal2';
}

interface AccountRow {
  email: string;
  password_hash: string;
  totp_ciphertext: Buffer | null;
  totp_iv: Buffer | null;
  totp_auth_tag: Buffer | null;
  totp_verified_at: Date | null;
  totp_last_step: string | null;
  failed_attempts: number;
  locked_until: Date | null;
}

const OWNER_ID = 'owner';
const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
const account = () => maybe<AccountRow>(db(), 'select * from studio.auth_account where id = 1');
/** ALLOWED_EMAIL when set (server installs); otherwise the account's own email (desktop app). */
const allowedFor = (acct: AccountRow | null) => (config().ALLOWED_EMAIL || acct?.email || '').toLowerCase();

// ------------------------------------------------------------------ account set-up (command line only)

/** Creates the account, or resets its password. Resetting also removes the authenticator and every session. */
export async function setPassword(password: string, email?: string): Promise<'created' | 'reset'> {
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
  const acct = await account();
  const address = (config().ALLOWED_EMAIL || email || acct?.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Error('Set ALLOWED_EMAIL (or give an email address) first.');
  const hash = await hashPassword(password);
  const existed = !!acct;
  await db().query(
    `insert into studio.auth_account (id, email, password_hash) values (1, $1, $2)
     on conflict (id) do update set email = excluded.email, password_hash = excluded.password_hash,
       totp_ciphertext = null, totp_iv = null, totp_auth_tag = null, totp_verified_at = null, totp_last_step = null,
       failed_attempts = 0, locked_until = null, updated_at = now()`,
    [address, hash],
  );
  await db().query(`insert into studio.owner (id, email) values (true, $1) on conflict (id) do update set email = excluded.email`, [address]);
  await db().query('delete from studio.auth_sessions');
  return existed ? 'reset' : 'created';
}

// ------------------------------------------------------------- desktop app: set-up from the window

function checkSetupToken(given: string) {
  const want = config().SETUP_TOKEN;
  const a = Buffer.from(String(given));
  const b = Buffer.from(want);
  if (!want || a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new AuthError('SETUP_NOT_ALLOWED', 'Account set-up is only possible from the Photo Studio app on this computer.', 403);
  }
}

/** First run of the desktop app: create the account, then continue to authenticator set-up. */
export async function setupAccount(setupToken: string, email: string, password: string, meta: { userAgent?: string; ip?: string }) {
  checkSetupToken(setupToken);
  if (await account()) throw new AuthError('ACCOUNT_EXISTS', 'An account already exists. Sign in instead.', 409);
  if (password.length < MIN_PASSWORD_LENGTH) throw new AuthError('WEAK_PASSWORD', `Use at least ${MIN_PASSWORD_LENGTH} characters.`, 400);
  try {
    await setPassword(password, email);
  } catch (e) {
    throw new AuthError('BAD_EMAIL', (e as Error).message.startsWith('Set ALLOWED') ? 'Enter a valid email address.' : (e as Error).message, 400);
  }
  return newSession(config().REQUIRE_MFA ? 'aal1' : 'aal2', meta);
}

/**
 * Desktop app tray → "Reset sign-in…": removes the password and authenticator (never photos or
 * settings) and signs out everywhere, so the window shows account set-up again.
 */
export async function resetSignIn(setupToken: string) {
  checkSetupToken(setupToken);
  await db().query('delete from studio.auth_account');
  await db().query('delete from studio.auth_sessions');
}

// ------------------------------------------------------------------------------------------- sessions

async function newSession(aal: 'aal1' | 'aal2', meta: { userAgent?: string; ip?: string }) {
  const token = randomBytes(32).toString('base64url');
  const minutes = aal === 'aal1' ? AAL1_MINUTES : SESSION_DAYS * 24 * 60;
  const r = await db().query(
    `insert into studio.auth_sessions (token_hash, aal, user_agent, ip, expires_at)
     values ($1, $2, $3, $4, now() + make_interval(mins => $5)) returning id`,
    [hashToken(token), aal, meta.userAgent?.slice(0, 400) ?? null, meta.ip ?? null, minutes],
  );
  return { token, sessionId: r.rows[0].id as string };
}

/** Looks up a session token. Doesn't enforce the assurance level; callers do. */
export async function sessionFor(token: string | undefined) {
  if (!token) throw new AuthError('UNAUTHENTICATED', 'Sign in to continue.');
  const s = await maybe<{ id: string; aal: 'aal1' | 'aal2'; last_seen_at: Date }>(
    db(),
    `select id, aal, last_seen_at from studio.auth_sessions
     where token_hash = $1 and expires_at > now() and last_seen_at > now() - make_interval(days => $2)`,
    [hashToken(token), IDLE_DAYS],
  );
  if (!s) throw new AuthError('SESSION_ENDED', 'Your session has ended. Sign in again.');
  const acct = await account();
  if (!acct || acct.email.toLowerCase() !== allowedFor(acct)) throw new AuthError('FORBIDDEN', 'This account is not allowed to use Photo Studio.', 403);
  if (Date.now() - new Date(s.last_seen_at).getTime() > 60_000) {
    await db().query('update studio.auth_sessions set last_seen_at = now() where id = $1', [s.id]);
  }
  return { principal: { userId: OWNER_ID, email: acct.email, sessionId: s.id, aal: s.aal } as Principal, account: acct };
}

/** Every API route: a session that has passed the authenticator step (when required). */
export async function authenticate(token: string | undefined): Promise<Principal> {
  const { principal } = await sessionFor(token);
  if (config().REQUIRE_MFA && principal.aal !== 'aal2') {
    throw new AuthError('MFA_REQUIRED', 'Enter the code from your authenticator app to continue.', 403);
  }
  return principal;
}

export async function endSession(token: string | undefined) {
  if (token) await db().query('delete from studio.auth_sessions where token_hash = $1', [hashToken(token)]);
}

export async function endAllSessions() {
  await db().query('delete from studio.auth_sessions');
}

export async function listSessions() {
  await db().query('delete from studio.auth_sessions where expires_at < now()');
  return many(
    db(),
    `select id, created_at, last_seen_at as updated_at, user_agent, ip, aal from studio.auth_sessions order by last_seen_at desc`,
  );
}

// ------------------------------------------------------------------------------------ lockout

async function assertNotLocked(acct: AccountRow) {
  if (acct.locked_until && new Date(acct.locked_until).getTime() > Date.now()) {
    const mins = Math.ceil((new Date(acct.locked_until).getTime() - Date.now()) / 60_000);
    throw new AuthError('LOCKED', `Too many attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`, 429);
  }
}

async function recordFailure() {
  await db().query(
    `update studio.auth_account set failed_attempts = failed_attempts + 1,
       locked_until = case when failed_attempts + 1 >= $1 then now() + make_interval(mins => $2) else locked_until end,
       updated_at = now() where id = 1`,
    [MAX_FAILURES, LOCK_MINUTES],
  );
  await db().query(`update studio.auth_account set failed_attempts = 0 where id = 1 and failed_attempts >= $1`, [MAX_FAILURES]);
}

// --------------------------------------------------------------------------------- sign-in steps

export async function stage(token: string | undefined): Promise<{ stage: 'signed-out' | 'mfa-enroll' | 'mfa-verify' | 'ready'; requireMfa: boolean; setupNeeded: boolean; setupInApp: boolean }> {
  const requireMfa = config().REQUIRE_MFA;
  const setupNeeded = !(await account());
  const setupInApp = !!config().SETUP_TOKEN;
  try {
    const { principal, account: acct } = await sessionFor(token);
    if (principal.aal === 'aal2' || !requireMfa) return { stage: 'ready', requireMfa, setupNeeded, setupInApp };
    return { stage: acct.totp_verified_at ? 'mfa-verify' : 'mfa-enroll', requireMfa, setupNeeded, setupInApp };
  } catch {
    return { stage: 'signed-out', requireMfa, setupNeeded, setupInApp };
  }
}

export async function signIn(email: string, password: string, meta: { userAgent?: string; ip?: string }) {
  const acct = await account();
  const generic = new AuthError('BAD_CREDENTIALS', "That email and password don't match.", 401);
  if (!acct) {
    await checkPassword(password, await dummyHash());
    throw generic;
  }
  await assertNotLocked(acct);
  const ok = (await checkPassword(password, acct.password_hash)) && email.trim().toLowerCase() === acct.email.toLowerCase() && acct.email.toLowerCase() === allowedFor(acct);
  if (!ok) {
    await recordFailure();
    throw generic;
  }
  // Without MFA required (development only) the password alone gives a full session.
  const aal = config().REQUIRE_MFA ? 'aal1' : 'aal2';
  const s = await newSession(aal, meta);
  return { ...s, next: aal === 'aal2' ? 'ready' : acct.totp_verified_at ? 'mfa-verify' : 'mfa-enroll' };
}

/** Starts (or restarts) authenticator set-up. Only before an authenticator has been verified. */
export async function beginEnrollment(token: string | undefined) {
  const { account: acct } = await sessionFor(token);
  if (acct.totp_verified_at) throw new AuthError('ALREADY_ENROLLED', 'An authenticator is already set up. Enter its code.', 409);
  const secret = newTotpSecret();
  const enc = encryptSecret(secret);
  await db().query('update studio.auth_account set totp_ciphertext = $1, totp_iv = $2, totp_auth_tag = $3, totp_last_step = null, updated_at = now() where id = 1', [
    enc.ciphertext,
    enc.iv,
    enc.authTag,
  ]);
  const uri = otpauthUri(secret, acct.email);
  const qr = await QRCode.toDataURL(uri, { margin: 1, width: 400, errorCorrectionLevel: 'M' });
  return { qr, secret };
}

/** Checks a code; on success the session is upgraded to aal2 (a fresh token replaces the old one). */
export async function verifyTotp(token: string | undefined, code: string, meta: { userAgent?: string; ip?: string }) {
  const { principal, account: acct } = await sessionFor(token);
  await assertNotLocked(acct);
  if (!acct.totp_ciphertext || !acct.totp_iv || !acct.totp_auth_tag) throw new AuthError('NOT_ENROLLED', 'Set up your authenticator app first.', 409);
  const secret = decryptSecret(acct.totp_ciphertext, acct.totp_iv, acct.totp_auth_tag);
  const step = verifyCode(secret, code, acct.totp_last_step === null ? null : Number(acct.totp_last_step));
  if (step === null) {
    await recordFailure();
    throw new AuthError('INVALID_CODE', "That code didn't match. Check your authenticator app and try the newest code.", 401);
  }
  await db().query(
    `update studio.auth_account set totp_last_step = $1, totp_verified_at = coalesce(totp_verified_at, now()),
       failed_attempts = 0, locked_until = null, updated_at = now() where id = 1`,
    [step],
  );
  await db().query('delete from studio.auth_sessions where id = $1', [principal.sessionId]);
  return newSession('aal2', meta);
}

export async function mfaFactors() {
  const acct = await account();
  return acct?.totp_verified_at ? [{ factor_type: 'totp', status: 'verified', created_at: acct.totp_verified_at }] : [];
}
