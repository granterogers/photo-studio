import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Confirm, ErrorText, Icon, IconButton, Status, errMsg, useOnline, useToast } from '../components/ui';
import { clientKey, post } from '../lib/api';
import { useInvalidate, type Candidate, type Gallery, type Shot } from '../lib/queries';

export type ViewerPhoto = Candidate & { shot: Shot };

/** Every photo in the gallery, in shot order (versions oldest first). Rejected ones are left out. */
export function viewerPhotos(shots: Shot[]): ViewerPhoto[] {
  return shots.flatMap((s) =>
    [...s.candidates]
      .filter((c) => c.status !== 'rejected')
      .sort((a, b) => a.version - b.version)
      .map((c) => ({ ...c, shot: s })),
  );
}

/** Browse a gallery one photo at a time: arrows, keyboard (← → Esc) or swipe. */
export function GalleryViewer({ gallery, shots, photoId }: { gallery: Gallery; shots: Shot[]; photoId: string }) {
  const nav = useNavigate();
  const inv = useInvalidate();
  const toast = useToast();
  const photos = viewerPhotos(shots);
  const i = Math.max(0, photos.findIndex((p) => p.id === photoId));
  const p = photos[i];
  const [busy, setBusy] = useState<string | null>(null);
  const [tryAgain, setTryAgain] = useState<{ estimate: number; blocked?: string } | null>(null);
  const online = useOnline();
  const start = useRef<{ x: number; y: number } | null>(null);
  const making = shots.filter((s) => s.jobs.some((j) => ['queued', 'sending', 'generating'].includes(j.status))).length;

  // Where we are, updated at once (fast key presses can arrive before the page re-renders).
  const at = useRef(i);
  at.current = i;
  const go = (d: number) => {
    if (!photos.length) return;
    at.current = (at.current + d + photos.length) % photos.length;
    nav(`/galleries/${gallery.id}/photos/${photos[at.current].id}`, { replace: true });
  };
  const close = () => nav(`/galleries/${gallery.id}`);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (tryAgain || (e.target as HTMLElement).closest?.('[role=dialog][aria-modal=true]:not(.viewer)')) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Escape') close();
      else if (p?.status === 'pending' && !busy) {
        const k = e.key.toLowerCase();
        if (k === 'a') void decide('approve');
        else if (k === 'r') void decide('reject');
        else if (k === 't') void openTryAgain();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  if (!p) {
    return (
      <div className="viewer" role="dialog" aria-label="Photos">
        <div className="viewer-top">
          <span className="crumb">{gallery.name}</span>
          <IconButton icon="close" label="Close" onClick={close} />
        </div>
        <div className="viewer-stage"><p className="muted">No photos yet.{making ? ` ${making} being made.` : ''}</p></div>
      </div>
    );
  }

  const refresh = () => inv(['gallery', gallery.id], ['bootstrap'], ['finished'], ['pending']);

  /** Approve or reject, then show the next photo that still needs a decision (if any). */
  const decide = async (kind: 'approve' | 'reject') => {
    const id = p.id;
    const after = [...photos.slice(i + 1), ...photos.slice(0, i)].find((x) => x.status === 'pending' && x.id !== id);
    setBusy(kind);
    try {
      await post(`/api/candidates/${id}/${kind}`, kind === 'reject' ? { reasons: [] } : undefined);
      await refresh();
      toast({
        message: kind === 'approve' ? `Approved “${p.shot.name}”. Copied to Approved images.` : `Rejected “${p.shot.name}”.`,
        action: {
          label: 'Undo',
          run: async () => {
            try {
              await post(`/api/candidates/${id}/undo`);
              await refresh();
              nav(`/galleries/${gallery.id}/photos/${id}`, { replace: true });
            } catch (e) {
              toast({ message: errMsg(e), kind: 'error' });
            }
          },
        },
      });
      // A rejected photo leaves the list, so move on in both cases.
      if (after) nav(`/galleries/${gallery.id}/photos/${after.id}`, { replace: true });
      else if (kind === 'reject') {
        const rest = photos.filter((x) => x.id !== id);
        if (rest.length) nav(`/galleries/${gallery.id}/photos/${rest[Math.min(i, rest.length - 1)].id}`, { replace: true });
        else close();
      }
    } catch (e) {
      toast({ message: errMsg(e), kind: 'error' });
    }
    setBusy(null);
  };

  const openTryAgain = async () => {
    try {
      const r = await post<{ plans: { estimateUsd: number; errors: { message: string }[] }[] }>(`/api/shots/${p.shot.id}/plan`, { engineIds: [p.engine_id] });
      setTryAgain({ estimate: r.plans[0].estimateUsd, blocked: r.plans[0].errors[0]?.message });
    } catch (e) {
      toast({ message: errMsg(e), kind: 'error' });
    }
  };

  const undo = async () => {
    setBusy('undo');
    try {
      await post(`/api/candidates/${p.id}/undo`);
      await refresh();
    } catch (e) {
      toast({ message: errMsg(e), kind: 'error' });
    }
    setBusy(null);
  };

  return (
    <div className="viewer" role="dialog" aria-label="Photos">
      <div className="viewer-top">
        <span className="crumb">
          <strong>{p.shot.name}</strong>
          <span className="muted"> · {gallery.name}{p.version > 1 || p.shot.candidates.length > 1 ? ` · version ${p.version}` : ''}</span>
        </span>
        <span className="small muted num" aria-live="polite">
          {i + 1} of {photos.length}
          {making ? ` · ${making} being made` : ''}
        </span>
        <IconButton icon="close" label="Close" onClick={close} />
      </div>
      <div
        className="viewer-stage"
        onPointerDown={(e) => (start.current = { x: e.clientX, y: e.clientY })}
        onPointerUp={(e) => {
          const s = start.current;
          start.current = null;
          if (!s) return;
          const dx = e.clientX - s.x;
          if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(e.clientY - s.y)) go(dx < 0 ? 1 : -1);
        }}
      >
        <img key={p.id} src={p.url} alt={`${p.shot.name}, version ${p.version}`} draggable={false} />
        {photos.length > 1 && (
          <>
            <button className="viewer-nav prev" aria-label="Previous photo" onClick={() => go(-1)}><Icon name="left" size={28} /></button>
            <button className="viewer-nav next" aria-label="Next photo" onClick={() => go(1)}><Icon name="right" size={28} /></button>
          </>
        )}
      </div>
      <div className="viewer-bottom">
        <Status kind={p.status === 'pending' ? 'pending' : p.status}>{p.status === 'pending' ? 'To review' : 'Approved'}</Status>
        <div className="btn-row viewer-decide">
          {p.status === 'pending' ? (
            <>
              <Button variant="reject" icon="close" busy={busy === 'reject'} disabled={!!busy} onClick={() => decide('reject')} kbd="R">Reject</Button>
              <Button icon="retry" disabled={!!busy || !online} onClick={openTryAgain} kbd="T">Try again</Button>
              <Button variant="approve" icon="check" busy={busy === 'approve'} disabled={!!busy} onClick={() => decide('approve')} kbd="A">Approve</Button>
            </>
          ) : (
            <Button icon="undo" busy={busy === 'undo'} onClick={undo}>Undo approval</Button>
          )}
        </div>
        <div className="btn-row">
          <Link className="btn quiet" to={`/review/${p.id}`}>Zoom in</Link>
          <a className="btn quiet" href={p.url} download={`${p.shot.name}-v${p.version}.${p.url.split('?')[0].match(/\.(png|jpe?g|webp)$/i)?.[1] ?? 'png'}`}>
            <Icon name="download" /> Download
          </a>
          <Link className="btn quiet" to={`/galleries/${gallery.id}/shots/${p.shot.id}`}>Change this photo</Link>
        </div>
      </div>
      {tryAgain && (
        <Confirm
          title="Try again with the same settings?"
          confirmLabel="Make another version"
          cost={tryAgain.estimate}
          onClose={() => setTryAgain(null)}
          onConfirm={async () => {
            if (tryAgain.blocked) throw new Error(tryAgain.blocked);
            await post(`/api/shots/${p.shot.id}/generate`, { engineIds: [p.engine_id], clientKey: clientKey() });
            await refresh();
            toast({ message: `Making another version of “${p.shot.name}”. This one stays until you decide.` });
          }}
        >
          <p className="muted">Sends the photo off again with the same photos and prompts. This version stays as it is until you decide.</p>
          {tryAgain.blocked && <ErrorText>{tryAgain.blocked}</ErrorText>}
        </Confirm>
      )}
    </div>
  );
}
