import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTPayload } from 'jose';
import { config } from '../config';
import { db } from '../db/pool';

export interface Principal {
  userId: string;
  email: string;
  sessionId: string | null;
  aal: string;
}

export class AuthError extends Error {
  statusCode: number;
  constructor(public code: string, message: string, statusCode = 401) {
    super(message);
    this.statusCode = statusCode;
  }
}

const jwksByUrl = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
let sessionsTable: boolean | null = null;
const sessionCache = new Map<string, number>();

async function hasSessionsTable() {
  if (sessionsTable === null) {
    const r = await db().query(`select to_regclass('auth.sessions') is not null as ok`);
    sessionsTable = !!r.rows[0].ok;
  }
  return sessionsTable;
}

async function verifyJwt(token: string): Promise<JWTPayload> {
  const c = config();
  // Supabase signs with asymmetric keys (ES256/RS256, published as JWKS) on current projects and with
  // the legacy shared secret (HS256) on older ones. Pick by the token's own header; never accept "none".
  const { alg } = decodeProtectedHeader(token);
  if (alg === 'HS256') {
    if (!c.SUPABASE_JWT_SECRET) throw new Error('HS256 token but no SUPABASE_JWT_SECRET configured');
    const { payload } = await jwtVerify(token, new TextEncoder().encode(c.SUPABASE_JWT_SECRET), { algorithms: ['HS256'] });
    return payload;
  }
  if (!c.SUPABASE_URL) throw new Error('Asymmetric token but no SUPABASE_URL configured');
  const url = `${c.SUPABASE_URL}/auth/v1/.well-known/jwks.json`;
  if (!jwksByUrl.has(url)) jwksByUrl.set(url, createRemoteJWKSet(new URL(url)));
  const { payload } = await jwtVerify(token, jwksByUrl.get(url)!, { algorithms: ['ES256', 'RS256', 'EdDSA'] });
  return payload;
}

/**
 * Verifies a Supabase access token and enforces: the single allow-listed email, the authenticated
 * role, MFA (aal2), and that the session has not been signed out.
 */
export async function verifyAccessToken(token: string | undefined): Promise<Principal> {
  if (!token) throw new AuthError('UNAUTHENTICATED', 'Sign in to continue.');
  let p: JWTPayload & Record<string, any>;
  try {
    p = (await verifyJwt(token)) as any;
  } catch {
    throw new AuthError('INVALID_TOKEN', 'Your session has expired. Sign in again.');
  }
  const c = config();
  const email = String(p.email ?? '').toLowerCase();
  if (p.role !== 'authenticated' || !email || email !== c.ALLOWED_EMAIL.toLowerCase()) {
    throw new AuthError('FORBIDDEN', 'This account is not allowed to use Photo Studio.', 403);
  }
  if (c.REQUIRE_MFA && p.aal !== 'aal2') {
    throw new AuthError('MFA_REQUIRED', 'Enter the code from your authenticator app to continue.', 403);
  }
  const sessionId = (p.session_id as string) ?? null;
  if (sessionId && (await hasSessionsTable())) {
    const cached = sessionCache.get(sessionId);
    if (!cached || cached < Date.now()) {
      const r = await db().query('select 1 from auth.sessions where id = $1', [sessionId]);
      if (r.rowCount === 0) throw new AuthError('SESSION_ENDED', 'This session was signed out. Sign in again.');
      sessionCache.set(sessionId, Date.now() + 15_000);
    }
  }
  return { userId: String(p.sub), email, sessionId, aal: String(p.aal ?? 'aal1') };
}

export function forgetSessions() {
  sessionCache.clear();
}
