// Starts an isolated server + worker for Playwright: a fresh `photo_studio_e2e` database in the local
// Supabase Postgres, files on local disk under .data/e2e, stub engines only. Real Supabase Auth is
// used for sign-in (magic link + TOTP), so the browser runs the same auth path as production.
import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import pg from 'pg';
import { E2E } from '../tests/e2e/env';

const admin = new pg.Client({ connectionString: E2E.adminDatabaseUrl });
await admin.connect();
await admin.query(`select pg_terminate_backend(pid) from pg_stat_activity where datname = 'photo_studio_e2e' and pid <> pg_backend_pid()`);
await admin.query('drop database if exists photo_studio_e2e');
await admin.query('create database photo_studio_e2e');
await admin.end();
await rm(E2E.dataDir, { recursive: true, force: true });

const env = { ...process.env, ...E2E.serverEnv() };
const procs = ['dist/server.js', 'dist/worker.js'].map((f) => spawn(process.execPath, [f], { env, stdio: 'inherit' }));
const stop = () => procs.forEach((p) => p.kill('SIGTERM'));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
procs.forEach((p) => p.on('exit', (code) => code && code !== 0 && process.exit(code)));
