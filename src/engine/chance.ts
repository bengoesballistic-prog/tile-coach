import type {HouseRules} from './types.ts';

/** Chances to finish a hand in the turns that are left. */

/** Chance per coming turn, starting now, that another player ends the hand. */
export type Hazard = readonly number[];

/** What is left of the hand. */
export interface Time {
  /** Tiles I cannot see. */
  unseenTotal: number;
  /** My remaining draws. */
  draws: number;
  hazard: Hazard;
}

/** Helpful tiles still out there. */
export interface Supply {
  tiles: number;
  /** What other players' discards add, as if there were this many more tiles to draw. */
  calls: number;
}

/** Chance that one turn brings a helpful tile. */
export function perTurn({tiles, calls}: Supply, unseenTotal: number): number {
  if (tiles <= 0 || unseenTotal <= 0) return 0;
  return 1 - (1 - Math.min(0.95, tiles / unseenTotal)) * Math.exp(-calls / unseenTotal);
}

/**
 * The chance to finish first, seen from each coming turn: entry 0 is now, entry 1 after my next turn.
 * Always `draws + 1` long, and the last entry is 0.
 */
export type Curve = Float64Array;

/**
 * One tile to wait for before `after` begins; null when that tile wins. A hand that waits for unusually
 * few tiles can also improve sideways: `better` is the same stage with an ordinary supply, and `improves`
 * the chance per turn to get there.
 */
export function stepBefore(
  chance: number, after: Curve | null, {draws, hazard}: Time, better?: Curve | null, improves = 0,
): Curve {
  const curve = new Float64Array(draws + 1);
  for (let turn = draws - 1; turn >= 0; turn--) {
    const lasts = 1 - (hazard[Math.min(turn, hazard.length - 1)] ?? 0);
    const same = better ? (1 - improves) * curve[turn + 1]! + improves * better[turn + 1]! : curve[turn + 1]!;
    curve[turn] = chance * (after ? lasts * after[turn + 1]! : 1) + (1 - chance) * lasts * same;
  }
  return curve;
}

/** Several futures in one, by weight. */
export function blend(branches: readonly {weight: number; after: Curve}[], length: number): Curve {
  const mixed = new Float64Array(length);
  const all = branches.reduce((sum, branch) => sum + branch.weight, 0);
  if (all <= 0) return mixed;
  for (const {weight, after} of branches) {
    for (let turn = 0; turn < length; turn++) mixed[turn]! += (weight / all) * after[turn]!;
  }
  return mixed;
}

/** Chance per turn that a hand waiting for fewer tiles than usual finds a better shape; measured by tools/calibrate.ts. */
export const improving = (tiles: number, usual: number) => 0.45 * Math.max(0, 1 - tiles / usual);

/** A pung can be called from three players: this much more often than it is drawn. */
export const PUNG_CALLS = 2.1;

/** Chance that one of these last copies still comes. */
export const arrives = (tiles: number, open: boolean, {unseenTotal, draws}: Time) =>
  1 - Math.exp((-0.6 * draws * tiles * (open ? 1 + PUNG_CALLS : 1)) / Math.max(1, unseenTotal));

/** Helpful tiles usually left when this many are still missing. Index 0 is unused. */
export type Usual = readonly number[];

export const usually = (usual: Usual, missing: number) => usual[Math.min(missing, usual.length - 1)]!;

/** Chance that 0, 1, 2... copies arrive when `expected` are expected; the last entry is "`most` or more". */
export function arrivals(expected: number, most: number): number[] {
  const chances: number[] = [];
  let term = Math.exp(-expected);
  let rest = 1;
  for (let count = 0; count < most; count++) {
    chances.push(term);
    rest -= term;
    term *= expected / (count + 1);
  }
  return [...chances, Math.max(0, rest)];
}

/** Expected value of `points(total)` when independent extras may each add to `sure`. */
export function spread(sure: number, extras: readonly (readonly [chance: number, value: number])[], points: (total: number) => number): number {
  let totals = new Map<number, number>([[sure, 1]]);
  for (const [chance, value] of extras) {
    if (chance <= 0) continue;
    const next = new Map<number, number>();
    for (const [total, weight] of totals) {
      next.set(total, (next.get(total) ?? 0) + weight * (1 - chance));
      next.set(total + value, (next.get(total + value) ?? 0) + weight * chance);
    }
    totals = next;
  }
  let sum = 0;
  for (const [total, weight] of totals) sum += weight * points(total);
  return sum;
}

/** Hong Kong with next to no minimum: every finished hand wins, so only speed counts. */
export const anyHandWins = ({rules, minFaan}: Pick<HouseRules, 'rules' | 'minFaan'>) => rules === 'hk' && minFaan <= 1;

/** Points of an ordinary win under each rule set, and what winning is worth whatever it pays. */
const ORDINARY = {hk: 16, riichi: 4000, american: 50} as const;
const JUST_WINNING = {hk: 4, riichi: 300, american: 5} as const;
/** Without a minimum, Hong Kong hands are played for the win itself: most of them pay next to nothing. */
const ANY_WIN = 12;

/**
 * How much a win of this size is worth to someone who mainly wants to win: twice the points count for
 * about 1.3 times as much, so a likely small win beats an unlikely big one. A hand that may not be
 * declared stays worth nothing.
 */
export function appeal(points: number, house: Pick<HouseRules, 'rules' | 'minFaan'>): number {
  const usual = ORDINARY[house.rules];
  const extra = anyHandWins(house) ? ANY_WIN : JUST_WINNING[house.rules];
  return points <= 0 ? 0 : usual * Math.sqrt((points + extra) / (usual + extra));
}
