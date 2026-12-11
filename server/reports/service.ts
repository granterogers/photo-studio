// Error reports. Every error Photo Studio hits is written up as a short Markdown file (secrets and the
// Windows user name taken out) and, when a GitHub token is saved in Settings → Error reports, uploaded to
// the error-reports branch of the project's repository, where each new one is picked up and analysed.
// Nothing here ever throws into the code that hit the error.
import { createHash } from 'node:crypto';
import { userInfo } from 'node:os';
import { APP_VERSION } from '../../shared/constants';
import { db, many, maybe, one } from '../db/pool';
import { badRequest } from '../lib/errors';
import { scrub } from '../lib/log';
import { decryptSecret, encryptSecret } from '../settings/crypto';

export const REPORT_BRANCH = 'error-reports';
export const reportRepo = () => process.env.PHOTO_STUDIO_REPORT_REPO || 'granterogers/photo-studio';
const githubApi = () => (process.env.PHOTO_STUDIO_GITHUB_API || 'https://api.github.com').replace(/\/$/, '');

/** The same error again within this long is counted, not reported again. */
const SAME_ERROR_MS = 6 * 3600 * 1000;
/** At most this many reports a day, so a loop of failures can't flood the repository. */
const DAILY_CAP = 25;
const MAX_ATTEMPTS = 8;

export type ReportKind = 'learning' | 'setup' | 'download' | 'tagging' | 'image' | 'server' | 'update' | 'planning';
const KIND_LABEL: Record<ReportKind, string> = {
  learning: 'Building a virtual model',
  setup: 'Setting up the free image AI',
  download: 'Download for learning',
  tagging: 'Tagging photos automatically',
  image: 'Making an image',
  server: 'Photo Studio server',
  update: 'Updating Photo Studio',
  planning: 'Planning the photos',
};

/** Takes out secrets and the user's name (in paths such as C:\Users\name\...). */
export function redact(text: string): string {
  let t = scrub(text);
  t = t.replace(/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\s"']+/gi, '$1<you>').replace(/(\/(?:home|Users)\/)[^/\s"']+/g, '$1<you>');
  const names = new Set([safeUser(), process.env.USERNAME, process.env.USER].filter((n): n is string => !!n && n.length > 2 && !/^(root|user|admin)$/i.test(n)));
  for (const n of names) t = t.split(n).join('<you>');
  return t;
}
function safeUser() {
  try {
    return userInfo().username;
  } catch {
    return '';
  }
}

/** What makes two errors "the same": where, and the message without numbers, ids and paths. */
export function fingerprint(kind: string, message: string): string {
  const first = (message.split('\n').find((l) => l.trim()) ?? '').toLowerCase();
  const norm = first.replace(/[a-z]:[\\/][^\s"']*|\/[^\s"']+/gi, '<path>').replace(/[0-9a-f]{8,}/g, '<id>').replace(/\d+/g, '#');
  return createHash('sha256').update(`${kind}\n${norm}`).digest('hex').slice(0, 16);
}

export interface ReportInput {
  kind: ReportKind;
  /** What failed, in a few words (shown as the report's title). */
  title?: string;
  /** The error message the person saw. */
  message: string;
  /** The last lines of the log, if any. */
  log?: string | null;
  /** Anything else useful: ids, engine, stage... */
  context?: Record<string, unknown>;
}

export function reportBody(r: ReportInput, at = new Date()): string {
  const ctx = Object.entries(r.context ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return redact(
    [
      `# ${r.title ?? KIND_LABEL[r.kind]} failed`,
      '',
      `- **When:** ${at.toISOString()}`,
      `- **Version:** ${APP_VERSION}`,
      `- **Where:** ${KIND_LABEL[r.kind]} (\`${r.kind}\`)`,
      ...ctx.map(([k, v]) => `- **${k}:** ${typeof v === 'string' ? v : JSON.stringify(v)}`),
      '',
      '## What the person saw',
      '',
      '```text',
      r.message.trim().slice(0, 4000),
      '```',
      ...(r.log?.trim() ? ['', '## Last lines of the log', '', '```text', r.log.trim().slice(-12000), '```'] : []),
      '',
    ].join('\n'),
  );
}

/** Records an error for upload. Never throws. */
export async function reportError(r: ReportInput): Promise<void> {
  try {
    const fp = fingerprint(r.kind, redact(r.message));
    const recent = await maybe(db(), `select id from studio.error_reports where fingerprint = $1 and created_at > now() - make_interval(secs => $2)`, [
      fp,
      SAME_ERROR_MS / 1000,
    ]);
    if (recent) return;
    const today = await one(db(), `select count(*)::int as n from studio.error_reports where created_at > now() - interval '1 day'`);
    if (today.n >= DAILY_CAP) return;
    await db().query(`insert into studio.error_reports (kind, title, body, fingerprint) values ($1, $2, $3, $4)`, [
      r.kind,
      redact(r.title ?? `${KIND_LABEL[r.kind]} failed`).slice(0, 200),
      reportBody(r),
      fp,
    ]);
  } catch {
    /* reporting must never cause an error of its own */
  }
}

// ------------------------------------------------------------------------------------------ token

export async function saveToken(token: string) {
  const clean = String(token ?? '').trim();
  if (!/^(github_pat_|ghp_|gho_|ghs_)[A-Za-z0-9_]{20,}$/.test(clean))
    throw badRequest('TOKEN_INVALID', "That doesn't look like a GitHub token. It starts with github_pat_ (or ghp_). Check you copied all of it.");
  const { ciphertext, iv, authTag } = encryptSecret(clean);
  await db().query(
    `insert into studio.api_keys (provider, ciphertext, iv, auth_tag, last4, updated_at) values ('github', $1, $2, $3, $4, now())
     on conflict (provider) do update set ciphertext = excluded.ciphertext, iv = excluded.iv, auth_tag = excluded.auth_tag, last4 = excluded.last4, updated_at = now()`,
    [ciphertext, iv, authTag, clean.slice(-4)],
  );
  return reportStatus();
}

export async function deleteToken() {
  await db().query(`delete from studio.api_keys where provider = 'github'`);
  return reportStatus();
}

async function token(): Promise<string | null> {
  const r = await maybe(db(), `select ciphertext, iv, auth_tag from studio.api_keys where provider = 'github'`);
  return r ? decryptSecret(r.ciphertext, r.iv, r.auth_tag) : null;
}

export async function setPaused(paused: unknown) {
  if (typeof paused !== 'boolean') throw badRequest('PAUSED', 'Say whether error reports are paused.');
  await db().query('update studio.app_settings set error_reports_paused = $1 where id', [paused]);
  return reportStatus();
}

/** For Settings: whether a token is saved (last 4 characters only), paused, and the latest reports. */
export async function reportStatus() {
  const key = await maybe(db(), `select last4, updated_at from studio.api_keys where provider = 'github'`);
  const s = await one(db(), 'select error_reports_paused from studio.app_settings where id');
  const reports = await many(
    db(),
    `select id, kind, title, created_at, uploaded_at, path, upload_error, attempts from studio.error_reports order by created_at desc limit 20`,
  );
  return {
    repo: reportRepo(),
    branch: REPORT_BRANCH,
    token: key ? { last4: key.last4, updatedAt: key.updated_at } : null,
    paused: !!s.error_reports_paused,
    reports: reports.map((r) => ({ ...r, url: r.path ? `https://github.com/${reportRepo()}/blob/${REPORT_BRANCH}/${r.path}` : null })),
  };
}

// ----------------------------------------------------------------------------------------- upload

async function gh(t: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${githubApi()}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${t}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'photo-studio',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const json: any = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

function plainGithubError(status: number, json: any): string {
  if (status === 401) return 'GitHub says the token is not valid (it may have expired). Make a new one and save it again.';
  if (status === 403 || status === 404)
    return `The token can't write to ${reportRepo()}. When making it, choose that repository and give it "Contents: Read and write".`;
  return `GitHub answered ${status}${json?.message ? `: ${String(json.message).slice(0, 200)}` : ''}.`;
}

/** The error-reports branch, made from the default branch the first time. */
async function ensureBranch(t: string) {
  const repo = reportRepo();
  const have = await gh(t, 'GET', `/repos/${repo}/git/ref/heads/${REPORT_BRANCH}`);
  if (have.status === 200) return;
  const info = await gh(t, 'GET', `/repos/${repo}`);
  if (info.status !== 200) throw new Error(plainGithubError(info.status, info.json));
  const base = await gh(t, 'GET', `/repos/${repo}/git/ref/heads/${info.json.default_branch}`);
  if (base.status !== 200) throw new Error(plainGithubError(base.status, base.json));
  const made = await gh(t, 'POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${REPORT_BRANCH}`, sha: base.json.object.sha });
  if (made.status !== 201 && made.status !== 422) throw new Error(plainGithubError(made.status, made.json));
}

export function reportPath(r: { id: string; kind: string; created_at: string | Date }): string {
  const iso = new Date(r.created_at).toISOString();
  return `reports/${iso.slice(0, 10)}/${iso.slice(11, 19).replace(/:/g, '')}-${r.kind}-${r.id.slice(0, 8)}.md`;
}

/** Uploads reports waiting to go (oldest first). Called by the worker; returns how many went. */
export async function uploadPending(limit = 5): Promise<number> {
  const s = await one(db(), 'select error_reports_paused from studio.app_settings where id');
  if (s.error_reports_paused) return 0;
  const t = await token();
  if (!t) return 0;
  const rows = await many(
    db(),
    `select * from studio.error_reports where uploaded_at is null and attempts < $1 order by created_at limit $2`,
    [MAX_ATTEMPTS, limit],
  );
  if (!rows.length) return 0;
  let sent = 0;
  try {
    await ensureBranch(t);
  } catch (e: any) {
    await db().query(`update studio.error_reports set upload_error = $2, attempts = attempts + 1 where id = any($1)`, [rows.map((r) => r.id), String(e?.message ?? e).slice(0, 300)]);
    return 0;
  }
  for (const r of rows) {
    const path = reportPath(r);
    const res = await gh(t, 'PUT', `/repos/${reportRepo()}/contents/${path}`, {
      message: `Error report: ${r.title}`,
      content: Buffer.from(r.body, 'utf8').toString('base64'),
      branch: REPORT_BRANCH,
    }).catch((e) => ({ status: 0, json: { message: String(e?.message ?? e) } }));
    if (res.status === 201 || res.status === 200) {
      await db().query(`update studio.error_reports set uploaded_at = now(), path = $2, upload_error = null where id = $1`, [r.id, path]);
      sent++;
    } else {
      const msg = res.status === 0 ? `Couldn't reach GitHub (${res.json.message}). It tries again later.` : plainGithubError(res.status, res.json);
      await db().query(`update studio.error_reports set upload_error = $2, attempts = attempts + 1 where id = $1`, [r.id, msg.slice(0, 300)]);
    }
  }
  return sent;
}

/** Settings → Test: can this token write to the repository? Writes nothing. */
export async function testToken() {
  const t = await token();
  if (!t) throw badRequest('TOKEN_MISSING', 'Save a GitHub token first.');
  const res = await gh(t, 'GET', `/repos/${reportRepo()}`).catch(() => ({ status: 0, json: {} }));
  if (res.status === 0) throw badRequest('GITHUB_UNREACHABLE', "Couldn't reach GitHub. Check the internet connection.");
  if (res.status !== 200) throw badRequest('TOKEN_TEST_FAILED', plainGithubError(res.status, res.json));
  if (res.json?.permissions && !res.json.permissions.push) throw badRequest('TOKEN_TEST_FAILED', plainGithubError(403, {}));
  return { ok: true, message: `The token can write to ${reportRepo()}. Error reports go to its ${REPORT_BRANCH} branch.` };
}
