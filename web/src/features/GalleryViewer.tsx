import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Confirm, ErrorText, Icon, IconButton, errMsg, useOnline, useToast } from '../components/ui';
import { clientKey, del, post } from '../lib/api';
import { useInvalidate, type Candidate, type Gallery, type Shot } from '../lib/queries';
import { FeedbackDialog, feedbackSummary } from './Feedback';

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
  const replacing = !!p && p.shot.jobs.some((j) => ['queued', 'sending', 'generating'].includes(j.status));
  const [busy, setBusy] = useState<string | null>(null);
  const [tryAgain, setTryAgain] = useState<{ estimate: number; blocked?: string } | null>(null);
  const [wrong, setWrong] = useState(false);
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
      if (tryAgain || wrong || (e.target as HTMLElement).closest?.('[role=dialog][aria-modal=true]:not(.viewer)')) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Escape') close();
      else if (e.key === 'Delete' && p && !busy) void remove();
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

  /** Delete: into the trash (Undo, or Settings → Trash for 30 days), then show the next photo. */
  const remove = async () => {
    const id = p.id;
    const rest = photos.filter((x) => x.id !== id);
    setBusy('delete');
    try {
      await del(`/api/candidates/${id}`);
      await refresh();
      toast({
        message: `Deleted “${p.shot.name}”${p.shot.candidates.length > 1 ? ` (version ${p.version})` : ''}.`,
        action: {
          label: 'Undo',
          run: async () => {
            try {
              await post(`/api/candidates/${id}/restore`);
              await refresh();
              nav(`/galleries/${gallery.id}/photos/${id}`, { replace: true });
            } catch (e) {
              toast({ message: errMsg(e), kind: 'error' });
            }
          },
        },
      });
      if (rest.length) nav(`/galleries/${gallery.id}/photos/${rest[Math.min(i, rest.length - 1)].id}`, { replace: true });
      else close();
    } catch (e) {
      toast({ message: errMsg(e), kind: 'error' });
    }
    setBusy(null);
  };

  /** Replace: a new version with the same settings; it takes this one's place when it's ready. */
  const openReplace = async () => {
    try {
      const r = await post<{ plans: { estimateUsd: number; errors: { message: string }[] }[] }>(`/api/shots/${p.shot.id}/plan`, { engineIds: [p.engine_id], replaces: p.id });
      const plan = r.plans[0];
      // Free: nothing to confirm, just make it.
      if (plan.estimateUsd === 0 && !plan.errors.length) {
        await post(`/api/shots/${p.shot.id}/generate`, { engineIds: [p.engine_id], clientKey: clientKey(), replaces: p.id });
        await refresh();
        toast({ message: `Making a new “${p.shot.name}”. It takes this one's place when it's ready.` });
        return;
      }
      setTryAgain({ estimate: plan.estimateUsd, blocked: plan.errors[0]?.message });
    } catch (e) {
      toast({ message: errMsg(e), kind: 'error' });
    }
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
        {!!p.feedback?.length && <p className="small muted viewer-feedback">Your feedback: {feedbackSummary(p.feedback)}</p>}
        <div className="btn-row viewer-decide">
          <Button icon="flag" disabled={!!busy} onClick={() => setWrong(true)}>What's wrong?</Button>
          <Button icon="retry" disabled={!!busy || !online || replacing} onClick={openReplace}>{replacing ? 'Replacing…' : 'Replace'}</Button>
          <Button variant="reject" icon="trash" busy={busy === 'delete'} disabled={!!busy} onClick={remove}>Delete</Button>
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
          title="Replace this photo?"
          confirmLabel="Make a new one"
          cost={tryAgain.estimate}
          onClose={() => setTryAgain(null)}
          onConfirm={async () => {
            if (tryAgain.blocked) throw new Error(tryAgain.blocked);
            await post(`/api/shots/${p.shot.id}/generate`, { engineIds: [p.engine_id], clientKey: clientKey(), replaces: p.id });
            await refresh();
            toast({ message: `Making a new “${p.shot.name}”. It takes this one's place when it's ready.` });
          }}
        >
          <p className="muted">
            Makes a new one with the same photos and prompt{p.feedback?.length ? ', plus your feedback on this one' : ''}. This one stays until the new one is ready, then goes
            to the trash. To change what it shows first, use Change this photo.
          </p>
          {!p.feedback?.length && (
            <p className="small muted">
              Something wrong with this one?{' '}
              <button type="button" className="link-btn" onClick={() => { setTryAgain(null); setWrong(true); }}>Say what's wrong</button> and the new one fixes it.
            </p>
          )}
          {tryAgain.blocked && <ErrorText>{tryAgain.blocked}</ErrorText>}
        </Confirm>
      )}
      {wrong && (
        <FeedbackDialog
          target={{ id: p.id, shot_id: p.shot.id, engine_id: p.engine_id, shotName: p.shot.name }}
          onClose={() => setWrong(false)}
          onSaved={async (replaced) => {
            await refresh();
            toast({
              message: replaced
                ? `Thanks. Making a new “${p.shot.name}” that fixes it; it takes this one's place when it's ready.`
                : 'Thanks. Photo Studio will avoid this in your future photos.',
            });
          }}
        />
      )}
    </div>
  );
}
