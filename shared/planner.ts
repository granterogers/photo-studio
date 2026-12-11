// Planning each photo with a language model, the way a chat assistant does before it draws: the request
// ("6 photographs of me, each one in a different yoga posture") becomes one full description per photo,
// so the image AI, which sees one photo's text at a time and takes every word literally, gets a specific
// pose, framing and place for each. Used by the server (decision 102).


export const PLANNER_SYSTEM = `You plan photo shoots for an image AI that makes one photograph at a time and sees only that photo's description.
The user asks for photos of themselves. "Me", "I" and "my" mean the person, who is in each photo exactly once.
Reply with JSON only, in this shape: {"name": "...", "photos": [{"name": "...", "description": "..."}]}
Rules:
- Write exactly the number of photos asked for.
- Each description pictures one photograph of one moment and stands on its own. Call the user "the person", or "the man" or "the woman" when you're told which.
- Say exactly what the person is doing: give the pose or action its usual name, then describe it correctly in plain body terms (where the arms, legs, hands, feet and head are, and which way the body faces).
- Framing: when the person is posing, moving or doing a sport, the photo shows their whole body from head to feet, so write "full-length shot, whole body from head to feet in the frame". Otherwise choose the framing that suits the moment.
- Say where it is, the light, and what the person wears.
- Keep every detail the user asked for. Where they ask for each photo to be different, make each one clearly different in that way; otherwise vary the pose, angle and setting a little.
- Other people appear only if the user asks for them; then say they are strangers.
- Describe only what is in the picture, in positive words. Never mention other photos, the set, a number of photos, a collage or a grid, and never say what to leave out.
- Each description is 40 to 90 words of plain English.
- "name" is a short title for the whole set (up to 6 words); each photo's "name" is 2 to 5 words.`;

export interface LlmPlan {
  name: string;
  photos: { name: string; description: string }[];
}

export const ALONE_REQUEST = 'Only the person is in each photo: they are alone, in a quiet, deserted place.';

/** Who the person is (decision 105): the planner writes them as a man or a woman, never as "the person". */
export const GENDER_REQUEST = {
  man: 'The person is a man: call him "the man", and give him a man\'s build, men\'s clothes and a man\'s way of moving.',
  woman: 'The person is a woman: call her "the woman", and give her a woman\'s build, women\'s clothes and a woman\'s way of moving.',
} as const;

/** `alone`: "Only me in the photos" is ticked (decision 104). `gender`: the person's (decision 105). */
export function plannerRequest(text: string, n: number, alone = false, gender: 'man' | 'woman' | null = null): string {
  const about = [gender ? GENDER_REQUEST[gender] : '', alone ? ALONE_REQUEST : ''].filter(Boolean).map((l) => `${l}\n`).join('');
  return `Number of photos: ${n}\n${about}\nRequest:\n${text.trim()}`;
}

/** Enough room for every description (about 130 tokens each) and the JSON around them. */
export function plannerTokens(n: number): number {
  return Math.min(9000, 300 + n * 180);
}

/** The first complete JSON object in `text` (models sometimes add a note after it, or wrap it in a code block). */
function firstObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return null;
}

// Sentences about the set rather than the picture: the image AI would draw them (a grid, panels, a series).
const ABOUT_THE_SET = /\b(collages?|grids?|split[- ]screen|panels?|series|sequence|the set|this set|other (?:photos|images|pictures)|each (?:photo|image|picture|one)|every (?:photo|image|picture))\b/i;

const clean = (s: unknown, max: number) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

function cleanDescription(text: string, alone: boolean): string {
  const sentences = text.match(/[^.!?]+[.!?]*/g) ?? [text];
  // With "Only me in the photos", a sentence bringing anyone else in (a class, onlookers) is taken out.
const ANYONE_ELSE = /\b(other people|people|crowds?|onlookers?|strangers?|students?|classmates?|class|group|friends?|audience|bystanders?|passers-?by|others|instructors?|teachers?|spectators?|participants?)\b/i;
  const kept = sentences.map((s) => s.trim()).filter((s) => s && !ABOUT_THE_SET.test(s) && !(alone && ANYONE_ELSE.test(s)));
  return (kept.length ? kept : sentences).join(' ').trim();
}

/** The model's answer as a plan of exactly `n` photos, or null when it isn't usable. */
export function parsePlan(text: string, n: number, alone = false): LlmPlan | null {
  const json = firstObject(text);
  if (!json) return null;
  let raw: any;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const list: any[] = Array.isArray(raw?.photos) ? raw.photos : Array.isArray(raw) ? raw : [];
  const photos = list
    .map((p, i) => ({ name: clean(p?.name, 60) || `Photo ${i + 1}`, description: cleanDescription(clean(p?.description ?? p?.prompt, 1500), alone) }))
    .filter((p) => p.description.split(' ').length >= 6);
  // Fewer than half of what was asked for isn't a plan of it. (A few missing keep their simple-rules description.)
  if (photos.length < Math.max(1, Math.ceil(n / 2))) return null;
  return { name: clean(raw?.name, 80), photos: photos.slice(0, n) };
}

export type PlannerId = 'local' | 'gemini';

export const PLANNER_LABELS: Record<PlannerId | 'rules', string> = {
  local: 'the AI on this PC',
  gemini: 'Gemini',
  rules: 'simple rules',
};
