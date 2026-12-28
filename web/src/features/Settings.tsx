import { reloadWhenUpdated } from '../lib/updates';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, Navigate, useParams } from 'react-router-dom';
import { PROVIDERS, type ProviderId } from '../../../shared/constants';
import { parseKeyText } from '../../../shared/keyfile';
import { Button, Confirm, ErrorText, Field, Icon, IconButton, Segmented, Status, Toggle, errMsg, useToast } from '../components/ui';
import { ago, bytes, del, downloadTicket, get, money, patch, post, put } from '../lib/api';
import { useBootstrap, useEngines, useInvalidate, useUpdates, type EngineInfo } from '../lib/queries';
import { LocalAiSettings } from './LocalAi';
import { LessonsSettings } from './People';

const TABS = [
  { id: 'engines', label: 'Engines' },
  { id: 'local', label: 'Virtual model' },
  { id: 'lessons', label: 'Feedback lessons' },
  { id: 'keys', label: 'API keys' },
  { id: 'reports', label: 'Error reports' },
  { id: 'likeness', label: 'Likeness instruction' },
  { id: 'spending', label: 'Spending' },
  { id: 'storage', label: 'Storage & backup' },
  { id: 'trash', label: 'Trash' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'updates', label: 'Updates' },
];

/** Settings, as a pop-up over the page you were on (which stays, blurred, behind it). */
export function SettingsModal({ onClose }: { onClose: () => void }) {
  const { tab } = useParams();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      // A dialog opened from Settings (e.g. a confirmation) closes first.
      if (e.key === 'Escape' && !document.querySelector('.overlay')) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [onClose]);
  if (!TABS.some((t) => t.id === tab)) return <Navigate to="/settings/engines" replace />;
  return createPortal(
    <div className="settings-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title" ref={ref} tabIndex={-1}>
        <div className="settings-modal-head">
          <h1 id="settings-title" className="page-title">Settings</h1>
          <IconButton icon="close" label="Close settings" onClick={onClose} />
        </div>
        <div className="settings-modal-body">
          <SettingsContent tab={tab!} />
        </div>
      </div>
    </div>,
    document.body,
  );
}


/**
 * GitHub's new fine-grained token page, filled in: a name, no expiry, and only "Contents: read and write"
 * for the repository's owner. GitHub has no parameter for the repository itself, so that one is picked by hand.
 */
function tokenLink(repo?: string): string {
  const owner = (repo ?? '').split('/')[0];
  const q = new URLSearchParams({
    name: 'Photo Studio error reports',
    description: 'Uploads Photo Studio error reports to the error-reports branch.',
    ...(owner ? { target_name: owner } : {}), // without it, GitHub uses your own account
    expires_in: 'none',
    contents: 'write',
  });
  return `https://github.com/settings/personal-access-tokens/new?${q}`;
}

function SettingsContent({ tab }: { tab: string }) {
  return (
    <>
      <div className="settings">
        <nav className="settings-nav" aria-label="Settings sections">
          {TABS.map((t) => <NavLink key={t.id} to={`/settings/${t.id}`}>{t.label}</NavLink>)}
        </nav>
        <div className="settings-body">
          {tab === 'engines' && <Engines />}
          {tab === 'local' && <LocalAiSettings />}
          {tab === 'lessons' && <LessonsSettings />}
          {tab === 'keys' && <Keys />}
          {tab === 'reports' && <ErrorReports />}
          {tab === 'likeness' && <Likeness />}
          {tab === 'spending' && <Spending />}
          {tab === 'storage' && <Storage />}
          {tab === 'trash' && <Trash />}
          {tab === 'appearance' && <Appearance />}
          {tab === 'updates' && <Updates />}
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------------------ engines
function Engines() {
  const engines = useEngines();
  const boot = useBootstrap();
  const inv = useInvalidate();
  const [error, setError] = useState<string | null>(null);
  const score = useQuery({ queryKey: ['scorecard'], queryFn: () => get<{ engines: any[] }>('/api/scorecard') });
  return (
    <>
      <section className="card">
        <div className="card-head">
          <h3>Default engine</h3>
        </div>
        <p className="small muted">New shots start with this engine. You can change it on any shot.</p>
        <select className="select" aria-label="Default engine" style={{ maxWidth: 360 }} value={boot.data?.settings.default_engine ?? ''} onChange={async (e) => {
          try { await patch('/api/settings', { default_engine: e.target.value }); await inv(['bootstrap']); setError(null); } catch (x) { setError(errMsg(x)); }
        }}>
          {engines.data?.filter((e) => e.config.enabled).map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
        </select>
        {error && <ErrorText>{error}</ErrorText>}
      </section>
      <section className="card" aria-labelledby="engines-title">
        <div className="card-head">
          <h3 id="engines-title">Engines</h3>
          <span className="xs muted">Turn one on or off here. Open it to change its model or settings.</span>
        </div>
        <div className="engine-list">
          {engines.data?.map((e) => <EngineCard key={e.id} e={e} />)}
        </div>
      </section>
      <section className="card">
        <div className="card-head"><h3>Engine scorecard</h3><span className="xs muted">Information only. It never chooses anything.</span></div>
        {score.data?.engines.length ? (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead><tr><th>Engine</th><th>Model</th><th>Made</th><th>Average cost</th></tr></thead>
              <tbody>
                {score.data.engines.map((r) => (
                  <tr key={r.engine_id + r.model_id}>
                    <td>{r.engine_label}</td><td className="xs">{r.model_id}</td><td>{r.total}</td><td>{money(r.avg_cost, 3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="small muted">Once you've made a few images, how many each engine made and what they cost appear here.</p>}
      </section>
    </>
  );
}

function EngineCard({ e }: { e: EngineInfo }) {
  const inv = useInvalidate();
  const toast = useToast();
  const [c, setC] = useState(e.config);
  const [pricing, setPricing] = useState(JSON.stringify(e.config.pricing ?? {}, null, 0));
  const [extra, setExtra] = useState(JSON.stringify(e.config.extra ?? {}, null, 0));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => setC(e.config), [e.config]);
  const dirty = JSON.stringify(c) !== JSON.stringify(e.config) || pricing !== JSON.stringify(e.config.pricing ?? {}, null, 0) || extra !== JSON.stringify(e.config.extra ?? {}, null, 0);
  const save = async (next = c) => {
    setBusy(true);
    setError(null);
    try {
      let p: unknown, x: unknown;
      try { p = JSON.parse(pricing || '{}'); x = JSON.parse(extra || '{}'); } catch { throw new Error('Pricing and extra settings must be valid JSON.'); }
      await patch(`/api/engines/${e.id}`, { ...next, pricing: p, extra: x });
      await inv(['engines']);
      toast({ message: `${e.label} saved.` });
    } catch (x) {
      setError(errMsg(x));
    }
    setBusy(false);
  };
  const id = `eng-${e.id}`;
  const access =
    e.provider === 'local' ? <span className="small"><Link to="/settings/local">Free on this PC</Link></span>
    : e.provider === 'website' ? <span className="xs muted">Free, on the website</span>
    : e.provider === 'stub' ? null
    : e.keyConfigured ? <Status kind="approved">Key added</Status>
    : <span className="small"><Link to="/settings/keys">Add an API key</Link></span>;
  return (
    <section className={`engine-row ${open ? 'open' : ''} ${c.enabled ? '' : 'off'}`} aria-labelledby={id}>
      <div className="engine-head">
        <button className="engine-toggle" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen(!open)}>
          <Icon name="chevron" />
          <span id={id} className="engine-name">{e.label}</span>
          <span className="engine-model xs muted">{c.model_id}</span>
          {dirty && !open && <span className="xs" style={{ color: 'var(--pending)' }}>Not saved</span>}
        </button>
        {access}
        <Toggle checked={c.enabled} label={c.enabled ? 'On' : 'Off'} onChange={(enabled) => { const n = { ...c, enabled }; setC(n); save(n); }} />
      </div>
      {open && (
      <div id={`${id}-body`} className="engine-body">
      <div className="row-2">
        <Field label="Model ID" htmlFor={`${id}-model`} hint="Update this when a provider retires or renames a model.">
          <input id={`${id}-model`} className="input" value={c.model_id} onChange={(x) => setC({ ...c, model_id: x.target.value })} spellCheck={false} />
        </Field>
        <Field label="Draft model ID" htmlFor={`${id}-draft`} hint="Optional cheaper model for drafts.">
          <input id={`${id}-draft`} className="input" value={c.draft_model_id ?? ''} onChange={(x) => setC({ ...c, draft_model_id: x.target.value || null })} spellCheck={false} />
        </Field>
      </div>
      <div className="row-2">
        <Field label="Default quality" htmlFor={`${id}-q`}>
          <select id={`${id}-q`} className="select" value={c.default_quality} onChange={(x) => setC({ ...c, default_quality: x.target.value })}>
            {e.capabilities.qualities.map((q) => <option key={q}>{q}</option>)}
          </select>
        </Field>
        <Field label="Requests at once" htmlFor={`${id}-conc`} hint="How many images this engine works on in parallel.">
          <input id={`${id}-conc`} className="input" type="number" min={1} max={8} value={c.max_concurrency} onChange={(x) => setC({ ...c, max_concurrency: Number(x.target.value) })} />
        </Field>
      </div>
      <Field label="Prompt adapter" htmlFor={`${id}-adapter`} hint="Extra text added to the end of every prompt for this engine only.">
        <textarea id={`${id}-adapter`} className="textarea compact" rows={2} value={c.prompt_adapter} onChange={(x) => setC({ ...c, prompt_adapter: x.target.value })} />
      </Field>
      <details>
        <summary className="small muted" style={{ cursor: 'pointer' }}>Pricing and advanced settings</summary>
        <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
          <Field label="Pricing (USD, JSON)" htmlFor={`${id}-pricing`} hint={`Used for estimates. Cost model: ${e.capabilities.costModel}.`}>
            <input id={`${id}-pricing`} className="input" value={pricing} onChange={(x) => setPricing(x.target.value)} spellCheck={false} style={{ fontVariantNumeric: 'tabular-nums' }} />
          </Field>
          <Field label="Extra settings (JSON)" htmlFor={`${id}-extra`} hint={e.id === 'fal-lora' ? 'Set lora_url to your trained LoRA weights and trigger_word if it has one.' : 'Provider-specific options. Leave as {} unless the README says otherwise.'}>
            <input id={`${id}-extra`} className="input" value={extra} onChange={(x) => setExtra(x.target.value)} spellCheck={false} />
          </Field>
          <p className="xs muted">Up to {e.capabilities.maxPersonReferences} photos of a person · sizes {e.capabilities.sizes.join(', ')} · {e.capabilities.supportsMask ? 'accepts a guidance mask' : 'no mask support'}</p>
        </div>
      </details>
      {error && <ErrorText>{error}</ErrorText>}
      {dirty && (
        <div className="btn-row">
          <Button variant="primary" busy={busy} onClick={() => save()}>Save {e.label}</Button>
          <Button variant="quiet" onClick={() => { setC(e.config); setPricing(JSON.stringify(e.config.pricing ?? {}, null, 0)); setExtra(JSON.stringify(e.config.extra ?? {}, null, 0)); }}>Discard changes</Button>
        </div>
      )}
      </div>
      )}
      {!open && error && <ErrorText>{error}</ErrorText>}
    </section>
  );
}

// ---------------------------------------------------------------------------------------- api keys
interface KeyStatus { provider: ProviderId; label: string; envName: string; configured: boolean; last4: string | null; updatedAt: string | null }

function Keys() {
  const keys = useQuery({ queryKey: ['keys'], queryFn: async () => (await get<{ keys: KeyStatus[] }>('/api/keys')).keys });
  return (
    <section className="card">
      <div className="card-head"><h3>API keys</h3></div>
      <p className="small muted">
        Keys are encrypted before they're stored and are only ever decrypted on the server when an engine is called. They are never sent back to this browser,
        written to logs or put in prompts.
      </p>
      <div>{keys.data?.map((k) => <KeyRow key={k.provider} k={k} />)}</div>
    </section>
  );
}

function KeyRow({ k }: { k: KeyStatus }) {
  const inv = useInvalidate();
  const [value, setValue] = useState('');
  const [loaded, setLoaded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const id = `key-${k.provider}`;
  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    setResult(null);
    try { await fn(); } catch (e) { setError(errMsg(e)); }
    setBusy(null);
  };
  return (
    <div className="key-row">
      <div style={{ display: 'grid', gap: 4 }}>
        <label htmlFor={id} style={{ fontWeight: 500 }}>{k.label}</label>
        <span className="small">{k.configured ? <Status kind="approved">Configured · ends {k.last4}</Status> : <span className="muted">Not set</span>}</span>
        {k.updatedAt && <span className="xs muted">Saved {ago(k.updatedAt)}</span>}
      </div>
      <div style={{ display: 'grid', gap: 8 }}>
        <div className="btn-row" style={{ flexWrap: 'nowrap' }}>
          <input
            id={id}
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={k.configured ? 'Paste a new key to replace it' : `Paste your ${k.envName}`}
            value={value}
            onChange={(e) => { setValue(e.target.value); setLoaded(null); setError(null); }}
          />
          <Button variant="primary" disabled={!value.trim()} busy={busy === 'save'} onClick={() => run('save', async () => {
            await post(`/api/keys/${k.provider}`, { key: value.trim() });
            setValue('');
            setLoaded(null);
            await inv(['keys'], ['engines']);
            setResult('Saved.');
          })}>Save</Button>
        </div>
        <div className="btn-row">
          <input ref={file} type="file" accept=".txt,.env,.json,text/plain,application/json" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setError(null);
            try {
              if (f.size > 64 * 1024) throw new Error('This file is too large to be a key file.');
              const key = parseKeyText(k.provider, await f.text());
              setValue(key);
              setLoaded(f.name);
            } catch (x) { setError(errMsg(x)); }
          }} />
          <Button size="small" icon="upload" onClick={() => file.current?.click()}>Upload key file</Button>
          {k.configured && <Button size="small" busy={busy === 'test'} onClick={() => run('test', async () => setResult((await post<{ message: string }>(`/api/keys/${k.provider}/test`)).message))}>Test key</Button>}
          {k.configured && <Button size="small" variant="quiet" className="danger" onClick={() => setConfirmRemove(true)}>Remove</Button>}
        </div>
        {loaded && <span className="small muted">Loaded from {loaded}. Check it, then choose Save.</span>}
        {result && <span className="small" role="status"><Status kind="approved">{result}</Status></span>}
        {error && <ErrorText>{error}</ErrorText>}
        <span className="xs muted">Accepts a plain text file, a .env file with {k.envName}=…, or JSON with a "{k.envName}" entry. Test key is a free check; it makes no images.</span>
      </div>
      {confirmRemove && (
        <Confirm title={`Remove the ${k.label} key?`} confirmLabel="Remove key" danger onClose={() => setConfirmRemove(false)} onConfirm={async () => {
          await del(`/api/keys/${k.provider}`);
          await inv(['keys'], ['engines']);
        }}>
          <p className="muted">Engines from {k.label} stop working until you add a key again.</p>
        </Confirm>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------------- error reports
interface ReportStatus {
  repo: string;
  branch: string;
  token: { last4: string; updatedAt: string } | null;
  paused: boolean;
  reports: { id: string; kind: string; title: string; created_at: string; uploaded_at: string | null; upload_error: string | null; url: string | null }[];
}

/** Every error is written up and, with a GitHub token, uploaded to the repository to be analysed. */
function ErrorReports() {
  const inv = useInvalidate();
  const q = useQuery({ queryKey: ['error-reports'], queryFn: () => get<ReportStatus>('/api/error-reports'), refetchInterval: 15_000 });
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const s = q.data;
  const run = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what);
    setError(null);
    setResult(null);
    try {
      await fn();
      await inv(['error-reports']);
    } catch (e) {
      setError(errMsg(e));
    }
    setBusy(null);
  };
  return (
    <section className="card" aria-labelledby="reports-title">
      <div className="card-head">
        <h3 id="reports-title">Error reports</h3>
        {s && (s.token ? s.paused ? <Status kind="missing">Paused</Status> : <Status kind="approved">On</Status> : <Status kind="missing">Not set up</Status>)}
      </div>
      <p className="small muted">
        When something goes wrong (learning, setup, making an image…), Photo Studio writes it up with the last lines of its log and uploads it to the{' '}
        <strong>{s?.branch ?? 'error-reports'}</strong> branch of <strong>{s?.repo ?? 'the repository'}</strong>, where it's analysed automatically. Keys and your
        Windows user name are taken out first. No photos or images are ever sent.
      </p>
      <div className="key-row">
        <div style={{ display: 'grid', gap: 4 }}>
          <label htmlFor="github-token" style={{ fontWeight: 500 }}>GitHub token</label>
          <span className="small">{s?.token ? <Status kind="approved">Saved · ends {s.token.last4}</Status> : <span className="muted">Not set</span>}</span>
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
          <div className="btn-row" style={{ flexWrap: 'nowrap' }}>
            <input
              id="github-token"
              className="input"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={s?.token ? 'Paste a new token to replace it' : 'Paste a token starting github_pat_'}
              value={value}
              onChange={(e) => { setValue(e.target.value); setError(null); }}
            />
            <Button variant="primary" disabled={!value.trim()} busy={busy === 'save'} onClick={() => run('save', async () => {
              await put('/api/error-reports/token', { token: value.trim() });
              setValue('');
              setResult('Saved. New errors are uploaded within a minute.');
            })}>Save</Button>
          </div>
          <div className="btn-row">
            {s?.token && <Button size="small" busy={busy === 'test'} onClick={() => run('test', async () => setResult((await post<{ message: string }>('/api/error-reports/test')).message))}>Test token</Button>}
            {s?.token && (
              <Toggle checked={!s.paused} label="Upload error reports" onChange={(v) => run('pause', () => patch('/api/error-reports', { paused: !v }))} />
            )}
            {s?.token && <Button size="small" variant="quiet" className="danger" busy={busy === 'remove'} onClick={() => run('remove', () => del('/api/error-reports/token'))}>Remove token</Button>}
          </div>
          {result && <span className="small" role="status"><Status kind="approved">{result}</Status></span>}
          {error && <ErrorText>{error}</ErrorText>}
          {!s?.token && (
            <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
              <li>
                <a href={tokenLink(s?.repo)} target="_blank" rel="noreferrer">Make the token on GitHub</a> (the name, no expiry and the one permission
                it needs are filled in).
              </li>
              <li>Under Repository access, choose <strong>Only select repositories</strong> and pick <strong>{(s?.repo ?? '').split('/')[1] || 'this repository'}</strong>.</li>
              <li>Press <strong>Generate token</strong>, copy it, paste it here and press Save. Reports saved before then go up too.</li>
            </ol>
          )}
        </div>
      </div>
      <h4 className="label" style={{ marginTop: 16 }}>Latest reports</h4>
      {!s?.reports.length ? (
        <p className="small muted">None yet.</p>
      ) : (
        <ul className="report-list">
          {s.reports.map((r) => (
            <li key={r.id}>
              <span>{r.title}</span>
              <span className="xs muted">{ago(r.created_at)}</span>
              {r.uploaded_at && r.url ? (
                <a className="small" href={r.url} target="_blank" rel="noreferrer">Uploaded</a>
              ) : r.upload_error ? (
                <span className="xs" style={{ color: 'var(--rejected)' }}>{r.upload_error}</span>
              ) : (
                <span className="xs muted">{s.token ? (s.paused ? 'Paused' : 'Waiting to upload') : 'Kept here (no token)'}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------- likeness
interface LikenessVersion { id: string; version: number; body: string; is_default: boolean; created_at: string }

function Likeness() {
  const q = useQuery({ queryKey: ['likeness'], queryFn: () => get<{ current: LikenessVersion; versions: LikenessVersion[] }>('/api/likeness') });
  const inv = useInvalidate();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [restore, setRestore] = useState<LikenessVersion | 'default' | null>(null);
  const current = q.data?.current;
  const value = text ?? current?.body ?? '';
  const dirty = !!current && text !== null && text !== current.body;
  return (
    <>
      <section className="card">
        <div className="card-head">
          <h3>Likeness instruction</h3>
          {current && <span className="small muted num">Version {current.version}{current.is_default ? ' · default' : ''}</span>}
        </div>
        <p className="small muted">Sent with every portrait shot, after the reference labels. Each save is a new version; candidates record the version they used.</p>
        <textarea className="textarea" rows={9} aria-label="Likeness instruction" value={value} onChange={(e) => setText(e.target.value)} />
        {error && <ErrorText>{error}</ErrorText>}
        <div className="btn-row">
          <Button variant="primary" disabled={!dirty} busy={busy} onClick={async () => {
            setBusy(true);
            setError(null);
            try { await put('/api/likeness', { body: value }); setText(null); await inv(['likeness']); } catch (e) { setError(errMsg(e)); }
            setBusy(false);
          }}>Save as new version</Button>
          {dirty && <Button variant="quiet" onClick={() => setText(null)}>Discard changes</Button>}
          <Button variant="quiet" disabled={current?.is_default && !dirty} onClick={() => setRestore('default')}>Restore default</Button>
        </div>
      </section>
      <section className="card">
        <div className="card-head"><h3>Version history</h3></div>
        <table className="table">
          <thead><tr><th>Version</th><th>Saved</th><th>Text</th><th /></tr></thead>
          <tbody>
            {q.data?.versions.map((v) => (
              <tr key={v.id}>
                <td>{v.version}{v.is_default ? ' (default)' : ''}</td>
                <td>{ago(v.created_at)}</td>
                <td className="xs muted" style={{ maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={v.body}>{v.body}</td>
                <td style={{ textAlign: 'right' }}>{v.id !== current?.id && <button className="link-btn small" onClick={() => setRestore(v)}>Restore</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {restore && (
        <Confirm title={restore === 'default' ? 'Restore the default instruction?' : `Restore version ${restore.version}?`} confirmLabel="Restore" onClose={() => setRestore(null)} onConfirm={async () => {
          await post('/api/likeness/restore', restore === 'default' ? {} : { versionId: restore.id });
          setText(null);
          await inv(['likeness']);
        }}>
          <p className="muted">It's saved as a new version, so nothing in the history is lost.</p>
        </Confirm>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------- spending
interface SpendSummary { today: number; month: number; inProgress: number; cap: number | null; byEngine: { engine_id: string; model_id: string; requests: number; usd: number; includes_estimates: boolean }[]; byDay: { day: string; usd: number }[] }

function Spending() {
  const q = useQuery({ queryKey: ['spending'], queryFn: () => get<SpendSummary>('/api/spending') });
  const engines = useEngines();
  const inv = useInvalidate();
  const [cap, setCap] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const s = q.data;
  const capValue = cap ?? (s?.cap === null || s?.cap === undefined ? '' : String(s.cap));
  const label = (id: string) => engines.data?.find((e) => e.id === id)?.label ?? id;
  const maxDay = Math.max(0.01, ...(s?.byDay ?? []).map((d) => d.usd));
  return (
    <>
      <section className="card">
        <div className="card-head"><h3>This month</h3></div>
        <div style={{ display: 'flex', gap: 40, flexWrap: 'wrap' }}>
          <div><div className="big-num">{money(s?.month)}</div><div className="small muted">Spent this month</div></div>
          <div><div className="big-num">{money(s?.today)}</div><div className="small muted">Today</div></div>
          <div><div className="big-num">{money(s?.inProgress)}</div><div className="small muted">In progress (estimated)</div></div>
          {s?.cap !== null && s?.cap !== undefined && <div><div className="big-num">{money(s.cap)}</div><div className="small muted">Monthly cap</div></div>}
        </div>
        {s?.cap ? (
          <div className="bar" role="meter" aria-valuemin={0} aria-valuemax={s.cap} aria-valuenow={s.month} aria-label="Spending against cap"><i style={{ width: `${Math.min(100, (s.month / s.cap) * 100)}%` }} /></div>
        ) : null}
        <p className="xs muted">Totals come from what each engine reported for its requests. Where a provider doesn't report cost, the estimate is used and marked.</p>
      </section>
      <section className="card">
        <div className="card-head"><h3>Monthly cap</h3></div>
        <p className="small muted">When the month's spending reaches the cap, the server refuses new paid requests until next month or until you raise it. Leave empty for no cap.</p>
        <div className="btn-row">
          <span className="small">$</span>
          <input className="input" inputMode="decimal" aria-label="Monthly cap in US dollars" style={{ width: 140 }} value={capValue} onChange={(e) => { setCap(e.target.value); setSaved(false); }} placeholder="No cap" />
          <Button variant="primary" disabled={cap === null} onClick={async () => {
            setError(null);
            const v = capValue.trim() === '' ? null : Number(capValue);
            if (v !== null && (Number.isNaN(v) || v < 0)) return setError('Enter an amount like 50, or leave it empty for no cap.');
            try { await patch('/api/settings', { monthly_cap_usd: v }); setCap(null); setSaved(true); await inv(['spending'], ['bootstrap']); } catch (e) { setError(errMsg(e)); }
          }}>Save cap</Button>
          {saved && <span className="small" role="status">Saved.</span>}
        </div>
        {error && <ErrorText>{error}</ErrorText>}
      </section>
      <section className="card">
        <div className="card-head"><h3>By engine, this month</h3></div>
        {s?.byEngine.length ? (
          <table className="table">
            <thead><tr><th>Engine</th><th>Model</th><th>Requests</th><th style={{ textAlign: 'right' }}>Cost</th></tr></thead>
            <tbody>
              {s.byEngine.map((r) => (
                <tr key={r.engine_id + r.model_id}><td>{label(r.engine_id)}</td><td className="xs">{r.model_id}</td><td>{r.requests}</td><td style={{ textAlign: 'right' }}>{money(r.usd, 3)}{r.includes_estimates ? ' *' : ''}</td></tr>
              ))}
            </tbody>
          </table>
        ) : <p className="small muted">No paid requests yet this month.</p>}
        {s?.byEngine.some((r) => r.includes_estimates) && <p className="xs muted">* includes estimates</p>}
      </section>
      {s && s.byDay.length > 0 && (
        <section className="card">
          <div className="card-head"><h3>By day</h3></div>
          <div style={{ display: 'grid', gap: 6 }}>
            {s.byDay.map((d) => (
              <div key={d.day} style={{ display: 'grid', gridTemplateColumns: '96px 1fr 72px', gap: 12, alignItems: 'center' }} className="small num">
                <span className="muted">{d.day}</span>
                <div className="bar"><i style={{ width: `${(d.usd / maxDay) * 100}%` }} /></div>
                <span style={{ textAlign: 'right' }}>{money(d.usd)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------- one folder
interface OutsideItem { id: string; kind: 'ai' | 'link' | 'old-app' | 'cache' | 'python-link' | 'registry' | 'temp'; label: string; path: string; bytes: number | null; action: 'move' | 'remove'; to?: string }
interface CheckItem { id: string; label: string; status: 'ok' | 'warn' | 'problem' | 'info'; detail: string; fix?: string }
interface Checkup {
  home: string;
  freeBytes: number | null;
  outside: OutsideItem[];
  longPaths: { needed: boolean; on: boolean | null };
  canBringTogether: boolean;
  checks: CheckItem[];
  last: { at: string; done: { item: OutsideItem; ok: boolean; why?: string; warning?: string }[]; needsLongPaths?: boolean } | null;
  checkedAt: string;
}

const CHECK_STATUS: Record<CheckItem['status'], [string, string]> = { ok: ['approved', 'OK'], warn: ['waiting', 'Look'], problem: ['failed', 'Problem'], info: ['done', 'Note'] };

/** Where Photo Studio keeps everything, anything older versions left elsewhere, and a check for gaps. */
function OneFolder() {
  const q = useQuery({ queryKey: ['one-folder'], queryFn: () => get<Checkup>('/api/one-folder') });
  const [deep, setDeep] = useState<Checkup | null>(null);
  const [busy, setBusy] = useState<'check' | 'long' | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = deep ?? q.data;
  if (!c) return <section className="card"><p className="muted small">Looking…</p></section>;
  const checkAll = async () => {
    setBusy('check');
    setError(null);
    try { setDeep(await get<Checkup>('/api/one-folder?deep=1')); } catch (e) { setError(errMsg(e)); }
    setBusy(null);
  };
  const longPaths = async () => {
    setBusy('long');
    setError(null);
    try {
      const r = await post<{ on: boolean }>('/api/one-folder/long-paths');
      if (!r.on) setError("Long paths are still off (Windows didn't get the go-ahead).");
      setDeep(null);
      await q.refetch();
    } catch (e) { setError(errMsg(e)); }
    setBusy(null);
  };
  const what = (i: OutsideItem) => (i.action === 'move' ? 'Moved into this folder' : i.kind === 'cache' ? 'Removed (only a cache)' : i.kind === 'temp' ? 'Removed (temporary)' : 'Removed');
  const left = c.last?.done.filter((d) => !d.ok) ?? [];
  const blockedByPaths = c.longPaths.needed && c.longPaths.on === false && c.outside.some((i) => i.kind === 'ai');
  return (
    <section className="card one-folder" aria-labelledby="one-folder-title">
      <div className="card-head">
        <h3 id="one-folder-title">One folder for everything</h3>
        {c.outside.length ? <Status kind="waiting">{c.outside.length} elsewhere on this PC</Status> : <Status kind="approved">All in one folder</Status>}
      </div>
      <p className="small">
        Your photos, the database, the free AI and what it learned are all kept in <code className="path">{c.home}</code>
        {c.freeBytes !== null && <span className="muted"> ({bytes(c.freeBytes)} free on that drive)</span>}.
      </p>
      {c.outside.length > 0 && (
        <>
          <p className="small">Older versions left these elsewhere on this PC:</p>
          <table className="table">
            <thead><tr><th>What</th><th>Where</th><th style={{ textAlign: 'right' }}>Size</th><th>What happens</th></tr></thead>
            <tbody>
              {c.outside.map((i) => (
                <tr key={i.id}>
                  <td>{i.label}</td>
                  <td><code className="path">{i.path}</code></td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{i.bytes === null ? '—' : bytes(i.bytes)}</td>
                  <td className="small">{what(i)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {c.longPaths.needed && c.longPaths.on === false && (
        <div className="one-folder-note" role="note">
          <p className="small">
            <strong>Windows' long paths are off.</strong> This folder is deep inside the PC's folders, so the free AI's longest file paths can go past Windows'
            limit. Turning long paths on fixes that for good (Windows asks for permission once). Or keep Photo Studio in a shorter folder, such as C:\Photo Studio.
          </p>
          <Button size="small" busy={busy === 'long'} onClick={longPaths}>Turn on long paths</Button>
        </div>
      )}
      {restarting ? (
        <div style={{ display: 'grid', gap: 8 }} aria-live="polite">
          <span className="small">Photo Studio is closing to move the files, then opens again by itself.</span>
          <div className="meter indeterminate" role="progressbar" aria-label="Restarting"><i /></div>
        </div>
      ) : (
        <div className="btn-row">
          {c.outside.length > 0 && c.canBringTogether && (
            <Button variant="primary" icon="download" onClick={() => setConfirm(true)}>Bring everything into this folder</Button>
          )}
          <Button busy={busy === 'check'} onClick={checkAll}>{deep ? 'Check again' : 'Check everything'}</Button>
        </div>
      )}
      {c.outside.length > 0 && !c.canBringTogether && <p className="xs muted">Bringing them together works in Photo Studio's Windows app.</p>}
      {blockedByPaths && <p className="xs muted">With long paths off, the free AI moves only if its files fit Windows' limit; it is checked before anything moves.</p>}
      {error && <ErrorText>{error}</ErrorText>}

      <h4 className="one-folder-sub">{deep ? 'Every file checked' : 'Quick check'} <span className="xs muted">{ago(c.checkedAt)}</span></h4>
      <ul className="check-list">
        {c.checks.map((k) => (
          <li key={k.id}>
            <Status kind={CHECK_STATUS[k.status][0]}>{CHECK_STATUS[k.status][1]}</Status>
            <span>
              <strong>{k.label}</strong> <span className="small">{k.detail}</span>
              {k.fix && <span className="small muted"> {k.fix}</span>}
            </span>
          </li>
        ))}
      </ul>
      {!deep && <p className="xs muted">Check everything also reads every model file to the end and starts the free AI's Python (about a minute).</p>}

      {c.last && (
        <p className="small muted">
          Last brought together {ago(c.last.at)}: {c.last.done.filter((d) => d.ok).length} done
          {left.length > 0 && <>; left where {left.length === 1 ? 'it is' : 'they are'}: {left.map((d) => `${d.item.label} (${d.why})`).join('; ')}</>}
          {c.last.done.filter((d) => d.warning).map((d) => <span key={d.item.id}>; {d.item.label}: {d.warning}</span>)}.
        </p>
      )}
      {confirm && (
        <Confirm title="Bring everything into this folder?" confirmLabel="Close and move" onClose={() => setConfirm(false)} onConfirm={async () => {
          setError(null);
          try {
            await post('/api/one-folder/bring-together');
            setRestarting(true);
          } catch (e) { setError(errMsg(e)); }
        }}>
          <p className="muted">Photo Studio closes, moves what's listed into {c.home}, and opens again. On the same drive that takes a moment.</p>
          <p className="muted">Nothing of yours is deleted: only caches, shortcuts and temporary files that are made again when needed. Afterwards, Check everything shows that every file is there and whole.</p>
        </Confirm>
      )}
    </section>
  );
}

// ----------------------------------------------------------------------------------------- storage
function Storage() {
  const q = useQuery({ queryKey: ['storage'], queryFn: () => get<{ buckets: Record<string, { bytes: number; objects: number }>; totalBytes: number; limitBytes: number; databaseBytes: number }>('/api/storage-usage') });
  const [withCandidates, setWithCandidates] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const u = q.data;
  const NAMES: Record<string, string> = { originals: 'Original photos', working: 'Working copies & previews', candidates: 'Generated images', finished: 'Finished images', 'public-website': 'Published for website', exports: 'Exports' };
  return (
    <>
      <OneFolder />
      <section className="card">
        <div className="card-head">
          <h3>Storage</h3>
          {u && <span className="small muted num">{bytes(u.totalBytes)} of {bytes(u.limitBytes)}</span>}
        </div>
        {u && <div className="bar" role="meter" aria-label="Storage used" aria-valuemin={0} aria-valuemax={u.limitBytes} aria-valuenow={u.totalBytes}><i style={{ width: `${Math.min(100, (u.totalBytes / u.limitBytes) * 100)}%` }} /></div>}
        <table className="table">
          <thead><tr><th>Where</th><th>Files</th><th style={{ textAlign: 'right' }}>Size</th></tr></thead>
          <tbody>
            {u && Object.entries(u.buckets).map(([b, v]) => (
              <tr key={b}><td>{NAMES[b] ?? b} <span className="xs muted">{b}</span></td><td>{v.objects}</td><td style={{ textAlign: 'right' }}>{bytes(v.bytes)}</td></tr>
            ))}
            {u && <tr><td>Database <span className="xs muted">settings, prompts, history</span></td><td>—</td><td style={{ textAlign: 'right' }}>{bytes(u.databaseBytes)}</td></tr>}
          </tbody>
        </table>
      </section>
      <section className="card">
        <div className="card-head"><h3>Export workspace</h3></div>
        <p className="small muted">
          One ZIP with your settings, prompts and history (as JSON), every original photo and every finished image, byte for byte. API keys are not included.
          The README explains how to restore it into a new deployment.
        </p>
        <Toggle checked={withCandidates} onChange={setWithCandidates} label="Also include every earlier version (ones you replaced or deleted)" />
        <div className="btn-row">
          <Button variant="primary" icon="download" onClick={async () => {
            setError(null);
            try { await downloadTicket({ kind: 'export', includeCandidates: withCandidates }); } catch (e) { setError(errMsg(e)); }
          }}>Export workspace</Button>
          <Button icon="download" onClick={() => downloadTicket({ kind: 'all' }).catch((e) => setError(errMsg(e)))}>Download all finished</Button>
        </div>
        {error && <ErrorText>{error}</ErrorText>}
      </section>
    </>
  );
}

// ------------------------------------------------------------------------------------------- trash
interface TrashItem { kind: 'photo' | 'gallery' | 'candidate' | 'finished'; id: string; label: string; deleted_at: string; bytes: number | null }

function Trash() {
  const q = useQuery({ queryKey: ['trash'], queryFn: () => get<{ items: TrashItem[]; days: number }>('/api/trash') });
  const inv = useInvalidate();
  const toast = useToast();
  const [purge, setPurge] = useState<TrashItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const KIND: Record<string, string> = { photo: 'Photo', gallery: 'Gallery', candidate: 'Generated image', finished: 'Finished image' };
  const left = (iso: string) => Math.max(0, Math.ceil(((q.data?.days ?? 30) * 86400e3 - (Date.now() - new Date(iso).getTime())) / 86400e3));
  return (
    <section className="card">
      <div className="card-head"><h3>Trash</h3></div>
      <p className="small muted">Deleted items stay here for {q.data?.days ?? 30} days, then are removed for good.</p>
      {q.data?.items.length ? (
        <table className="table">
          <thead><tr><th>Item</th><th>Type</th><th>Deleted</th><th>Days left</th><th /></tr></thead>
          <tbody>
            {q.data.items.map((i) => (
              <tr key={i.kind + i.id}>
                <td style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.label}</td>
                <td>{KIND[i.kind]}</td>
                <td>{ago(i.deleted_at)}</td>
                <td>{left(i.deleted_at)}</td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <button className="link-btn small" onClick={async () => {
                    setError(null);
                    try { await post(`/api/trash/${i.kind}/${i.id}/restore`); await inv(['trash'], ['photos'], ['galleries'], ['finished'], ['bootstrap']); toast({ message: `${KIND[i.kind]} restored.` }); } catch (e) { setError(errMsg(e)); }
                  }}>Restore</button>
                  <span className="muted"> · </span>
                  <button className="link-btn small danger" onClick={() => setPurge(i)}>Delete now</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="small muted">The trash is empty.</p>}
      {error && <ErrorText>{error}</ErrorText>}
      {purge && (
        <Confirm title="Delete for good?" confirmLabel="Delete now" danger onClose={() => setPurge(null)} onConfirm={async () => {
          await del(`/api/trash/${purge.kind}/${purge.id}`);
          await inv(['trash'], ['storage']);
        }}>
          <p className="muted">“{purge.label}” is removed permanently. This can't be undone.</p>
        </Confirm>
      )}
    </section>
  );
}


// -------------------------------------------------------------------------------------- appearance
// ------------------------------------------------------------------------------------------ updates
function Updates() {
  const q = useUpdates();
  const inv = useInvalidate();
  const [busy, setBusy] = useState<'check' | 'install' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restarting, setRestarting] = useState<'yes' | 'slow' | null>(null);
  const u = q.data;
  if (!u) return <section className="card"><p className="muted small">Checking…</p></section>;
  const check = async () => {
    setBusy('check');
    setError(null);
    try {
      await post('/api/updates/check');
      await inv(['updates']);
    } catch (e) {
      setError(errMsg(e));
    }
    setBusy(null);
  };
  const install = async () => {
    setBusy('install');
    setError(null);
    try {
      await post('/api/updates/install');
      setRestarting('yes');
      void reloadWhenUpdated(u.current, () => setRestarting('slow'));
    } catch (e) {
      setError(errMsg(e));
    }
    setBusy(null);
  };
  const pct = u.totalBytes ? Math.min(100, Math.round((u.downloadedBytes / u.totalBytes) * 100)) : 0;
  const head =
    u.status === 'ready' ? <Status kind="approved">Update ready</Status>
    : u.status === 'downloading' ? <Status kind="generating">Downloading</Status>
    : u.status === 'preparing' ? <Status kind="generating">Getting it ready</Status>
    : u.status === 'checking' ? <Status kind="generating">Checking</Status>
    : u.status === 'failed' ? <Status kind="failed">Couldn't check</Status>
    : u.available ? <Status kind="pending">Newer version</Status>
    : u.checkedAt ? <Status kind="approved">Up to date</Status> : null;
  return (
    <section className="card" aria-labelledby="updates-title">
      <div className="card-head">
        <h3 id="updates-title">Updates</h3>
        {head}
      </div>
      <p className="small">
        You have Photo Studio <strong className="num">v{u.current}</strong>.
        {u.status === 'up-to-date' && ' That is the newest version.'}
      </p>
      {restarting ? (
        <div style={{ display: 'grid', gap: 8 }} aria-live="polite">
          <span className="small">Restarting Photo Studio on {u.latest}. It closes and opens again in a few seconds.</span>
          <div className="meter indeterminate" role="progressbar" aria-label="Updating"><i /></div>
          {restarting === 'slow' && (
            <span className="small muted">It's taking longer than usual. If Photo Studio doesn't come back, double-click Photo Studio.exe; the log folder has an update.log.</span>
          )}
        </div>
      ) : (
        <>
          {u.status === 'downloading' && (
            <div style={{ display: 'grid', gap: 8 }}>
              <span className="small">Downloading {u.latest}: {bytes(u.downloadedBytes)} of {bytes(u.totalBytes)}. You can keep working.</span>
              <div className="meter" role="progressbar" aria-label="Downloading the update" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>
            </div>
          )}
          {u.status === 'preparing' && <p className="small">Getting {u.latest} ready in the background. You can keep working.</p>}
          {u.status === 'ready' && <p className="small"><strong>{u.latest}</strong> is ready. Updating is a quick restart.</p>}
          {u.available && u.status === 'idle' && (
            <p className="small">
              <strong>{u.latest}</strong> is available.{' '}
              {u.canInstall ? 'It is still being built; check again in a few minutes.' : 'Updates install themselves only in the Windows app.'}
            </p>
          )}
          {u.available && u.notes && (
            <div className="whats-new">
              <span className="xs muted">What's new in {u.latest}</span>
              <p className="small" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{u.notes}</p>
            </div>
          )}
          {u.status === 'failed' && u.error && <ErrorText>{u.error}</ErrorText>}
          {u.status === 'ready' && u.waitingFor && <p className="small muted" style={{ margin: 0 }}>Installs by itself as soon as it can: {u.waitingFor}</p>}
          <div className="btn-row">
            {u.status === 'ready' && u.canInstall && (
              <Button variant="primary" icon="check" busy={busy === 'install'} onClick={install}>Update and restart</Button>
            )}
            <Button variant={u.status === 'ready' ? undefined : 'primary'} busy={busy === 'check' || u.status === 'checking'} disabled={u.status === 'downloading' || u.status === 'preparing'} onClick={check}>
              Check for updates
            </Button>
          </div>
          {error && <ErrorText>{error}</ErrorText>}
        </>
      )}
      <p className="xs muted">
        {u.checkedAt ? `Last checked ${ago(u.checkedAt)}. ` : ''}Photo Studio checks for a new version every hour and downloads it in the background.
        Once it's ready, Photo Studio updates and restarts by itself, waiting until no images are being made (a virtual model being built
        carries on from its last save after the restart).
        Your photos, galleries and settings are kept separately and are never touched.
      </p>
    </section>
  );
}

function Appearance() {
  const read = () => { try { return localStorage.getItem('ps-theme') ?? 'dark'; } catch { return 'dark'; } };
  const [theme, setTheme] = useState(read);
  return (
    <section className="card">
      <div className="card-head"><h3>Appearance</h3></div>
      <p className="small muted">Dark is tuned for judging likeness and colour. The light theme suits bright rooms.</p>
      <Segmented label="Theme" value={theme as 'dark' | 'light'} options={[{ id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }]} onChange={(t) => {
        setTheme(t);
        try { localStorage.setItem('ps-theme', t); } catch { /* private mode */ }
        document.documentElement.dataset.theme = t;
      }} />
    </section>
  );
}
