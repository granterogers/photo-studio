// Turns one pasted prompt into a gallery: the shared description, and one shot per photo.
//
// A numbered list ("1. about-portrait (tall): me from the chest up…") becomes one shot per item, with
// its name, shape and "no people" taken from the item. Without a list, the whole prompt is one
// description and the gallery gets as many photos of it as asked for. Pure: used by the page (for the
// preview) and the server (to create the gallery), so both always agree.

export type PlanAspect = 'portrait' | 'landscape' | 'square';
export interface PlannedShot {
  name: string;
  prompt: string;
  aspect: PlanAspect;
  kind: 'portrait' | 'no_person';
}
export interface PromptPlan {
  /** Suggested gallery name. */
  name: string;
  /** Sent with every photo. */
  galleryPrompt: string;
  shots: PlannedShot[];
  /** True when the photos came from a numbered list in the prompt. */
  fromList: boolean;
  /** Sentences left out because they're instructions to a chat assistant, not part of the picture. */
  dropped: string[];
}

export const MAX_PHOTOS = 50;

const ITEM = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const NO_PEOPLE = /\b(no (people|person|one|humans?|figures?)|without (any )?(people|a person|anyone)|nobody|empty of people)\b/i;
// Sentences about the conversation rather than the picture ("make them one at a time, wait for me to say next").
const META = [
  /\bone at a time\b/i,
  /\bin this order\b/i,
  /\bwait for (me|my)\b/i,
  /\btell me\b/i,
  /\bsay ["“']?next\b/i,
  /\bafter each (one|image|photo)\b/i,
  /\b(need|want|make|create|generate|give me)\b[^.]*\b\d+\s+(\w+\s+)?(photos|images|pictures|shots)\b/i,
];

const COUNTED = /^.*?\b\d+\s+(?:[\w-]+\s+){0,2}?(?:photos|images|pictures|shots)\b\s*(of\s+(?:me|myself)\b)?\s*(?:of\b|showing\b|with\b|where\b|in which\b)?[\s,:;-]*/i;

/** What a "make N photos of…" sentence asks to see, without the count; '' when it's only the count. */
function pictureIn(sentence: string): string {
  if (!/\b(need|want|make|create|generate|give me)\b/i.test(sentence) || META.slice(0, -1).some((r) => r.test(sentence))) return '';
  const m = sentence.match(COUNTED);
  if (!m) return '';
  const rest = sentence.slice(m[0].length).trim();
  if (rest.replace(/[.!?"”']/g, '').split(/\s+/).filter(Boolean).length < 3 || /^(for|to|that|so)\b/i.test(rest)) return '';
  return m[1] ? `Me ${rest}` : cap(rest);
}

export function aspectFrom(text: string): PlanAspect | null {
  if (/\b(square|1:1)\b/i.test(text)) return 'square';
  if (/\b(wide|landscape|horizontal|banner|16:9|3:2)\b/i.test(text)) return 'landscape';
  if (/\b(tall|portrait orientation|vertical|upright|9:16|2:3|4:5)\b/i.test(text)) return 'portrait';
  if (/^\s*portrait\s*$/i.test(text)) return 'portrait';
  return null;
}

const sentences = (p: string) => p.match(/[^.!?]+[.!?]*["”']?\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function parseItem(text: string, n: number): PlannedShot {
  const t = text.replace(/\s+/g, ' ').trim();
  let name = `Photo ${n}`;
  let opts = '';
  let desc = t;
  // "about-portrait (tall, black and white): me from the chest up…"
  const withOpts = t.match(/^([^():]{1,60}?)\s*\(([^)]{1,80})\)\s*[:\-–—]\s*(.+)$/);
  // "About portrait: me from the chest up…"
  const plain = t.match(/^([^():.]{1,60}?)\s*[:\-–—]\s+(.+)$/);
  if (withOpts) [, name, opts, desc] = withOpts;
  else if (plain && plain[1].split(' ').length <= 6) [, name, desc] = plain;
  const extras = opts
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o && !aspectFrom(o) && !/^portrait$/i.test(o));
  const prompt = [extras.length ? `${cap(extras.join(', '))}.` : '', cap(desc.trim())].filter(Boolean).join(' ');
  return {
    name: name.trim(),
    prompt,
    aspect: aspectFrom(opts) ?? aspectFrom(desc) ?? 'portrait',
    kind: NO_PEOPLE.test(`${opts} ${desc}`) ? 'no_person' : 'portrait',
  };
}

function suggestName(text: string) {
  // "…my coaching website…" → "Coaching website"
  const what = text.match(/\bmy ([a-z][\w-]*(?: [a-z][\w-]*){0,3}? (?:website|site|page|blog|book|course|brand|newsletter|portfolio|profile|campaign|launch))\b/i);
  if (what) return cap(what[1]);
  const first = sentences(text.split(/\n\s*\n/)[0] ?? '')[0] ?? '';
  const words = first.replace(/[.!?]+$/, '').split(/\s+/).filter(Boolean);
  const name = words.slice(0, 7).join(' ');
  return name.length > 60 ? `${name.slice(0, 57)}…` : name || 'New gallery';
}

export function planFromPrompt(text: string, count = 1): PromptPlan {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const items: string[] = [];
  const rest: string[] = [];
  let inItem = false;
  for (const line of lines) {
    const m = line.match(ITEM);
    if (m) {
      items.push(m[2]);
      inItem = true;
    } else if (inItem && line.trim()) {
      // A wrapped item line: part of the item until a blank line.
      items[items.length - 1] += ` ${line.trim()}`;
    } else {
      if (!line.trim()) inItem = false;
      rest.push(line);
    }
  }

  const dropped: string[] = [];
  const keep = (p: string) =>
    sentences(p)
      .map((s) => {
        if (!META.some((r) => r.test(s))) return s;
        // "Create 8 photos of me doing yoga on a beach": only the count is an instruction; the picture is kept.
        const picture = pictureIn(s);
        dropped.push(picture ? s.slice(0, s.length - picture.length + (picture.startsWith('Me ') ? 3 : 0)).trim() || s : s);
        return picture;
      })
      .filter(Boolean)
      .join(' ');
  const paragraphs = rest
    .join('\n')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (items.length) {
    const galleryPrompt = paragraphs.map(keep).filter(Boolean).join('\n\n');
    return {
      name: suggestName(text),
      galleryPrompt,
      shots: items.slice(0, MAX_PHOTOS).map((t, i) => parseItem(t, i + 1)),
      fromList: true,
      dropped,
    };
  }

  // No list: every photo is a fresh take on the whole description.
  const description = paragraphs.map(keep).filter(Boolean).join('\n\n');
  const n = Math.min(MAX_PHOTOS, Math.max(1, Math.round(count) || 1));
  const aspect = aspectFrom(description) ?? 'portrait';
  const kind = NO_PEOPLE.test(description) && !/\b(me|my|myself|I)\b/.test(description) ? 'no_person' : 'portrait';
  return {
    name: suggestName(text),
    galleryPrompt: '',
    shots: Array.from({ length: n }, (_, i) => ({ name: `Photo ${i + 1}`, prompt: description, aspect, kind })),
    fromList: false,
    dropped,
  };
}
