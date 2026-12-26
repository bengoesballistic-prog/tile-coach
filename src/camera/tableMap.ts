import type {Rel, Tile} from '../engine/types.ts';
import {ANSWERS, NOT_A_TILE, WHITE_SEEN, type Glance, type Sighting} from './types.ts';
import {
  faceOf, inverse, layDown, lensOf, levelOf, project, solve, USUAL, wrapHalf, type Face, type Lens, type Lying, type Point, type Pose,
} from './watchPose.ts';

/**
 * Everything face up on the table, each tile once, in tile widths: x to my right, y away from me, my rack at 0, 0.
 * Every picture is laid over the map by the tiles themselves, so a tile gathers many looks however the head moves.
 */

export interface Spot extends Point {
  id: number;
  /** Clockwise from upright, as I see it. */
  turn: number;
  /** What all looks together say it is; adds up to 1. */
  odds: Float32Array;
  /** The weighted sum of log odds behind that, and the sum of the weights. */
  sum: Float32Array;
  weight: number;
  look: Float32Array;
  /** How often it was seen, and how often that would be with two pictures a second, which is what patience is measured in. */
  looks: number;
  views: number;
  /** When it was seen first and last. */
  first: number;
  last: number;
  /** Clear views of its place without it since it was last seen. */
  gone: number;
  /** The same over its whole life. */
  missed: number;
  /** How much speaks for a real tile here, in logs: the finder's own word at every look, less the clear views without it. */
  proof: number;
  /** Clear views of its place without anything there before it came. */
  empty: number;
  /** The tile it stands for in the engine, or null while it is not accounted for. */
  as: Tile | null;
  /** The wearer took back what was made of it, so it is left alone. */
  denied?: boolean;
  /** I know better than the camera what it is: I threw it, or took it. */
  known?: boolean;
  /** Who threw it, when that is settled before its name is. */
  owner?: Rel;
}

export interface Rack extends Point {
  turn: number;
  looks: number;
}

export interface TableMap {
  spots: Spot[];
  nextId: number;
  /** My row, once it was seen; the map is measured from its middle. */
  rack: Rack | null;
  /** How wide my tiles usually are, as a share of the picture's long side. */
  near: number;
  /** The last picture that could be laid over the map. */
  pose: Pose | null;
  at: number;
  /** Usual time from one picture to the next, in milliseconds. */
  pace: number;
  /** Height of a tile in widths and the lens with its curve, learned on the way. */
  ratio: number;
  zoom: number;
  bend: number;
  /** Where my head usually is, and how many pictures with enough tiles said so. */
  seat: {x: number; y: number; z: number; from: number};
  /** How often each place was clearly seen empty, one number for every square tile width. */
  clear: Uint8Array;
  /** How often something showed at each place for a moment that was no tile. */
  ghosts: Uint8Array;
  /** Pictures in a row that did not fit. */
  lost: number;
  /** Pictures in a row with my hand away from where my rack is. */
  strayed: number;
  /** Pictures that did. */
  fitted: number;
}

const LEFT = 26;
const NEAR = 8;
const WIDE = 52;
const DEEP = 56;

export function newMap(): TableMap {
  return {
    spots: [], nextId: 1, rack: null, near: 0, pose: null, at: 0, pace: 500, ratio: 1.35, zoom: USUAL.zoom, bend: 0, seat: {x: USUAL.x, y: USUAL.y, z: USUAL.z, from: 0}, clear: new Uint8Array(WIDE * DEEP),
    ghosts: new Uint8Array(WIDE * DEEP), lost: 0, strayed: 0, fitted: 0,
  };
}

/** What one picture did to the map. */
export interface Placed {
  map: TableMap;
  /** False when the picture could not be laid over the map; nothing was learned about the table then. */
  fits: boolean;
  /** Whether the row that was taken for mine lies where my rack is. */
  mineFits: boolean;
}

const cellOf = (x: number, y: number): number => {
  const column = Math.floor(x + LEFT);
  const line = Math.floor(y + NEAR);
  return column < 0 || column >= WIDE || line < 0 || line >= DEEP ? -1 : line * WIDE + column;
};

/** A spot that is really there as far as one can tell. */
export const isThere = (spot: Spot): boolean => spot.gone < 2.5;
/** Seen often enough to be more than a slip of the finder. */
export const isSure = (spot: Spot): boolean => spot.views >= 2;

/** Slow glasses read a picture every two seconds; one clear look has to do then. */
const SLOW = 1100;
export const isSlow = ({pace}: TableMap): boolean => pace > SLOW;
/** Looks further apart are worth more than two in a row, up to a point. */
export const worthOf = (apart: number): number => Math.max(1, Math.min(4, apart / 500));

/** What one look says about whether there is a tile at all. Printed flowers and shadows hardly ever get a high score. */
const proofOf = ({score}: Sighting): number => Math.max(-3, Math.min(4, (score - 0.62) * 20));
/** What a clear view without it says. */
const MISSED = 1.2;
const PROVEN = 12;

/**
 * Whether a real tile lies there. Where slips were seen before it takes more. The finder is never sure of a face with
 * little on it, but a blank one that came to an empty place and is found there most of the time is a white dragon.
 */
export function isSolid(map: TableMap, spot: Spot): boolean {
  if (spot.as !== null || (spot.empty >= 5 && spot.looks >= 5 && spot.odds[WHITE_SEEN]! > 0.95 && spot.missed < spot.looks * 0.7)) return true;
  const cell = cellOf(spot.x, spot.y);
  return spot.proof - Math.min(4, (cell < 0 ? 0 : map.ghosts[cell]!) * 1.5) >= 3;
}

const FLOOR = 0.03 / ANSWERS;

/** Log odds that never rule anything out completely. */
export function logOdds(odds: Float32Array): Float32Array {
  const out = new Float32Array(ANSWERS);
  for (let i = 0; i < ANSWERS; i++) out[i] = Math.log(odds[i]! * 0.97 + FLOOR);
  return out;
}

/** Looks at the same tile from the same seat make the same mistakes, so ten of them are not worth ten. */
function together(sum: Float32Array, weight: number): Float32Array {
  const worth = weight <= 1 ? 1 : Math.min(4, 1 + (weight - 1) * 0.45) / weight;
  const odds = new Float32Array(ANSWERS);
  let most = -Infinity;
  for (let i = 0; i < ANSWERS; i++) if (sum[i]! > most) most = sum[i]!;
  let total = 0;
  for (let i = 0; i < ANSWERS; i++) total += (odds[i] = Math.exp((sum[i]! - most) * worth));
  for (let i = 0; i < ANSWERS; i++) odds[i]! /= total;
  return odds;
}

/** How much more likely two sets of odds are when they come from the same tile. */
export function alike(a: Float32Array, b: Float32Array): number {
  let same = 0;
  for (let i = 0; i < ANSWERS; i++) same += a[i]! * b[i]!;
  return Math.max(-2.5, Math.log(same * 34 + 1e-9));
}

interface Seen {
  sighting: Sighting;
  face: Face;
  /** On the table as seen from the camera, before the camera's place is known. */
  lying: Lying;
  /** Clear enough to say where the picture lies, and to be something new. */
  strong: boolean;
}

/** From this score on there are more tiles than slips. */
const STRONG = 0.55;

/**
 * Lays a picture over the map and takes in what it shows. `mine` is my row, `table` everything else. `own` says that the
 * row shows the tiles I hold: then it is mine wherever the map has it, and tells better than a few tiles where I look.
 */
export function placeGlance(before: TableMap, glance: Glance, mine: readonly Sighting[], table: readonly Sighting[], own = false): Placed {
  const map: TableMap = {...before};
  const wide = mine.map(({w}) => w).sort((a, b) => a - b)[mine.length >> 1]! / Math.max(glance.width, glance.height);
  // Tiles much smaller than mine always are stand on somebody else's side.
  const strange = !own && mine.length > 0 && map.near > 0 && wide < map.near * 0.62;
  if (strange) mine = [];
  else if (mine.length >= 8) map.near = map.near === 0 ? wide : map.near + (wide - map.near) * 0.1;
  const nothing: Placed = {map, fits: false, mineFits: own || mine.length >= 5};
  const whole = (sighting: Sighting) => {
    const edge = Math.max(sighting.w, sighting.h) * 0.45;
    return sighting.x > edge && sighting.y > edge && sighting.x < glance.width - edge && sighting.y < glance.height - edge;
  };
  const usable = table.filter(sighting => sighting.odds[NOT_A_TILE]! < 0.5 && whole(sighting) && sighting.w * sighting.h > 64);
  const straight = straighten(glance, map);
  const row = mine.filter(whole).map(sighting => straight(faceOf(sighting)));
  if (usable.length + row.length < 3) return nothing;

  const usual: Pose = {...(map.pose ?? USUAL), z: map.seat.z, zoom: map.zoom};
  const faces = usable.map(sighting => straight(faceOf(sighting)));
  const away = Math.hypot(map.seat.x - (map.rack?.x ?? 0), map.seat.y - (map.rack?.y ?? 0));
  const level = levelOf(faces, row, glance, usual, map.ratio, map.fitted > 12, away);
  const back = inverse(lensOf(level, glance));
  const seen: Seen[] = [];
  for (const [i, sighting] of usable.entries()) {
    const face = faces[i]!;
    const lying = layDown(back, face);
    if (lying && lying.wide > 0.6 && lying.wide < 1.6) seen.push({sighting, face, lying, strong: sighting.score >= STRONG});
  }
  const rowLying = row.map(face => layDown(back, face)).filter(lying => lying !== null);
  const line = rowLying.length >= 4 ? lineOf(rowLying) : null;

  const steady = seen.filter(({strong}) => strong);
  const place = findPlace(map, steady, line, own);
  // A look at the others or at the ceiling says nothing about the map; only good views of my place do.
  const lost = () => {
    if (line && line.count >= 7 && steady.length >= 5) map.lost += 1;
    return map.lost >= 6 && line && steady.length >= 5 ? startOver(map, glance, level, seen, line) : nothing;
  };
  if (!place) return lost();
  const fit = refine(map, glance, {...level, ...place.pose}, steady, line ? row : [], place.gate);
  if (!fit) return lost();
  // A few tiles are easily mixed up with others like them. When they put my own hand somewhere else, they are wrong.
  const off = own && line && map.rack ? offRack(map.rack, onLine(fit.pose, line)) : 0;
  map.strayed = off > 1 ? map.strayed + 1 : 0;
  if (off > 1 && fit.pairs.length < 7 && map.strayed < MOVED) return lost();
  map.lost = 0;
  map.fitted += 1;
  map.pose = fit.pose;
  map.at = glance.at;
  const mineFits = takeIn(map, glance, {...fit, pairs: match(map, fit.back, seen, 0.55, 1.3)}, seen, row, own);
  return {map, fits: true, mineFits: own || (mineFits && !strange)};
}

/** Pictures after which my rack is believed to have been moved. */
const MOVED = 4;

/** How far a line is from being my rack: up to 1 is near enough. */
const offRack = (rack: Rack, line: Line): number => Math.max(Math.abs(across(rack, line)) / 2.2, Math.abs(wrapHalf(line.turn - rack.turn)) / 0.25);

/** How far behind the line of my rack a place is. */
const across = (rack: Rack, {x, y}: Point): number => (x - rack.x) * Math.sin(rack.turn) + (y - rack.y) * Math.cos(rack.turn);

const onLine = (pose: Place, line: Line): Line => ({...line, ...onMap(pose, line), turn: line.turn + pose.yaw});

/** Takes out the curve of the lens, as far as it is known. */
function straighten(glance: Glance, {bend, zoom}: TableMap): (face: Face) => Face {
  const [cx, cy] = [glance.width / 2, glance.height / 2];
  const focal = zoom * Math.max(glance.width, glance.height);
  return face => {
    const [dx, dy] = [face.x - cx, face.y - cy];
    const by = 1 / (1 + bend * (dx * dx + dy * dy) / (focal * focal));
    return {...face, x: cx + dx * by, y: cy + dy * by};
  };
}

interface Line extends Point {
  turn: number;
  count: number;
}

/** The middle and direction of a row of tiles. */
function lineOf(row: readonly Lying[]): Line {
  let [x, y] = [0, 0];
  for (const tile of row) {
    x += tile.x / row.length;
    y += tile.y / row.length;
  }
  let [xx, xy, yy] = [0, 0, 0];
  for (const tile of row) {
    xx += (tile.x - x) ** 2;
    xy += (tile.x - x) * (tile.y - y);
    yy += (tile.y - y) ** 2;
  }
  return {x, y, turn: wrapHalf(-0.5 * Math.atan2(2 * xy, xx - yy)), count: row.length};
}

type Place = Pick<Pose, 'x' | 'y' | 'yaw'>;

/** From the camera's own view of the table to the map. */
const onMap = ({x, y, yaw}: Place, point: Point): Point => ({
  x: x + Math.cos(yaw) * point.x + Math.sin(yaw) * point.y,
  y: y - Math.sin(yaw) * point.x + Math.cos(yaw) * point.y,
});

/** The place of a camera that turns by `yaw` and sees `from` where the map has `to`. */
const placing = (yaw: number, from: Point, to: Point): Place => {
  const moved = onMap({x: 0, y: 0, yaw}, from);
  return {x: to.x - moved.x, y: to.y - moved.y, yaw};
};

/** How far a head can turn while I sit in my place. */
const MOST_YAW = 1.25;

/** Tries every likely way to lay the picture over the map and keeps the one most tiles agree with. */
function findPlace(map: TableMap, seen: readonly Seen[], line: Line | null, own: boolean): {pose: Place; gate: number} | null {
  const spots = map.spots.filter(spot => spot.gone < 12);
  const strong = spots.filter(spot => isSure(spot) && isThere(spot) && isSolid(map, spot)).length;
  const byRack = line && map.rack ? placing(map.rack.turn - line.turn, line, map.rack) : null;
  if (!map.pose) {
    // The first picture makes the map: my row lies along its x axis.
    return {pose: line ? placing(-line.turn, line, {x: 0, y: 0}) : {x: USUAL.x, y: USUAL.y, yaw: 0}, gate: 0.6};
  }
  const gate = Math.max(0.7, Math.min(2.4, 3.2 / Math.sqrt(Math.max(1, strong))));
  const n = seen.length;
  const m = spots.length;
  const agree = new Float32Array(n * m);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) agree[i * m + j] = alike(seen[i]!.sighting.odds, spots[j]!.odds);
  }
  const judge = ({x, y, yaw}: Place): {score: number; matched: number} => {
    const [cos, sin] = [Math.cos(yaw), Math.sin(yaw)];
    let score = 0;
    let matched = 0;
    for (let i = 0; i < n; i++) {
      const {lying} = seen[i]!;
      const mx = x + cos * lying.x + sin * lying.y;
      const my = y - sin * lying.x + cos * lying.y;
      let best = -0.7;
      for (let j = 0; j < m; j++) {
        const spot = spots[j]!;
        const dx = spot.x - mx;
        const dy = spot.y - my;
        if (dx > gate || dx < -gate || dy > gate || dy < -gate) continue;
        const far = (dx * dx + dy * dy) / (gate * gate);
        if (far > 1) continue;
        const worth = agree[i * m + j]! + 0.8 - far * 1.5 - (isThere(spot) ? 0 : 1.5);
        if (worth > best) best = worth;
      }
      score += best;
      if (best > 0.3) matched += 1;
    }
    return {score, matched};
  };
  let found: {pose: Place; score: number; matched: number} | null = null;
  const consider = (pose: Place, bonus: number) => {
    if (Math.abs(pose.yaw) > MOST_YAW) return;
    const {score, matched} = judge(pose);
    if (line && map.rack) bonus -= Math.min(4, Math.max(0, offRack(map.rack, onLine(pose, line)) - 0.5) * 4) * (own ? 3 : 1);
    if (!found || score + bonus > found.score) found = {pose, score: score + bonus, matched};
  };
  const {pose: last} = map;
  if (byRack) consider(byRack, 2);
  const yaw = byRack ? byRack.yaw : last.yaw;
  consider({x: last.x, y: last.y, yaw}, 1);
  const easy = Math.min(n, strong);
  if (easy > 0 && (found === null || (found as {matched: number}).matched < Math.max(3, easy * 0.75))) {
    const pairs: {i: number; j: number; by: number}[] = [];
    for (let i = 0; i < n; i++) {
      let rivals = 0;
      for (let j = 0; j < m; j++) if (agree[i * m + j]! > 1) rivals += 1;
      for (let j = 0; j < m; j++) {
        const by = agree[i * m + j]!;
        if (by > 1) pairs.push({i, j, by: by - rivals * 0.4 + Math.min(2, spots[j]!.looks * 0.3)});
      }
    }
    pairs.sort((a, b) => b.by - a.by);
    for (const {i, j} of pairs.slice(0, 70)) {
      const {lying} = seen[i]!;
      const spot = spots[j]!;
      const turned = byRack ? byRack.yaw + wrapHalf(spot.turn - lying.turn - byRack.yaw) : wrapHalf(spot.turn - lying.turn);
      const pose = placing(turned, lying, spot);
      // My head does not leave my seat.
      const strayed = Math.hypot(pose.x - last.x, pose.y - last.y);
      if (strayed < 16) consider(pose, -strayed * 0.12);
    }
  }
  if (!found) return null;
  const {pose, matched} = found as {pose: Place; matched: number};
  if (easy >= 4 && matched < Math.max(3, easy * 0.4)) return null;
  if (easy > 0 && easy < 4 && matched === 0 && !byRack) return null;
  if (strong === 0 && !byRack && map.fitted > 0 && seen.length > 0 && spots.length > 0 && matched === 0) return null;
  return {pose, gate};
}

interface Fit {
  pose: Pose;
  lens: Lens;
  back: Lens;
  /** Matched pairs: the seen tile and the spot. */
  pairs: [Seen, Spot][];
}

/** Pairs what was seen with the spots next to it. `reach` is for tiles that say the same. */
function match(map: TableMap, back: Lens, seen: readonly Seen[], gate: number, reach: number): [Seen, Spot][] {
  const near: {tile: Seen; spot: Spot; cost: number}[] = [];
  const others = new Map<Seen, Spot[]>();
  for (const tile of seen) {
    const lying = layDown(back, tile.face);
    if (!lying) continue;
    for (const spot of map.spots) {
      if (spot.gone >= 12) continue;
      const dx = spot.x - lying.x;
      const dy = spot.y - lying.y;
      const far = dx * dx + dy * dy;
      if (far > reach * reach && far > gate * gate) continue;
      const same = alike(tile.sighting.odds, spot.odds);
      if (far <= gate * gate) near.push({tile, spot, cost: far / (gate * gate) * 3 - same * 0.5 + (isThere(spot) ? 0 : 1)});
      if (same > 0.8 && isThere(spot)) others.set(tile, [...(others.get(tile) ?? []), spot]);
    }
  }
  near.sort((a, b) => a.cost - b.cost);
  const spotOf = new Map<Seen, Spot>();
  const tileOf = new Map<Spot, Seen>();
  const pair = (tile: Seen, spot: Spot) => { spotOf.set(tile, spot); tileOf.set(spot, tile); };
  for (const {tile, spot} of near) if (!spotOf.has(tile) && !tileOf.has(spot)) pair(tile, spot);
  // Three equal tiles side by side must not turn into four because the picture lies one tile off: a tile without
  // a spot may push its neighbours along if that gives all of them a place.
  const push = (tile: Seen, tried: Set<Spot>): boolean => {
    for (const spot of others.get(tile) ?? []) {
      if (tried.has(spot)) continue;
      tried.add(spot);
      const holder = tileOf.get(spot);
      if (holder && !push(holder, tried)) continue;
      pair(tile, spot);
      return true;
    }
    return false;
  };
  for (const tile of seen) if (!spotOf.has(tile) && others.has(tile)) push(tile, new Set());
  return [...spotOf];
}

/** Moves the camera until the matched tiles lie on their spots. */
function refine(map: TableMap, glance: Glance, guess: Pose, seen: readonly Seen[], row: readonly Face[], wide: number): Fit | null {
  let pose = guess;
  const {rack} = map;
  const rackFaces = rack ? row : [];
  const doubts = [1.2, 1.2, 0.08, 0.1, 0.07, 0.04, 0.02];
  for (const gate of [wide, 0.55]) {
    let pairs = match(map, inverse(lensOf(pose, glance)), seen, gate, 1.5);
    // Two dozen tiles hold the picture in place as well as sixty.
    if (pairs.length > 26) pairs = pairs.filter((_, i) => i % Math.ceil(pairs.length / 26) === 0);
    const count = pairs.length * 6 + (rackFaces.length > 0 ? rackFaces.length + 1 : 0);
    if (count === 0) break;
    const values = [pose.x, pose.y, Math.log(pose.z), pose.yaw, pose.tilt, pose.roll, Math.log(pose.zoom)];
    const poseAt = (at: readonly number[]): Pose =>
      ({x: at[0]!, y: at[1]!, z: Math.exp(at[2]!), yaw: at[3]!, tilt: at[4]!, roll: at[5]!, zoom: Math.exp(at[6]!)});
    const best = solve(values, doubts, count, (at, out) => {
      const lens = lensOf(poseAt(at), glance);
      let k = 0;
      for (const [{face}, spot] of pairs) {
        const depth = lens[6]! * spot.x + lens[7]! * spot.y + lens[8]!;
        const px = (lens[0]! * spot.x + lens[1]! * spot.y + lens[2]!) / depth;
        const py = (lens[3]! * spot.x + lens[4]! * spot.y + lens[5]!) / depth;
        const [cos, sin] = [Math.cos(spot.turn), Math.sin(spot.turn)];
        const xx = (lens[0]! - px * lens[6]!) / depth;
        const xy = (lens[1]! - px * lens[7]!) / depth;
        const yx = (lens[3]! - py * lens[6]!) / depth;
        const yy = (lens[4]! - py * lens[7]!) / depth;
        const [ax, ay] = [xx * cos - xy * sin, yx * cos - yy * sin];
        const [bx, by] = [(-xx * sin - xy * cos) * map.ratio, (-yx * sin - yy * cos) * map.ratio];
        const flip = ax * face.ax + ay * face.ay + bx * face.bx + by * face.by < 0 ? -1 : 1;
        const off = face.size * 0.12;
        out[k++] = (px - face.x) / off;
        out[k++] = (py - face.y) / off;
        out[k++] = (ax * flip - face.ax) / (off * 1.5);
        out[k++] = (ay * flip - face.ay) / (off * 1.5);
        out[k++] = (bx * flip - face.bx) / (off * 1.5);
        out[k++] = (by * flip - face.by) / (off * 1.5);
      }
      if (rackFaces.length === 0) return;
      const back = inverse(lens);
      const [cos, sin] = [Math.cos(rack!.turn), Math.sin(rack!.turn)];
      let along = 0;
      for (const face of rackFaces) {
        const lying = layDown(back, face);
        const [dx, dy] = lying ? [lying.x - rack!.x, lying.y - rack!.y] : [9, 9];
        out[k++] = (dx * sin + dy * cos) / 0.8;
        along += (dx * cos - dy * sin) / rackFaces.length;
      }
      // A hand that has shrunk stands anywhere along my edge.
      out[k++] = along / (rackFaces.length > 10 ? 2.5 : 8);
    }, 3);
    pose = poseAt(best);
  }
  const lens = lensOf(pose, glance);
  const back = inverse(lens);
  if (!plausible(map, pose)) return null;
  const pairs = match(map, back, seen, 0.55, 1.3);
  // Enough of what should be in view has to be where it belongs.
  let expected = 0;
  for (const spot of map.spots) if (isSure(spot) && isThere(spot) && isSolid(map, spot) && inView(lens, glance, spot)) expected += 1;
  const agreeing = pairs.filter(([tile, spot]) => alike(tile.sighting.odds, spot.odds) > 0).length;
  const easy = Math.min(expected, seen.length);
  if (easy >= 4 && agreeing < Math.max(3, easy * 0.45)) return null;
  if (easy > 0 && easy < 4 && agreeing === 0 && rackFaces.length === 0) return null;
  return {pose, lens, back, pairs};
}

/** My head stays over my own seat. */
function plausible({seat}: TableMap, {x, y, z, tilt, roll}: Pose): boolean {
  if (z < 8 || z > 45 || tilt < 0.05 || tilt > 1.6 || Math.abs(roll) > 0.6) return false;
  return seat.from < 8 || (Math.hypot(x - seat.x, y - seat.y) < 9 && Math.abs(Math.log(z / seat.z)) < 0.33);
}

function inView(lens: Lens, glance: Glance, {x, y}: Point): boolean {
  const middle = project(lens, x, y);
  const side = project(lens, x + 1, y);
  if (!middle || !side) return false;
  const size = Math.hypot(side.x - middle.x, side.y - middle.y);
  return size > 9 && middle.x > size && middle.y > size && middle.x < glance.width - size && middle.y < glance.height - size;
}

/** The first picture after the map got lost: what it shows is there, nothing is known about when it came. */
function startOver(map: TableMap, glance: Glance, level: Pose, seen: readonly Seen[], line: Line): Placed {
  const place = placing(-line.turn, line, {x: 0, y: 0});
  const pose: Pose = {...level, ...place};
  const lens = lensOf(pose, glance);
  Object.assign(map, {spots: [], rack: null, clear: new Uint8Array(WIDE * DEEP), ghosts: new Uint8Array(WIDE * DEEP), lost: 0, strayed: 0, fitted: 0, pose, at: glance.at});
  return {map, fits: true, mineFits: takeIn(map, glance, {pose, lens, back: inverse(lens), pairs: []}, seen, [], false)};
}

/** Learns what the picture shows, and says whether the row in it can be mine. */
function takeIn(map: TableMap, glance: Glance, fit: Fit, seen: readonly Seen[], row: readonly Face[], own: boolean): boolean {
  const {lens, back, pairs} = fit;
  const crisp = glance.sharp >= 0.45;
  const matched = new Map<Seen, Spot>(pairs);
  const seenSpots = new Set(pairs.map(([, spot]) => spot.id));
  const inSight = map.spots.filter(spot => isThere(spot) && isSure(spot) && inView(lens, glance, spot));
  /** How likely a place could be seen: tiles around it that are hidden too are under somebody's arm. */
  const open = ({x, y}: Point, except: number): number => {
    let [there, found] = [0.35, 0.3];
    for (const spot of inSight) {
      if (spot.id === except || Math.abs(spot.x - x) > 3.5 || Math.abs(spot.y - y) > 3.5) continue;
      const near = 1 / (1 + (spot.x - x) ** 2 + (spot.y - y) ** 2);
      there += near;
      if (seenSpots.has(spot.id)) found += near;
    }
    return found / there;
  };
  const spots: Spot[] = [];
  const bySpot = new Map(pairs.map(([tile, spot]) => [spot.id, tile]));
  const ratios: number[] = [];
  const ghosts: Point[] = [];
  for (const spot of map.spots) {
    const tile = bySpot.get(spot.id);
    if (tile) {
      const lying = layDown(back, tile.face)!;
      ratios.push(lying.tall / lying.wide);
      const share = Math.max(0.12, 1 / (spot.looks + 1));
      const turn = spot.turn + wrapHalf(lying.turn - spot.turn) * share;
      spots.push({
        ...spot, x: spot.x + (lying.x - spot.x) * share, y: spot.y + (lying.y - spot.y) * share, turn,
        ...added(spot, tile.sighting, crisp), looks: spot.looks + 1, views: spot.views + worthOf(glance.at - spot.last), last: glance.at, gone: 0,
        proof: Math.min(PROVEN, spot.proof + proofOf(tile.sighting)),
      });
    } else if (crisp && inView(lens, glance, spot)) {
      const share = open(spot, spot.id);
      const [gone, proof] = [spot.gone + share, spot.proof - share * MISSED];
      // One slip of the finder is soon forgotten, a real tile stays in mind for when it comes back.
      // A tile that somebody took at once may have been seen only once, so a clear one is kept for a while too.
      if (gone < (isSure(spot) ? 60 : proof + gone * MISSED > 2 ? 14 : 2)) spots.push({...spot, gone, proof, missed: spot.missed + share});
      else ghosts.push(spot);
    } else {
      spots.push(spot);
    }
  }
  const lost = inSight.filter(spot => !seenSpots.has(spot.id));
  const strays = seen.filter(tile => !matched.has(tile) && lost.some(spot => alike(tile.sighting.odds, spot.odds) > 1.2)).length;
  // Several known tiles missing and turning up elsewhere at once: the picture lies wrong, not the tiles.
  const doubtful = !crisp || (strays >= 3 && strays > seen.length * 0.2);
  for (const tile of seen) {
    if (matched.has(tile) || doubtful || !tile.strong) continue;
    const lying = layDown(back, tile.face);
    if (!lying || lying.wide < 0.65 || lying.wide > 1.5 || lying.tall / map.ratio < 0.6 || lying.tall / map.ratio > 1.6) continue;
    if (spots.some(spot => isThere(spot) && (spot.x - lying.x) ** 2 + (spot.y - lying.y) ** 2 < 0.45)) continue;
    const cell = cellOf(lying.x, lying.y);
    if (cell < 0 && map.rack) continue;
    // One of my own that was not taken for a part of my row does not lie on the table.
    if (map.rack && tile.sighting.standing > 0.5 && Math.abs(across(map.rack, lying)) < 1.2) continue;
    const proof = proofOf(tile.sighting);
    const spot: Spot = {
      id: map.nextId++, x: lying.x, y: lying.y, turn: lying.turn, odds: tile.sighting.odds, sum: new Float32Array(ANSWERS), weight: 0,
      look: tile.sighting.look, looks: 1, views: isSlow(map) && proof > 3.3 ? 2 : 1, first: glance.at, last: glance.at, gone: 0, missed: 0, proof, empty: emptyAt(map.clear, lying), as: null,
    };
    spots.push({...spot, ...added(spot, tile.sighting, crisp)});
    matched.set(tile, spot);
  }
  map.spots = spots;
  if (ghosts.length > 0) map.ghosts = haunted(map.ghosts, ghosts);

  if (crisp && pairs.length >= 8) unbend(map, pairs);
  // My row alone does not say where my head is, but a few tiles on the table do.
  if (pairs.length >= 4) {
    const {x, y, z} = fit.pose;
    const {seat} = map;
    const share = Math.max(0.04, 1 / (seat.from + 6));
    map.seat = {x: seat.x + (x - seat.x) * share, y: seat.y + (y - seat.y) * share, z: seat.z + (z - seat.z) * share, from: seat.from + 1};
  }
  if (pairs.length >= 8) map.bend = learnBend(map, glance, lens, pairs);
  if (crisp) map.clear = lookOver(map, glance, lens, open);
  if (ratios.length >= 5) {
    ratios.sort((a, b) => a - b);
    map.ratio += (ratios[ratios.length >> 1]! - map.ratio) * 0.05;
    // A few tiles seen from one side say little about the lens.
    if (pairs.length >= 8) map.zoom += (Math.max(0.5, Math.min(0.9, fit.pose.zoom)) - map.zoom) * 0.03;
  }
  return updateRack(map, back, row, own);
}

const cellsAround = ({x, y}: Point, by: number): Set<number> =>
  new Set([cellOf(x, y), cellOf(x - by, y), cellOf(x + by, y), cellOf(x, y - by), cellOf(x, y + by)].filter(cell => cell >= 0));

/** Remembers where slips were seen, there and right beside it. */
function haunted(before: Uint8Array, places: readonly Point[]): Uint8Array {
  const ghosts = before.slice();
  for (const place of places) for (const cell of cellsAround(place, 0.4)) if (ghosts[cell]! < 9) ghosts[cell]! += 1;
  return ghosts;
}

/** How often a place had been seen empty. The tile next to it may cover its cell, so the best one around it counts. */
const emptyAt = (clear: Uint8Array, place: Point): number => Math.max(0, ...[...cellsAround(place, 0.8)].map(cell => clear[cell]!));

/**
 * The first tiles are placed when little is known about the camera, so the map may be squeezed, and every later
 * picture gives in to it a little. The shapes of many tiles know better: they pull the whole map straight.
 */
function unbend(map: TableMap, pairs: readonly [Seen, Spot][]) {
  const n = pairs.length;
  let [sx, sy, lx, ly] = [0, 0, 0, 0];
  for (const [{lying}, spot] of pairs) {
    sx += spot.x / n;
    sy += spot.y / n;
    lx += lying.x / n;
    ly += lying.y / n;
  }
  let [dot, cross] = [0, 0];
  for (const [{lying}, spot] of pairs) {
    dot += (lying.x - lx) * (spot.x - sx) + (lying.y - ly) * (spot.y - sy);
    cross += (lying.x - lx) * (spot.y - sy) - (lying.y - ly) * (spot.x - sx);
  }
  const turn = Math.atan2(cross, dot);
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  // The best stretch from the map to what the shapes say, held back where the tiles cover little ground.
  const steady = 12;
  let [xx, xy, yy, ax, ay, bx, by] = [steady, 0, steady, steady, 0, 0, steady];
  for (const [{lying}, spot] of pairs) {
    const [px, py] = [spot.x - sx, spot.y - sy];
    const [qx, qy] = [lying.x - lx, lying.y - ly];
    const [tx, ty] = [cos * qx - sin * qy, sin * qx + cos * qy];
    if ((tx - px) ** 2 + (ty - py) ** 2 > 16) continue;
    xx += px * px;
    xy += px * py;
    yy += py * py;
    ax += tx * px;
    ay += tx * py;
    bx += ty * px;
    by += ty * py;
  }
  const size = xx * yy - xy * xy;
  const share = 0.15;
  const m = [1 + share * ((ax * yy - ay * xy) / size - 1), share * (ay * xx - ax * xy) / size, share * (bx * yy - by * xy) / size, 1 + share * ((by * xx - bx * xy) / size - 1)] as const;
  const pull = <T extends Point>(point: T): T =>
    ({...point, x: sx + m[0] * (point.x - sx) + m[1] * (point.y - sy), y: sy + m[2] * (point.x - sx) + m[3] * (point.y - sy)});
  map.spots = map.spots.map(pull);
  if (map.pose) map.pose = pull(map.pose);
  if (!map.rack) return;
  const [rx, ry] = [Math.cos(map.rack.turn), -Math.sin(map.rack.turn)];
  map.rack = {...pull(map.rack), turn: Math.atan2(-(m[2] * rx + m[3] * ry), m[0] * rx + m[1] * ry)};
}

/** What is left between tiles and their spots, when it grows towards the edges, is the curve of the lens. */
function learnBend(map: TableMap, glance: Glance, lens: Lens, pairs: readonly [Seen, Spot][]): number {
  const focal = map.zoom * Math.max(glance.width, glance.height);
  let [up, down] = [0, 0];
  for (const [{face}, spot] of pairs) {
    const place = project(lens, spot.x, spot.y);
    if (!place || spot.looks < 4) continue;
    const [dx, dy] = [(face.x - glance.width / 2) / focal, (face.y - glance.height / 2) / focal];
    const far = dx * dx + dy * dy;
    const [ex, ey] = [(face.x - place.x) / focal, (face.y - place.y) / focal];
    if (Math.hypot(ex, ey) * focal > face.size * 0.7) continue;
    up += (ex * dx + ey * dy) * far;
    down += far * far * far;
  }
  return down > 0 ? Math.max(-0.2, Math.min(0.2, map.bend + Math.max(-0.05, Math.min(0.05, up / down)) * 0.06)) : map.bend;
}

/** One more look at a spot. Near and crisp counts for more. */
function added(spot: Spot, sighting: Sighting, crisp: boolean): Pick<Spot, 'odds' | 'sum' | 'weight' | 'look'> {
  const size = Math.sqrt(sighting.w * sighting.h);
  const weight = Math.max(0.35, Math.min(1.6, (size / 22) ** 1.5)) * (crisp ? 1 : 0.4);
  const logs = logOdds(sighting.odds);
  const sum = new Float32Array(ANSWERS);
  for (let i = 0; i < ANSWERS; i++) sum[i] = spot.sum[i]! + logs[i]! * weight;
  return {odds: together(sum, spot.weight + weight), sum, weight: spot.weight + weight, look: sighting.look};
}

/** Counts, for every place in view, one more time that it was seen empty. */
function lookOver(map: TableMap, glance: Glance, lens: Lens, open: (point: Point, except: number) => number): Uint8Array {
  const clear = map.clear.slice();
  const hiding = map.spots.filter(spot => isThere(spot) && isSure(spot) && spot.last !== glance.at && inView(lens, glance, spot));
  for (let line = 0; line < DEEP; line++) {
    for (let column = 0; column < WIDE; column++) {
      const cell = line * WIDE + column;
      if (clear[cell] === 255) continue;
      const point = {x: column + 0.5 - LEFT, y: line + 0.5 - NEAR};
      const depth = lens[6]! * point.x + lens[7]! * point.y + lens[8]!;
      if (depth <= 0.5) continue;
      const px = (lens[0]! * point.x + lens[1]! * point.y + lens[2]!) / depth;
      const py = (lens[3]! * point.x + lens[4]! * point.y + lens[5]!) / depth;
      if (px < 14 || py < 14 || px > glance.width - 14 || py > glance.height - 14) continue;
      if (hiding.some(spot => (spot.x - point.x) ** 2 + (spot.y - point.y) ** 2 < 6 && open(point, -1) < 0.6)) continue;
      clear[cell]! += 1;
    }
  }
  for (const {x, y, gone} of map.spots) {
    if (gone > 0) continue;
    const cell = cellOf(x, y);
    if (cell >= 0) clear[cell] = 0;
  }
  return clear;
}

/** Keeps track of my rack, and says whether this row can be mine. */
function updateRack(map: TableMap, back: Lens, row: readonly Face[], own: boolean): boolean {
  const {rack} = map;
  const line = lineOf(row.map(face => layDown(back, face)).filter(lying => lying !== null));
  if (row.length < 4) return !rack || line.count === 0 || Math.abs(across(rack, line)) < 2.2;
  if (!rack) {
    map.rack = {x: line.x, y: line.y, turn: line.turn, looks: 1};
    // Everything is measured from my rack from now on.
    const place = placing(-line.turn, line, {x: 0, y: 0});
    map.spots = map.spots.map(spot => ({...spot, ...onMap(place, spot), turn: spot.turn - line.turn}));
    if (map.pose) map.pose = {...map.pose, ...onMap(place, map.pose), yaw: map.pose.yaw - line.turn};
    if (Math.abs(line.x) + Math.abs(line.y) > 0.3) map.clear = new Uint8Array(WIDE * DEEP);
    map.rack = {x: 0, y: 0, turn: 0, looks: 1};
    return true;
  }
  if (offRack(rack, line) >= 1) {
    // The table says where it is, and my tiles stand there picture after picture: the rack was moved.
    if (own && map.strayed >= MOVED) [map.rack, map.strayed] = [{x: line.x, y: line.y, turn: line.turn, looks: 1}, 0];
    return false;
  }
  const [cos, sin] = [Math.cos(rack.turn), Math.sin(rack.turn)];
  const [dx, dy] = [line.x - rack.x, line.y - rack.y];
  const share = Math.max(0.08, 1 / (rack.looks + 1));
  // Only a whole hand tells where my place is; what is left after taking sets stands to one side of it.
  const aside = row.length > 10 ? 0 : dx * cos - dy * sin;
  map.rack = {
    x: rack.x + (dx - aside * cos) * share, y: rack.y + (dy + aside * sin) * share, turn: rack.turn + wrapHalf(line.turn - rack.turn) * share, looks: rack.looks + 1,
  };
  return true;
}
