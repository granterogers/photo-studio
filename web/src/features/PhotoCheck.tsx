import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Button, ErrorText, IconButton, errMsg } from '../components/ui';
import { patch } from '../lib/api';
import { useInvalidate, type Photo } from '../lib/queries';

const FRAMING = [
  { id: 'close-up', label: 'Head and shoulders', key: '1' },
  { id: 'half-body', label: 'Waist up', key: '2' },
  { id: 'full-body', label: 'Full body', key: '3' },
] as const;

/**
 * Checking new photos, one at a time: a big photo, one question ("is this a good, recent photo of you?")
 * and two buttons. Yes approves it and makes it available for making images; No sets it aside. It moves
 * on by itself, and ends with a summary and what to do next.
 */
export function PhotoCheck({ photos, onClose, next }: { photos: Photo[]; onClose: () => void; next: React.ReactNode }) {
  const qc = useQueryClient();
  const inv = useInvalidate();
  // The photos to check, fixed when this opens (so answering doesn't reshuffle the list).
  const [queue] = useState(() => photos.filter((p) => p.status === 'uploaded').map((p) => p.id));
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<Record<string, 'yes' | 'no'>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(photos.map((p) => [p.id, p]));
  const p = i < queue.length ? byId.get(queue[i]) : undefined;
  const done = i >= queue.length;

  const save = async (id: string, body: Record<string, unknown>) => {
    const r = await patch<{ photo: Photo }>(`/api/photos/${id}`, body);
    qc.setQueryData<Photo[]>(['photos'], (s) => s?.map((x) => (x.id === id ? { ...x, ...r.photo } : x)));
    return r.photo;
  };

  const answer = async (a: 'yes' | 'no') => {
    if (!p || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (a === 'yes') {
        // Approving also makes it available for making images (the server switches it on).
        await save(p.id, { status: 'approved' });
      } else {
        await save(p.id, { status: 'rejected' });
      }
      setAnswers((s) => ({ ...s, [p.id]: a }));
      setI((n) => n + 1);
      inv(['bootstrap']);
    } catch (e) {
      setError(errMsg(e));
    }
    setBusy(false);
  };

  const framing = async (tag: string) => {
    if (!p) return;
    const others = FRAMING.map((f) => f.id as string).filter((t) => t !== tag);
    const on = p.tags.includes(tag as never);
    try {
      await save(p.id, { tags: on ? p.tags.filter((t) => t !== tag) : [...p.tags.filter((t) => !others.includes(t)), tag] });
    } catch (e) {
      setError(errMsg(e));
    }
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'escape') onClose();
      else if (done) return;
      else if (k === 'y' || k === 'enter') void answer('yes');
      else if (k === 'n' || k === 'delete') void answer('no');
      else if (k === 'arrowleft' && i > 0) setI(i - 1);
      else if (k === 'arrowright' && i < queue.length - 1) setI(i + 1);
      else {
        const f = FRAMING.find((x) => x.key === k);
        if (f) void framing(f.id);
        else return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const yes = Object.values(answers).filter((a) => a === 'yes').length;
  const no = Object.values(answers).filter((a) => a === 'no').length;

  return (
    <div className="viewer photo-check" role="dialog" aria-label="Check your photos">
      <div className="viewer-top">
        <span className="crumb"><strong>Check your photos</strong></span>
        {!done && <span className="small muted num" aria-live="polite">{i + 1} of {queue.length}</span>}
        <IconButton icon="close" label="Close" onClick={onClose} />
      </div>
      {done ? (
        <div className="check-done">
          <h2>{queue.length ? 'All checked' : 'Nothing to check'}</h2>
          {queue.length > 0 && (
            <p className="num">
              {yes} photo{yes === 1 ? '' : 's'} will be used{no ? `; ${no} set aside (you can change your mind in Reference photos → All)` : ''}.
            </p>
          )}
          {next}
          <div className="btn-row" style={{ justifyContent: 'center' }}>
            <Button onClick={onClose}>Back to my photos</Button>
          </div>
        </div>
      ) : (
        <>
          <div className="viewer-stage">
            {p && <img key={p.id} src={p.preview_url} alt={`Photo ${i + 1} of ${queue.length}: ${p.original_filename}`} draggable={false} />}
          </div>
          <div className="check-bottom">
            <div className="check-question">
              <strong>Is this a good, recent photo of you?</strong>
              <span className="small muted">
                Say yes if your face is clear and it looks like you today (no filters, sunglasses or hats). Only photos you say yes to are used.
              </span>
              {p?.low_resolution && <span className="small" style={{ color: 'var(--pending)' }}>This one is small (under 1024 px), so it carries less detail.</span>}
            </div>
            <div className="check-framing" role="group" aria-label="How much of you is in it (optional)">
              <span className="xs muted">How much of you is in it? (optional)</span>
              <div className="chips">
                {FRAMING.map((f) => (
                  <button key={f.id} className="chip" aria-pressed={!!p?.tags.includes(f.id as never)} onClick={() => framing(f.id)} title={`Key ${f.key}`}>
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="btn-row check-answers">
              <Button size="large" icon="close" disabled={busy} onClick={() => answer('no')}>
                No, skip it <kbd>N</kbd>
              </Button>
              <Button size="large" variant="primary" icon="check" disabled={busy} onClick={() => answer('yes')}>
                Yes, use it <kbd>Y</kbd>
              </Button>
            </div>
            {error && <ErrorText>{error}</ErrorText>}
          </div>
        </>
      )}
    </div>
  );
}
