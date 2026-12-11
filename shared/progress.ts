// How far along an image being made is (worked out on the server, see server/generation/progress.ts).

export interface JobProgress {
  /** 'waiting': in the queue; 'making': the engine is on it. */
  state: 'waiting' | 'making';
  /** Images in front of it on the same engine (waiting only). */
  ahead: number;
  /** 0–95 while making (never 100 until it's really done); 0 while waiting. */
  percent: number;
  /** About how many seconds until it's ready. */
  etaSeconds: number;
  /** Taking clearly longer than usual. */
  slow: boolean;
  /** This one also loads the AI first (the first image after a break, on this PC). */
  warmingUp: boolean;
}

/** "about 40 s", "about 3 min", "about 1 h 10 min". */
/** "about 40 s", "about 3 min", "about 1 h 10 min". */
export function aboutTime(seconds: number): string {
  if (seconds < 60) return `about ${Math.max(5, Math.round(seconds / 5) * 5)} s`;
  const min = Math.round(seconds / 60);
  if (min < 60) return `about ${min} min`;
  return `about ${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
}
