// People, their face-and-body profile, and shot framing. Shared by the server and the browser.

export const SELF_PERSON_ID = '00000000-0000-4000-8000-000000000001';

export type ProfileField =
  | 'gender'
  | 'age'
  | 'height'
  | 'build'
  | 'skin'
  | 'hair'
  | 'facialHair'
  | 'eyes'
  | 'face'
  | 'features'
  | 'posture';

export type PersonProfile = Partial<Record<ProfileField, string>>;

/** The profile form, in the order it reads in a prompt. Face first, then body. */
export const PROFILE_FIELDS: { id: ProfileField; label: string; group: 'face' | 'body' | 'about'; placeholder: string; hint?: string }[] = [
  { id: 'gender', label: 'Gender', group: 'about', placeholder: 'man' },
  { id: 'age', label: 'Age', group: 'about', placeholder: 'late 40s' },
  { id: 'face', label: 'Face shape', group: 'face', placeholder: 'oval face, strong jaw, slightly asymmetric smile' },
  { id: 'eyes', label: 'Eyes and brows', group: 'face', placeholder: 'deep-set brown eyes, thick straight brows' },
  { id: 'hair', label: 'Hair', group: 'face', placeholder: 'short dark-brown hair, receding at the temples' },
  { id: 'facialHair', label: 'Facial hair', group: 'face', placeholder: 'short salt-and-pepper beard, neatly trimmed' },
  { id: 'skin', label: 'Skin', group: 'face', placeholder: 'light olive skin, a few freckles, visible laughter lines' },
  { id: 'height', label: 'Height', group: 'body', placeholder: 'about 183 cm (6 ft)' },
  { id: 'build', label: 'Build', group: 'body', placeholder: 'lean, athletic build with broad shoulders', hint: 'Slim, lean, athletic, average, broad, muscular, stocky, heavy, curvy…' },
  { id: 'posture', label: 'Posture and movement', group: 'body', placeholder: 'upright, relaxed posture; long arms and legs' },
  { id: 'features', label: 'Distinguishing features', group: 'body', placeholder: 'thin metal glasses, small tattoo on left forearm' },
];

export const BUILD_SUGGESTIONS = ['slim', 'lean', 'athletic', 'average', 'broad-shouldered', 'muscular', 'stocky', 'heavy-set', 'curvy', 'petite', 'tall and slender'];

const MAX_FIELD = 200;

/** Keep only known fields, trimmed and length-limited. */
export function cleanProfile(input: unknown): PersonProfile {
  const out: PersonProfile = {};
  if (!input || typeof input !== 'object') return out;
  for (const f of PROFILE_FIELDS) {
    const v = (input as Record<string, unknown>)[f.id];
    if (typeof v === 'string' && v.trim()) out[f.id] = v.trim().replace(/\s+/g, ' ').slice(0, MAX_FIELD);
  }
  return out;
}

/**
 * One plain sentence describing the person's face and body, used in every prompt for them.
 * e.g. "a man in his late 40s, about 183 cm (6 ft) tall, lean, athletic build; oval face, strong jaw; …"
 */
export function profileSentence(p: PersonProfile): string {
  if (!PROFILE_FIELDS.some((f) => p[f.id])) return '';
  // "about 183 cm" → "about 183 cm tall"; "tall" or "average height" as they are; "average" → "average height".
  const h = p.height?.trim();
  const height = !h ? '' : /\d/.test(h) ? `${h} tall` : /\b(tall|short|height|petite)\b/i.test(h) ? h : `${h} height`;
  const who = [p.gender || 'person', p.age, height, p.build].filter(Boolean).join(', ');
  return [who, p.face, p.eyes, p.hair, p.facialHair, p.skin, p.posture, p.features].filter((x) => !!x && !!x.trim()).join('; ');
}

/** How much of the profile is filled in, for the "profile complete" meter. */
export function profileCompleteness(p: PersonProfile): { filled: number; total: number } {
  return { filled: PROFILE_FIELDS.filter((f) => p[f.id]).length, total: PROFILE_FIELDS.length };
}

// ------------------------------------------------------------------------------------------------
// Framing: how much of the person a shot shows. Decides which reference photos are most useful.
// ------------------------------------------------------------------------------------------------

export type Framing = 'close-up' | 'half-body' | 'full-body';
export const FRAMINGS: { id: Framing | 'auto'; label: string }[] = [
  { id: 'auto', label: 'Work it out from the prompt' },
  { id: 'close-up', label: 'Head and shoulders' },
  { id: 'half-body', label: 'Waist up' },
  { id: 'full-body', label: 'Full body' },
];

const FULL = /\b(full[- ]?(body|length)|head to toe|standing|lying|from (directly )?above|overhead|swim(ming)?|climb(ing)?|carry(ing)?|walk(ing|s)?|stride|mid-stride|running|jog|hik(e|ing)|yoga|stretch|movement|mobility|pose|dance|squat|lunge|whole body|on (a|the) (beach|path|trail)|coastal walk)\b/i;
const CLOSE = /\b(head[- ]and[- ]shoulders|headshot|close[- ]?up|chest up|from the chest up|portrait of (the|his|her|their) face|face fills)\b/i;
const TORSO = /\b(torso|ribs|belly|abdomen|over[- ]the[- ]shoulder)\b/i;
const HALF = /\b(waist[- ]up|half[- ]body|seated|sitting|at (a|the) (desk|table|laptop)|laptop|desk|table|cushion|meditat)/i;

/** A shot's framing: the chosen one, or worked out from its prompt. */
export function inferFraming(prompt: string, chosen: string | null | undefined = 'auto'): Framing {
  if (chosen === 'close-up' || chosen === 'half-body' || chosen === 'full-body') return chosen;
  if (TORSO.test(prompt)) return 'half-body';
  if (CLOSE.test(prompt)) return 'close-up';
  if (FULL.test(prompt)) return 'full-body';
  if (HALF.test(prompt)) return 'half-body';
  return 'close-up';
}

/** A rare word the personal model learns to associate with this person. */
export function newTriggerWord(random: () => number = Math.random): string {
  const letters = 'bcdfghjkmnpqrstvwxz';
  let s = 'zx';
  for (let i = 0; i < 6; i++) s += letters[Math.floor(random() * letters.length)];
  return s;
}

// ------------------------------------------------------------------------------------------------
// Man or woman (decision 105): photos of a person are drawn as one. Set by hand (profile.gender), or read
// from their photos by the AI on this PC.
// ------------------------------------------------------------------------------------------------

export type Gender = 'man' | 'woman';

/** "male", "a man in his 40s", "Woman" → man / woman; anything else → null. */
export function genderOf(text?: string | null): Gender | null {
  const t = String(text ?? '').toLowerCase();
  if (/\b(woman|women|female|girl|lady|she|her)\b/.test(t)) return 'woman';
  if (/\b(man|men|male|boy|guy|gentleman|he|him)\b/.test(t)) return 'man';
  return null;
}

/** The person's gender: as set by hand, else as read from their photos. */
export function personGender(p: { profile?: Record<string, string> | null; detected_gender?: string | null } | null | undefined): Gender | null {
  if (!p) return null;
  return genderOf(p.profile?.gender) ?? (p.detected_gender === 'man' || p.detected_gender === 'woman' ? p.detected_gender : null);
}
