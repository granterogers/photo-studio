import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';

export interface PublicConfig {
  version: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  requireMfa: boolean;
}

let client: SupabaseClient | null = null;
let cfg: PublicConfig | null = null;

export async function initAuth(): Promise<{ client: SupabaseClient; config: PublicConfig }> {
  if (client && cfg) return { client, config: cfg };
  const res = await fetch('/api/public-config');
  if (!res.ok) throw new Error('The server is not reachable.');
  cfg = (await res.json()) as PublicConfig;
  client = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
  });
  return { client, config: cfg };
}

export function supabase(): SupabaseClient {
  if (!client) throw new Error('Auth not initialised');
  return client;
}

export async function accessToken(): Promise<string | null> {
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session?.access_token ?? null;
}

export type AuthStage = 'loading' | 'signed-out' | 'mfa-enroll' | 'mfa-verify' | 'ready' | 'error';

export async function resolveStage(session: Session | null, requireMfa: boolean): Promise<AuthStage> {
  if (!session) return 'signed-out';
  if (!requireMfa) return 'ready';
  const { data, error } = await supabase().auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) return 'error';
  if (data.currentLevel === 'aal2') return 'ready';
  return data.nextLevel === 'aal2' ? 'mfa-verify' : 'mfa-enroll';
}
