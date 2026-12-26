import {FLOWER} from '../engine/tiles.ts';
import type {Tile} from '../engine/types.ts';
import type {Sorted} from './rows.ts';
import {logOdds} from './tableMap.ts';
import {ANSWERS, NOT_A_TILE, type Glance} from './types.ts';
import {assign, assignInOrder} from './watchMatch.ts';

/**
 * What pictures of my row say about the tiles I hold. No picture is believed by itself: every idea of what happened is
 * scored against the last few pictures, tile by tile, with the best way to pair what was seen with what I would hold.
 */

/** My row in one picture. */
export interface RowLook {
  at: number;
  /** What this look is worth in patience: 1 with two pictures a second, more when they come slowly. */
  worth: number;
  count: number;
  /** For every tile and answer, the log of how much more likely it is than any tile at all. */
  logs: Float32Array[];
  odds: Float32Array[];
  looks: Float32Array[];
  /** Where each tile stands along the row, in tile widths from the first; the one above the row has none. */
  places: number[];
  /** Tiles that would fit into the holes between the others. */
  holes: number;
  /** The row runs out of the picture, or one end of it is behind something. */
  cut: boolean;
  /** The tile that is apart from the row, or -1. */
  apart: number;
  /** The reader is known to overlook blank tiles, so a missing one says nothing. */
  blind: boolean;
  /** Tiles of my hand that the wearer put right: whatever the camera makes of them, they are there. */
  byHand: readonly Tile[];
}

/** What is left of a hand without some tiles. */
export function less(hand: readonly Tile[], drop: readonly Tile[]): Tile[] {
  const left = [...hand];
  for (const tile of drop) {
    const at = left.indexOf(tile);
    if (at >= 0) left.splice(at, 1);
  }
  return left;
}

export const BLANK = 33;

const KINDS = Math.log(34);

export function rowLookOf({mine, apart, gaps}: Sorted, glance: Glance, worth: number, blind: boolean, byHand: readonly Tile[]): RowLook {
  const ends = [mine[0]!, mine[Math.max(0, mine.length - 1 - (gaps.length < mine.length - 1 ? 1 : 0))]!];
  let holes = 0;
  gaps.forEach((gap, i) => {
    // One tile standing apart at the end is the one I drew, not the far side of a hole.
    const atEnd = i === gaps.length - 1 || i === 0;
    if (gap > 0.6 && !(atEnd && gap < 2.5 && apart === mine[i === 0 && gaps.length > 1 ? 0 : i + 1])) holes += Math.round(gap);
  });
  const places = [0];
  for (const gap of gaps) places.push(places[places.length - 1]! + 1 + (Math.abs(gap) < 0.25 ? 0 : gap));
  return {
    at: glance.at,
    worth,
    count: mine.length,
    places: places.slice(0, mine.length),
    logs: mine.map(({odds}) => {
      const logs = logOdds(odds);
      for (let k = 0; k < ANSWERS; k++) logs[k]! += KINDS;
      return logs;
    }),
    odds: mine.map(({odds}) => odds),
    looks: mine.map(({look}) => look),
    holes,
    cut: ends.some(({x, w}) => x < w * 1.3 || x > glance.width - w * 1.3),
    apart: apart ? mine.indexOf(apart) : -1,
    blind,
    byHand,
  };
}

/** The namer's answer for a tile of the engine. */
export const answerOf = (tile: Tile): number => (tile >= 40 ? FLOWER : tile);

/** How one picture fits an idea of my hand. */
export interface Fit {
  /** How well the names agree. */
  names: number;
  /** Seen in my row but not in the idea. */
  extra: number;
  /** In the idea but not seen: hidden in holes, or nowhere to hide. */
  hidden: number;
  lost: number;
  /** Holes that nothing fills. */
  open: number;
  /** For every seen tile, its place in the idea, or -1. */
  placeOf: Int16Array;
}

const NOT_MINE = -4.4;
/** What a tile costs at most that reads as something else than what the wearer said it is. */
const TRUSTED = -0.5;

export function fitOf(look: RowLook, hand: readonly Tile[]): Fit {
  const n = hand.length;
  const gain = new Float64Array(look.count * n);
  for (let i = 0; i < look.count; i++) {
    const logs = look.logs[i]!;
    for (let j = 0; j < n; j++) gain[i * n + j] = Math.max(logs[answerOf(hand[j]!)]!, look.byHand.includes(hand[j]!) ? TRUSTED : -Infinity);
  }
  const placeOf = assign(gain, look.count, n, NOT_MINE);
  let names = 0;
  let extra = 0;
  placeOf.forEach((j, i) => {
    if (j < 0) extra += 1;
    else names += gain[i * n + j]!;
  });
  const overlooked = !look.blind ? 0 : hand.filter((tile, j) => tile === BLANK && !placeOf.includes(j)).length;
  const missing = Math.max(0, n - look.count + extra - overlooked);
  const hidden = Math.min(missing, look.holes);
  return {names, extra, hidden, lost: missing - hidden, open: look.holes - hidden, placeOf};
}

/** Whether most of a row are clearly tiles I hold. Nobody else's row shows the same ones. */
export function showsMine(look: RowLook, hand: readonly Tile[]): boolean {
  if (look.count < 4) return false;
  const {placeOf} = fitOf(look, hand);
  const alike = placeOf.reduce((sum, j, i) => sum + Number(j >= 0 && look.logs[i]![answerOf(hand[j]!)]! > 2), 0);
  return alike >= 4 && alike >= look.count * 0.6;
}

/** The tiles of my hand in the order they stand in, when a picture shows all of them. */
export function orderOf(look: RowLook, hand: readonly Tile[]): Tile[] | null {
  const {placeOf, extra} = fitOf(look, hand);
  return extra === 0 && look.count === hand.length ? Array.from(placeOf, j => hand[j]!) : null;
}

/**
 * Whether what is missing is one end of the row as it stood last. An arm or a cup hides neighbours; tiles that were taken
 * out or thrown come from anywhere.
 */
export function isCovered(look: RowLook, hand: readonly Tile[], order: readonly Tile[]): boolean {
  const {placeOf} = fitOf(look, hand);
  const missing = hand.filter((_, j) => !placeOf.includes(j));
  if (missing.length < 3) return false;
  const standing = less(order, less(order, hand));
  return [standing.slice(0, missing.length), standing.slice(-missing.length)]
    .some(end => less(missing, end).length <= (missing.length > 3 ? 1 : 0));
}

/** How long a slip lasts: what hides a tile in one picture hides it in the next one too. */
const LASTING = 3500;

/** The price of everything in a picture that an idea does not explain, given what it did not explain just before. */
function strain(fit: Fit, before: Fit | null, apart: boolean, turn: boolean, look: RowLook, last: RowLook | null): number {
  const still = before && last ? Math.exp((last.at - look.at) / LASTING) : 0;
  const price = (count: number, earlier: number, first: number, more: number, again: number) => {
    if (count === 0) return 0;
    const fresh = first + more * (count - 1);
    if (earlier === 0) return fresh;
    const known = again * Math.min(count, earlier) + more * Math.max(0, count - earlier);
    return known * still + fresh * (1 - still);
  };
  const sum = price(fit.extra, before?.extra ?? 0, -NOT_MINE, -NOT_MINE, 1.2)
    + price(fit.hidden, before?.hidden ?? 0, 3.4, 0.5, 0.7)
    + price(fit.lost, before?.lost ?? 0, look.cut ? 0.8 : 3.3, look.cut ? 0.2 : 0.7, 0.7)
    + price(fit.open, before?.open ?? 0, 1.0, 0.8, 0.2);
  // A tile standing apart says that I have drawn; most players hold it so until they throw.
  const loose = apart === turn ? 0 : apart ? 2.2 : 0.7;
  return sum + (before && last && (last.apart >= 0) === apart ? loose * 0.35 : loose);
}

/** Looks at the same tiles repeat their mistakes, so later ones count for less. */
const LATER = [1, 0.75, 0.55, 0.45, 0.38, 0.32, 0.3, 0.3, 0.3, 0.3];

export interface Idea {
  hand: Tile[];
  /** Whether I would hold a tile to throw. */
  turn: boolean;
}

export interface Verdict {
  /** How much better the idea explains the pictures than what is known, in logs. */
  gain: number;
  /** Since when, and for how long, counted in pictures at two a second. */
  since: number;
  looks: number;
  /** Pictures that show every tile of the idea and nothing else. An arm in front of my row hides tiles without taking them. */
  whole: number;
}

/** Fits of what is known to every picture, worked out once per call. */
export type Known = {idea: Idea; fits: Fit[]; strains: number[]};

export function known(looks: readonly RowLook[], idea: Idea): Known {
  const fits = looks.map(look => fitOf(look, idea.hand));
  const strains = fits.map((fit, g) => strain(fit, fits[g - 1] ?? null, looks[g]!.apart >= 0, idea.turn, looks[g]!, looks[g - 1] ?? null));
  return {idea, fits, strains};
}

/** Compares an idea with what is known, from the picture on where it does best. */
export function weigh(looks: readonly RowLook[], base: Known, idea: Idea, from = 0): Verdict {
  let best: Verdict = {gain: -Infinity, since: 0, looks: 0, whole: 0};
  const fits: (Fit | null)[] = looks.map((look, g) => (g >= from ? fitOf(look, idea.hand) : null));
  for (let start = from; start < looks.length; start++) {
    let gain = 0;
    for (let g = start; g < looks.length; g++) {
      const fit = fits[g]!;
      const earlier = g > start ? fits[g - 1]! : null;
      const look = looks[g]!;
      gain += (fit.names - base.fits[g]!.names) * LATER[Math.min(g - start, LATER.length - 1)]!
        - strain(fit, earlier, look.apart >= 0, idea.turn, look, g > start ? looks[g - 1]! : null) + base.strains[g]!;
    }
    if (gain <= best.gain) continue;
    const whole = fits.slice(start).filter(fit => fit!.extra + fit!.lost + fit!.hidden === 0).length;
    best = {gain, since: looks[start]!.at, looks: looks.slice(start + 1).reduce((sum, look) => sum + look.worth, 1), whole};
  }
  return best;
}

/** One tile of my row as all recent pictures together read it. */
export interface ReadTile {
  odds: Float32Array;
  look: Float32Array;
  /** How many pictures show it, and what they are worth in patience. */
  looks: number;
  views: number;
  apart: boolean;
  /** Pictures that read it as something else. */
  against: number;
}

interface Slot {
  place: number;
  sum: Float32Array;
  /** The odds of the picture it was first taken from, to find it again in the others. */
  odds: Float32Array;
  look: Float32Array;
  looks: number;
  views: number;
  apart: boolean;
  /** Which one it was in each picture, as far as its place tells. */
  seen: Map<RowLook, number>;
}

/** How alike two looks are, 1 for the same. */
export function likeness(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let k = 0; k < a.length; k++) sum += a[k]! * b[k]!;
  return sum;
}

/** The same for two tiles over all pictures that show both, or null when there are too few. */
function kinship(a: Slot, b: Slot): {by: number; count: number} | null {
  let [sum, count] = [0, 0];
  for (const [look, i] of a.seen) {
    const other = b.seen.get(look);
    if (other === undefined) continue;
    sum += likeness(look.looks[i]!, look.looks[other]!);
    count += 1;
  }
  return count < 3 ? null : {by: sum / count, count};
}

/**
 * Two kinds that are hard to tell apart in this set and this light: the tile looks more like its own twin than like the
 * other one, for both stand in the same row. That settles it better than the names. Fills in log odds.
 */
function settle(slots: readonly Slot[], logs: readonly Float32Array[]) {
  const tops = logs.map(own => {
    const first = topOf(own);
    const second = topOf(own, answer => answer !== first);
    return {first, second, gap: own[first]! - own[second]!};
  });
  const surest = (kind: number, except: number): Slot | null => {
    let best = -1;
    tops.forEach(({first, gap}, i) => { if (i !== except && first === kind && gap > 1.5 && (best < 0 || gap > tops[best]!.gap)) best = i; });
    return best < 0 ? null : slots[best]!;
  };
  tops.forEach(({first, second, gap}, i) => {
    if (gap > 12) return;
    const [one, other] = [surest(first, i), surest(second, i)];
    const [near, far] = [one && kinship(slots[i]!, one), other && kinship(slots[i]!, other)];
    if (near && far) logs[i]![second]! += Math.max(-12, Math.min(12, (far.by - near.by) * 50 * Math.min(1, far.count / 8)));
  });
}

/**
 * Which tile of one picture is which slot. As long as the tiles were not moved about, their order tells. By their names
 * alone, two that are easily mixed up would change places whenever they are misread, and look sure in the end.
 */
function pairUp(gain: Float32Array, {count, places}: RowLook, slots: number): {slotFor: number[]; moved: boolean} {
  const free = assign(gain, count, slots, -1.2);
  // The tile above the row has no place in the order.
  const rows = places.length === count && Number.isFinite(places[count - 1]!) ? count : count - 1;
  const {total, colOf} = assignInOrder(gain, rows, slots, -1.2);
  let most = 0;
  for (let i = 0; i < rows; i++) most += free[i]! < 0 ? -1.2 : gain[i * slots + free[i]!]!;
  if (most - total > 4.5) return {slotFor: [...free], moved: true};
  const above = [...free].slice(rows).map(j => (colOf.includes(j) ? -1 : j));
  return {slotFor: [...colOf, ...above], moved: false};
}

/**
 * Puts recent pictures of my row together, tile by tile, from left to right. A wide row often runs out of the
 * picture, so tiles that only some pictures show are joined on where the tiles they share say they belong. Tiles may
 * have been moved about in between; then only the names are used, and only until there are enough pictures from after that.
 */
export function readRow(looks: readonly RowLook[]): ReadTile[] {
  let base: RowLook | null = null;
  for (const look of looks) if (!base || look.count >= base.count) base = look;
  if (!base) return [];
  const slotOf = (look: RowLook, i: number): Slot => ({
    place: look.places[i] ?? Infinity, sum: look.logs[i]!.slice(), odds: look.odds[i]!, look: look.looks[i]!, looks: 1, views: look.worth, apart: look.apart === i,
    seen: new Map([[look, i]]),
  });
  let slots = base.logs.map((_, i) => slotOf(base, i));
  let inOrder = 1;
  for (const look of [...looks].reverse()) {
    if (look === base) continue;
    const gain = new Float32Array(look.count * slots.length);
    for (let i = 0; i < look.count; i++) {
      const [odds, seen] = [look.odds[i]!, look.looks[i]!];
      for (let j = 0; j < slots.length; j++) {
        const slot = slots[j]!;
        let same = 0;
        for (let k = 0; k < ANSWERS; k++) same += odds[k]! * slot.odds[k]!;
        // Between equal names the order in the row decides.
        gain[i * slots.length + j] = Math.log(same * 34 + 0.02) + likeness(seen, slot.look) * 1.5 - Math.abs(i - j) * 0.02;
      }
    }
    const {slotFor, moved} = pairUp(gain, look, slots.length);
    if (moved && inOrder >= 4) break;
    if (!moved) inOrder += 1;
    // How far this picture's first tile is from the first slot, by the word of most tiles.
    const shifts: number[] = [];
    slotFor.forEach((j, i) => { if (j >= 0 && Number.isFinite(slots[j]!.place) && i < look.places.length) shifts.push(slots[j]!.place - look.places[i]!); });
    shifts.sort((a, b) => a - b);
    const shift = shifts[shifts.length >> 1] ?? 0;
    const agree = shifts.filter(value => Math.abs(value - shift) < 0.6).length;
    const steady = agree >= 3 && agree >= shifts.length * 0.7;
    const added: Slot[] = [];
    slotFor.forEach((j, i) => {
      if (j >= 0) {
        const slot = slots[j]!;
        for (let k = 0; k < ANSWERS; k++) slot.sum[k]! += look.logs[i]![k]!;
        slot.looks += 1;
        if (!moved) slot.seen.set(look, i);
        slot.views += look.worth * (moved ? 0.3 : 1);
      } else if (steady && i < look.places.length) {
        const place = look.places[i]! + shift;
        if (slots.every(slot => Math.abs(slot.place - place) > 0.65)) added.push({...slotOf(look, i), place});
      }
    });
    if (added.length > 0) slots = [...slots, ...added].sort((a, b) => a.place - b.place);
  }
  const logs = slots.map(({sum, looks: n}) => {
    const worth = LATER.slice(0, n).reduce((total, value) => total + value, 0) / n;
    return sum.map(value => value * worth);
  });
  settle(slots, logs);
  return slots.map(({look, looks: n, views, apart, seen}, i) => {
    const top = topOf(logs[i]!);
    const against = [...seen].filter(([picture, at]) => picture.logs[at]![topOf(picture.logs[at]!)]! > picture.logs[at]![top]! + 0.5).length;
    return {odds: share(logs[i]!), look, looks: n, views, apart, against};
  });
}

/** Tiles read from many pictures, looked at like one picture. */
export const asLook = (read: readonly ReadTile[]): RowLook => ({
  at: 0, worth: 1, count: read.length, places: [], holes: 0, cut: false, apart: -1, blind: false, byHand: [],
  odds: read.map(({odds}) => odds), looks: read.map(({look}) => look),
  logs: read.map(({odds}) => logOdds(odds).map(value => value + KINDS)),
});

/** Whether another hand fits my row better as a whole, with the looks of its tiles held side by side. */
export function readsBetter(looks: readonly RowLook[], hand: readonly Tile[], other: readonly Tile[]): boolean {
  const row = asLook(readRow(looks));
  return fitOf(row, other).names > fitOf(row, hand).names;
}

function share(logs: Float32Array): Float32Array {
  const most = Math.max(...logs);
  const odds = logs.map(value => Math.exp(value - most));
  const total = odds.reduce((sum, value) => sum + value, 0);
  return odds.map(value => value / total);
}

/** The most likely tile a face can be. */
export function topOf(odds: Float32Array, allowed: (answer: number) => boolean = () => true): number {
  let best = NOT_A_TILE;
  for (let k = 0; k < NOT_A_TILE; k++) if (allowed(k) && (best === NOT_A_TILE || odds[k]! > odds[best]!)) best = k;
  return best;
}
