import {act, newTable, type Action, type TableState} from '../src/engine/table.ts';
import {FLOWER, isBonus} from '../src/engine/tiles.ts';
import type {HouseRules, Tile} from '../src/engine/types.ts';
import {newLooks, type Looks} from '../src/camera/looks.ts';
import {ANSWERS, LOOK, type Glance, type Sighting} from '../src/camera/types.ts';
import {look, newWatch, type CameraView, type Watch} from '../src/camera/watch.ts';

/**
 * A small table to look at: my row, tiles lying anywhere, and a camera on my head. It draws nothing, it only says what a
 * reader would report. Lengths are in tile widths: x to my right, y away from my row, z up from the faces that lie there.
 */

export interface Lying {
  tile: Tile;
  x: number;
  y: number;
  /** Clockwise from upright for me, radians. */
  turn: number;
  /** What it is read as, when that is wrong. */
  readAs?: number;
  score?: number;
}

type Vector = readonly [number, number, number];

const WIDTH = 720;
const HEIGHT = 1280;
const FOCAL = 690;
const TALL = 1.34;
const EYE: Vector = [0.4, -13, 18];

/** How the tiles look to the namer: every kind has its own direction, the same in every picture. */
function lookOf(answer: number): Float32Array {
  const raw = Array.from({length: LOOK}, (_, i) => Math.sin((answer + 1) * 12.9898 + i * 78.233 * (answer + 2)));
  const length = Math.hypot(...raw);
  return Float32Array.from(raw, value => value / length);
}

function oddsOf(answer: number, sure: number): Float32Array {
  const odds = new Float32Array(ANSWERS).fill((1 - sure) / (ANSWERS - 1));
  odds[answer] = sure;
  return odds;
}

export const seenAs = (tile: Tile): number => (isBonus(tile) ? FLOWER : tile);

/** A camera that is bent down by `tilt` and turned to the right by `yaw`. */
function project([x, y, z]: Vector, tilt: number, yaw: number): [number, number] {
  const [dx, dy, dz] = [x - EYE[0], y - EYE[1], z - EYE[2]];
  const right = dx * Math.cos(yaw) - dy * Math.sin(yaw);
  const ahead = dx * Math.sin(yaw) + dy * Math.cos(yaw);
  const depth = ahead * Math.cos(tilt) - dz * Math.sin(tilt);
  const down = -ahead * Math.sin(tilt) - dz * Math.cos(tilt);
  return [WIDTH / 2 + (FOCAL * right) / depth, HEIGHT / 2 + (FOCAL * down) / depth];
}

function sightingOf(centre: Vector, right: Vector, up: Vector, tilt: number, yaw: number, answer: number, standing: number, score: number): Sighting | null {
  const at = (u: number, v: number) => project([0, 1, 2].map(i => centre[i]! + right[i]! * u + up[i]! * v * TALL) as unknown as Vector, tilt, yaw);
  const [tl, tr, br, bl] = [at(-0.5, 0.5), at(0.5, 0.5), at(0.5, -0.5), at(-0.5, -0.5)];
  const across = [(tr[0] + br[0] - tl[0] - bl[0]) / 2, (tr[1] + br[1] - tl[1] - bl[1]) / 2] as const;
  const down = [(br[0] + bl[0] - tl[0] - tr[0]) / 2, (br[1] + bl[1] - tl[1] - tr[1]) / 2] as const;
  const low = Math.atan2(across[1], across[0]);
  const wrap = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
  const skew = wrap(Math.atan2(down[1], down[0]) - Math.PI / 2 - low);
  const [x, y] = [(tl[0] + tr[0] + br[0] + bl[0]) / 4, (tl[1] + tr[1] + br[1] + bl[1]) / 4];
  if (x < 12 || y < 12 || x > WIDTH - 12 || y > HEIGHT - 12) return null;
  return {
    x, y, w: Math.hypot(...across), h: Math.hypot(...down), angle: wrap(low + skew / 2), skew, score, standing, odds: oddsOf(answer, 0.97), look: lookOf(answer),
  };
}

/** Plays a hand in front of the watch and keeps the engine's state. Everything it is told has to be allowed. */
export class Game {
  hand: Tile[] = [];
  /** The tile I have just drawn, a little to the right of my row, or across the top of it. */
  drawn: Tile | null = null;
  across = false;
  /** Where the middle of my row stands. */
  row = {x: 0, y: 0};
  /** A place in my row that is mostly read as something else, though it looks the same as ever. */
  doubtful: {place: number; as: number} | null = null;
  lying: Lying[] = [];
  /** What the camera takes my own tiles for, when that is wrong. */
  misread = new Map<Tile, number>();
  at = 0;
  told: Action[] = [];
  table: TableState;
  watch: Watch = newWatch();
  looks: Looks = newLooks();
  view: CameraView | null = null;

  constructor(house: HouseRules) {
    this.table = newTable(house, []);
  }

  /** One picture; `tilt` 0.75 shows my row and most of the table, `only` leaves out part of my row. */
  glance({tilt = 0.75, yaw = 0, only = () => true}: Look = {}): Glance {
    const sightings: Sighting[] = [];
    const add = (sighting: Sighting | null) => { if (sighting) sightings.push(sighting); };
    // My tiles lean back a little and show their faces to me.
    const standing: Vector = [0, 0.35, 0.94];
    const left = this.row.x - (this.hand.length - 1) / 2;
    [...this.hand, ...(this.drawn === null ? [] : [this.drawn])].forEach((tile, i) => {
      if (!only(i)) return;
      if (i === this.hand.length && this.across) {
        add(sightingOf([this.row.x + 1, this.row.y + 0.2, 0.8], [0, -0.94, -0.34], [1, 0, 0], tilt, yaw, seenAs(tile), 0.5, 0.7));
        return;
      }
      const x = left + i * 1.02 + (i === this.hand.length ? 0.8 : 0);
      const seen = sightingOf([x, this.row.y, 0], [1, 0, 0], standing, tilt, yaw, this.misread.get(tile) ?? seenAs(tile), 0.98, 0.85);
      if (seen && this.doubtful?.place === i && (this.at / 500) % 5 > 1) seen.odds = oddsOf(this.doubtful.as, 0.85);
      add(seen);
    });
    for (const {tile, x, y, turn, readAs, score = 0.84} of this.lying) {
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      add(sightingOf([x, y, 0], [cos, -sin, 0], [sin, cos, 0], tilt, yaw, readAs ?? seenAs(tile), 0.02, score));
    }
    return {at: this.at, width: WIDTH, height: HEIGHT, sharp: 1, light: 0.45, sightings};
  }

  /** Lets the watch see this many pictures, two a second, and returns what it told. */
  see(pictures: number, how: Look = {}): Action[] {
    const before = this.told.length;
    for (let i = 0; i < pictures; i++) {
      this.at += 500;
      // Heads are never quite still.
      const sway = Math.sin(this.at / 700) * 0.02;
      const {watch, actions, view, looks} = look(this.watch, this.glance({...how, tilt: (how.tilt ?? 0.75) + sway, yaw: (how.yaw ?? 0) + sway}), this.table, this.looks);
      this.watch = structuredClone(watch);
      this.looks = looks;
      this.view = view;
      for (const action of actions) this.enter(action);
      this.told.push(...actions);
    }
    return this.told.slice(before);
  }

  /** The wearer's own entry, or the camera's. */
  enter(action: Action) {
    const result = act(this.table, action);
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(action)}: ${result.message}`);
    this.table = result.state;
  }

  /** Puts a tile on the table, or several side by side. */
  lay(x: number, y: number, tiles: Tile | Tile[], turn = 0): Lying[] {
    const placed = [tiles].flat().map((tile, i) => ({tile, x: x + Math.cos(turn) * i, y: y - Math.sin(turn) * i, turn}));
    this.lying.push(...placed);
    return placed;
  }

  take(placed: Lying) {
    this.lying = this.lying.filter(own => own !== placed);
  }

  drop(...tiles: Tile[]) {
    for (const tile of tiles) {
      const at = this.hand.indexOf(tile);
      if (at < 0) throw new Error(`not in my row: ${tile}`);
      this.hand.splice(at, 1);
    }
  }
}

export interface Look {
  tilt?: number;
  yaw?: number;
  only?: (place: number) => boolean;
}
