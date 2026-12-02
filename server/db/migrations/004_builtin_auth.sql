-- Built-in sign-in: one account (the allow-listed email), a password and an authenticator app (TOTP).
-- Replaces Supabase Auth so the app runs on nothing but Postgres and a disk.

create table studio.auth_account (
  id smallint primary key default 1 check (id = 1),
  email text not null,
  password_hash text not null,
  -- TOTP secret, AES-256-GCM encrypted with MASTER_KEY. Pending until the first code is verified.
  totp_ciphertext bytea,
  totp_iv bytea,
  totp_auth_tag bytea,
  totp_verified_at timestamptz,
  totp_last_step bigint,
  failed_attempts int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table studio.auth_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  aal text not null check (aal in ('aal1', 'aal2')),
  user_agent text,
  ip text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index auth_sessions_expires on studio.auth_sessions (expires_at);

do $$
declare t text;
begin
  foreach t in array array['auth_account', 'auth_sessions'] loop
    execute format('alter table studio.%I enable row level security', t);
    execute format('alter table studio.%I force row level security', t);
    execute format(
      'create policy owner_all on studio.%I for all to public using ((select studio.is_owner())) with check ((select studio.is_owner()))',
      t);
  end loop;
end $$;
