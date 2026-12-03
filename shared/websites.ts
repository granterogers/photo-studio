// Image websites used with your own account. Photo Studio doesn't drive them: it gets the prompt and your
// photos ready, you make the image on the website (free, or within your plan), and hand the result back.
import type { Aspect } from './constants';

export interface ImageWebsite {
  /** The engine id is `web-<id>`. */
  id: string;
  name: string;
  /** Empty: any website you like (you open it yourself). */
  url: string;
  /** Shown under the name: what it costs and what to expect. */
  note: string;
  /** How to make sure an image comes back, not a description. */
  tip: string;
}

export const WEBSITES: ImageWebsite[] = [
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    url: 'https://chatgpt.com/',
    note: 'Uses your ChatGPT plan, so there are no API charges. Plans have their own image limits.',
    tip: 'Paste the photos and the prompt into a new chat, then send.',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    url: 'https://gemini.google.com/app',
    note: 'Free with a Google account, with a daily limit.',
    tip: 'Paste the photos and the prompt, then send. If it answers in words, add "Make the image."',
  },
  {
    id: 'aistudio',
    name: 'Google AI Studio',
    url: 'https://aistudio.google.com/',
    note: 'Free with a Google account, with daily limits. Pick an image model at the top right first.',
    tip: 'Choose an image model (its name says "Image"), paste the photos and the prompt, then run.',
  },
  {
    id: 'copilot',
    name: 'Microsoft Copilot',
    url: 'https://copilot.microsoft.com/',
    note: 'Free with a Microsoft account, with a daily limit.',
    tip: 'Paste the photos and the prompt, then send.',
  },
  {
    id: 'grok',
    name: 'Grok',
    url: 'https://grok.com/',
    note: 'Free with an X or Grok account, with a daily limit.',
    tip: 'Paste the photos and the prompt, then send.',
  },
  {
    id: 'meta',
    name: 'Meta AI',
    url: 'https://www.meta.ai/',
    note: 'Free with a Meta account. Not offered in every country.',
    tip: 'Paste the photos and the prompt, then send.',
  },
  {
    id: 'other',
    name: 'Another website',
    url: '',
    note: 'Any image website or app you use. Open it yourself; Photo Studio gets everything ready and takes the result.',
    tip: 'Give it the photos and the prompt, then bring the image back here.',
  },
];

export const websiteFor = (engineId: string) => WEBSITES.find((w) => `web-${w.id}` === engineId) ?? null;

const SHAPES: Record<Aspect, string> = {
  portrait: 'Make it a tall portrait image (about 4:5).',
  landscape: 'Make it a wide landscape image (about 3:2).',
  square: 'Make it a square image (1:1).',
};

/** What to paste into the website: an instruction to make (not describe) the image, its shape, then the prompt. */
export function websitePrompt(finalPrompt: string, aspect: Aspect, photos: number) {
  const lead = photos
    ? `Create a new photograph (generate the image itself, don't describe it), using the ${photos === 1 ? 'photo' : `${photos} photos`} I've attached as described below.`
    : "Create a new photograph (generate the image itself, don't describe it).";
  return `${lead} ${SHAPES[aspect]}\n\n${finalPrompt}`;
}
