// Every shot gets its own look: light, camera, colour and, with a person, expression and clothes. Images
// that all share the same warm light, the same half-smile and the same shirt give themselves away as AI,
// even when each one is good on its own. A gallery's shots are given looks that differ from each other.

export const LIGHTS = [
  'flat, cloudy-day daylight with soft, grey shadows',
  'hard midday sun, with harsh shadows and squinting eyes',
  'cool morning light from a window to one side, the far side of the face in shadow',
  'open shade on a bright day, slightly blue',
  'dappled light through leaves, with uneven bright patches',
  'warm table lamps mixed with fading daylight indoors, a little dim',
  'blue-hour dusk light, low contrast, the sky still bright behind',
  'bright, even daylight in a white room, with soft, faint shadows',
  'backlit by a low sun, with a hazy glow and some lens flare',
  'rainy-day light: dull, damp and grey',
] as const;

export const CAMERAS = [
  'Taken on a phone by a friend a few metres away: wide angle, slightly off-centre, a little noise',
  'A candid 35 mm documentary photo, caught while they get on with what they are doing',
  'A portrait on an 85 mm lens, background softly out of focus',
  'A quick snapshot: slightly tilted, the subject a little off-centre, a touch of motion blur in the hands',
  'Shot on film: visible grain, slightly soft, muted colour',
  'Taken from a little above, at arm’s length, like a casual photo',
  'Taken from low down, looking slightly up, with more of the surroundings in frame',
] as const;

export const COLOURS = [
  'true-to-life, neutral colour',
  'slightly cool, desaturated colour',
  'muted colour, a little underexposed',
  'bright, airy colour with soft contrast',
  'natural colour with deep, unlifted shadows',
] as const;

export const EXPRESSIONS = [
  'mid-laugh, eyes creased, mouth open',
  'relaxed and neutral, mouth closed, serious',
  'looking away, thinking about something',
  'talking mid-sentence, caught between words',
  'concentrating on what they are doing',
  'a small, private smile, looking off to one side',
  'eyes closed, breathing out',
  'serious and direct, looking straight at the camera',
] as const;

export const CLOTHES = [
  'a plain white t-shirt',
  'a faded navy t-shirt',
  'a grey hoodie',
  'a black tank top',
  'a light-blue denim shirt, sleeves rolled up',
  'a cream knit jumper',
  'a rust-coloured linen shirt, unbuttoned at the neck',
  'a charcoal long-sleeved top',
  'a striped Breton top',
  'a washed-out black t-shirt',
] as const;

/**
 * Every new photo of a person: one picture with them in it once. Said only in terms of what we want: the
 * image AI on this PC (and others) can't follow "not", so "not a collage or grid" asked for a collage and a
 * grid. No words for what we don't want go into a prompt (decision 100).
 */
export const ONE_OF_YOU =
  'A single candid photograph of one moment, with this person in it once. The people around them are ' +
  'strangers with their own faces, hair and builds.';
/** The same, when the prompt mentions nobody else: then they're alone (a personal model otherwise tends to
 * fill the background with more of the person). */
export const ONE_OF_YOU_ALONE =
  'A single candid photograph of one moment, with this person alone in it: the only person in the whole picture, in a quiet, deserted spot.';
/** Said again near the end when you ticked "Only me in the photos" (decision 104): the image AI weighs the start and end most. */
export const ALONE_AGAIN = 'A quiet, deserted spot, with this one person alone in the frame.';
/** Said right after who it is (decision 105), so a personal model learned from face photos draws the right body and clothes. */
export const GENDER_LINE = {
  man: "He is a man, with a man's build, men's clothes and a man's way of standing and moving.",
  woman: "She is a woman, with a woman's build, women's clothes and a woman's way of standing and moving.",
} as const;
/** Whether "Only me in the photos" starts ticked: yes, unless the prompt brings other people in. */
export const onlyMeByDefault = (text: string) => !OTHER_PEOPLE.test(text);
/** Words that bring other people into a picture. */
export const OTHER_PEOPLE =
  /\b(people|persons|(?:another|other|second|third) person|friends?|family|partner|wife|husband|girlfriend|boyfriend|kids?|children|child|sons?|daughters?|baby|babies|class|students?|crowd|group|team|colleagues?|co-?workers|couple|others|strangers|audience|clients?|customers?|someone|somebody|everyone|teacher|instructor|coach|man|woman|men|women|guests?|parents?|mum|mom|dad|brother|sister)\b/i;

/** What every image is asked for: the real-photo cues AI images usually miss. */
/** The line for a photo with no person in it. */
export const NO_PERSON = 'An empty scene: only the place and the things in it.';

export const REALISM =
  'An unplanned photograph someone actually took: uneven real-world light, real skin with pores, marks and ' +
  'uneven tone, stray hairs, creased clothes, slightly imperfect focus and framing, natural sensor noise and ' +
  'true-to-life, matte colour.';

export interface Look {
  light: string;
  camera: string;
  colour: string;
  expression?: string;
  clothes?: string;
}

/** The option used least by `others` (ties broken at random), so a gallery's shots differ from each other. */
function leastUsed<T extends string>(options: readonly T[], used: (string | undefined)[], random: () => number): T {
  const counts = options.map((o) => used.filter((u) => u === o).length);
  const min = Math.min(...counts);
  const pool = options.filter((_, i) => counts[i] === min);
  return pool[Math.floor(random() * pool.length)];
}

/** A look for a shot, different from the looks `others` already have where possible. */
export function pickLook(kind: 'portrait' | 'no_person', others: Look[], random: () => number = Math.random): Look {
  const look: Look = {
    light: leastUsed(LIGHTS, others.map((o) => o.light), random),
    camera: leastUsed(CAMERAS, others.map((o) => o.camera), random),
    colour: leastUsed(COLOURS, others.map((o) => o.colour), random),
  };
  if (kind === 'portrait') {
    look.expression = leastUsed(EXPRESSIONS, others.map((o) => o.expression), random);
    look.clothes = leastUsed(CLOTHES, others.map((o) => o.clothes), random);
  }
  return look;
}

// What your own prompt already decides. Where it does, the look leaves that part out, so the photo follows your
// words and the text sent doesn't contradict them (shared gallery wording only counts for clothes and colour,
// which it usually sets for every photo; light, camera and expression are left to each shot's own prompt).
const SAYS = {
  light: /\b(light|lighting|lit|sun|sunlit|sunlight|daylight|dusk|dawn|golden hour|sunset|sunrise|shade|shadows?|lamp|candle)\b/i,
  camera: /\b(close-?up|from (directly )?above|overhead|over-the-shoulder|from below|low angle|high angle|wide angle|lens|\d+ ?mm|film|phone|selfie|seen from)\b/i,
  colour: /\b(colou?r(ed)? grade|colou?r grading|black and white|black-and-white|monochrome|b ?& ?w|sepia|desaturated|tones?)\b/i,
  expression: /\b(smil\w*|laugh\w*|grin\w*|serious|thoughtful|expression|eyes closed|frown\w*|calm face)\b/i,
  clothes: /\b(cloth(es|ing)?|wear(s|ing)?|dressed|dress|shirt|t-shirt|tee|top|jumper|sweater|hoodie|jacket|outfit|leggings|shorts|trousers|jeans|swimsuit|barefoot)\b/i,
};

/** The parts of `look` that your prompts leave open: the rest is left out, as you've said it yourself. */
export function openLook(look: Look, yours: { gallery?: string; shot?: string } = {}): Partial<Look> {
  const shot = yours.shot ?? '';
  const both = `${yours.gallery ?? ''}\n${shot}`;
  const out: Partial<Look> = {};
  if (!SAYS.light.test(shot)) out.light = look.light;
  if (!SAYS.camera.test(shot)) out.camera = look.camera;
  if (!SAYS.colour.test(both)) out.colour = look.colour;
  if (look.expression && !SAYS.expression.test(shot)) out.expression = look.expression;
  if (look.clothes && !SAYS.clothes.test(both)) out.clothes = look.clothes;
  return out;
}

/** The look as a paragraph of the prompt, without the parts your own prompts already decide. */
export function lookText(look: Look | null | undefined, yours: { gallery?: string; shot?: string } = {}) {
  if (!look) return '';
  const l = openLook(look, yours);
  const parts: string[] = [];
  if (l.light) parts.push(`Light: ${l.light}.`);
  if (l.camera) parts.push(`${l.camera}.`);
  if (l.colour) parts.push(`Colour: ${l.colour}.`);
  if (l.expression) parts.push(`Expression: ${l.expression}.`);
  if (l.clothes) parts.push(`Wearing ${l.clothes}.`);
  if (!parts.length) return '';
  return `This shot's look, unless the description above says otherwise: ${parts.join(' ')}`;
}
