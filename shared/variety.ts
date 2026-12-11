// "6 photos of me, each one in a different yoga posture" describes the set, not one photo. Sent as it is to
// each image, an engine draws the set: a grid of six of you in one picture. So each photo is sent its own
// share of it: "each one" goes, "a different yoga posture" becomes one yoga posture, and where Photo Studio
// knows the kind of thing (yoga poses, poses) each photo is given a different one, so the set really varies.

/** Words that only make sense about the set: "each one", "every photo", "each of them". */
const SET_WORDS = /,?\s*\b(?:(?:each|every)\s+(?:single\s+)?(?:one|photo|image|picture|shot)|each\s+of\s+(?:them|these|the\s+photos))\b,?/gi;

const STOP =
  '(?:in|on|at|with|and|or|for|by|of|while|wearing|holding|to|from|near|under|against|around|across|through|along|inside|outside|over|during|after|before|as|like|that|which|who|where|when|each|every)';
/** "a different yoga posture", "different outfits", "various places", "a variety of poses". */
const DIFFERENT = new RegExp(
  `\\b(?:(?:a|an|one)\\s+)?(?:different|various|varied|a variety of|a range of|several different)\\s+((?!${STOP}\\b)[\\w-]+(?:[ \\t]+(?!${STOP}\\b)[\\w-]+){0,2})(?=[\\s,.;:!?)]|$)`,
  'i',
);

export const YOGA_POSES = [
  'tree pose: standing tall on one leg, the other foot pressed against the inner thigh, palms together above the head',
  'warrior II: feet wide apart, front knee bent over the ankle, arms stretched out level to each side, gaze over the front hand',
  'downward-facing dog: hands and feet on the mat, hips pushed high, the body making an upside-down V',
  'seated cross-legged meditation: sitting tall on the mat, hands resting on the knees, eyes closed',
  'triangle pose: legs wide and straight, leaning to one side with one hand on the shin and the other arm reaching straight up',
  'cobra pose: lying face down, hands under the shoulders, chest lifted and looking ahead',
  "child's pose: kneeling, sitting back on the heels, forehead on the mat, arms stretched forward",
  'boat pose: balancing on the sit bones, legs raised straight, arms reaching forward beside the knees',
  'bridge pose: lying on the back, knees bent, feet flat, hips lifted high',
  'standing forward fold: legs straight, folding forward from the hips, hands toward the floor',
  'low lunge: one knee down on the mat, the front knee bent, arms reaching up overhead',
  'side plank: balancing on one hand and the edge of one foot, body in a straight line, the other arm reaching up',
];

export const POSES = [
  'standing relaxed, weight on one leg, hands in pockets',
  'sitting on a low wall, leaning forward with forearms on the knees',
  'walking toward the camera mid-stride',
  'leaning back against a wall, arms folded',
  'crouching down, forearms resting on the knees',
  'sitting on the ground, knees up, arms loosely around them',
  'standing side-on, looking off into the distance',
  'sitting at a table, chin resting on one hand',
];

const singular = (w: string) => (/clothes|clothing/i.test(w) ? w.replace(/clothes|clothing/i, 'outfit') : w.replace(/(?<!s)s$/i, ''));

/** One kind of thing Photo Studio can vary across a set, picked by what the words are about. */
function variantsFor(thing: string, whole: string): { label: string; list: string[] } | null {
  if (/\b(yoga|asanas?)\b/i.test(thing) || (/\b(poses?|postures?|positions?)\b/i.test(thing) && /\byoga\b/i.test(whole))) return { label: 'Yoga pose', list: YOGA_POSES };
  if (/\b(poses?|postures?|positions?)\b/i.test(thing)) return { label: 'Pose', list: POSES };
  return null;
}

/**
 * What one photo of a set is sent: the description with set-only words taken out and, where the set asks
 * for variety Photo Studio knows how to give, this photo's own pose. `i` counts from 0.
 */
/** Whether a description is written about the whole set ("each one in a different yoga posture"). */
export function aboutTheSet(text: string): boolean {
  return new RegExp(SET_WORDS.source, 'i').test(text) || DIFFERENT.test(text);
}

export function forPhoto(description: string, i: number): string {
  const paragraphs = description.split(/\n\s*\n/);
  const extra: string[] = [];
  const out = paragraphs.map((p) => onePhoto(p, description, i, extra));
  if (extra.length) out[0] = `${out[0].replace(/([^.!?])$/, '$1.')} ${extra.join(' ')}`;
  return out.filter(Boolean).join('\n\n');
}

function onePhoto(paragraph: string, description: string, i: number, extra: string[]): string {
  let text = paragraph.replace(SET_WORDS, (m) => (/,\s*$/.test(m) && /^,/.test(m) ? ',' : ' ')).replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([,.;:!?])/g, '$1');
  for (let guard = 0; guard < 4; guard++) {
    const m = text.match(DIFFERENT);
    if (!m) break;
    const thing = m[1];
    const v = variantsFor(thing, description);
    const one = singular(thing);
    text = text.slice(0, m.index) + `${/^[aeiou]/i.test(one) ? 'an' : 'a'} ${one}` + text.slice(m.index! + m[0].length);
    // A pose needs the whole body in the picture, or it comes back as a head-and-shoulders portrait.
    if (v) extra.push(`${v.label} for this photo: ${v.list[i % v.list.length].replace(': ', ' — ')}. Their whole body is in the frame, head to feet.`);
  }
  return text.replace(/^\s*,\s*/, '').replace(/^Me,\s*/, 'Me ').trim();
}

/** The set's description for a name: "Me, each one in a different yoga posture" → "Me in different yoga postures". */
export function forName(text: string): string {
  let t = text.replace(SET_WORDS, ' ').replace(/\s{2,}/g, ' ').replace(/\s+([,.;:!?])/g, '$1');
  const m = t.match(DIFFERENT);
  if (m) {
    const plural = /s$/i.test(m[1]) ? m[1] : `${m[1]}s`;
    t = t.slice(0, m.index) + `different ${plural}` + t.slice(m.index! + m[0].length);
  }
  return t.replace(/^\s*,\s*/, '').replace(/^Me,\s*/, 'Me ').trim();
}
