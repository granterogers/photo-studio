// Runs Photo Studio's background parts on this computer: an embedded Postgres, the API server and the
// generation worker. No Electron imports, so it can also be exercised with plain Node.
import { fork, spawn as spawnProcess, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, rmdirSync, type WriteStream } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

export interface BackendOptions {
  /** Folder for the database, images, uploads and logs. */
  dataDir: string;
  /** Folder that contains dist/server.js, dist/worker.js, dist/migrations and dist/web. */
  appDir: string;
  /** Executable used to run the server and worker (Electron itself, or Node). */
  execPath?: string;
  masterKey: string;
  dbPassword: string;
  /** Preferred app port (stable, so bookmarks keep working). */
  port: number;
  /** The folder the Windows app runs from; set only when it can update itself. */
  /** The single-file Photo Studio.exe, which updates replace (none in development). */
  launcher?: string | null;
  /** Where a copy of every uploaded and created image goes (next to Photo Studio.exe). */
  savedPhotos?: string | null;
  /** Where to look for updates ('off' to never look). */
  updateFeed?: string;
  /** Reports each start-up step (shown on the splash window and written to startup.log). */
  onStep?: (step: 'database' | 'server' | 'worker', detail?: string) => void;
}

export interface Backend {
  port: number;
  url: string;
  activeJobs(): Promise<number>;
  /** Runs one of the bundled tools (e.g. restore.js) against this database and library. */
  runTool(file: string, args: string[]): Promise<{ ok: boolean; output: string }>;
  /** Messages from the server (an update is ready, or the user asked to install it). */
  onServerMessage(cb: (m: unknown) => void): void;
  stop(): Promise<void>;
}

/** Paths to this platform's Postgres executables (the same packages embedded-postgres uses). */
async function postgresBinaries(): Promise<{ pg_ctl: string }> {
  const pkg =
    process.platform === 'win32' ? '@embedded-postgres/windows-x64' : process.platform === 'darwin' ? `@embedded-postgres/darwin-${process.arch}` : `@embedded-postgres/linux-${process.arch}`;
  return import(pkg);
}

export const dirsFor = (dataDir: string) => ({
  database: join(dataDir, 'database'),
  library: join(dataDir, 'library'),
  uploads: join(dataDir, 'uploads'),
  logs: join(dataDir, 'logs'),
  /** The free on-this-PC image AI: created only when you set it up (Settings → Free on this PC). */
  localAi: join(dataDir, 'local-ai'),
  /** Downloaded updates, until they're installed. */
  updates: join(dataDir, 'updates'),
});

/** Is `port` free on 127.0.0.1? */
function portFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

async function freePort(preferred?: number): Promise<number> {
  if (preferred && (await portFree(preferred))) return preferred;
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });
}

async function waitFor(url: string, child: ChildProcess, timeoutMs: number) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (child.exitCode !== null) throw new Error(`Photo Studio's server stopped while starting (exit code ${child.exitCode}). See the log folder.`);
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Photo Studio's server didn't start in time. See the log folder.");
}

export async function startBackend(o: BackendOptions): Promise<Backend> {
  const d = dirsFor(o.dataDir);
  // Not the database folder: initdb must create that itself. On Windows, initdb drops administrator rights
  // and then can't take over a folder the (elevated) app created ("could not change permissions").
  for (const dir of [o.dataDir, d.library, d.uploads, d.logs]) mkdirSync(dir, { recursive: true });
  const log = (name: string): WriteStream => createWriteStream(join(d.logs, `${name}.log`), { flags: 'a' });
  const dbLog = log('database');
  const stamp = () => new Date().toISOString();

  // 1. Database (Postgres, only reachable from this computer). initdb comes from embedded-postgres;
  // starting and stopping use Postgres's own pg_ctl, which drops administrator rights on Windows (Postgres
  // refuses to run as an administrator) and shuts down cleanly instead of being killed.
  const dbPort = await freePort();
  const { pg_ctl } = await postgresBinaries();
  // Done when pg_ctl exits, not when its output closes: the database it starts inherits that output and
  // keeps it open, so waiting for it to close cost every start a full timeout (90 seconds).
  const ctl = (args: string[], timeoutMs = 90_000) =>
    new Promise<{ ok: boolean; out: string }>((resolve) => {
      const child = spawnProcess(pg_ctl, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LC_MESSAGES: 'C' } });
      let out = '';
      child.stdout!.on('data', (c) => (out += c));
      child.stderr!.on('data', (c) => (out += c));
      let settled = false;
      const finish = (ok: boolean, why = '') => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        // Let go of the output: the database may hold it open for as long as it runs.
        setTimeout(() => {
          child.stdout?.destroy();
          child.stderr?.destroy();
        }, 200).unref();
        const text = `${out}${why}`.trim();
        dbLog.write(`${stamp()} pg_ctl ${args[0]}: ${ok ? 'ok' : 'failed'} ${text}\n`);
        resolve({ ok, out: text });
      };
      const timer = setTimeout(() => {
        child.kill();
        finish(false, ' (timed out)');
      }, timeoutMs);
      child.on('error', (e) => finish(false, ` ${e.message}`));
      // A moment for its last lines to arrive.
      child.on('exit', (code) => setTimeout(() => finish(code === 0, code === 0 ? '' : ` (exit code ${code})`), 100));
    });
  const stepTo = o.onStep ?? (() => {});
  if (!existsSync(join(d.database, 'PG_VERSION'))) {
    stepTo('database', 'Creating your database (first start only)');
    if (existsSync(d.database)) {
      // Left over from a first start that failed part-way. Only ever remove it when it is empty.
      if (readdirSync(d.database).length) {
        throw new Error(`The database folder (${d.database}) isn't a complete database. Move it somewhere else and start Photo Studio again; nothing else is affected.`);
      }
      rmdirSync(d.database);
    }
    const init = new EmbeddedPostgres({
      databaseDir: d.database,
      user: 'postgres',
      password: o.dbPassword,
      authMethod: 'scram-sha-256',
      persistent: true,
      initdbFlags: ['--encoding=UTF8', '--locale=C'],
      onLog: (m) => dbLog.write(`${stamp()} ${m}\n`),
      onError: (e) => dbLog.write(`${stamp()} ERROR ${e instanceof Error ? e.message : String(e)}\n`),
    });
    await init.initialise();
  }
  // A database left running by an earlier session that ended abruptly: stop it cleanly first.
  if (existsSync(join(d.database, 'postmaster.pid'))) {
    stepTo('database', 'Tidying up after Photo Studio was last closed unexpectedly');
    await ctl(['stop', '-D', d.database, '-m', 'fast', '-w', '-t', '60']);
  }
  stepTo('database', 'Starting it');
  const started = await ctl(['start', '-D', d.database, '-w', '-t', '60', '-l', join(d.logs, 'postgres.log'), '-o', `-p ${dbPort} -c listen_addresses=127.0.0.1`]);
  if (!started.ok) throw new Error(`The database didn't start. ${started.out.split('\n').slice(-2).join(' ')}`);
  const pgServer = { stop: () => ctl(['stop', '-D', d.database, '-m', 'fast', '-w', '-t', '60']) };
  const adminUrl = `postgresql://postgres:${encodeURIComponent(o.dbPassword)}@127.0.0.1:${dbPort}/postgres`;
  const admin = new pg.Client({ connectionString: adminUrl, connectionTimeoutMillis: 30_000 });
  await admin.connect();
  const exists = await admin.query(`select 1 from pg_database where datname = 'photo_studio'`);
  if (!exists.rowCount) await admin.query('create database photo_studio');
  await admin.end();
  const databaseUrl = `postgresql://postgres:${encodeURIComponent(o.dbPassword)}@127.0.0.1:${dbPort}/photo_studio`;

  // 2. Server and worker, as child processes of this app.
  const port = await freePort(o.port);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(port),
    APP_URL: `http://localhost:${port}`,
    DATABASE_URL: databaseUrl,
    DATABASE_SSL: '0',
    MASTER_KEY: o.masterKey,
    LOCAL_BLOB_DIR: d.library,
    UPLOAD_TMP_DIR: d.uploads,
    LOCAL_AI_DIR: d.localAi,
    DATA_DIR: o.dataDir,
    LOCAL_AI_RUNTIME: process.env.PHOTO_STUDIO_LOCAL_AI === 'fake' ? 'fake' : 'auto',
    UPDATE_DIR: d.updates,
    APP_LAUNCHER: o.launcher ?? '',
    SAVED_PHOTOS_DIR: o.savedPhotos ?? '',
    ...(o.updateFeed ? { UPDATE_FEED: o.updateFeed } : {}),
    MIGRATIONS_DIR: join(o.appDir, 'dist', 'migrations'),
    ENABLE_STUB_ENGINES: process.env.PHOTO_STUDIO_STUB_ENGINES === '1' ? '1' : '0',
    LOG_LEVEL: 'info',
  };
  const spawn = (file: string, name: string) => {
    const out = log(name);
    const child = fork(join(o.appDir, 'dist', file), [], { cwd: o.appDir, env, execPath: o.execPath ?? process.execPath, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
    child.stdout?.pipe(out);
    child.stderr?.pipe(out);
    return child;
  };
  stepTo('server');
  const server = spawn('server.js', 'server');
  const url = `http://127.0.0.1:${port}`;
  try {
    await waitFor(`${url}/api/health`, server, 90_000);
  } catch (e) {
    server.kill();
    await pgServer.stop().catch(() => {});
    throw e;
  }
  stepTo('worker');
  // The worker makes images and runs the free AI (learning a face, setup). If it stops unexpectedly, it is
  // started again (after a pause that grows if it keeps stopping), so learning never just sits waiting.
  let stopping = false;
  let restarts = 0;
  let worker: ChildProcess;
  const startWorker = () => {
    const started = Date.now();
    worker = spawn('worker.js', 'worker');
    worker.once('exit', (code) => {
      if (stopping) return;
      if (Date.now() - started > 10 * 60_000) restarts = 0;
      restarts++;
      const wait = Math.min(60_000, 2_000 * 2 ** Math.min(restarts - 1, 5));
      log('worker').end(`${stamp()} the worker stopped (code ${code}); starting it again in ${wait / 1000}s\n`);
      setTimeout(() => !stopping && startWorker(), wait).unref();
    });
  };
  startWorker();

  return {
    port,
    url,
    async activeJobs() {
      const c = new pg.Client({ connectionString: databaseUrl });
      try {
        await c.connect();
        const r = await c.query(`select count(*)::int as n from studio.jobs where status in ('sending', 'generating')`);
        return r.rows[0].n as number;
      } catch {
        return 0;
      } finally {
        await c.end().catch(() => {});
      }
    },
    onServerMessage(cb) {
      server.on('message', cb);
    },
    runTool(file, args) {
      return new Promise((resolve) => {
        const child = fork(join(o.appDir, 'dist', file), args, { cwd: o.appDir, env, execPath: o.execPath ?? process.execPath, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
        const out = log(file.replace(/\.js$/, ''));
        let output = '';
        const collect = (b: Buffer) => {
          output += b.toString();
          out.write(b);
        };
        child.stdout?.on('data', collect);
        child.stderr?.on('data', collect);
        child.once('exit', (code) => {
          out.end();
          resolve({ ok: code === 0, output: output.trim() });
        });
      });
    },
    async stop() {
      stopping = true;
      const exited = (c: ChildProcess) => (c.exitCode !== null ? Promise.resolve() : new Promise<void>((r) => c.once('exit', () => r())));
      // Ask politely (Windows has no SIGTERM); the worker finishes in-flight jobs for up to 25 s, and a
      // virtual model being built saves its progress first (up to 90 s), so it carries on from that step.
      for (const c of [worker, server]) if (c.connected) c.send('shutdown');
      await Promise.race([Promise.all([exited(worker), exited(server)]), new Promise((r) => setTimeout(r, 120_000))]);
      for (const c of [worker, server]) if (c.exitCode === null) c.kill();
      await pgServer.stop().catch(() => {});
      dbLog.end();
    },
  };
}
