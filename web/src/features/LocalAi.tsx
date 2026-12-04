import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Confirm, CopyButton, ErrorText, Status, errMsg } from '../components/ui';
import { debugText } from './People';
import { post } from '../lib/api';
import { useInvalidate, useLocalAi } from '../lib/queries';

/** Settings → Free on this PC: set up the image AI that learns faces and makes images on this PC. */
export function LocalAiSettings() {
  const q = useLocalAi();
  const inv = useInvalidate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmTry, setConfirmTry] = useState(false);
  const s = q.data;
  const act = async (path: string, data?: unknown) => {
    setBusy(true);
    setError(null);
    try {
      await post(path, data);
      await inv(['local-ai'], ['engines']);
    } catch (e) {
      setError(errMsg(e));
    }
    setBusy(false);
  };
  if (!s) return <section className="card"><p className="muted small">Checking this PC…</p></section>;
  const running = s.status === 'queued' || s.status === 'installing';
  // An NVIDIA card with less than 16 GB: allowed, in low-memory mode, if the user chooses to try.
  const lowMemory = !!s.gpuCheck && !s.gpuCheck.ok && !!s.gpuCheck.canTry;
  return (
    <>
      <section className="card" aria-labelledby="local-title">
        <div className="card-head">
          <h3 id="local-title">Free image AI on this PC</h3>
          {s.status === 'ready' ? <Status kind="approved">Ready</Status> : running ? <Status kind="generating">Setting up</Status> : s.status === 'failed' ? <Status kind="failed">Setup failed</Status> : <Status kind="missing">Not set up</Status>}
        </div>
        <p className="small">
          Learns your face and body from your approved photos and makes images on this PC's graphics card. <strong>Nothing is charged, per image or
          otherwise</strong>, and your photos never leave this PC. It uses AI Toolkit (open source) with the Z-Image Turbo model (Apache 2.0).
        </p>
        {s.simulated && <p className="xs muted">Simulated for testing: nothing is downloaded and no graphics card is used.</p>}
        {!s.available ? (
          <p className="small muted">{s.reason}</p>
        ) : (
          <>
            <ul className="checklist">
              <li>
                <span aria-hidden="true">{s.gpuCheck?.ok ? '✓' : lowMemory ? '!' : '✕'}</span>
                <span>
                  <strong>Graphics card:</strong> {s.gpuCheck?.message}
                </span>
              </li>
              <li>
                <span aria-hidden="true">•</span>
                <span>
                  <strong>Download:</strong> about {s.downloadGb} GB, once (AI Toolkit, PyTorch and the models). Needs that much free space on the drive with
                  your Windows user folder. A good connection takes 30–90 minutes.
                </span>
              </li>
              <li>
                <span aria-hidden="true">•</span>
                <span>
                  <strong>Memory:</strong> 32 GB of system memory is recommended. Nothing is installed into Windows and no administrator rights are needed.
                </span>
              </li>
            </ul>
            {running && (
              <div style={{ display: 'grid', gap: 8 }}>
                <span className="small">{s.stage ?? 'Starting…'}</span>
                <div className="meter indeterminate" role="progressbar" aria-label="Setting up"><i /></div>
                {s.detail && <span className="small num">{s.detail}</span>}
                <span className="xs muted">You can close this page and keep using Photo Studio. Quitting Photo Studio pauses setup; starting it again carries on.</span>
              </div>
            )}
            {s.status === 'failed' && s.error_message && <ErrorText>{s.error_message}</ErrorText>}
            {s.status === 'cancelled' && <p className="small muted">{s.stage}</p>}
            {(running || s.status === 'failed') && s.log_tail && (
              <details>
                <summary className="small muted">Details</summary>
                <pre className="log-tail">{s.log_tail}</pre>
              </details>
            )}
            {(running || s.status === 'failed') && (s.log_tail || s.error_message) && (
              <div className="btn-row">
                <CopyButton
                  label={s.status === 'failed' ? 'Copy the error and details' : 'Copy the details'}
                  text={() => debugText('Setting up the free image AI', [s.stage, s.detail, s.error_message, s.gpu && `Graphics card: ${s.gpu.name}, ${s.gpu.memoryMb} MB`], s.log_tail)}
                />
              </div>
            )}
            <div className="btn-row">
              {!running && s.status !== 'ready' && (
                lowMemory ? (
                  <Button variant="primary" busy={busy} onClick={() => setConfirmTry(true)}>
                    {s.status === 'failed' || s.status === 'cancelled' ? 'Try again (low-memory mode)' : 'Try anyway (low-memory mode)'}
                  </Button>
                ) : (
                  <Button variant="primary" busy={busy} disabled={!s.gpuCheck?.ok} onClick={() => act('/api/local-ai/install')}>
                    {s.status === 'failed' || s.status === 'cancelled' ? 'Try again' : 'Set it up (free)'}
                  </Button>
                )
              )}
              {running && <Button busy={busy} onClick={() => act('/api/local-ai/cancel')}>Stop setup</Button>}
              {s.status === 'ready' && <Link className="btn" to="/people">Learn a face and body</Link>}
            </div>
            {error && <ErrorText>{error}</ErrorText>}
            {confirmTry && (
              <Confirm
                title="Try anyway in low-memory mode?"
                confirmLabel="Try anyway"
                onClose={() => setConfirmTry(false)}
                onConfirm={() => {
                  setConfirmTry(false);
                  act('/api/local-ai/install', { anyway: true });
                }}
              >
                <p className="small">
                  This card has less than the recommended 16 GB of graphics memory. Photo Studio will keep parts of the model in the PC's normal memory
                  instead, which works but is much slower: learning can take overnight, and it may still run out of memory. It downloads about{' '}
                  {s.downloadGb} GB. Nothing is charged either way.
                </p>
              </Confirm>
            )}
          </>
        )}
      </section>
      <section className="card">
        <div className="card-head"><h3>How it works</h3></div>
        <ol className="small" style={{ display: 'grid', gap: 6, paddingLeft: 18, margin: 0 }}>
          <li>Approve 15–30 real photos of yourself in <Link to="/library">Core photos</Link>: close-ups and some waist-up or full-body ones. Photo Studio sorts them by itself.</li>
          <li>
            In <Link to="/people">People</Link>, check your face-and-body profile. Then two steps: <strong>Download</strong> what learning needs (12.3 GB, once) while the
            internet is good, and later <strong>Learn</strong>: a few hours on a 16 GB card with no internet needed. Leave Photo Studio running.
          </li>
          <li>On any shot, choose the engine <strong>Personal model on this PC (free)</strong>. Each image takes under a minute once the model is loaded.</li>
        </ol>
        <p className="xs muted">
          Everything lives in the <code>local-ai</code> folder inside the <code>Photo Studio Data</code> folder next to Photo Studio.exe. Delete that
          folder to remove it completely; your personal models are in <code>local-ai\models</code>.
        </p>
      </section>
    </>
  );
}
