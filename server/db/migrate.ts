import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, loadConfig } from '../config';
import { closeDb, db } from './pool';
import { seed } from './seed';

const here = dirname(fileURLToPath(import.meta.url));

/** Creates the small auth.jwt() shim the row-level security policies use (defence in depth). */
const SHIM = `
do $$ begin
  if not exists (select 1 from pg_namespace where nspname = 'auth') then
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $f$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $f$;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;`;

export async function migrate(dir = process.env.MIGRATIONS_DIR ?? join(here, 'migrations')) {
  const pool = db();
  const client = await pool.connect();
  try {
    await client.query('select pg_advisory_lock(hashtext($1))', ['photo-studio-migrate']);
    await client.query(SHIM);
    await client.query(`create table if not exists public.photo_studio_migrations (
      name text primary key, applied_at timestamptz not null default now())`);
    const applied = new Set(
      (await client.query('select name from public.photo_studio_migrations')).rows.map((r) => r.name),
    );
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      if (applied.has(f)) continue;
      const sql = await readFile(join(dir, f), 'utf8');
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into public.photo_studio_migrations (name) values ($1)', [f]);
        await client.query('commit');
        console.log(`migrated ${f}`);
      } catch (e) {
        await client.query('rollback');
        throw new Error(`Migration ${f} failed: ${(e as Error).message}`);
      }
    }
    // The owner for row-level security: ALLOWED_EMAIL, or (desktop app) the account's own email.
    const owner = config().ALLOWED_EMAIL.toLowerCase() || (await client.query('select email from studio.auth_account where id = 1')).rows[0]?.email;
    if (owner) {
      await client.query(`insert into studio.owner (id, email) values (true, $1) on conflict (id) do update set email = excluded.email`, [owner.toLowerCase()]);
    }
  } finally {
    await client.query('select pg_advisory_unlock(hashtext($1))', ['photo-studio-migrate']).catch(() => {});
    client.release();
  }
  await seed();
}
