import {ANSWERS, LOOK, type Sighting} from './types.ts';

/**
 * How the tiles look that the wearer had to correct. The same tile looks the same the next time, so the same mistake
 * does not come back. Plain data: it goes into localStorage as it is.
 */
export interface Looks {
  /** From this likeness on, two looks are the same tile of the same set; the namer's file says how much that is. */
  same: number;
  /** Oldest first. */
  known: {answer: number; look: number[]}[];
}

const MOST = 60;

export const newLooks = (same = 0.8): Looks => ({same, known: []});

export function likeness(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < LOOK; i++) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

/** Keeps in mind that a tile looking like this is that one. What it was thought to be before is forgotten. */
export function remember(looks: Looks, answer: number, look: ArrayLike<number>): Looks {
  const doubt = (looks.same + 1) / 2;
  const kept = looks.known.filter(entry => likeness(entry.look, look) < (entry.answer === answer ? 0.98 : doubt));
  // Three digits are plenty and keep the storage small.
  const short = Array.from({length: LOOK}, (_, i) => Math.round((look[i] ?? 0) * 1000) / 1000);
  return {...looks, known: [...kept, {answer, look: short}].slice(-MOST)};
}

/** The sighting with its odds moved towards what the wearer said about tiles that look like it. */
export function recall(looks: Looks, sighting: Sighting): Sighting {
  let best = looks.same;
  let answer = -1;
  for (const entry of looks.known) {
    const like = likeness(entry.look, sighting.look);
    if (like > best) [best, answer] = [like, entry.answer];
  }
  if (answer < 0) return sighting;
  const share = Math.min(0.96, 0.7 + ((best - looks.same) / Math.max(0.01, 1 - looks.same)) * 0.6);
  const odds = new Float32Array(ANSWERS);
  for (let i = 0; i < ANSWERS; i++) odds[i] = sighting.odds[i]! * (1 - share);
  odds[answer]! += share;
  return {...sighting, odds};
}
