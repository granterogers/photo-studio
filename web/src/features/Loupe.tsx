import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { explainPrompt } from '../../../shared/promptParts';
import { Button, Confirm, ErrorText, IconButton, errMsg, useOnline, useToast } from '../components/ui';
import { clientKey, del, get, money, post } from '../lib/api';
import type { Photo } from '../lib/queries';
import { FeedbackDialog, feedbackSummary } from './Feedback';
import { capture } from '../lib/pointer';

interface LoupeCandidate {
  id: string;
  shot_id: string;
  gallery_id: string;
  gallery_name: string;
  shot_name: string;
  shot_kind: string;
  version: number;
  engine_id: string;
  engine_label: string;
  model_id: string;
  mode: string;
  quality: string;
  aspect: string;
  requested_size: string;
  width: number;
  height: number;
  mime: string;
  bytes: number;
  cost_usd: number;
  cost_is_estimate: boolean;
  final_prompt: string;
  gallery_prompt_snapshot: string;
  shot_prompt_snapshot: string;
  likeness_instruction_version: number | null;
  references_downscaled: { photoId: string; fromWidth: number; toWidth: number; fromBytes: number; toBytes: number }[];
  protected_verified: boolean | null;
  status: 'pending' | 'approved' | 'rejected';
  reject_reasons: string[];
  created_at: string;
  url: string;
  raw_url: string | null;
  finished_id: string | null;
  finished_filename: string | null;
  comparison_group_id: string | null;
}
interface Sibling { id: string; engine_id: string; engine_label: string; model_id: string; status: string; cost_usd: number; url: string; width: number; height: number; version: number }
interface Detail { candidate: LoupeCandidate; references: Photo[]; siblings: Sibling[]; feedback?: { id: string; reasons: string[]; note: string }[] }

type View = { s: number; x: number; y: number };
const MIN = 1;
const MAX = 12;

/** The review screen: one generated image, large, with zoom and pan, and Reject / Try again / Approve. */
export function Loupe() {
  const { candidateId } = useParams();
  const [search, setSearch] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const online = useOnline();
  const detail = useQuery({ queryKey: ['candidate', candidateId], queryFn: () => get<Detail>(`/api/candidates/${candidateId}`) });
  const [view, setView] = useState<View>({ s: 1, x: 0, y: 0 });
  const [details, setDetails] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tryAgain, setTryAgain] = useState<{ estimate: number; blocked?: string } | null>(null);
  const [wrong, setWrong] = useState(false);
  const oneToOne = useRef<() => void>(() => {});

  const d = detail.data;
  const c = d?.candidate;
  const refs = d?.references ?? [];
  const grid = !!d && d.siblings.length > 1 && search.get('view') !== 'single';
  useEffect(() => {
    setView({ s: 1, x: 0, y: 0 });
    setError(null);
  }, [candidateId]);

  const close = useCallback(() => (c ? nav(`/galleries/${c.gallery_id}/photos/${c.id}`) : nav('/')), [c, nav]);

  const refresh = () => qc.invalidateQueries({ predicate: (q) => ['candidate', 'pending', 'gallery', 'galleries', 'bootstrap', 'finished'].includes(String(q.queryKey[0])) });

  /** Delete: into the trash (Undo, or Settings → Trash for 30 days). */
  const remove = async (id = c?.id) => {
    if (!id || busy) return;
    setBusy('delete');
    setError(null);
    try {
      await del(`/api/candidates/${id}`);
      await refresh();
      toast({
        message: 'Deleted.',
        action: {
          label: 'Undo',
          run: async () => {
            try {
              await post(`/api/candidates/${id}/restore`);
              await refresh();
            } catch (e) {
              toast({ message: errMsg(e), kind: 'error' });
            }
          },
        },
      });
      if (!grid && c) nav(`/galleries/${c.gallery_id}`, { replace: true });
    } catch (e) {
      setError(errMsg(e));
    }
    setBusy(null);
  };

  const openReplace = async () => {
    if (!c || busy) return;
    try {
      const r = await post<{ plans: { estimateUsd: number; errors: { message: string }[] }[] }>(`/api/shots/${c.shot_id}/plan`, { engineIds: [c.engine_id], replaces: c.id });
      const plan = r.plans[0];
      // Free: nothing to confirm, just make it.
      if (plan.estimateUsd === 0 && !plan.errors.length) {
        await post(`/api/shots/${c.shot_id}/generate`, { engineIds: [c.engine_id], clientKey: clientKey(), replaces: c.id });
        await refresh();
        toast({ message: `Making a new one with ${c.engine_label}. It takes this one's place when it's ready.` });
        return;
      }
      setTryAgain({ estimate: plan.estimateUsd, blocked: plan.errors[0]?.message });
    } catch (e) {
      setError(errMsg(e));
    }
  };

  // Keyboard: + - 0 zoom, 1:1 with Shift+1, I details, G engines, Delete deletes, Esc closes.
  // The handler is swapped in a layout effect (before paint) and the listener only ever calls the latest
  // one, so a key pressed the instant a new image appears can never act on the previous image.
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  useLayoutEffect(() => {
    keyHandler.current = (e: KeyboardEvent) => {
      if (tryAgain || wrong || (e.target as HTMLElement).closest('input, textarea, select, [role=dialog]:not(.loupe)')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      if (e.repeat) return;
      if (k === 'Escape') return details ? setDetails(false) : close();
      if (k === 'i') return setDetails((v) => !v);
      if (k === 'g' && d && d.siblings.length > 1) return setSearch(grid ? { view: 'single' } : {}, { replace: true });
      if (k === '+' || k === '=') return setView((v) => clamp({ ...v, s: v.s * 1.25 }));
      if (k === '-') return setView((v) => clamp({ ...v, s: v.s / 1.25 }));
      if (k === '0') return setView({ s: 1, x: 0, y: 0 });
      if (k === '1' && e.shiftKey) return oneToOne.current();
      if (k === 'Delete' && c && window.location.pathname.split('/').pop() === c.id) return void remove();
    };
  });
  useEffect(() => {
    const down = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []);

  if (detail.isError)
    return (
      <div className="loupe" role="dialog" aria-label="Likeness loupe">
        <div className="loupe-top"><IconButton icon="close" label="Close loupe" onClick={() => nav(-1)} /></div>
        <div className="empty" style={{ padding: 32 }}><h2>That image isn't available</h2><p className="muted">{errMsg(detail.error)}</p><Link to="/">Back to Reference photos</Link></div>
        <div />
      </div>
    );

  return (
    <div className="loupe" role="dialog" aria-modal="true" aria-label="Likeness loupe" data-candidate={c?.id ?? ''}>
      <div className="loupe-top">
        <IconButton icon="close" label="Close loupe (Esc)" onClick={close} />
        <div className="crumb">
          {c ? (<><span className="muted">{c.gallery_name} / </span><strong>{c.shot_name}</strong><span className="muted"> · v{c.version}</span></>) : <span className="muted">Loading…</span>}
        </div>
        <div className="btn-row" style={{ flexWrap: 'nowrap', marginLeft: 'auto' }}>
          <IconButton icon="info" label="Details (I)" aria-pressed={details} onClick={() => setDetails(!details)} />
        </div>
      </div>

      {!d || !c ? (
        <div className="loupe-stage" aria-busy="true"><div className="loupe-pane" /></div>
      ) : grid ? (
        <CompareGrid d={d} onOpen={(id) => { nav(`/review/${id}?view=single`, { replace: true }); }} onDelete={(id) => remove(id)} busy={!!busy} />
      ) : (
        <Stage
          c={c}
          view={view}
          setView={setView}
          oneToOne={oneToOne}
          details={details ? <DetailsPanel c={c} refs={refs} onClose={() => setDetails(false)} /> : null}
        />
      )}

      <div className="loupe-bottom">
        {c && !grid && (
          <div className="loupe-tools">
            <div className="loupe-zoom" role="group" aria-label="Zoom">
              <IconButton icon="minus" label="Zoom out (−)" onClick={() => setView((v) => clamp({ ...v, s: v.s / 1.25 }))} />
              <span className="readout" aria-live="polite">{Math.round(view.s * 100)}%</span>
              <IconButton icon="plus" label="Zoom in (+)" onClick={() => setView((v) => clamp({ ...v, s: v.s * 1.25 }))} />
              <Button size="small" variant="quiet" onClick={() => oneToOne.current()}>1:1</Button>
              <Button size="small" variant="quiet" onClick={() => setView({ s: 1, x: 0, y: 0 })} kbd="0">Fit</Button>
            </div>
            {d && d.siblings.length > 1 && (
              <Button size="small" icon="compare" onClick={() => setSearch({}, { replace: true })} kbd="G">All {d.siblings.length} engines</Button>
            )}
          </div>
        )}
        {c && grid && (
          <div className="loupe-tools">
            <span className="small muted">Same photos and prompts sent to {d!.siblings.length} engines. Open one to look at it closely.</span>
          </div>
        )}

        {c && (
          <div className="loupe-actions">
            <div style={{ display: 'grid', gap: 6, minWidth: 0 }}>
              {!grid && !!d?.feedback?.length && <span className="small muted" style={{ overflowWrap: 'anywhere' }}>Your feedback: {feedbackSummary(d.feedback)}</span>}
              {error && <ErrorText>{error}</ErrorText>}
            </div>
            {!grid && (
              <div className="loupe-decide">
                <Button size="large" icon="flag" disabled={!!busy} onClick={() => setWrong(true)}>What's wrong?</Button>
                <Button size="large" icon="retry" disabled={!!busy || !online} onClick={openReplace}>Replace</Button>
                <Button size="large" variant="reject" icon="trash" busy={busy === 'delete'} disabled={!!busy} onClick={() => remove()}>Delete</Button>
              </div>
            )}
          </div>
        )}
      </div>

      {tryAgain && c && (
        <Confirm
          title="Replace this photo?"
          confirmLabel="Make a new one"
          cost={tryAgain.estimate}
          onClose={() => setTryAgain(null)}
          onConfirm={async () => {
            if (tryAgain.blocked) throw new Error(tryAgain.blocked);
            await post(`/api/shots/${c.shot_id}/generate`, { engineIds: [c.engine_id], clientKey: clientKey(), replaces: c.id });
            await refresh();
            toast({ message: `Making a new one with ${c.engine_label}. It takes this one's place when it's ready.` });
          }}
        >
          <p className="muted">
            Sends the shot to {c.engine_label} again with the same photos and prompt{d?.feedback?.length ? ', plus your feedback on this one' : ''}. This one stays until the
            new one is ready, then goes to the trash.
          </p>
          {!d?.feedback?.length && (
            <p className="small muted">
              Something wrong with this one?{' '}
              <button type="button" className="link-btn" onClick={() => { setTryAgain(null); setWrong(true); }}>Say what's wrong</button> and the new one fixes it.
            </p>
          )}
          {tryAgain.blocked && <ErrorText>{tryAgain.blocked}</ErrorText>}
        </Confirm>
      )}
      {wrong && c && (
        <FeedbackDialog
          target={{ id: c.id, shot_id: c.shot_id, engine_id: c.engine_id, shotName: c.shot_name }}
          onClose={() => setWrong(false)}
          onSaved={async (replaced) => {
            await refresh();
            toast({
              message: replaced
                ? `Thanks. Making a new one with ${c.engine_label} that fixes it; it takes this one's place when it's ready.`
                : 'Thanks. Photo Studio will avoid this in your future photos.',
            });
          }}
        />
      )}
    </div>
  );
}

const clamp = (v: View): View => {
  const s = Math.max(MIN, Math.min(MAX, v.s));
  return s === MIN ? { s, x: 0, y: 0 } : { ...v, s };
};

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** Fit an image to a pane, leaving a small margin. */
const fit = (pane: { w: number; h: number }, img: { w: number; h: number }) => (img.w && img.h && pane.w ? Math.min((pane.w - 24) / img.w, (pane.h - 24) / img.h) : 0);

function Stage({
  c, view, setView, oneToOne, details,
}: {
  c: LoupeCandidate;
  view: View;
  setView: React.Dispatch<React.SetStateAction<View>>;
  oneToOne: React.MutableRefObject<() => void>;
  details: React.ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const pane = useSize(paneRef);
  const cand = { w: c.width, h: c.height };
  const base = fit(pane, cand);
  oneToOne.current = () => base && setView((v) => ({ ...v, s: Math.max(MIN, Math.min(MAX, 1 / base)) }));

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ x: number; y: number; ox: number; oy: number; t: number; moved: boolean; pinch?: { d: number; s: number }; touch: boolean } | null>(null);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = (e.target as HTMLElement).closest('.loupe-pane')?.getBoundingClientRect();
      setView((v) => {
        const s = Math.max(MIN, Math.min(MAX, v.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
        if (s === MIN) return { s, x: 0, y: 0 };
        if (!rect) return { ...v, s };
        // zoom toward the cursor
        const cx = e.clientX - rect.left - rect.width / 2;
        const cy = e.clientY - rect.top - rect.height / 2;
        const k = s / v.s;
        return { s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [setView]);

  const handlers = {
    onPointerDown: (e: React.PointerEvent) => {
      capture(e.currentTarget, e.pointerId);
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const touch = e.pointerType !== 'mouse';
      if (pointers.current.size === 2) {
        const [a, b] = [...pointers.current.values()];
        gesture.current = { ...gesture.current!, moved: true, pinch: { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.s } };
        return;
      }
      gesture.current = { x: e.clientX, y: e.clientY, ox: view.x, oy: view.y, t: Date.now(), moved: false, touch };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const g = gesture.current;
      if (!g || !pointers.current.has(e.pointerId)) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      if (Math.hypot(dx, dy) > 8 && !g.moved) g.moved = true;
      if (g.pinch && pointers.current.size === 2) {
        const [a, b] = [...pointers.current.values()];
        const s = (g.pinch.s * Math.hypot(a.x - b.x, a.y - b.y)) / g.pinch.d;
        setView((v) => clamp({ ...v, s }));
      } else if (view.s > 1) {
        setView((v) => ({ ...v, x: g.ox + dx, y: g.oy + dy }));
      }
    },
    onPointerUp: (e: React.PointerEvent) => {
      pointers.current.delete(e.pointerId);
      if (!pointers.current.size) gesture.current = null;
    },
    onPointerCancel: (e: React.PointerEvent) => {
      pointers.current.delete(e.pointerId);
      gesture.current = null;
    },
    onDoubleClick: () => setView((v) => (v.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 })),
  };

  const imgStyle = (scale: number, img: { w: number; h: number }, dx = 0): React.CSSProperties => ({
    width: img.w * scale * view.s,
    height: img.h * scale * view.s,
    transform: `translate(calc(-50% + ${view.x + dx}px), calc(-50% + ${view.y}px))`,
    visibility: scale ? 'visible' : 'hidden',
  });
  return (
    <div className="loupe-stage" ref={stage}>
      <div className="loupe-pane" ref={paneRef} {...handlers} aria-label={`Generated image by ${c.engine_label}`} role="img">
        <img src={c.url} alt="" style={imgStyle(base, cand)} draggable={false} />
        <div className="loupe-label">Generated<span className="muted">{c.engine_label} · {c.model_id} · {money(c.cost_usd)}</span></div>
      </div>
      {details}
    </div>
  );
}

function CompareGrid({ d, onOpen, onDelete, busy }: { d: Detail; onOpen: (id: string) => void; onDelete: (id: string) => void; busy: boolean }) {
  return (
    <div className="compare-grid" style={{ minHeight: 0 }}>
      {d.siblings.map((s) => (
        <div key={s.id} className="compare-tile">
          <button className="img" onClick={() => onOpen(s.id)} aria-label={`Open ${s.engine_label}`}>
            <img src={s.url} alt="" />
          </button>
          <div className="tile-meta">
            <span className="tile-name">{s.engine_label}</span>
            <span className="small num">{money(s.cost_usd)}</span>
          </div>
          <div className="tile-meta">
            <span className="xs muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.model_id} · v{s.version}</span>
            <Button size="small" variant="quiet" icon="trash" disabled={busy} onClick={() => onDelete(s.id)}>Delete</Button>
          </div>
        </div>
      ))}
    </div>
  );
}

function DetailsPanel({ c, refs, onClose }: { c: LoupeCandidate; refs: Photo[]; onClose: () => void }) {
  return (
    <aside className="loupe-details" aria-label="Image details">
      <div className="side-head">
        <h2>Details</h2>
        <IconButton icon="close" label="Close details" onClick={onClose} />
      </div>
      <div className="side-body">
        <dl className="kv">
          <dt>Engine</dt><dd>{c.engine_label}</dd>
          <dt>Model</dt><dd>{c.model_id}</dd>
          <dt>Mode</dt><dd>{c.mode === 'edit_photo' ? 'Edit a real photo' : 'New scene'}</dd>
          <dt>Quality</dt><dd>{c.quality}</dd>
          <dt>Size</dt><dd>{c.width} × {c.height} ({c.requested_size} requested)</dd>
          <dt>File</dt><dd>{c.mime.replace('image/', '').toUpperCase()} · {(c.bytes / 1024 / 1024).toFixed(1)} MB</dd>
          <dt>Cost</dt><dd>{money(c.cost_usd)}{c.cost_is_estimate ? ' (estimate)' : ''}</dd>
          <dt>Created</dt><dd>{new Date(c.created_at).toLocaleString()}</dd>
          <dt>Likeness text</dt><dd>{c.likeness_instruction_version ? `Version ${c.likeness_instruction_version}` : 'Not used'}</dd>
          {c.protected_verified !== null && (<><dt>Protected area</dt><dd>{c.protected_verified ? 'Protected area verified' : 'Not verified'}</dd></>)}
        </dl>
        {refs.length > 0 && (
          <div className="field">
            <span className="label">Photos sent</span>
            <div className="sent-list">
              {refs.map((r, i) => (
                <div key={r.id} className={`sent-item ${i === 0 ? 'primary' : ''}`}>
                  <div className="img"><img src={r.thumb_url} alt="" /></div>
                  <div className="cap"><strong>Image {i + 1}</strong> — {c.mode === 'edit_photo' && i === 0 ? 'photo to edit' : i === 0 ? 'primary' : 'supporting'}</div>
                </div>
              ))}
            </div>
            {c.references_downscaled.length > 0 && <p className="hint">Downscaled to fit the engine's limits: {c.references_downscaled.map((r) => `${r.fromWidth}px to ${r.toWidth}px wide`).join(', ')}.</p>}
          </div>
        )}
        <div className="field">
          <span className="label">Prompt used</span>
          <p className="hint" style={{ marginTop: 0 }}>Your words, in full, with what Photo Studio added around them marked as added.</p>
          <div className="prompt-parts">
            {explainPrompt(c.final_prompt, c.gallery_prompt_snapshot, c.shot_prompt_snapshot).map((p, i) => (
              <div key={i} className={`prompt-part ${p.source}`}>
                <span className="xs">{p.source === 'added' ? `Added by Photo Studio: ${p.label.charAt(0).toLowerCase()}${p.label.slice(1)}` : p.label}</span>
                <div className="prompt-block">{p.text}</div>
              </div>
            ))}
          </div>
          <details className="small">
            <summary>Exact text sent, as one block</summary>
            <div className="prompt-block">{c.final_prompt}</div>
          </details>
        </div>
        <div className="xs muted">Shortcuts: + − 0 zoom · Shift+1 actual size · G engines · I details · Delete deletes · Esc closes</div>
      </div>
    </aside>
  );
}
