import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { STYLE_SUGGESTIONS, applyStyle, currentStyle } from '../../../shared/constants';
import { Button, Confirm, ErrorText, Icon, ImgBox, Status, errMsg, useToast } from '../components/ui';
import { clientKey, del, downloadTicket, get, money, patch, post } from '../lib/api';
import { useEngines, useGallery, useInvalidate, type Shot } from '../lib/queries';
import { websiteFor } from '../../../shared/websites';
import { ShotEditor } from './ShotEditor';
import { GalleryViewer, viewerPhotos } from './GalleryViewer';

export const ratioOf = (aspect: string) => (aspect === 'portrait' ? 2 / 3 : aspect === 'landscape' ? 3 / 2 : 1);

export function GalleryPage({ onNewGallery }: { onNewGallery: () => void }) {
  const { id, shotId, photoId } = useParams();
  const g = useGallery(id);
  const [search, setSearch] = useSearchParams();
  const started = useRef(false);
  const nav = useNavigate();
  const inv = useInvalidate();
  const toast = useToast();
  const [missing, setMissing] = useState<any | null>(null);
  const [removing, setRemoving] = useState(false);
  const [deleteFinished, setDeleteFinished] = useState(false);
  const [editingPrompt, setEditingPrompt] = useState(false);
  const [renaming, setRenaming] = useState(false);

  // Just made from a prompt: start making the photos. Free engines start straight away; anything paid
  // shows the estimate first (the same confirmation as "Generate all missing").
  useEffect(() => {
    if (search.get('make') !== '1' || !g.data || started.current) return;
    started.current = true;
    setSearch({}, { replace: true });
    (async () => {
      try {
        const m = await get(`/api/galleries/${g.data!.gallery.id}/missing`);
        const ok = m.shots.filter((x: any) => !x.errors.length);
        if (ok.length && m.totalUsd === 0 && ok.length === m.shots.length) {
          await post(`/api/galleries/${g.data!.gallery.id}/generate-missing`, { clientKey: clientKey(), confirm: true });
          await inv(['gallery', g.data!.gallery.id], ['bootstrap']);
          toast({ message: `Making ${ok.length} photo${ok.length === 1 ? '' : 's'}. They appear here as they're ready.` });
        } else if (m.shots.length) setMissing(m);
      } catch (e) {
        toast({ message: errMsg(e), kind: 'error' });
      }
    })();
  }, [search, g.data]);

  if (g.isError) return <div className="page"><ErrorText>{errMsg(g.error)}</ErrorText></div>;
  if (!g.data) return <div className="page"><div className="skeleton" style={{ height: 34, width: 320, marginBottom: 24 }} /><div className="grid">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="skeleton" style={{ aspectRatio: '2/3' }} />)}</div></div>;

  const { gallery, shots } = g.data;
  const selected = shots.find((s) => s.id === shotId) ?? null;
  const n = (st: string) => shots.filter((s) => s.status === st).length;
  const photos = viewerPhotos(shots);
  const making = shots.filter((s) => s.jobs.some((j) => ['queued', 'sending', 'generating'].includes(j.status))).length;

  return (
    <div className={`split ${selected ? 'with-panel' : ''}`}>
      <div className="page">
        <div className="page-head" style={{ alignItems: 'flex-start' }}>
          <div style={{ minWidth: 0 }}>
            {renaming ? (
              <RenameForm name={gallery.name} onDone={async (name) => {
                setRenaming(false);
                if (name && name !== gallery.name) {
                  await patch(`/api/galleries/${gallery.id}`, { name });
                  inv(['gallery', gallery.id], ['galleries']);
                }
              }} />
            ) : (
              <h1 className="gallery-title">
                <button className="link-btn" style={{ color: 'inherit', font: 'inherit', textAlign: 'left' }} onClick={() => setRenaming(true)} title="Rename gallery">
                  {gallery.name}
                </button>
              </h1>
            )}
            <p className="page-sub num">
              {shots.length} shots · {photos.length} photo{photos.length === 1 ? '' : 's'}{making ? ` · ${making} being made` : ''} · {n('approved')} approved · {n('pending')} to review{n('generating') ? ` · ${n('generating')} generating` : ''}
              {n('failed') ? ` · ${n('failed')} failed` : ''}
            </p>
          </div>
          <div className="btn-row">
            {photos.length > 0 && (
              <Button variant="primary" icon="image" onClick={() => nav(`/galleries/${gallery.id}/photos/${photos[0].id}`)}>
                View photos
              </Button>
            )}
            <Button
              variant={photos.length ? 'default' : 'primary'}
              onClick={async () => {
                try {
                  setMissing(await get(`/api/galleries/${gallery.id}/missing`));
                } catch (e) {
                  toast({ message: errMsg(e), kind: 'error' });
                }
              }}
            >
              Generate all missing
            </Button>
            <Button icon="download" onClick={() => downloadTicket({ kind: 'gallery', galleryId: gallery.id }).catch((e) => toast({ message: errMsg(e), kind: 'error' }))} disabled={!n('approved')}>
              Download gallery
            </Button>
            <Button variant="quiet" className="danger" onClick={() => setRemoving(true)}>
              Remove gallery
            </Button>
          </div>
        </div>

        <GalleryPrompt prompt={gallery.prompt} editing={editingPrompt} setEditing={setEditingPrompt} onSave={async (prompt) => {
          await patch(`/api/galleries/${gallery.id}`, { prompt });
          await inv(['gallery', gallery.id]);
        }} />
        {gallery.source_prompt && (
          <details className="original-prompt small">
            <summary className="muted">Your original prompt, as you wrote it</summary>
            <div className="prompt-block">{gallery.source_prompt}</div>
            <p className="hint">Photo Studio made this gallery from it: the numbered items became the shots, the rest became the gallery prompt, and instructions meant for a chat (such as “one at a time”) were left out. The text sent for each image is shown with it, part by part.</p>
          </details>
        )}

        {shots.length === 0 ? (
          <div className="empty">
            <h2>Add the first shot</h2>
            <p className="muted">A shot is one image you want: where you are, what you're doing, and how it's framed.</p>
            <AddShot galleryId={gallery.id} />
          </div>
        ) : (
          <div className="grid" style={{ marginTop: 8 }}>
            {shots.map((s) => (
              <ShotTile
                key={s.id}
                s={s}
                selected={s.id === shotId}
                onView={(cid) => nav(`/galleries/${gallery.id}/photos/${cid}`)}
                onSelect={() => nav(s.id === shotId ? `/galleries/${gallery.id}` : `/galleries/${gallery.id}/shots/${s.id}`)}
              />
            ))}
            <div className="tile">
              <AddShot galleryId={gallery.id} tile />
            </div>
          </div>
        )}
      </div>
      {selected && <ShotEditor key={selected.id} shot={selected} gallery={gallery} onClose={() => nav(`/galleries/${gallery.id}`)} />}
      {photoId && <GalleryViewer gallery={gallery} shots={shots} photoId={photoId} />}

      {missing && (
        <Confirm
          title="Generate all missing shots"
          confirmLabel={`Generate ${missing.shots.filter((s: any) => !s.errors.length).length} shots`}
          cost={missing.totalUsd}
          onClose={() => setMissing(null)}
          onConfirm={async () => {
            if (!missing.shots.some((s: any) => !s.errors.length)) throw new Error('Nothing can be generated yet. Fix the shots listed above first.');
            await post(`/api/galleries/${gallery.id}/generate-missing`, { clientKey: clientKey(), confirm: true });
            await inv(['gallery', gallery.id], ['bootstrap']);
            toast({ message: 'Generating. You can close this window; Photo Studio keeps working.' });
          }}
        >
          {missing.shots.length === 0 ? (
            <p className="muted">Every shot already has an image or one in progress.</p>
          ) : (
            <table className="table">
              <thead>
                <tr><th>Shot</th><th>Engine</th><th style={{ textAlign: 'right' }}>Estimate</th></tr>
              </thead>
              <tbody>
                {missing.shots.map((m: any) => (
                  <tr key={m.shotId}>
                    <td>{shots.find((s) => s.id === m.shotId)?.name}</td>
                    <td>{m.errors.length ? <span style={{ color: 'var(--rejected)' }}>{m.errors[0].message}</span> : m.engineLabel}</td>
                    <td style={{ textAlign: 'right' }}>{m.errors.length ? 'Skipped' : money(m.estimateUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="small muted">Estimates are worst-case; you're charged what each engine reports. Nothing is retried without asking you.</p>
        </Confirm>
      )}

      {removing && (
        <Confirm
          title={`Remove “${gallery.name}”?`}
          confirmLabel="Remove gallery"
          danger
          onClose={() => setRemoving(false)}
          onConfirm={async () => {
            await del(`/api/galleries/${gallery.id}${deleteFinished ? '?deleteFinished=1' : ''}`);
            await inv(['galleries'], ['bootstrap']);
            nav('/library');
            toast({ message: 'Gallery moved to trash. Restore it from Settings → Trash within 30 days.' });
          }}
        >
          <p className="muted">
            The gallery, its shots and all their versions move to the trash for 30 days, then the unapproved versions are deleted permanently. Queued requests are cancelled; anything already being made still finishes.
          </p>
          <p>Finished images from this gallery ({gallery.finished_count ?? shots.filter((s) => s.status === 'approved').length} approved) stay in the finished library.</p>
          <label className="toggle">
            <input type="checkbox" checked={deleteFinished} onChange={(e) => setDeleteFinished(e.target.checked)} />
            <span className="track" />
            <span>Also move its finished images to the trash</span>
          </label>
        </Confirm>
      )}
    </div>
  );
}

function RenameForm({ name, onDone }: { name: string; onDone: (n: string) => void }) {
  const [v, setV] = useState(name);
  return (
    <form onSubmit={(e) => { e.preventDefault(); onDone(v.trim()); }} style={{ display: 'flex', gap: 8 }}>
      <input className="input" autoFocus value={v} onChange={(e) => setV(e.target.value)} onBlur={() => onDone(v.trim())} aria-label="Gallery name" style={{ fontSize: 'var(--t-xl)', minWidth: 280 }} />
    </form>
  );
}

function GalleryPrompt({ prompt, editing, setEditing, onSave }: { prompt: string; editing: boolean; setEditing: (v: boolean) => void; onSave: (p: string) => Promise<void> }) {
  const [v, setV] = useState(prompt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setV(prompt), [prompt]);
  const style = currentStyle(v);
  if (!editing)
    return (
      <div style={{ display: 'flex', gap: 12, alignItems: 'baseline', marginBottom: 24, maxWidth: 1100 }}>
        <span className="small muted" style={{ flex: 'none' }}>Gallery prompt</span>
        <span className="small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{prompt || <span className="muted">Empty</span>}</span>
        <button className="link-btn small" style={{ flex: 'none' }} onClick={() => setEditing(true)} aria-label="Edit gallery prompt">Edit</button>
      </div>
    );
  return (
    <div className="card" style={{ marginBottom: 24, maxWidth: 1100 }}>
      <label htmlFor="gp" className="label">Gallery prompt</label>
      <textarea id="gp" className="textarea" rows={5} value={v} onChange={(e) => setV(e.target.value)} />
      <div className="chips">
        {STYLE_SUGGESTIONS.map((s) => (
          <button key={s.id} className="chip" aria-pressed={style === s.id} title={`Adds: ${s.text}`} onClick={() => setV(applyStyle(v, style === s.id ? null : s.text))}>{s.label}</button>
        ))}
      </div>
      <p className="hint">Changing the prompt affects new versions only. Existing versions keep the prompt they were made with.</p>
      {error && <ErrorText>{error}</ErrorText>}
      <div className="btn-row">
        <Button variant="primary" busy={busy} onClick={async () => {
          setBusy(true);
          try { await onSave(v); setEditing(false); } catch (e) { setError(errMsg(e)); }
          setBusy(false);
        }}>Save prompt</Button>
        <Button onClick={() => { setV(prompt); setEditing(false); }}>Cancel</Button>
      </div>
    </div>
  );
}

function AddShot({ galleryId, tile }: { galleryId: string; tile?: boolean }) {
  const inv = useInvalidate();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    const r = await post(`/api/galleries/${galleryId}/shots`, { name: 'New shot' });
    await inv(['gallery', galleryId]);
    setBusy(false);
    nav(`/galleries/${galleryId}/shots/${r.shot.id}`);
  };
  if (tile)
    return (
      <button className="tile-img" onClick={add} disabled={busy} style={{ aspectRatio: '2/3', border: '1px dashed var(--hairline)', background: 'transparent', color: 'var(--text-2)', display: 'grid', placeItems: 'center' }}>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Icon name="plus" /> Add shot</span>
      </button>
    );
  return <Button variant="primary" icon="plus" busy={busy} onClick={add}>Add shot</Button>;
}

export function heroCandidate(s: Shot) {
  return s.candidates.find((c) => c.status === 'approved') ?? s.candidates.find((c) => c.status === 'pending') ?? s.candidates[0] ?? null;
}

/** Every tile shares one frame so rows line up; landscape and square shots sit inside it, uncropped. */
const TILE_RATIO = 4 / 5;

function ShotTile({ s, selected, onSelect, onView }: { s: Shot; selected: boolean; onSelect: () => void; onView: (candidateId: string) => void }) {
  const engines = useEngines();
  const label = (id: string) => engines.data?.find((e) => e.id === id)?.label ?? id;
  const hero = heroCandidate(s);
  const inflight = s.jobs.filter((j) => ['queued', 'sending', 'generating'].includes(j.status));
  const failed = s.jobs.find((j) => j.status === 'failed');
  const unknown = s.jobs.find((j) => j.status === 'unknown');
  const waiting = s.jobs.find((j) => j.status === 'waiting');
  return (
    <div className="tile">
      <button
        className={`tile-img ${selected ? 'selected' : ''}`}
        onClick={() => (hero ? onView(hero.id) : onSelect())}
        aria-pressed={selected}
        aria-label={hero ? `View ${s.name}` : `${s.name}: ${s.status}`}
      >
        <ImgBox src={hero?.url} alt="" ratio={TILE_RATIO} fit="contain">
          {!hero && (
            <div className="placeholder">
              {inflight.length || waiting ? '' : s.kind === 'no_person' ? 'No person · not generated yet' : 'Not generated yet'}
            </div>
          )}
          {inflight.length > 0 && (
            <>
              <div className="placeholder" style={{ background: hero ? 'color-mix(in srgb, var(--deep) 70%, transparent)' : undefined, alignContent: 'center', gap: 4 }}>
                {inflight.map((j) => (
                  <span key={j.id} className="small">
                    {label(j.engine_id)} · {j.status === 'queued' ? 'Queued' : j.status === 'sending' ? 'Sending' : 'Generating'}
                  </span>
                ))}
              </div>
              <div className="progress-line indeterminate"><i /></div>
            </>
          )}
        </ImgBox>
      </button>
      <div className="tile-meta">
        <span className="tile-name">{s.name}</span>
        <button className="link-btn small" onClick={onSelect} aria-label={`Edit ${s.name}`}>Edit</button>
      </div>
      <div className="tile-sub">
        <Status kind={s.status} />
        {hero && <span className="num">v{hero.version} · {label(hero.engine_id)}</span>}
      </div>
      {failed && s.status === 'failed' && <div className="error-text">{failed.error_message}</div>}
      {unknown && <div className="error-text">An earlier request timed out and may have been charged.</div>}
      {waiting && (
        <button className="link-btn small" onClick={onSelect}>
          Waiting for the image from {websiteFor(waiting.engine_id)?.name ?? 'the website'}: continue
        </button>
      )}
      {s.candidates.some((c) => c.status === 'pending') && (
        <Link className="small" to={`/review/${s.candidates.find((c) => c.status === 'pending')!.id}`}>Review in loupe</Link>
      )}
    </div>
  );
}
