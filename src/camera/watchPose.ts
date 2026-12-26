import type {Sighting} from './types.ts';

/**
 * Where the camera is over the table. Lengths are in tile widths, and the table is the plane that the faces lie in.
 * My standing tiles are cut by that plane too, about in the middle, so a point halfway up counts as lying in it.
 */
export interface Pose {
  /** The camera's place over the table: to the right, away from me, up. */
  x: number;
  y: number;
  z: number;
  /** Turned to the right, tilted below the horizon, rolled; radians. */
  yaw: number;
  tilt: number;
  roll: number;
  /** Focal length as a share of the picture's long side. */
  zoom: number;
}

export interface Size {
  width: number;
  height: number;
}

/** The glasses' lens, about 85 degrees along the long side. Phones come out nearer 0.75. */
export const ZOOM = 0.5457;

/** A 3 x 3 matrix, row by row, that takes a place on the table to the picture, or back. */
export type Lens = Float64Array;

export function lensOf(pose: Pose, size: Size): Lens {
  const {x, y, z, yaw, tilt, roll} = pose;
  const focal = pose.zoom * Math.max(size.width, size.height);
  const [cy, sy, ct, st, cr, sr] = [Math.cos(yaw), Math.sin(yaw), Math.cos(tilt), Math.sin(tilt), Math.cos(roll), Math.sin(roll)];
  const depth = [sy * ct, cy * ct, 0];
  depth[2] = z * st - depth[0]! * x - depth[1]! * y;
  const right = [cy, -sy, sy * y - cy * x];
  const down = [-sy * st, -cy * st, z * ct + sy * st * x + cy * st * y];
  const lens = new Float64Array(9);
  for (let i = 0; i < 3; i++) {
    lens[i] = depth[i]! * size.width / 2 + focal * (right[i]! * cr + down[i]! * sr);
    lens[3 + i] = depth[i]! * size.height / 2 + focal * (down[i]! * cr - right[i]! * sr);
    lens[6 + i] = depth[i]!;
  }
  return lens;
}

export function inverse(m: Lens): Lens {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0] = m;
  return Float64Array.of(
    e * i - f * h, c * h - b * i, b * f - c * e,
    f * g - d * i, a * i - c * g, c * d - a * f,
    d * h - e * g, b * g - a * h, a * e - b * d,
  );
}

export interface Point {
  x: number;
  y: number;
}

/** Null for places behind the camera. */
export function project(lens: Lens, x: number, y: number): Point | null {
  const depth = lens[6]! * x + lens[7]! * y + lens[8]!;
  if (depth <= 0.5) return null;
  return {x: (lens[0]! * x + lens[1]! * y + lens[2]!) / depth, y: (lens[3]! * x + lens[4]! * y + lens[5]!) / depth};
}

/** A face as it was seen: its middle, and its right and lower half axes doubled, in pixels. */
export interface Face {
  x: number;
  y: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  size: number;
}

/** The two edges of a face; the same definition as in tools/vision/namer/cut.py. */
export function faceOf({x, y, w, h, angle, skew}: Sighting): Face {
  const [low, high] = [angle - skew / 2, angle + skew / 2];
  return {
    x, y, ax: Math.cos(low) * w, ay: Math.sin(low) * w, bx: -Math.sin(high) * h, by: Math.cos(high) * h, size: Math.sqrt(w * h),
  };
}

/** A face laid back on the table. */
export interface Lying extends Point {
  /** Clockwise from upright. */
  turn: number;
  /** Width and height in tile widths, and how far the corner is from square. */
  wide: number;
  tall: number;
  bent: number;
}

/** Undoes the picture around one face. `back` is the inverse of the lens. Null when it would lie beyond the horizon. */
export function layDown(back: Lens, face: Face): Lying | null {
  const n = back[6]! * face.x + back[7]! * face.y + back[8]!;
  const x = (back[0]! * face.x + back[1]! * face.y + back[2]!) / n;
  const y = (back[3]! * face.x + back[4]! * face.y + back[5]!) / n;
  const xx = (back[0]! - x * back[6]!) / n;
  const xy = (back[1]! - x * back[7]!) / n;
  const yx = (back[3]! - y * back[6]!) / n;
  const yy = (back[4]! - y * back[7]!) / n;
  const [ax, ay] = [xx * face.ax + xy * face.ay, yx * face.ax + yy * face.ay];
  const [bx, by] = [xx * face.bx + xy * face.by, yx * face.bx + yy * face.by];
  const wide = Math.sqrt(ax * ax + ay * ay);
  const tall = Math.sqrt(bx * bx + by * by);
  if (!(wide > 0 && wide < 50 && tall > 0 && tall < 50)) return null;
  return {x, y, turn: Math.atan2(-ay, ax), wide, tall, bent: (ax * bx + ay * by) / (wide * tall)};
}

export const wrap = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
/** The same for tiles whose upper end may be guessed wrong. */
export const wrapHalf = (angle: number) => angle - Math.PI * Math.round(angle / Math.PI);

/** Least squares with a known starting point: `errors` fills in how wrong a guess is, each entry in its own units of doubt. */
export function solve(
  guess: number[], doubt: readonly number[], count: number, errors: (at: readonly number[], out: Float64Array) => void, rounds: number,
): number[] {
  const n = guess.length;
  let best = guess;
  const now = new Float64Array(count);
  const moved = new Float64Array(count);
  const slope = Array.from({length: n}, () => new Float64Array(count));
  for (let round = 0; round < rounds; round++) {
    errors(best, now);
    for (let p = 0; p < n; p++) {
      const small = doubt[p]! * 0.02;
      errors(best.map((value, i) => (i === p ? value + small : value)), moved);
      const column = slope[p]!;
      for (let k = 0; k < count; k++) column[k] = (moved[k]! - now[k]!) / small;
    }
    const matrix = Array.from({length: n}, () => new Float64Array(n + 1));
    for (let k = 0; k < count; k++) {
      // What does not fit at all pulls less.
      const trust = 1 / (1 + now[k]! * now[k]! / 6);
      if (!(trust > 0)) continue;
      for (let p = 0; p < n; p++) {
        const pull = slope[p]![k]! * trust;
        if (pull === 0) continue;
        const line = matrix[p]!;
        for (let q = p; q < n; q++) line[q]! += pull * slope[q]![k]!;
        line[n]! -= pull * now[k]!;
      }
    }
    for (let p = 0; p < n; p++) {
      const firm = 1 / (doubt[p]! * doubt[p]!);
      matrix[p]![p]! += firm;
      matrix[p]![n]! += firm * (guess[p]! - best[p]!);
      for (let q = 0; q < p; q++) matrix[p]![q] = matrix[q]![p]!;
    }
    const by = gauss(matrix);
    if (!by) break;
    best = best.map((value, p) => value + Math.max(-4 * doubt[p]!, Math.min(4 * doubt[p]!, by[p]!)));
    if (by.every((step, p) => Math.abs(step) < doubt[p]! * 0.004)) break;
  }
  return best;
}

function gauss(matrix: Float64Array[]): number[] | null {
  const n = matrix.length;
  for (let p = 0; p < n; p++) {
    const pivot = matrix[p]![p]!;
    if (!(pivot > 1e-12)) return null;
    for (let q = p + 1; q < n; q++) {
      const share = matrix[q]![p]! / pivot;
      if (share === 0) continue;
      for (let r = p; r <= n; r++) matrix[q]![r]! -= share * matrix[p]![r]!;
    }
  }
  const out = new Array<number>(n).fill(0);
  for (let p = n - 1; p >= 0; p--) {
    let sum = matrix[p]![n]!;
    for (let q = p + 1; q < n; q++) sum -= matrix[p]![q]! * out[q]!;
    out[p] = sum / matrix[p]![p]!;
  }
  return out;
}

/** How a camera is held when nothing is known yet: over my edge of the table, looking down at half a right angle. */
export const USUAL: Pose = {x: 0, y: -13, z: 18, yaw: 0, tilt: 0.75, roll: 0, zoom: ZOOM};

/**
 * Tilt, roll, height and zoom from the shapes alone: every face is one tile wide, `ratio` tall and square, so the
 * way they shrink and lean tells how the table lies before the camera. Tiles of my row only tell their width, and that
 * they stand `away` from my head, which stays much the same.
 */
export function levelOf(flat: readonly Face[], row: readonly Face[], size: Size, before: Pose, ratio: number, sure: boolean, away: number): Pose {
  // My row is always at the same place below my head, so where it is in the picture tells how far my head is bent.
  const low = row.reduce((sum, face) => sum + face.y / row.length, 0) - size.height / 2;
  const bent = row.length < 4 ? before.tilt : Math.atan2(before.z, away) - Math.atan2(low, before.zoom * Math.max(size.width, size.height));
  const guess = [bent, before.roll, Math.log(before.z), Math.log(before.zoom)];
  const doubt = sure ? [row.length < 4 ? 0.3 : 0.15, 0.1, 0.12, 0.03] : [0.25, 0.12, 0.3, 0.12];
  // A couple of dozen faces tell it as well as all of them.
  const few = (all: readonly Face[], most: number) => (all.length <= most ? all : all.filter((_, i) => i % Math.ceil(all.length / most) === 0));
  flat = few(flat, 24);
  row = few(row, 7);
  const faces = [...flat, ...row];
  const count = flat.length * 3 + row.length + 1;
  const at = (values: readonly number[]): Pose =>
    ({x: 0, y: 0, yaw: 0, tilt: values[0]!, roll: values[1]!, z: Math.exp(values[2]!), zoom: Math.exp(values[3]!)});
  const best = solve(guess, doubt, count, (values, out) => {
    const back = inverse(lensOf(at(values), size));
    let k = 0;
    let off = 0;
    for (let i = 0; i < faces.length; i++) {
      const lying = layDown(back, faces[i]!);
      if (i >= flat.length) off += (lying ? Math.hypot(lying.x, lying.y) - away : 9) / row.length;
      const beyond = lying === null || lying.y < -40;
      out[k++] = beyond ? 9 : Math.log(lying.wide) / 0.07;
      if (i >= flat.length) continue;
      out[k++] = beyond ? 9 : Math.log(lying.tall / ratio) / 0.08;
      out[k++] = beyond ? 9 : lying.bent / 0.1;
    }
    out[k] = off / (sure ? 1.5 : 3);
  }, 6);
  return at(best);
}
