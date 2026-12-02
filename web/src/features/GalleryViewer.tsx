import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Icon, IconButton, Status, errMsg, useToast } from '../components/ui';
import { post } from '../lib/api';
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
  const [busy, setBusy] = useState(false);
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
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Escape') close();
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

  const approve = async () => {
    setBusy(true);
    try {
      await post(`/api/candidates/${p.id}/approve`);
      await inv(['gallery', gallery.id], ['bootstrap'], ['finished']);
      toast({ message: `Kept “${p.shot.name}” in your finished library.` });
    } catch (e) {
      toast({ message: errMsg(e), kind: 'error' });
    }
    setBusy(false);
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
        <Status kind={p.status === 'pending' ? 'pending' : p.status}>{p.status === 'pending' ? 'Not kept yet' : 'Kept'}</Status>
        <div className="btn-row">
          {p.status === 'pending' && (
            <Button variant="primary" icon="check" busy={busy} onClick={approve}>Keep</Button>
          )}
          <Link className="btn" to={`/review/${p.id}`}>Compare with my photos</Link>
          <a className="btn" href={p.url} download={`${p.shot.name}-v${p.version}.${p.url.split('?')[0].match(/\.(png|jpe?g|webp)$/i)?.[1] ?? 'png'}`}>
            <Icon name="download" /> Download
          </a>
          <Link className="btn quiet" to={`/galleries/${gallery.id}/shots/${p.shot.id}`}>Change this photo</Link>
        </div>
      </div>
    </div>
  );
}
