import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { REJECT_REASONS } from '../../../shared/constants';
import { explainPrompt } from '../../../shared/promptParts';
import { Button, Confirm, ErrorText, IconButton, Status, errMsg, useOnline, useToast } from '../components/ui';
import { clientKey, get, money, post } from '../lib/api';
import { usePending, type Photo } from '../lib/queries';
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
interface Detail { candidate: LoupeCandidate; references: Photo[]; siblings: Sibling[] }

type View = { s: number; x: number; y: number };
const MIN = 1;
const MAX = 12;

/** The Likeness Loupe: a candidate beside a real photo, at matched scale, with synchronized zoom and pan. */
export function Loupe() {
  const { candidateId } = useParams();
  const [search, setSearch] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const online = useOnline();
  const detail = useQuery({ queryKey: ['candidate', candidateId], queryFn: () => get<Detail>(`/api/candidates/${candidateId}`) });
  const pending = usePending();
  const [refId, setRefId] = useState<string | null>(null);
  const [view, setView] = useState<View>({ s: 1, x: 0, y: 0 });
  const [flip, setFlip] = useState(false);
  const [details, setDetails] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tryAgain, setTryAgain] = useState<{ estimate: number; blocked?: string } | null>(null);
  const [swipe, setSwipe] = useState(0);
  const oneToOne = useRef<() => void>(() => {});

  const d = detail.data;
  const c = d?.candidate;
  const refs = d?.references ?? [];
  const ref = refs.find((r) => r.id === refId) ?? refs[0];
  const grid = !!d && d.siblings.length > 1 && search.get('view') !== 'single';
  useEffect(() => {
    setRefId(null);
    setView({ s: 1, x: 0, y: 0 });
    setError(null);
  }, [candidateId]);

  // Pending queue for ←/→: the current shot's pending versions first, then the rest in gallery order.
  const queue = useMemo(() => {
    const list = pending.data ?? [];
    if (!c) return list;
    return [...list.filter((p) => p.shot_id === c.shot_id), ...list.filter((p) => p.shot_id !== c.shot_id)];
  }, [pending.data, c]);
  const idx = queue.findIndex((p) => p.id === candidateId);
  const nextId = (dir: 1 | -1) => {
    if (!queue.length) return null;
    // Read the id from the address bar, not this render: a quick second key press can arrive before
    // React has re-rendered for the first one.
    const current = window.location.pathname.split('/').pop() ?? candidateId;
    const at = queue.findIndex((p) => p.id === current);
    if (at === -1) return queue[0]?.id ?? null;
    const n = queue[at + dir];
    return n ? n.id : null;
  };
  const go = (id: string | null) => id && nav(`/review/${id}`, { replace: true });
  const close = useCallback(() => (c ? nav(`/galleries/${c.gallery_id}/shots/${c.shot_id}`) : nav('/library')), [c, nav]);

  const refresh = () => qc.invalidateQueries({ predicate: (q) => ['candidate', 'pending', 'gallery', 'bootstrap', 'finished'].includes(String(q.queryKey[0])) });

  const decide = async (kind: 'approve' | 'reject', reasons: string[] = [], id = c?.id) => {
    if (!id || busy) return;
    setBusy(kind);
    setError(null);
    const after = queue.filter((p) => p.id !== id);
    const next = after.find((p) => p.shot_id === c?.shot_id) ?? after[0];
    try {
      if (kind === 'approve') await post(`/api/candidates/${id}/approve`);
      else await post(`/api/candidates/${id}/reject`, { reasons });
      await refresh();
      toast({
        message: kind === 'approve' ? 'Approved. Copied to Approved images.' : reasons.length ? `Rejected: ${reasons.map((r) => REJECT_REASONS.find((x) => x.id === r)?.label.toLowerCase()).join(', ')}.` : 'Rejected.',
        action: {
          label: 'Undo',
          run: async () => {
            try {
              await post(`/api/candidates/${id}/undo`);
              await refresh();
              nav(`/review/${id}`, { replace: true });
            } catch (e) {
              toast({ message: errMsg(e), kind: 'error' });
            }
          },
        },
      });
      if (grid) {
        // stay on the comparison; tiles update in place
      } else if (next) nav(`/review/${next.id}`, { replace: true });
    } catch (e) {
      setError(errMsg(e));
    }
    setBusy(null);
  };

  const openTryAgain = async () => {
    if (!c || busy) return;
    try {
      const r = await post<{ plans: { estimateUsd: number; errors: { message: string }[] }[] }>(`/api/shots/${c.shot_id}/plan`, { engineIds: [c.engine_id] });
      setTryAgain({ estimate: r.plans[0].estimateUsd, blocked: r.plans[0].errors[0]?.message });
    } catch (e) {
      setError(errMsg(e));
    }
  };

  // Keyboard: A approve, T try again, R reject, 1–7 reasons, ←/→ pending, Space hold = flip, + - 0 zoom, 1:1 with "1".
  // The handler is swapped in a layout effect (before paint) and the listener only ever calls the latest
  // one, so a key pressed the instant a new image appears can never act on the previous image.
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  useLayoutEffect(() => {
    keyHandler.current = (e: KeyboardEvent) => {
      if (tryAgain || (e.target as HTMLElement).closest('input, textarea, select, [role=dialog]:not(.loupe)')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      if (k === ' ') {
        e.preventDefault();
        if (!e.repeat) setFlip(true);
        return;
      }
      if (e.repeat) return;
      if (k === 'Escape') return details ? setDetails(false) : close();
      if (k === 'ArrowRight') return go(nextId(1));
      if (k === 'ArrowLeft') return go(nextId(-1));
      if (k === 'i') return setDetails((v) => !v);
      if (k === 'g' && d && d.siblings.length > 1) return setSearch(grid ? { view: 'single' } : {}, { replace: true });
      if (k === '+' || k === '=') return setView((v) => clamp({ ...v, s: v.s * 1.25 }));
      if (k === '-') return setView((v) => clamp({ ...v, s: v.s / 1.25 }));
      if (k === '0') return setView({ s: 1, x: 0, y: 0 });
      if (k === '1' && e.shiftKey) return oneToOne.current();
      if (!c || c.status !== 'pending') return;
      // Decide only on the image whose address is showing.
      if (window.location.pathname.split('/').pop() !== c.id) return;
      if (k === 'a' || k === 'A') return void decide('approve');
      if (k === 'r' || k === 'R') return void decide('reject');
      if (k === 't' || k === 'T') return void openTryAgain();
      const n = Number(k);
      if (n >= 1 && n <= REJECT_REASONS.length) return void decide('reject', [REJECT_REASONS[n - 1].id]);
    };
  });
  useEffect(() => {
    const down = (e: KeyboardEvent) => keyHandler.current(e);
    const up = (e: KeyboardEvent) => e.key === ' ' && setFlip(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  if (detail.isError)
    return (
      <div className="loupe" role="dialog" aria-label="Likeness loupe">
        <div className="loupe-top"><IconButton icon="close" label="Close loupe" onClick={() => nav(-1)} /></div>
        <div className="empty" style={{ padding: 32 }}><h2>That image isn't available</h2><p className="muted">{errMsg(detail.error)}</p><Link to="/library">Back to Core photos</Link></div>
        <div />
      </div>
    );

  const position = idx >= 0 ? `${idx + 1} of ${queue.length} to review` : queue.length ? `${queue.length} to review` : 'Nothing else to review';
  return (
    <div className="loupe" role="dialog" aria-modal="true" aria-label="Likeness loupe" data-candidate={c?.id ?? ''}>
      <div className="loupe-top">
        <IconButton icon="close" label="Close loupe (Esc)" onClick={close} />
        <div className="crumb">
          {c ? (<><span className="muted">{c.gallery_name} / </span><strong>{c.shot_name}</strong><span className="muted"> · v{c.version}</span></>) : <span className="muted">Loading…</span>}
        </div>
        <span className="small muted num hide-narrow" style={{ marginLeft: 'auto' }}>{position}</span>
        <div className="btn-row" style={{ flexWrap: 'nowrap', marginLeft: idx >= 0 ? 0 : 'auto' }}>
          <IconButton icon="left" label="Previous to review (←)" disabled={!nextId(-1)} onClick={() => go(nextId(-1))} />
          <IconButton icon="right" label="Next to review (→)" disabled={!nextId(1)} onClick={() => go(nextId(1))} />
          <IconButton icon="info" label="Details (I)" aria-pressed={details} onClick={() => setDetails(!details)} />
        </div>
      </div>

      {!d || !c ? (
        <div className="loupe-stage" aria-busy="true"><div className="loupe-pane" /><div className="split-line" /><div className="loupe-pane ref-pane" /></div>
      ) : grid ? (
        <CompareGrid d={d} reference={ref} onOpen={(id) => { nav(`/review/${id}?view=single`, { replace: true }); }} onDecide={(id, k) => decide(k, [], id)} busy={!!busy} />
      ) : (
        <Stage
          c={c}
          reference={ref}
          view={view}
          setView={setView}
          flip={flip}
          setFlip={setFlip}
          swipe={swipe}
          setSwipe={setSwipe}
          oneToOne={oneToOne}
          onSwipe={(dir) => c.status === 'pending' && decide(dir === 'right' ? 'approve' : 'reject')}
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
              <Button
                size="small"
                variant="quiet"
                icon="flip"
                className="hide-narrow"
                aria-pressed={flip}
                onPointerDown={() => setFlip(true)}
                onPointerUp={() => setFlip(false)}
                onPointerLeave={() => setFlip(false)}
                kbd="Space"
              >
                Hold to flip
              </Button>
            </div>
            {refs.length > 0 && (
              <div className="loupe-refs" role="group" aria-label="Reference photos sent with this image">
                <span className="xs muted hide-narrow" style={{ marginRight: 4 }}>Compare with</span>
                {refs.map((r, i) => (
                  <button key={r.id} className="ref" aria-pressed={r.id === ref?.id} onClick={() => setRefId(r.id)} title={`${i === 0 ? 'Primary' : `Supporting ${i}`}: ${r.original_filename}`} aria-label={`${i === 0 ? 'Primary photo' : `Supporting photo ${i}`}, ${r.original_filename}`}>
                    <img src={r.thumb_url} alt="" />
                  </button>
                ))}
              </div>
            )}
            {d && d.siblings.length > 1 && (
              <Button size="small" icon="compare" onClick={() => setSearch({}, { replace: true })} kbd="G">All {d.siblings.length} engines</Button>
            )}
          </div>
        )}
        {c && grid && (
          <div className="loupe-tools">
            <span className="small muted">Same photos and prompts sent to {d!.siblings.length} engines. Open one to check it closely against your photos.</span>
          </div>
        )}

        {c && (
          <div className="loupe-actions">
            <div style={{ display: 'grid', gap: 6, minWidth: 0 }}>
              {c.status === 'pending' && !grid ? (
                <>
                  <span className="xs muted">Not quite you? One tap rejects with a reason.</span>
                  <div className="chips" role="group" aria-label="Reject with a reason">
                    {REJECT_REASONS.map((r, i) => (
                      <button key={r.id} className="chip" disabled={!!busy} onClick={() => decide('reject', [r.id])} title={`Reject: ${r.label} (${i + 1})`}>
                        {r.label}
                      </button>
                    ))}
                  </div>
                </>
              ) : c.status !== 'pending' ? (
                <span className="small">
                  <Status kind={c.status} /> {c.status === 'rejected' && c.reject_reasons.length > 0 && <span className="muted">· {c.reject_reasons.map((r) => REJECT_REASONS.find((x) => x.id === r)?.label).join(', ')}</span>}
                  {c.finished_filename && <span className="muted"> · {c.finished_filename}</span>}
                </span>
              ) : <span />}
              {error && <ErrorText>{error}</ErrorText>}
            </div>
            {!grid && (
              <div className="loupe-decide">
                {c.status === 'pending' ? (
                  <>
                    <Button size="large" variant="reject" icon="close" busy={busy === 'reject'} disabled={!!busy} onClick={() => decide('reject')} kbd="R">Reject</Button>
                    <Button size="large" icon="retry" disabled={!!busy || !online} onClick={openTryAgain} kbd="T">Try again</Button>
                    <Button size="large" variant="approve" icon="check" busy={busy === 'approve'} disabled={!!busy} onClick={() => decide('approve')} kbd="A">Approve</Button>
                  </>
                ) : (
                  <>
                    <Button size="large" icon="undo" onClick={async () => {
                      try { await post(`/api/candidates/${c.id}/undo`); await refresh(); } catch (e) { setError(errMsg(e)); }
                    }}>Undo decision</Button>
                    {nextId(1) && <Button size="large" variant="review" onClick={() => go(nextId(1))}>Next to review</Button>}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {tryAgain && c && (
        <Confirm
          title="Try again with the same settings?"
          confirmLabel="Make another version"
          cost={tryAgain.estimate}
          onClose={() => setTryAgain(null)}
          onConfirm={async () => {
            if (tryAgain.blocked) throw new Error(tryAgain.blocked);
            await post(`/api/shots/${c.shot_id}/generate`, { engineIds: [c.engine_id], clientKey: clientKey() });
            await refresh();
            toast({ message: `Making another version with ${c.engine_label}.` });
          }}
        >
          <p className="muted">Sends the shot to {c.engine_label} again with the same photos and prompts. This version stays as it is until you decide.</p>
          {tryAgain.blocked && <ErrorText>{tryAgain.blocked}</ErrorText>}
        </Confirm>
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
  c, reference, view, setView, flip, setFlip, swipe, setSwipe, oneToOne, onSwipe, details,
}: {
  c: LoupeCandidate;
  reference?: Photo;
  view: View;
  setView: React.Dispatch<React.SetStateAction<View>>;
  flip: boolean;
  setFlip: (v: boolean) => void;
  swipe: number;
  setSwipe: (n: number) => void;
  oneToOne: React.MutableRefObject<() => void>;
  onSwipe: (dir: 'left' | 'right') => void;
  details: React.ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const leftPane = useRef<HTMLDivElement>(null);
  const pane = useSize(leftPane);
  const cand = { w: c.width, h: c.height };
  const refImg = reference ? { w: reference.width, h: reference.height } : cand;
  // Matched scale: both images are fitted to the same pane height, so a head-and-shoulders photo and a
  // head-and-shoulders candidate show the face at about the same size; zoom and pan then move both together.
  const base = Math.min(fit(pane, cand), fit(pane, refImg) * (refImg.h / cand.h) || Infinity);
  const baseRef = base * (cand.h / refImg.h);
  oneToOne.current = () => base && setView((v) => ({ ...v, s: Math.max(MIN, Math.min(MAX, 1 / base)) }));

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ x: number; y: number; ox: number; oy: number; t: number; moved: boolean; pinch?: { d: number; s: number }; touch: boolean } | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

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
        clearTimeout(holdTimer.current);
        const [a, b] = [...pointers.current.values()];
        gesture.current = { ...gesture.current!, moved: true, pinch: { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.s } };
        return;
      }
      gesture.current = { x: e.clientX, y: e.clientY, ox: view.x, oy: view.y, t: Date.now(), moved: false, touch };
      // press and hold (touch) flips to the reference
      if (touch) holdTimer.current = setTimeout(() => !gesture.current?.moved && setFlip(true), 280);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const g = gesture.current;
      if (!g || !pointers.current.has(e.pointerId)) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      if (Math.hypot(dx, dy) > 8 && !g.moved) {
        g.moved = true;
        clearTimeout(holdTimer.current);
      }
      if (g.pinch && pointers.current.size === 2) {
        const [a, b] = [...pointers.current.values()];
        const s = (g.pinch.s * Math.hypot(a.x - b.x, a.y - b.y)) / g.pinch.d;
        setView((v) => clamp({ ...v, s }));
      } else if (view.s > 1) {
        setView((v) => ({ ...v, x: g.ox + dx, y: g.oy + dy }));
      } else if (g.touch && Math.abs(dx) > Math.abs(dy)) {
        setSwipe(dx);
      }
    },
    onPointerUp: (e: React.PointerEvent) => {
      pointers.current.delete(e.pointerId);
      clearTimeout(holdTimer.current);
      setFlip(false);
      const g = gesture.current;
      if (g && !g.pinch && g.touch && view.s === 1 && Math.abs(swipe) > 90) onSwipe(swipe > 0 ? 'right' : 'left');
      setSwipe(0);
      if (!pointers.current.size) gesture.current = null;
    },
    onPointerCancel: (e: React.PointerEvent) => {
      pointers.current.delete(e.pointerId);
      clearTimeout(holdTimer.current);
      setFlip(false);
      setSwipe(0);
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
  const showRef = flip && reference;
  return (
    <div className="loupe-stage" ref={stage}>
      <div className="loupe-pane" ref={leftPane} {...handlers} aria-label={`Generated image by ${c.engine_label}. Hold Space to flip to your photo.`} role="img">
        {showRef ? (
          <img src={reference.preview_url} alt="" style={imgStyle(baseRef, refImg)} draggable={false} />
        ) : (
          <img src={c.url} alt="" style={imgStyle(base, cand, swipe * 0.6)} draggable={false} />
        )}
        {showRef && <div className="loupe-flip-note">Your photo</div>}
        {swipe > 40 && <div className="swipe-hint right">Approve</div>}
        {swipe < -40 && <div className="swipe-hint left">Reject</div>}
        <div className="loupe-label">{showRef ? 'Your photo' : <>Generated<span className="muted">{c.engine_label} · {c.model_id} · {money(c.cost_usd)}</span></>}</div>
      </div>
      <div className="split-line" />
      <div className="loupe-pane ref-pane" {...handlers} role="img" aria-label="Your reference photo">
        {reference ? (
          <img src={reference.preview_url} alt="" style={imgStyle(baseRef, refImg)} draggable={false} />
        ) : (
          <div className="placeholder" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'var(--text-2)' }}>
            {c.shot_kind === 'no_person' ? 'No person in this shot, so there is no reference.' : 'No reference photo.'}
          </div>
        )}
        {reference && <div className="loupe-label">Your photo<span className="muted">{reference.original_filename}</span></div>}
      </div>
      {details}
    </div>
  );
}

function CompareGrid({ d, reference, onOpen, onDecide, busy }: { d: Detail; reference?: Photo; onOpen: (id: string) => void; onDecide: (id: string, k: 'approve' | 'reject') => void; busy: boolean }) {
  return (
    <div className="compare-grid" style={{ minHeight: 0 }}>
      {reference && (
        <div className="compare-tile reference">
          <div className="img" style={{ cursor: 'default' }}><img src={reference.preview_url} alt="Your primary photo" /></div>
          <div className="tile-meta"><span className="tile-name">Your photo</span><span className="xs muted">Primary reference</span></div>
        </div>
      )}
      {d.siblings.map((s) => (
        <div key={s.id} className="compare-tile">
          <button className="img" onClick={() => onOpen(s.id)} aria-label={`Open ${s.engine_label} in the loupe`}>
            <img src={s.url} alt="" />
          </button>
          <div className="tile-meta">
            <span className="tile-name">{s.engine_label}</span>
            <span className="small num">{money(s.cost_usd)}</span>
          </div>
          <div className="tile-meta">
            <span className="xs muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.model_id} · v{s.version}</span>
            {s.status === 'pending' ? (
              <div className="btn-row" style={{ flexWrap: 'nowrap' }}>
                <Button size="small" variant="quiet" disabled={busy} onClick={() => onDecide(s.id, 'reject')}>Reject</Button>
                <Button size="small" disabled={busy} onClick={() => onDecide(s.id, 'approve')}>Approve</Button>
              </div>
            ) : (
              <Status kind={s.status} />
            )}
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
        <div className="xs muted">Shortcuts: A approve · R reject · 1–7 reject with a reason · T try again · ← → move · Space flip · + − 0 zoom · Shift+1 actual size · G engines · I details</div>
      </div>
    </aside>
  );
}
