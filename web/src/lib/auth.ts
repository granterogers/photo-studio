// Built-in sign-in. The session lives in an HttpOnly cookie the browser sends automatically;
// this module only asks the server which step comes next.
export type AuthStage = 'loading' | 'signed-out' | 'mfa-enroll' | 'mfa-verify' | 'ready' | 'error';

export interface AuthState {
  stage: Exclude<AuthStage, 'loading' | 'error'>;
  requireMfa: boolean;
  setupNeeded: boolean;
  setupInApp: boolean;
}

// The desktop app opens its window at /#setup=<token>. Keep the token for this window only and remove
// it from the address bar. It only lets this window create the account on first run.
const SETUP_KEY = 'ps-setup-token';
try {
  const m = /^#setup=([\w-]+)$/.exec(window.location.hash);
  if (m) {
    sessionStorage.setItem(SETUP_KEY, m[1]);
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }
} catch {
  /* storage unavailable */
}
const setupToken = () => {
  try {
    return sessionStorage.getItem(SETUP_KEY) ?? '';
  } catch {
    return '';
  }
};
export const canSetUpHere = () => !!setupToken();

async function call<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new Error("Couldn't reach Photo Studio. Check that it's running and try again.");
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(json?.message ?? 'Something went wrong. Try again.'), { code: json?.code });
  return json as T;
}

export const authState = () => call<AuthState>('/api/auth/state');
export const signIn = (email: string, password: string) => call<{ stage: AuthState['stage'] }>('/api/auth/sign-in', { email, password });
export const startAuthenticator = () => call<{ qr: string; secret: string }>('/api/auth/authenticator', {});
export const verifyCode = (code: string) => call<{ stage: 'ready' }>('/api/auth/verify', { code });
export const signOut = () => call<{ ok: true }>('/api/auth/sign-out', {}).catch(() => null);
export const setupAccount = (email: string, password: string) => call<{ stage: 'mfa-enroll' }>('/api/auth/setup', { setupToken: setupToken(), email, password });
