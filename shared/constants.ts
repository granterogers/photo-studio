// Constants shared by the server and the browser. Copy here is user-facing: sentence case, plain verbs.

export const APP_VERSION = '1.4.0';

export const MAX_ACTIVE_PHOTOS = 16;
export const MIN_RECOMMENDED_EDGE = 1024;

export const PHOTO_TAGS = [
  { id: 'front', label: 'Front' },
  { id: 'three-quarter', label: 'Three-quarter' },
  { id: 'profile', label: 'Profile' },
  { id: 'natural-smile', label: 'Natural smile' },
  { id: 'neutral', label: 'Neutral' },
  { id: 'indoor-light', label: 'Indoor light' },
  { id: 'outdoor-light', label: 'Outdoor light' },
  { id: 'close-up', label: 'Head and shoulders' },
  { id: 'half-body', label: 'Waist up' },
  { id: 'full-body', label: 'Full body' },
] as const;
export type PhotoTag = (typeof PHOTO_TAGS)[number]['id'];

export const REJECT_REASONS = [
  { id: 'face-shape', label: 'Face shape' },
  { id: 'hairline', label: 'Hairline' },
  { id: 'beard', label: 'Beard' },
  { id: 'age', label: 'Age' },
  { id: 'expression', label: 'Expression' },
  { id: 'skin', label: 'Skin' },
  { id: 'overall-likeness', label: 'Overall likeness' },
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number]['id'];

export type Aspect = 'square' | 'portrait' | 'landscape';
export const ASPECTS: { id: Aspect; label: string }[] = [
  { id: 'portrait', label: 'Portrait' },
  { id: 'landscape', label: 'Landscape' },
  { id: 'square', label: 'Square' },
];

export const REFERENCE_LABELS =
  'Image 1 is the primary reference: a real photograph of the person who must appear. ' +
  'Images 2–N are additional real photographs of the same person, provided only to clarify facial details. ' +
  'Do not copy their background, clothing, pose, lighting or expression.';

export const EDIT_LABELS =
  'Image 1 is a real photograph of the person. Edit this photograph as described below. ' +
  'Keep the person and their face exactly as they appear in the photograph.';

export const DEFAULT_LIKENESS_INSTRUCTION =
  "Preserve the person's distinctive facial proportions, eye shape and spacing, nose, jaw, actual hairline, " +
  'beard shape and density, visible age, and natural skin texture. Use the supporting photographs to resolve ' +
  'details that are unclear in the primary photo. Keep the person recognisable as the same individual while ' +
  'adapting the setting, clothing, body pose, and expression to the requested shot. Do not change the face ' +
  'shape, hairline position, beard outline, or apparent age. Keep visible pores, fine lines, natural skin tone ' +
  'variation, and believable asymmetry. No beauty retouching, smoothing, idealised hairline, generic face, or ' +
  'expression copied across the gallery.';

export const STYLE_SUGGESTIONS = [
  { id: 'warm-daylight', label: 'Warm natural daylight', text: 'Warm natural daylight: warm neutrals, gentle shadows, natural skin tones.' },
  { id: 'mediterranean', label: 'Mediterranean olive and stone', text: 'Mediterranean olive and stone: filtered sun, muted olive, limestone, soft highlights.' },
  { id: 'coastal', label: 'Cool coastal daylight', text: 'Cool coastal daylight: sea blue, slate grey, pale sand, restrained colour.' },
  { id: 'monochrome', label: 'Documentary monochrome', text: 'Documentary monochrome: midtone detail, controlled contrast, natural texture.' },
] as const;

/** Invisible markers that delimit the style block inside a gallery prompt. */
export const STYLE_START = '⁣⁤';
export const STYLE_END = '⁤⁣';

export const DEFAULT_GALLERY_PROMPT =
  'Realistic documentary photographs for a wellness coaching website. Natural light, honest colour, ' +
  'real locations and believable moments. Avoid exaggerated muscles, heavy retouching, stock poses, ' +
  'repeated expressions and physically implausible movement. Shot on a full-frame camera with a ' +
  'natural lens; keep real skin texture.';

export interface ShotTemplate {
  name: string;
  prompt: string;
  kind: 'portrait' | 'no_person';
  aspect: Aspect;
}

export const DEFAULT_SHOT_LIST: ShotTemplate[] = [
  { name: 'Homepage portrait', kind: 'portrait', aspect: 'landscape',
    prompt: 'Relaxed, approachable portrait from the chest up, looking toward the camera with an easy expression. Leave generous negative space on the left third of the frame for a headline.' },
  { name: 'Online coaching', kind: 'portrait', aspect: 'landscape',
    prompt: 'Listening attentively during an online coaching call at a laptop on a wooden table, face clearly visible and turned three-quarters to camera, soft natural window light from the side.' },
  { name: 'Movement teaching', kind: 'portrait', aspect: 'portrait',
    prompt: 'Demonstrating a believable mobility or yoga movement in a bright studio, mid-explanation, with a natural and anatomically plausible posture. Face visible.' },
  { name: 'Breathwork', kind: 'portrait', aspect: 'portrait',
    prompt: 'Seated in a relaxed upright posture in an everyday living room, guiding a slow breath, eyes open and soft, hands resting naturally.' },
  { name: 'Meditation', kind: 'portrait', aspect: 'square',
    prompt: 'Simple, unstyled meditation moment seated on a cushion by a window in soft daylight, natural calm expression, plain clothing.' },
  { name: 'Coastal walk', kind: 'portrait', aspect: 'landscape',
    prompt: 'Candid walk along a coastal path in believable overcast weather with a light breeze, mid-stride, face clearly visible and recognisable. Leave copy space in the sky.' },
  { name: 'About page portrait', kind: 'portrait', aspect: 'portrait',
    prompt: 'Clear head-and-shoulders portrait, facing the camera, tidy hair, neat beard, natural skin texture, plain softly lit background.' },
  { name: 'Yoga mat in daylight', kind: 'no_person', aspect: 'landscape',
    prompt: 'A rolled-out yoga mat on a wooden floor in morning daylight, linen fabric and a smooth stone nearby, a glimpse of the sea through the window. No people.' },
];

export type ProviderId = 'openai' | 'gemini' | 'bfl' | 'fal';
/** Engines that run on this PC, and websites used with your own account, need no key and cost nothing here. */
export type EngineProvider = ProviderId | 'stub' | 'local' | 'website';
/** True when images from this provider are never charged through Photo Studio. */
export const isFreeProvider = (p: string) => p === 'stub' || p === 'local' || p === 'website';
export const PROVIDERS: { id: ProviderId; label: string; envName: string }[] = [
  { id: 'openai', label: 'OpenAI', envName: 'OPENAI_API_KEY' },
  { id: 'gemini', label: 'Google Gemini', envName: 'GEMINI_API_KEY' },
  { id: 'bfl', label: 'Black Forest Labs', envName: 'BFL_API_KEY' },
  { id: 'fal', label: 'fal.ai', envName: 'FAL_KEY' },
];

export type JobStatus = 'queued' | 'sending' | 'generating' | 'done' | 'failed' | 'unknown' | 'superseded' | 'cancelled';

export function slugify(s: string): string {
  return (
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'untitled'
  );
}

/** Replace (or add) the style block in a prompt, preserving every other edit. */
export function applyStyle(prompt: string, styleText: string | null): string {
  const start = prompt.indexOf(STYLE_START);
  const end = start >= 0 ? prompt.indexOf(STYLE_END, start + STYLE_START.length) : -1;
  const block = styleText ? `${STYLE_START}${styleText}${STYLE_END}` : '';
  if (start >= 0 && end >= 0) {
    return prompt.slice(0, start) + block + prompt.slice(end + STYLE_END.length);
  }
  if (!styleText) return prompt;
  const sep = prompt.length && !prompt.endsWith('\n') ? '\n\n' : '';
  return prompt + sep + block;
}

export function currentStyle(prompt: string): string | null {
  const start = prompt.indexOf(STYLE_START);
  const end = start >= 0 ? prompt.indexOf(STYLE_END, start + STYLE_START.length) : -1;
  if (start < 0 || end < 0) return null;
  const text = prompt.slice(start + STYLE_START.length, end);
  return STYLE_SUGGESTIONS.find((s) => s.text === text)?.id ?? null;
}

/** Strip invisible markers before sending a prompt to an engine. */
export function cleanPrompt(prompt: string): string {
  return prompt.split(STYLE_START).join('').split(STYLE_END).join('');
}
