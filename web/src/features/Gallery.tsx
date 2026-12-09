import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { STYLE_SUGGESTIONS, applyStyle, currentStyle } from '../../../shared/constants';
import { Button, Confirm, ErrorText, Icon, IconButton, ImgBox, Status, errMsg, useToast } from '../components/ui';
import { clientKey, del, downloadTicket, get, money, patch, post } from '../lib/api';
import { useEngines, useGallery, useInvalidate, type Shot } from '../lib/queries';
import { websiteFor } from '../../../shared/websites';
import { ShotEditor } from './ShotEditor';
import { GalleryViewer, viewerPhotos } from './GalleryViewer';
import { UpdateGallery } from './UpdateGallery';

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
  const [deleteFinished, setDeleteFinished] = useState(true);
  const [editingPrompt, setEditingPrompt] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [remake, setRemake] = useState<any | null>(null);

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
  // Photos with nothing made yet (or whose last try didn't work), and nothing on the way.
  const toMake = shots.filter((s) => (s.status === 'missing' || s.status === 'failed') && !s.jobs.some((j) => ['queued', 'sending', 'generating', 'waiting'].includes(j.status))).length;
  const makeMissing = async () => {
    try {
      setMissing(await get(`/api/galleries/${gallery.id}/missing`));
    } catch (e) {
      toast({ message: errMsg(e), kind: 'error' });
    }
  };
  const addShot = async () => {
    const r = await post(`/api/galleries/${gallery.id}/shots`, { name: 'New photo' });
    await inv(['gallery', gallery.id]);
    nav(`/galleries/${gallery.id}/shots/${r.shot.id}`);
  };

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
            <div className="summary">
              <span className="small muted num">{shots.length} photo{shots.length === 1 ? '' : 's'}</span>
              {n('approved') > 0 && <Status kind="approved">{n('approved')} made</Status>}
              {making > 0 && <Status kind="generating">{making} being made</Status>}
              {n('waiting') > 0 && <Status kind="waiting">{n('waiting')} waiting for you</Status>}
              {n('failed') > 0 && <Status kind="failed">{n('failed')} didn't work</Status>}
              {toMake > 0 && <Status kind="missing">{toMake} not made yet</Status>}
            </div>
          </div>
          <div className="btn-row">
            {toMake > 0 && <Button variant="primary" icon="image" onClick={makeMissing}>Make {toMake} missing photo{toMake === 1 ? '' : 's'}</Button>}
            {photos.length > 0 && (
              <Button variant={toMake ? 'default' : 'primary'} icon="image" onClick={() => nav(`/galleries/${gallery.id}/photos/${photos[0].id}`)}>
                View photos
              </Button>
            )}
            {shots.length > 0 && <Button icon="pencil" onClick={() => setUpdating(true)}>Update gallery</Button>}
            <MoreMenu
              items={[
                { label: 'Add a photo to this gallery', onClick: addShot },
                { label: 'Download all its images', onClick: () => downloadTicket({ kind: 'gallery', galleryId: gallery.id }).catch((e) => toast({ message: errMsg(e), kind: 'error' })), disabled: !n('approved') },
                { label: 'Rename gallery', onClick: () => setRenaming(true) },
                { label: 'Remove gallery', onClick: () => setRemoving(true), danger: true },
              ]}
            />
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
            <h2>Add the first photo</h2>
            <p className="muted">Describe one photo you want: where you are, what you're doing, and how it's framed.</p>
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
          title="Make the missing photos"
          confirmLabel={`Make ${missing.shots.filter((s: any) => !s.errors.length).length} photo${missing.shots.filter((s: any) => !s.errors.length).length === 1 ? '' : 's'}`}
          cost={missing.totalUsd}
          onClose={() => setMissing(null)}
          onConfirm={async () => {
            if (!missing.shots.some((s: any) => !s.errors.length)) throw new Error('Nothing can be made yet. Fix the photos listed above first.');
            await post(`/api/galleries/${gallery.id}/generate-missing`, { clientKey: clientKey(), confirm: true });
            await inv(['gallery', gallery.id], ['bootstrap']);
            toast({ message: "Making them now. They appear here as they're ready; you can keep working." });
          }}
        >
          {missing.shots.length === 0 ? (
            <p className="muted">Every photo already has an image, or one on the way.</p>
          ) : (
            <table className="table">
              <thead>
                <tr><th>Photo</th><th>Made with</th><th style={{ textAlign: 'right' }}>Estimate</th></tr>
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

      {updating && (
        <UpdateGallery
          gallery={gallery}
          photoCount={shots.length}
          onClose={() => setUpdating(false)}
          onRemake={async () => setRemake(await get(`/api/galleries/${gallery.id}/remake`))}
        />
      )}

      {remake && (
        <Confirm
          title="Remake every photo"
          confirmLabel={`Remake ${remake.shots.filter((s: any) => !s.errors.length).length} photo${remake.shots.filter((s: any) => !s.errors.length).length === 1 ? '' : 's'}`}
          cost={remake.totalUsd}
          onClose={() => setRemake(null)}
          onConfirm={async () => {
            if (!remake.shots.some((s: any) => !s.errors.length)) throw new Error('Nothing can be made yet. Fix the photos listed above first.');
            await post(`/api/galleries/${gallery.id}/remake`, { clientKey: clientKey(), confirm: true });
            await inv(['gallery', gallery.id], ['bootstrap']);
            toast({ message: "Remaking them now. Each new one takes the old one's place when it's ready; you can keep working." });
          }}
        >
          {remake.shots.length === 0 ? (
            <p className="muted">Every photo is already being made.</p>
          ) : (
            <table className="table">
              <thead>
                <tr><th>Photo</th><th>Made with</th><th style={{ textAlign: 'right' }}>Estimate</th></tr>
              </thead>
              <tbody>
                {remake.shots.map((m: any) => (
                  <tr key={m.shotId}>
                    <td>{shots.find((s) => s.id === m.shotId)?.name}</td>
                    <td>{m.errors.length ? <span style={{ color: 'var(--rejected)' }}>{m.errors[0].message}</span> : m.engineLabel}</td>
                    <td style={{ textAlign: 'right' }}>{m.errors.length ? 'Skipped' : money(m.estimateUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {remake.busy > 0 && <p className="small muted">{remake.busy} already being made {remake.busy === 1 ? 'is' : 'are'} left as {remake.busy === 1 ? 'it is' : 'they are'}.</p>}
          <p className="small muted">Each current image stays until its new one is ready, then goes to the trash (Settings → Trash, for 30 days). Estimates are worst-case.</p>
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
            nav('/');
            toast({ message: 'Gallery moved to trash. Restore it from Settings → Trash within 30 days.' });
          }}
        >
          <p className="muted">
            The gallery, its shots and all their versions move to the trash for 30 days. Queued requests are cancelled; anything already being made still finishes.
          </p>
          <label className="toggle">
            <input type="checkbox" checked={deleteFinished} onChange={(e) => setDeleteFinished(e.target.checked)} />
            <span className="track" />
            <span>Its images ({gallery.finished_count ?? shots.filter((s) => s.status === 'approved').length}) go to the trash too</span>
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
    const r = await post(`/api/galleries/${galleryId}/shots`, { name: 'New photo' });
    await inv(['gallery', galleryId]);
    setBusy(false);
    nav(`/galleries/${galleryId}/shots/${r.shot.id}`);
  };
  if (tile)
    return (
      <button className="tile-img" onClick={add} disabled={busy} style={{ aspectRatio: '2/3', border: '1px dashed var(--hairline)', background: 'transparent', color: 'var(--text-2)', display: 'grid', placeItems: 'center' }}>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Icon name="plus" /> Add a photo</span>
      </button>
    );
  return <Button variant="primary" icon="plus" busy={busy} onClick={add}>Add a photo</Button>;
}

/** The shot's current image: its newest version (Replace makes a newer one). */
export function heroCandidate(s: Shot) {
  const live = s.candidates.filter((c) => c.status !== 'rejected').sort((a, b) => b.version - a.version);
  return live[0] ?? null;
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
  const kind = inflight.length ? 'generating' : waiting ? 'waiting' : s.status;
  // One click does the obvious thing: look at the image, or describe an empty one.
  const open = () => (hero && !waiting ? onView(hero.id) : onSelect());
  return (
    <div className={`tile shot-tile ${kind}`}>
      <button
        className={`tile-img ${selected ? 'selected' : ''}`}
        onClick={open}
        aria-pressed={selected}
        aria-label={hero ? `View ${s.name}` : `${s.name}: ${s.status}`}
        title={hero ? `Version ${hero.version} · ${label(hero.engine_id)}` : undefined}
      >
        <ImgBox src={hero?.url} alt="" ratio={TILE_RATIO} fit="contain">
          {kind !== 'approved' && kind !== 'pending' && <Status kind={kind} onImage />}
          {!hero && !inflight.length && !waiting && (
            <div className="placeholder">
              <span>{s.kind === 'no_person' ? 'No person in this one' : ''}</span>
            </div>
          )}
          {waiting && !hero && <div className="placeholder"><span className="small">Make it on {websiteFor(waiting.engine_id)?.name ?? 'the website'}</span></div>}
          {inflight.length > 0 && (
            <>
              <div className="placeholder" style={{ background: hero ? 'color-mix(in srgb, var(--deep) 70%, transparent)' : undefined, alignContent: 'center', gap: 4 }}>
                <span className="small">Being made with {inflight.map((j) => label(j.engine_id)).join(', ')}…</span>
              </div>
              <div className="progress-line indeterminate"><i /></div>
            </>
          )}
        </ImgBox>
      </button>
      <div className="tile-meta">
        <span className="tile-name">{s.name}</span>
        <IconButton icon="pencil" label={`Edit ${s.name}`} onClick={onSelect} className="btn quiet icon-btn small" />
      </div>
      {failed && s.status === 'failed' && <div className="error-text small">{failed.error_message}</div>}
      {unknown && <div className="error-text small">An earlier request timed out and may have been charged.</div>}
      {waiting && (
        <button className="link-btn small" style={{ textAlign: 'left' }} onClick={onSelect}>
          Waiting for the image from {websiteFor(waiting.engine_id)?.name ?? 'the website'}: continue
        </button>
      )}
    </div>
  );
}

/** The "⋯" menu: the actions you need now and then, out of the way. */
function MoreMenu({ items }: { items: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div ref={ref} className="more-menu">
      <button type="button" className="btn icon-btn" aria-label="More" title="More" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="more" />
      </button>
      {open && (
        <div className="card more-pop" role="menu">
          {items.map((i) => (
            <button key={i.label} role="menuitem" className={`more-item ${i.danger ? 'danger' : ''}`} disabled={i.disabled} onClick={() => { setOpen(false); i.onClick(); }}>
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
