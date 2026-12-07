// Feedback on an image made: what's wrong with it. Each reason carries the correction that goes into the
// prompt, so "Too young" on one image becomes "show their real age" in the next ones. Copy is user-facing.

export const FEEDBACK_REASONS = [
  { id: 'likeness', label: "Doesn't look like me", fix: 'Match their real face exactly: the same face shape, eyes, nose, mouth and ears.' },
  { id: 'face-shape', label: 'Face shape', fix: 'Keep their real face shape and jawline; do not slim, widen or reshape the face.' },
  { id: 'hair', label: 'Hair or hairline', fix: 'Keep their real hair and hairline exactly: the same colour, amount of grey, thickness and line.' },
  { id: 'beard', label: 'Beard', fix: 'Keep their real beard exactly: the same length, shape, colour and amount of grey.' },
  { id: 'age', label: 'Too young', fix: 'Show their real age. Do not make them look younger: keep their lines, wrinkles and grey hair.' },
  { id: 'older', label: 'Too old', fix: 'Do not make them look older than they really are.' },
  { id: 'skin', label: 'Skin too smooth', fix: 'Real skin texture with visible pores, fine lines and natural marks; no smoothing, airbrushing or retouching.' },
  { id: 'body', label: 'Body or build', fix: 'Keep their real build, weight and height; do not slim, bulk up or reshape the body.' },
  { id: 'expression', label: 'Expression', fix: 'A natural, relaxed expression; no forced, frozen or exaggerated smile.' },
  { id: 'hands', label: 'Hands', fix: 'Natural, relaxed hands with five fingers each, or keep the hands out of the frame.' },
  { id: 'fake', label: 'Looks fake or AI', fix: 'It must look like an ordinary, unedited camera photo: no plastic sheen, glow or perfect symmetry.' },
  { id: 'posed', label: 'Too posed', fix: 'A candid, natural moment rather than a stiff, posed look.' },
  { id: 'lighting', label: 'Lighting', fix: 'Natural, believable light that matches the setting; no harsh or dramatic studio glow.' },
  { id: 'clothes', label: 'Clothes', fix: 'Plain, simple everyday clothes that fit naturally.' },
] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number]['id'];

export const FEEDBACK_NOTE_MAX = 300;
/** At most this many of the latest notes go into a prompt, so it stays short. */
export const LESSON_NOTES_MAX = 6;

/** The prefixes the prompt explainer keys on. */
export const LESSONS_PREFIX = 'Corrections from feedback on earlier images of this person';
export const FIX_PREFIX = 'Fix in this version';

export interface FeedbackItem {
  reasons: string[];
  note: string;
}

const known = new Map<string, string>(FEEDBACK_REASONS.map((r) => [r.id, r.fix]));

export function cleanReasons(reasons: unknown): FeedbackReason[] {
  if (!Array.isArray(reasons)) return [];
  return [...new Set(reasons.filter((r): r is FeedbackReason => typeof r === 'string' && known.has(r)))];
}

/** One line, no quotes that would end the quotation in the prompt, and not too long. */
export function cleanNote(note: unknown): string {
  if (typeof note !== 'string') return '';
  return note.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/["“”]/g, "'").replace(/\s+/g, ' ').trim().slice(0, FEEDBACK_NOTE_MAX);
}

function body(items: FeedbackItem[]): string {
  const fixes: string[] = [];
  for (const i of items) for (const r of i.reasons) if (known.has(r) && !fixes.includes(known.get(r)!)) fixes.push(known.get(r)!);
  const notes = [...new Set(items.map((i) => cleanNote(i.note)).filter(Boolean))].slice(0, LESSON_NOTES_MAX);
  const parts = [...fixes];
  if (notes.length) parts.push(`The person in the photos said: ${notes.map((n) => `"${n}"`).join('; ')}.`);
  return parts.join(' ');
}

/** Lessons from earlier feedback (newest first), as one paragraph of the prompt, or '' when there are none. */
export function lessonsText(items: FeedbackItem[]): string {
  const b = body(items);
  return b ? `${LESSONS_PREFIX} (avoid these mistakes): ${b}` : '';
}

/** The feedback on the image being replaced, as one paragraph of the prompt, or ''. */
export function fixText(items: FeedbackItem[]): string {
  const b = body(items);
  return b ? `${FIX_PREFIX} (the last one got these wrong): ${b}` : '';
}

export function reasonLabel(id: string): string {
  return FEEDBACK_REASONS.find((r) => r.id === id)?.label ?? id;
}
