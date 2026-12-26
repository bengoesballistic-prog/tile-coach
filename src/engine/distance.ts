import {EAST, isOrphan, PLAIN_KINDS} from './tiles.ts';
import type {Kind} from './types.ts';

/**
 * How many tiles a hand still needs to become sets and a pair.
 *
 * `counts` are the concealed tiles. `caps` say how many of each kind could ever be part of the finished
 * concealed hand: the copies held plus the copies not yet seen. Because of the caps, a set whose last
 * tiles are already on the table is never counted as possible.
 */

export interface Route {
  /** Kinds this route may use (1) or must ignore (0). */
  allow?: Uint8Array;
  /** False when every set must be a pung. */
  runs?: boolean;
  /** False when every set must be a run. */
  pungs?: boolean;
  /** Seven different pairs instead of sets. */
  pairs?: boolean;
  /** Thirteen orphans instead of sets. */
  orphans?: boolean;
  /** Kinds that must end up as a pung in the concealed hand. */
  forced?: Kind[];
}

export const IMPOSSIBLE = 99;

/** Costs for 0-4 sets without a pair, then 0-4 sets with a pair. */
type Costs = Uint8Array;
const CELLS = 10;

/** One suit with its costs, and what one more tile of each rank would make of it. */
interface Suit {
  costs: Costs;
  have: number[];
  cap: number[];
  runs: boolean;
  pungs: boolean;
  /** Filled when first asked for; null when the tile changes nothing. */
  more: (Costs | null | undefined)[];
}

const cache = new Map<number, Suit>();
const CACHE_LIMIT = 40000;

/**
 * Runs that began one rank and two ranks earlier. Three equal runs are the same tiles as three pungs, so two are
 * enough. Where only runs count, three equal ones are left out: they are too rare to look for.
 */
const STATES = 9;
let now = new Uint8Array(STATES * CELLS);
let next = new Uint8Array(STATES * CELLS);

/** Cheapest way to take 0-4 sets, with and without the pair, from one suit. Walks the ranks. */
function solveSuit(have: readonly number[], cap: readonly number[], runs: boolean, pungs: boolean): Costs {
  const length = have.length;
  now.fill(IMPOSSIBLE);
  now[0] = 0;
  for (let rank = 0; rank < length; rank++) {
    next.fill(IMPOSSIBLE);
    const held = have[rank]!;
    const most = cap[rank]!;
    const starts = runs && rank < length - 2 ? 2 : 0;
    for (let state = 0; state < STATES; state++) {
      const one = state % 3;
      const open = (state - one) / 3 + one;
      if (open > most) continue;
      for (let cell = 0; cell < CELLS; cell++) {
        const cost = now[state * CELLS + cell]!;
        if (cost >= IMPOSSIBLE) continue;
        const room = 4 - (cell % 5);
        for (let start = 0; start <= starts && start <= room && open + start <= most; start++) {
          const target = (one * 3 + start) * CELLS + cell + start;
          const used = open + start;
          put(target, cost, used, held);
          if (used + 2 <= most && cell < 5) put(target + 5, cost, used + 2, held);
          if (!pungs || start === room || used + 3 > most) continue;
          put(target + 1, cost, used + 3, held);
          if (used + 5 <= most && cell < 5) put(target + 6, cost, used + 5, held);
        }
      }
    }
    [now, next] = [next, now];
  }
  return now.slice(0, CELLS);
}

function put(target: number, cost: number, used: number, held: number): void {
  const total = used > held ? cost + used - held : cost;
  if (total < next[target]!) next[target] = total;
}

function suitAt(counts: Uint8Array, caps: Uint8Array, from: number, {runs = true, pungs = true, allow}: Route): Suit {
  const length = lengthOf(from);
  let key = (runs ? 1 : 0) + (pungs ? 2 : 0);
  for (let kind = from; kind < from + length; kind++) {
    const most = allow && !allow[kind] ? 0 : Math.min(4, caps[kind]!);
    key = key * 25 + Math.min(counts[kind]!, most) * 5 + most;
  }
  key = key * 2 + (length === 9 ? 1 : 0);
  const known = cache.get(key);
  if (known) return known;
  const have: number[] = [];
  const cap: number[] = [];
  for (let kind = from; kind < from + length; kind++) {
    const most = allow && !allow[kind] ? 0 : Math.min(4, caps[kind]!);
    have.push(Math.min(counts[kind]!, most));
    cap.push(most);
  }
  const straight = runs && length === 9;
  const suit: Suit = {costs: solveSuit(have, cap, straight, pungs), have, cap, runs: straight, pungs, more: []};
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(key, suit);
  return suit;
}

/** The costs with one more tile of this rank, or null when it helps nowhere. */
function withOneMore(suit: Suit, rank: number): Costs | null {
  const known = suit.more[rank];
  if (known !== undefined) return known;
  let costs: Costs | null = null;
  if (suit.have[rank]! < suit.cap[rank]!) {
    suit.have[rank]! += 1;
    costs = solveSuit(suit.have, suit.cap, suit.runs, suit.pungs);
    suit.have[rank]! -= 1;
    if (costs.every((cost, cell) => cost >= suit.costs[cell]!)) costs = null;
  }
  suit.more[rank] = costs;
  return costs;
}

function join(a: Costs, b: Costs): Costs {
  const out = new Uint8Array(CELLS).fill(IMPOSSIBLE);
  for (let i = 0; i < CELLS; i++) {
    const left = a[i]!;
    if (left >= IMPOSSIBLE) continue;
    for (let j = 0; j < CELLS; j++) {
      if (i >= 5 && j >= 5) break;
      const sets = (i % 5) + (j % 5);
      if (sets > 4) continue;
      const cell = sets + (i >= 5 || j >= 5 ? 5 : 0);
      const total = left + b[j]!;
      if (total < out[cell]!) out[cell] = total;
    }
  }
  return out;
}

/** The one cell of join(a, b) that counts in the end: exactly `sets` sets and the pair. */
function finish(a: Costs, b: Costs, sets: number): number {
  let best = IMPOSSIBLE;
  for (let i = 0; i <= sets; i++) {
    best = Math.min(best, a[i]! + b[5 + sets - i]!, a[5 + i]! + b[sets - i]!);
  }
  return best;
}

const SUITS = [0, 9, 18, EAST] as const;
const lengthOf = (from: number) => (from === EAST ? 7 : 9);

/** Takes forced pungs out of the hand first. Returns null when one of them cannot be made. */
function applyForced(counts: Uint8Array, caps: Uint8Array, sets: number, forced: Kind[]) {
  const restCounts = counts.slice();
  const restCaps = caps.slice();
  let cost = 0;
  for (const kind of forced) {
    if (restCaps[kind]! < 3) return null;
    const used = Math.min(3, restCounts[kind]!);
    cost += 3 - used;
    restCounts[kind]! -= used;
    restCaps[kind]! -= 3;
  }
  return {counts: restCounts, caps: restCaps, sets: sets - forced.length, cost};
}

function missingPairs(counts: Uint8Array, caps: Uint8Array, allow?: Uint8Array): number {
  let pairs = 0;
  let singles = 0;
  let empty = 0;
  for (let kind = 0; kind < PLAIN_KINDS; kind++) {
    if (caps[kind]! < 2 || (allow && !allow[kind])) continue;
    if (counts[kind]! >= 2) pairs++;
    else if (counts[kind]! === 1) singles++;
    else empty++;
  }
  if (pairs >= 7) return 0;
  if (pairs + singles >= 7) return 7 - pairs;
  if (pairs + singles + empty < 7) return IMPOSSIBLE;
  return singles + 2 * (7 - pairs - singles);
}

function missingOrphans(counts: Uint8Array, caps: Uint8Array): number {
  let needed = 14;
  let pair = false;
  let pairPossible = false;
  for (let kind = 0; kind < PLAIN_KINDS; kind++) {
    if (!isOrphan(kind)) continue;
    if (caps[kind]! < 1) return IMPOSSIBLE;
    if (caps[kind]! >= 2) pairPossible = true;
    if (counts[kind]! >= 1) needed--;
    if (counts[kind]! >= 2) pair = true;
  }
  if (!pairPossible) return IMPOSSIBLE;
  return pair ? needed - 1 : needed;
}

/** Fewest tiles still missing: 0 means complete, 1 means ready, IMPOSSIBLE means it cannot be done. */
export function missing(counts: Uint8Array, caps: Uint8Array, sets: number, route: Route = {}): number {
  if (route.pairs) return sets === 4 ? missingPairs(counts, caps, route.allow) : IMPOSSIBLE;
  if (route.orphans) return sets === 4 ? missingOrphans(counts, caps) : IMPOSSIBLE;
  let extra = 0;
  if (route.forced?.length) {
    const rest = applyForced(counts, caps, sets, route.forced);
    if (!rest || rest.sets < 0) return IMPOSSIBLE;
    ({counts, caps, sets} = rest);
    extra = rest.cost;
  }
  const at = (from: number) => suitAt(counts, caps, from, route).costs;
  return Math.min(IMPOSSIBLE, finish(join(at(0), at(9)), join(at(18), at(EAST)), sets) + extra);
}

/** Kinds that bring the hand one tile closer. For a ready hand these are the winning tiles. */
export function helpful(counts: Uint8Array, caps: Uint8Array, sets: number, route: Route = {}): Kind[] {
  const before = missing(counts, caps, sets, route);
  const kinds: Kind[] = [];
  if (before === 0 || before >= IMPOSSIBLE) return kinds;
  if (route.pairs || route.orphans || route.forced?.length) {
    const trial = counts.slice();
    for (let kind = 0; kind < PLAIN_KINDS; kind++) {
      if (counts[kind]! >= caps[kind]!) continue;
      trial[kind]! += 1;
      if (missing(trial, caps, sets, route) < before) kinds.push(kind);
      trial[kind]! -= 1;
    }
    return kinds;
  }
  const [a, b, c, d] = SUITS.map(from => suitAt(counts, caps, from, route)) as [Suit, Suit, Suit, Suit];
  const rests = othersOf([a.costs, b.costs, c.costs, d.costs]);
  [a, b, c, d].forEach((suit, index) => {
    for (let rank = 0; rank < suit.have.length; rank++) {
      const more = withOneMore(suit, rank);
      if (more && finish(rests[index]!, more, sets) < before) kinds.push(SUITS[index]! + rank);
    }
  });
  return kinds;
}

/** Kinds that can be thrown so that exactly `wanted` tiles are missing afterwards. */
export function throwsLeaving(wanted: number, counts: Uint8Array, caps: Uint8Array, sets: number, route: Route = {}): Kind[] {
  const kinds: Kind[] = [];
  const trial = counts.slice();
  const trialCaps = caps.slice();
  const without = (kind: Kind, left: () => number) => {
    trial[kind]! -= 1;
    trialCaps[kind]! -= 1;
    if (left() === wanted) kinds.push(kind);
    trial[kind]! += 1;
    trialCaps[kind]! += 1;
  };
  if (route.pairs || route.orphans || route.forced?.length) {
    for (let kind = 0; kind < PLAIN_KINDS; kind++) {
      if (counts[kind]! > 0) without(kind, () => missing(trial, trialCaps, sets, route));
    }
    return kinds;
  }
  const costs = SUITS.map(from => suitAt(counts, caps, from, route).costs) as [Costs, Costs, Costs, Costs];
  const rests = othersOf(costs);
  SUITS.forEach((from, index) => {
    for (let kind = from; kind < from + lengthOf(from); kind++) {
      if (counts[kind]! > 0) without(kind, () => finish(rests[index]!, suitAt(trial, trialCaps, from, route).costs, sets));
    }
  });
  return kinds;
}

/** For each suit, what the other three can give together. */
function othersOf([a, b, c, d]: readonly [Costs, Costs, Costs, Costs]): Costs[] {
  const low = join(a, b);
  const high = join(c, d);
  return [join(b, high), join(a, high), join(d, low), join(c, low)];
}
