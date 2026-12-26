import {NOT_A_TILE, type Glance, type Sighting} from './types.ts';
import {faceOf, wrapHalf, type Face} from './watchPose.ts';

/**
 * Which sightings are my hand: one line of upright faces side by side, low in the picture. The finder's word that a
 * tile is standing is one witness among several, because it can be wrong about any one tile and about a whole set.
 */

export interface Sorted {
  /** My standing row from left to right; a tile above the row comes last. */
  mine: Sighting[];
  table: Sighting[];
  /** The one tile that is not in line with the others: apart at an end, across the top, or held above. */
  apart: Sighting | null;
  /** Room between neighbours in tile widths, from left to right; the tile above the row is left out. */
  gaps: number[];
}

interface Tile extends Face {
  sighting: Sighting;
  /** How sure it is that this tile stands, -2.2 .. 2.2. */
  stands: number;
  slope: number;
  /** Height as a share of the width; a tile lying flat looks taller than one standing. */
  tall: number;
}

/** The same face found twice is one face. */
export function withoutDoubles(sightings: readonly Sighting[]): Sighting[] {
  const kept: Sighting[] = [];
  for (const sighting of [...sightings].sort((a, b) => b.score - a.score)) {
    const {x, y, w, h} = sighting;
    const reach = Math.min(w, h) * 0.45;
    if (!kept.some(other => Math.abs(other.x - x) < reach && Math.abs(other.y - y) < reach)) kept.push(sighting);
  }
  return kept;
}

const evidence = (share: number) => Math.max(-2.2, Math.min(2.2, Math.log((share + 0.05) / (1.05 - share))));

function tileOf(sighting: Sighting): Tile {
  const face = faceOf(sighting);
  // Which end is up does not matter for a line, so every tile points to the right.
  const flip = face.ax < 0 ? -1 : 1;
  const [ax, ay, bx, by] = [face.ax * flip, face.ay * flip, face.bx * flip, face.by * flip];
  return {
    ...face, ax, ay, bx, by, sighting, stands: evidence(sighting.standing), slope: Math.atan2(ay, ax), tall: sighting.h / Math.max(1, sighting.w),
  };
}

/** From one tile to another in tile widths along the row and tile heights across it. */
function step(from: Tile, to: Tile): {along: number; across: number} {
  const [ax, ay, bx, by] = [(from.ax + to.ax) / 2, (from.ay + to.ay) / 2, (from.bx + to.bx) / 2, (from.by + to.by) / 2];
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const size = ax * by - ay * bx || 1e-6;
  return {along: (dx * by - dy * bx) / size, across: (ax * dy - ay * dx) / size};
}

const upright = (tile: Tile) => Math.abs(tile.slope) < 0.75 && Math.abs(wrapHalf(tile.sighting.angle)) < 0.8;
const sameWay = (a: Tile, b: Tile) => Math.abs(a.slope - b.slope) < 0.4;
const near = (a: number, b: number, most: number) => a < b * most && b < a * most;

type Chain = Tile[];

/** Tiles that touch side by side, from left to right. */
function chainsOf(tiles: readonly Tile[]): Chain[] {
  const right = new Map<Tile, {tile: Tile; off: number}>();
  const taken = new Map<Tile, Tile>();
  const links: {from: Tile; to: Tile; off: number}[] = [];
  for (const from of tiles) {
    for (const to of tiles) {
      if (to.x <= from.x || to.x - from.x > from.size * 2.4 || !sameWay(from, to) || !near(from.ax, to.ax, 1.4)) continue;
      const {along, across} = step(from, to);
      if (along < 0.68 || along > 1.42 || Math.abs(across) > 0.33) continue;
      links.push({from, to, off: Math.abs(along - 1) + Math.abs(across)});
    }
  }
  links.sort((a, b) => a.off - b.off);
  for (const {from, to, off} of links) {
    if (right.has(from) || taken.has(to)) continue;
    right.set(from, {tile: to, off});
    taken.set(to, from);
  }
  return tiles.filter(tile => !taken.has(tile)).map(first => {
    const chain = [first];
    for (let next = right.get(first); next; next = right.get(next.tile)) chain.push(next.tile);
    return chain;
  });
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const mean = (values: readonly number[]) => sum(values) / Math.max(1, values.length);
const middle = (values: readonly number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** How much a chain looks like a part of my hand. */
function worth(chain: Chain, others: readonly Tile[]): number {
  const standing = sum(chain.map(tile => tile.stands));
  // Rows of discards end after six; only a hand is longer.
  const long = Math.max(0, chain.length - 6) * 1.1;
  // Nothing but my own sets lies nearer to me than my hand.
  const first = chain[0]!;
  const last = chain[chain.length - 1]!;
  const below = others.filter(other => {
    if (chain.includes(other) || other.x < first.x - first.size || other.x > last.x + last.size) return false;
    const share = (other.x - first.x) / Math.max(1, last.x - first.x);
    return other.y > first.y + (last.y - first.y) * share + first.size * 1.2;
  }).length;
  // And nothing is nearer to my eyes, so nothing looks larger.
  const size = middle(chain.map(tile => tile.ax));
  const elsewhere = others.filter(other => !chain.includes(other)).map(other => other.ax);
  const large = elsewhere.length > 2 ? Math.max(-2, Math.min(2, Math.log(size / middle(elsewhere)) * 5)) : 0;
  const overturned = chain.filter(tile => Math.abs(tile.sighting.angle) > Math.PI / 2).length;
  const wrongWay = overturned > chain.length * 0.75 && chain.length > 3 ? chain.length : 0;
  return standing + long + large * Math.min(1, chain.length / 3) - Math.min(8, below * 1.5) - wrongWay;
}

/** Whether a stretch of tiles goes on where another one ends, with a gap of up to `most` tiles. */
function goesOn(row: Chain, chain: Chain, most: number): number | null {
  const before = chain[chain.length - 1]!.x < row[0]!.x;
  const [end, start] = before ? [chain[chain.length - 1]!, row[0]!] : [row[row.length - 1]!, chain[0]!];
  if (start.x <= end.x || !sameWay(end, start) || !near(end.ax, start.ax, 1.35)) return null;
  const {along, across} = step(end, start);
  // Over a long gap the row's own direction counts, not that of one tile.
  const line = row.length >= 3 ? row : chain.length >= 3 ? chain : null;
  let off = across;
  if (line) {
    const [a, b] = [line[0]!, line[line.length - 1]!];
    const slope = (b.y - a.y) / Math.max(1, b.x - a.x);
    off = (start.y - end.y - slope * (start.x - end.x)) / Math.max(1, (end.by + start.by) / 2);
  }
  return along > 0.6 && along < most + 1 && Math.abs(off) < 0.28 + 0.05 * along ? along - 1 : null;
}

export function sortSightings(glance: Glance): Sorted {
  const kept = withoutDoubles(glance.sightings);
  const tiles = kept.map(tileOf);
  const candidates = tiles.filter(upright);
  const chains = chainsOf(candidates);
  const split = (mine: Tile[], apart: Tile | null, above: Tile | null = null): Sorted => {
    const own = new Set(above ? [...mine, above] : mine);
    return {
      gaps: mine.slice(1).map((tile, i) => step(mine[i]!, tile).along - 1),
      mine: [...own].map(tile => tile.sighting),
      table: tiles.filter(tile => !own.has(tile) && tile.sighting.odds[NOT_A_TILE]! < 0.6).map(tile => tile.sighting),
      apart: (above ?? apart)?.sighting ?? null,
    };
  };

  // Start from the stretch that looks most like a hand, together with what goes on beside it.
  let row: Chain = [];
  let best = 2.2;
  const worths = chains.map(chain => worth(chain, candidates));
  chains.forEach((chain, i) => {
    if (worths[i]! < 0.4) return;
    let value = worths[i]!;
    chains.forEach((other, j) => { if (j !== i && worths[j]! > 0 && goesOn(chain, other, 8) !== null) value += worths[j]!; });
    // Of two halves of a row the longer one gives the better direction.
    value += chain.length * 0.01;
    if (value > best) [row, best] = [chain, value];
  });
  if (row.length === 0) return split([], null);
  const rest = new Set(chains.filter(chain => chain !== row));
  let apart: Tile | null = null;
  for (;;) {
    const tall = middle(row.map(tile => tile.tall));
    // The nearest stretch first, or it would be shut in between two others.
    let closest: {chain: Chain; gap: number} | null = null;
    for (const chain of rest) {
      const gap = goesOn(row, chain, 6);
      if (gap === null || (closest && gap >= closest.gap)) continue;
      // Sets laid down beside my hand are in line with it, but they lie flat: taller to the eye, and not standing.
      const flat = Math.log(middle(chain.map(tile => tile.tall)) / tall);
      const belongs = mean(chain.map(tile => tile.stands)) * Math.min(3, chain.length) - Math.max(0, flat - 0.12) * 9 * Math.min(2, chain.length)
        + (gap < 0.5 ? 1 : 0) + (row.length < 4 ? -0.5 : 0.4) - Math.max(0, gap - 2.3) * 0.4;
      if (belongs >= 0) closest = {chain, gap};
    }
    if (!closest) break;
    const {chain} = closest;
    rest.delete(chain);
    row = chain[0]!.x < row[0]!.x ? [...chain, ...row] : [...row, ...chain];
  }
  if (row.length < 2 || sum(row.map(tile => tile.stands)) < -4) return split([], null);

  const last = row[row.length - 1]!;
  if (row.length > 3 && step(row[row.length - 2]!, last).along > 1.25) apart = last;
  const above = tileAbove(row, tiles);
  return split(row, apart, above);
}

/** A tile across the top of my row, or in my fingers just above it. */
function tileAbove(row: Chain, tiles: readonly Tile[]): Tile | null {
  const own = new Set(row);
  let found: Tile | null = null;
  let best = 0.4;
  for (const tile of tiles) {
    if (own.has(tile)) continue;
    // The place of the row below it.
    const under = row.reduce((a, b) => (Math.abs(b.x - tile.x) < Math.abs(a.x - tile.x) ? b : a));
    if (Math.abs(under.x - tile.x) > under.ax * 1.6) continue;
    const up = (under.y - tile.y) / under.ax;
    if (up < 0.35 || up > 1.45) continue;
    const turn = Math.abs(wrapHalf(tile.sighting.angle - under.sighting.angle));
    // Seen at a slant its turn is hard to tell, but nobody else's tile stands there.
    const across = turn > Math.PI / 2 - 0.45 || (turn > 0.6 && tile.sighting.standing > 0.5);
    if (!across && turn > 0.6) continue;
    const wide = across ? tile.sighting.h : tile.sighting.w;
    if (!near(wide, under.ax, across ? 1.9 : 1.6)) continue;
    // A set or a flower laid down behind my row has company beside it or lies further up.
    const company = tiles.filter(other => other !== tile && !own.has(other) && Math.abs(other.x - tile.x) < under.ax * 1.7 && Math.abs(other.y - tile.y) < under.ax * 0.4).length;
    // One that lies on top of the others is not standing, and the finder says so.
    const value = (across ? tile.stands * 0.35 + 1.3 : tile.stands + 0.6) - company * 1.2 - Math.max(0, up - 1.1) * 2;
    if (value > best) [found, best] = [tile, value];
  }
  return found;
}
