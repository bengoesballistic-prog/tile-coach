import {rankOf} from '../engine/tiles.ts';
import type {Rel, RuleSet} from '../engine/types.ts';
import {isSure, isThere, type Spot, type TableMap} from './tableMap.ts';
import {wrapHalf, type Point} from './watchPose.ts';

/**
 * Whose part of the table a place is. Measured from my rack, which lies at the near edge: discards lie around the
 * middle, sets in front of the players at the edges, and in Riichi the walls run in between.
 */

export interface Places {
  rules: RuleSet;
  /** The middle of the table, seen from my rack. */
  centre: Point;
}

/** From my rack to the middle in tile widths, and how far to the left of the middle my row stands. */
const FAR: Record<RuleSet, number> = {hk: 12.4, riichi: 13.6, american: 14.2};
const ASIDE: Record<RuleSet, number> = {hk: 0.5, riichi: 1.8, american: 0.5};

/** Tiles in Riichi ponds: from the first line to the third, and six across. */
const POND = {from: 2.6, to: 7.8, wide: 3.5};

/** Turns a place on the map into one measured from my rack. */
export function fromRack(map: TableMap, point: Point): Point {
  const {rack} = map;
  if (!rack) return point;
  const [cos, sin] = [Math.cos(rack.turn), Math.sin(rack.turn)];
  const [dx, dy] = [point.x - rack.x, point.y - rack.y];
  return {x: dx * cos - dy * sin, y: dx * sin + dy * cos};
}

/** Whether a face stands along my rack (0) or along the sides (1); which end is up does not matter. */
export function axisOf(map: TableMap, spot: Spot): 0 | 1 | null {
  const turn = Math.abs(wrapHalf(spot.turn - (map.rack?.turn ?? 0)));
  return turn < 0.45 ? 0 : turn > Math.PI / 2 - 0.45 ? 1 : null;
}

export function placesOf(map: TableMap, rules: RuleSet, before: Places | null): Places {
  const usual = {x: ASIDE[rules], y: FAR[rules]};
  const spots = map.spots.filter(spot => isSure(spot) && isThere(spot));
  if (!map.rack || spots.length < 3) return before ?? {rules, centre: usual};
  const at = spots.map(spot => ({...fromRack(map, spot), axis: axisOf(map, spot)}));
  if (rules !== 'riichi') {
    // A heap has no order, but it lies around the middle.
    const middle = at.filter(({x, y}) => Math.abs(x - usual.x) < FAR[rules] * 0.65 && Math.abs(y - usual.y) < FAR[rules] * 0.65);
    const [n, trust] = [middle.length, 14];
    const x = (middle.reduce((sum, point) => sum + point.x, 0) + usual.x * trust) / (n + trust);
    const y = (middle.reduce((sum, point) => sum + point.y, 0) + usual.y * trust) / (n + trust);
    return {rules, centre: {x, y}};
  }
  // Four ponds around a middle: the middle that puts most tiles into the pond their face belongs to.
  let best = {score: -Infinity, x: 0, y: 0};
  const from = before?.centre ?? usual;
  const wide = before ? 2 : 4.5;
  for (let y = from.y - wide; y <= from.y + wide; y += 0.5) {
    for (let x = from.x - wide; x <= from.x + wide; x += 0.5) {
      let score = -0.12 * (Math.abs(x - usual.x) + Math.abs(y - usual.y));
      for (const point of at) {
        const [dx, dy] = [point.x - x, point.y - y];
        const along = Math.abs(dy) > Math.abs(dx);
        const out = along ? Math.abs(dy) : Math.abs(dx);
        const side = along ? Math.abs(dx) : Math.abs(dy);
        if (out < POND.from || out > POND.to || side > POND.wide) continue;
        if (point.axis !== null) score += point.axis === (along ? 0 : 1) ? 1 : 0.2;
        // Every line starts at the owner's left, so full lines lie even around the middle.
        score -= Math.max(0, side - 2.8);
      }
      if (score > best.score) best = {score, x, y};
    }
  }
  return {rules, centre: {x: best.x, y: best.y}};
}

export type Zone = 'pond' | 'wall' | 'edge' | 'mine' | 'off';

/** Whose pond a tile lies in: near its corners the way the face is turned knows better than the place. */
function pondOf(dx: number, dy: number, axis: 0 | 1 | null): Rel {
  let [best, least]: [Rel, number] = [0, Infinity];
  for (const [seat, along, out] of [[0, dx, -dy], [1, dy, dx], [2, dx, dy], [3, dy, -dx]] as const) {
    const turned = axis === null ? 0.6 : axis === seat % 2 ? 0 : 1.2;
    const off = Math.max(0, Math.abs(along) - 2.8) + Math.max(0, 3.4 - out) + Math.max(0, out - 7.5) + turned;
    if (off < least) [best, least] = [seat, off];
  }
  return best;
}

/** What lies at a place, and whose side it is on. */
export function zoneOf(places: Places, map: TableMap, spot: Spot): {zone: Zone; seat: Rel} {
  const {rules, centre} = places;
  const {x, y} = fromRack(map, spot);
  const [dx, dy] = [x - centre.x, y - centre.y];
  const [wide, deep] = [Math.abs(dx), Math.abs(dy)];
  const out = Math.max(wide, deep);
  const far = Math.max(centre.y, FAR[rules] * 0.8);
  const axis = axisOf(map, spot);
  const side: Rel = dx > 0 ? 1 : 3;
  const seat: Rel = deep > wide ? (dy < 0 ? 0 : 2) : side;
  // At the edges the face tells whose it is: everybody's tiles stand upright for their owner.
  const owner: Rel = axis === null ? seat : axis === 1 ? side : dy < 0 ? 0 : 2;
  const nearMe = y < far * 0.28 && !(axis === 1 && wide > far * 0.72);
  if (rules === 'riichi') {
    if (out <= POND.to + 0.15) return {zone: 'pond', seat: pondOf(dx, dy, axis)};
    if (nearMe) return {zone: 'mine', seat: 0};
    if (out < far * 0.88) return {zone: 'wall', seat};
  } else {
    if (nearMe) return {zone: 'mine', seat: 0};
    if (out < far * 0.66) return {zone: 'pond', seat};
    // Between the last discards and the sets only company in line tells what it is.
    if (out < far * 0.78 && !(axis !== null && axis === seat % 2 && hasCompany(map, spot, axis))) return {zone: 'pond', seat};
  }
  if (out > far * 1.45) return {zone: 'off', seat};
  return {zone: 'edge', seat: owner};
}

/** Whether another tile stands beside this one, turned the same way, as in a set. */
function hasCompany(map: TableMap, spot: Spot, axis: 0 | 1): boolean {
  const own = fromRack(map, spot);
  return map.spots.some(other => {
    if (other === spot || !isThere(other) || axisOf(map, other) !== axis) return false;
    const {x, y} = fromRack(map, other);
    const [along, across] = axis === 0 ? [Math.abs(x - own.x), Math.abs(y - own.y)] : [Math.abs(y - own.y), Math.abs(x - own.x)];
    return along > 0.8 && along < 1.35 && across < 0.4;
  });
}

/** A few tiles side by side at a player's edge. */
export interface Group {
  seat: Rel;
  spots: Spot[];
}

/** Puts spots that touch side by side into groups. */
export function groupsOf(map: TableMap, places: Places, spots: readonly Spot[]): Group[] {
  const left = new Set(spots);
  const groups: Group[] = [];
  for (const first of spots) {
    if (!left.delete(first)) continue;
    const own = [first];
    for (const spot of own) {
      for (const other of left) {
        const far = Math.hypot(spot.x - other.x, spot.y - other.y);
        if (far > 1.5 || far < 0.6) continue;
        left.delete(other);
        own.push(other);
      }
    }
    const votes = [0, 0, 0, 0];
    let middle: Point = {x: 0, y: 0};
    for (const spot of own) {
      votes[zoneOf(places, map, spot).seat]! += 1;
      middle = {x: middle.x + spot.x / own.length, y: middle.y + spot.y / own.length};
    }
    // The line they lie in runs along their owner's edge.
    if (own.length >= 3) {
      const at = own.map(spot => fromRack(map, spot));
      const [w, h] = [Math.max(...at.map(({x}) => x)) - Math.min(...at.map(({x}) => x)), Math.max(...at.map(({y}) => y)) - Math.min(...at.map(({y}) => y))];
      const {x, y} = fromRack(map, middle);
      const line: Rel = w > h ? (y < places.centre.y ? 0 : 2) : x > places.centre.x ? 1 : 3;
      votes[line]! += own.length * 0.6;
    }
    groups.push({seat: votes.indexOf(Math.max(...votes)) as Rel, spots: own});
  }
  return groups;
}

/** Whether three kinds make a run. */
export function isRun(kinds: readonly number[]): boolean {
  const [a, b, c] = [...kinds].sort((p, q) => p - q) as [number, number, number];
  return c < 27 && b === a + 1 && c === a + 2 && rankOf(a) <= 7;
}
