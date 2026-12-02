// Built-in sign-in. The session lives in an HttpOnly cookie the browser sends automatically;
// this module only asks the server which step comes next.
export type AuthStage = 'loading' | 'signed-out' | 'mfa-enroll' | 'mfa-verify' | 'ready' | 'error';

export interface AuthState {
  stage: Exclude<AuthStage, 'loading' | 'error'>;
  requireMfa: boolean;
  setupNeeded: boolean;
}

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
