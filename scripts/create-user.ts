// npm run create-user — creates the one allowed account (ALLOWED_EMAIL) in Supabase Auth.
// Sign-ups are disabled, so this is the only way an account comes to exist. No password is set:
// you sign in with a magic link, then set up your authenticator app on first sign-in.
import { createClient } from '@supabase/supabase-js';
import { loadConfig } from '../server/config';

const cfg = loadConfig();
if (!cfg.SUPABASE_URL || !cfg.SUPABASE_SERVICE_ROLE_KEY) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.');
  process.exit(1);
}
const admin = createClient(cfg.SUPABASE_URL, cfg.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const email = cfg.ALLOWED_EMAIL.toLowerCase();

const { data: list, error: listError } = await admin.auth.admin.listUsers({ perPage: 1000 });
if (listError) {
  console.error(`Could not list users: ${listError.message}`);
  process.exit(1);
}
const others = list.users.filter((u) => u.email?.toLowerCase() !== email);
if (others.length) console.warn(`Warning: ${others.length} other account(s) exist in this project. They cannot use Photo Studio, but you may want to delete them.`);
if (list.users.some((u) => u.email?.toLowerCase() === email)) {
  console.log('The account already exists. Sign in with a magic link.');
} else {
  const { error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error) {
    console.error(`Could not create the account: ${error.message}`);
    process.exit(1);
  }
  console.log('Account created. Open the app and sign in with a magic link.');
}
