// Choosing reference photos for a shot automatically: the photos that best show what the shot needs.
// A head-and-shoulders shot wants clear front-on faces; a full-body shot also needs photos that show
// the person's build and proportions. Only approved, active real photos of the shot's person are used.
import type { Framing } from '../../shared/people';

export interface CandidatePhoto {
  id: string;
  tags: string[];
  created_at: string | Date;
  low_resolution?: boolean;
  original_filename?: string;
}

export interface Choice {
  primary: string | null;
  supporting: string[];
  /** Plain-language reasons, shown under "Choose photos for me". */
  reasons: string[];
}

const ANGLES = ['front', 'three-quarter', 'profile'] as const;
const FRAMES = ['close-up', 'half-body', 'full-body'] as const;

function primaryScore(p: CandidatePhoto, framing: Framing) {
  const t = new Set(p.tags);
  let s = 0;
  s += t.has('front') ? 6 : t.has('three-quarter') ? 3 : 0;
  // The primary photo carries the face: prefer a close-up unless the shot is mostly body.
  if (framing === 'close-up') s += t.has('close-up') ? 4 : t.has('half-body') ? 1 : 0;
  else if (framing === 'half-body') s += t.has('half-body') ? 4 : t.has('close-up') ? 3 : 0;
  else s += t.has('half-body') ? 3 : t.has('close-up') ? 2 : t.has('full-body') ? 2 : 0;
  s += t.has('neutral') || t.has('natural-smile') ? 1 : 0;
  s += p.low_resolution ? -3 : 1;
  return s;
}

const newest = (a: CandidatePhoto, b: CandidatePhoto) => +new Date(b.created_at) - +new Date(a.created_at);

/**
 * Pick a primary photo and supporting photos for a shot, at most `max` in total. Supporting photos are
 * chosen greedily to cover angles the primary doesn't (three-quarter, profile) and, for body shots,
 * the framings that show build and height.
 */
export function chooseReferences(photos: CandidatePhoto[], framing: Framing, max: number, usedAsMain: Map<string, number> = new Map()): Choice {
  const reasons: string[] = [];
  if (!photos.length || max < 1) return { primary: null, supporting: [], reasons: ['No approved, active photos of this person yet.'] };
  // Shots in the same gallery lead with different photos where they can, so their faces aren't all the same
  // angle and expression.
  const score = (p: CandidatePhoto) => primaryScore(p, framing) - 4 * (usedAsMain.get(p.id) ?? 0);
  const ranked = [...photos].sort((a, b) => score(b) - score(a) || newest(a, b));
  const primary = ranked[0];
  reasons.push(`Main photo: ${describe(primary)}.`);

  const chosen: CandidatePhoto[] = [primary];
  const covered = new Set<string>(primary.tags);
  const wantFrames: string[] = framing === 'full-body' ? ['full-body', 'half-body'] : framing === 'half-body' ? ['half-body', 'full-body'] : ['close-up'];
  const want = new Set<string>([...ANGLES, ...wantFrames]);
  const pool = ranked.slice(1);
  while (chosen.length < max && pool.length) {
    let best = -Infinity;
    let bestIdx = 0;
    for (const [i, p] of pool.entries()) {
      const t = new Set(p.tags);
      let gain = 0;
      for (const w of want) if (t.has(w) && !covered.has(w)) gain += wantFrames.includes(w) ? 5 : 3;
      for (const f of wantFrames) if (t.has(f)) gain += 1;
      if (t.has('front') || t.has('three-quarter')) gain += 1;
      if (p.low_resolution) gain -= 2;
      if (gain > best) {
        best = gain;
        bestIdx = i;
      }
    }
    if (best <= 0 && chosen.length >= Math.min(4, max)) break; // nothing new to add
    const [p] = pool.splice(bestIdx, 1);
    chosen.push(p);
    for (const t of p.tags) covered.add(t);
  }
  const extra = chosen.slice(1);
  if (extra.length) reasons.push(`${extra.length} more ${extra.length === 1 ? 'photo' : 'photos'}: ${extra.map(describe).join('; ')}.`);
  if (framing !== 'close-up' && !chosen.some((p) => p.tags.includes('full-body') || p.tags.includes('half-body'))) {
    reasons.push('Tip: tag some photos "Waist up" or "Full body" in Reference photos so the engine also sees your build.');
  }
  if (!chosen.some((p) => p.tags.length)) reasons.push('Tip: tag your photos (angle and framing) so Photo Studio can choose better.');
  return { primary: primary.id, supporting: extra.map((p) => p.id), reasons };
}

function describe(p: CandidatePhoto) {
  const angle = ANGLES.find((a) => p.tags.includes(a));
  const frame = FRAMES.find((f) => p.tags.includes(f));
  const label = [angle ? angle.replace('-', ' ') : null, frame ? { 'close-up': 'head and shoulders', 'half-body': 'waist up', 'full-body': 'full body' }[frame] : null]
    .filter(Boolean)
    .join(', ');
  return `${p.original_filename ?? 'photo'}${label ? ` (${label})` : ''}`;
}
