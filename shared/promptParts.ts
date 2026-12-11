// Which part of the text sent to an engine came from where: your gallery prompt, your shot prompt, or text
// Photo Studio adds around them (how to use your photos, your likeness, the shot's look...). Shown with each
// image, so the "prompt used" can be read next to the prompt you wrote. Works on images made before this
// existed too, as it only needs the text that was sent and the two prompts saved with the image.
import { EDIT_LABELS, REFERENCE_LABELS, cleanPrompt } from './constants';
import { FIX_PREFIX, LESSONS_PREFIX } from './feedback';
import { ALONE_AGAIN, GENDER_LINE, NO_PERSON, ONE_OF_YOU, ONE_OF_YOU_ALONE, REALISM } from './looks';

export type PromptSource = 'gallery' | 'shot' | 'added';
export interface PromptPart {
  source: PromptSource;
  label: string;
  text: string;
}

function addedLabel(t: string, beforeYours: boolean): string {
  if (t.startsWith(REFERENCE_LABELS.slice(0, 40)) || t.startsWith(EDIT_LABELS.slice(0, 40))) return 'How to use your photos';
  if (t.startsWith('A real, unretouched photograph of')) return 'Your virtual model';
  if (t.startsWith('About this person:')) return 'About you (People page)';
  if (t.startsWith("This shot's look")) return "This shot's look";
  if (t.startsWith(LESSONS_PREFIX)) return 'Lessons from your feedback';
  if (t.startsWith(FIX_PREFIX)) return 'Your feedback on the last version';
  if (t === REALISM) return 'Make it look like a real photo';
  if (t === ONE_OF_YOU || t === ONE_OF_YOU_ALONE) return 'One photo, you in it once';
  if (t === ALONE_AGAIN) return 'Only you in the photo';
  if (t === GENDER_LINE.man || t === GENDER_LINE.woman) return 'Man or woman';
  if (t === NO_PERSON || t === 'No people appear in this image.') return 'No people';
  return beforeYours ? 'How to keep your likeness' : 'Note for this engine';
}

/** Splits `finalPrompt` into the parts you wrote and the parts Photo Studio added, in order. */
export function explainPrompt(finalPrompt: string, galleryPrompt: string, shotPrompt: string): PromptPart[] {
  const yours: { source: PromptSource; text: string }[] = [
    { source: 'gallery', text: cleanPrompt(galleryPrompt ?? '').trim() },
    { source: 'shot', text: cleanPrompt(shotPrompt ?? '').trim() },
  ];
  const parts: PromptPart[] = [];
  let seenYours = false;
  const addAdded = (chunk: string) => {
    for (const t of chunk.split(/\n{2,}/).map((x) => x.trim()).filter(Boolean)) {
      const label = addedLabel(t, !seenYours);
      const last = parts[parts.length - 1];
      // A paragraph of the same added text (the likeness instructions can run to several).
      if (last?.source === 'added' && last.label === label) last.text += `\n\n${t}`;
      else parts.push({ source: 'added', label, text: t });
    }
  };
  let rest = finalPrompt ?? '';
  for (const y of yours) {
    if (!y.text) continue;
    const at = rest.indexOf(y.text);
    if (at < 0) continue;
    addAdded(rest.slice(0, at));
    parts.push({ source: y.source, label: y.source === 'gallery' ? 'Your gallery prompt' : "Your shot's prompt", text: y.text });
    seenYours = true;
    rest = rest.slice(at + y.text.length);
  }
  addAdded(rest);
  return parts;
}
