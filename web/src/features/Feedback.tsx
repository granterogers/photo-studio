import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FEEDBACK_NOTE_MAX, FEEDBACK_REASONS, reasonLabel } from '../../../shared/feedback';
import { Button, Dialog, ErrorText, errMsg, useOnline } from '../components/ui';
import { clientKey, post } from '../lib/api';

/** The image the feedback is about. */
export interface FeedbackTarget {
  id: string;
  shot_id: string;
  engine_id: string;
  shotName: string;
}

/** "Your feedback: Too young, Skin too smooth" under an image. */
export function feedbackSummary(items: { reasons: string[]; note: string }[] | undefined): string {
  if (!items?.length) return '';
  const reasons = [...new Set(items.flatMap((i) => i.reasons))].map(reasonLabel);
  const notes = items.map((i) => i.note).filter(Boolean);
  return [...reasons, ...notes.map((n) => `“${n}”`)].join(', ');
}

/**
 * "What's wrong?": quick reasons and an optional note. Saved, it becomes a lesson that goes into every
 * later prompt for this person (switch lessons off on the People page). "Save and replace" also makes a
 * new version of this image with the feedback in its prompt.
 */
export function FeedbackDialog({
  target,
  onClose,
  onSaved,
}: {
  target: FeedbackTarget;
  onClose: () => void;
  /** After saving; `replaced` when a new version is being made. */
  onSaved: (replaced: boolean) => void | Promise<void>;
}) {
  const [reasons, setReasons] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'save' | 'replace' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<{ estimate: number; blocked?: string } | null>(null);
  const online = useOnline();
  // The dialog refocuses its first field whenever onClose changes; keep it stable while typing.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const close = useCallback(() => closeRef.current(), []);

  useEffect(() => {
    let live = true;
    post<{ plans: { estimateUsd: number; errors: { message: string }[] }[] }>(`/api/shots/${target.shot_id}/plan`, { engineIds: [target.engine_id], replaces: target.id })
      .then((r) => live && setPlan({ estimate: r.plans[0].estimateUsd, blocked: r.plans[0].errors[0]?.message }))
      .catch(() => live && setPlan(null));
    return () => {
      live = false;
    };
  }, [target.id, target.shot_id, target.engine_id]);

  const empty = !reasons.length && !note.trim();
  const save = async (replace: boolean) => {
    setBusy(replace ? 'replace' : 'save');
    setError(null);
    try {
      if (replace && plan?.blocked) throw new Error(plan.blocked);
      await post(`/api/candidates/${target.id}/feedback`, { reasons, note });
      if (replace) await post(`/api/shots/${target.shot_id}/generate`, { engineIds: [target.engine_id], clientKey: clientKey(), replaces: target.id });
      await onSaved(replace);
      close();
    } catch (e) {
      setError(errMsg(e));
      setBusy(null);
    }
  };

  return (
    <Dialog
      title="What's wrong with this photo?"
      onClose={close}
      footer={
        <>
          <span className="small muted">{empty ? 'Choose a reason or write a note.' : ' '}</span>
          <div className="btn-row">
            <Button busy={busy === 'save'} disabled={empty || !!busy} onClick={() => save(false)}>Save</Button>
            <Button
              variant="primary"
              icon="retry"
              busy={busy === 'replace'}
              disabled={empty || !!busy || !online || !!plan?.blocked}
              cost={plan?.estimate}
              onClick={() => save(true)}
            >
              Save and replace
            </Button>
          </div>
        </>
      }
    >
      <div className="chips feedback-reasons" role="group" aria-label="What's wrong">
        {FEEDBACK_REASONS.map((r) => (
          <button
            key={r.id}
            type="button"
            className="chip"
            aria-pressed={reasons.includes(r.id)}
            onClick={() => setReasons((x) => (x.includes(r.id) ? x.filter((y) => y !== r.id) : [...x, r.id]))}
          >
            {r.label}
          </button>
        ))}
      </div>
      <label className="field">
        <span>Anything else? <span className="muted">(optional)</span></span>
        <textarea
          rows={2}
          maxLength={FEEDBACK_NOTE_MAX}
          value={note}
          placeholder="For example: my beard is greyer than that"
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <p className="small muted">
        Photo Studio remembers this and avoids it in your future photos. You can see and switch off what it has learned on the{' '}
        <Link to="/people">People</Link> page. <strong>Save and replace</strong> also makes a new “{target.shotName}” with this fixed.
      </p>
      {plan?.blocked && <ErrorText>{plan.blocked}</ErrorText>}
      {error && <ErrorText>{error}</ErrorText>}
    </Dialog>
  );
}
