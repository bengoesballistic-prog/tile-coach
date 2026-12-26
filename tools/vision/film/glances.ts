/**
 * Makes the readings a good reader would give for a film, from the film's truth and with the mistakes to be expected.
 * Mistakes stick to a tile: one that is hard to read here is misread again and again, mostly in the same way, because
 * that is what networks do. A watcher that only works when mistakes are scattered evenly would fail at a real table.
 * Run: node tools/vision/film/glances.ts <folder of films> [film ...]   writes <folder>/glances-<film>.json
 */
import {existsSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import type {Action} from '../../../src/engine/table.ts';
import type {HouseRules, Rel, Tile} from '../../../src/engine/types.ts';
import {ANSWERS, LOOK, NOT_A_TILE, type Glance, type Sighting} from '../../../src/camera/types.ts';
import type {Film} from './films.ts';
import type {Move, State} from './script.ts';

/** One face-up tile in one picture. */
export interface TrueTile {
  /** Which physical tile. */
  id: number;
  answer: number;
  /** Corners of the art held upright: top left, top right, bottom right, bottom left. */
  quad: [number, number][];
  standing: 0 | 1;
  /** Visible share of the face. */
  seen: number;
  where: 'hand' | 'discard' | 'set' | 'flower' | 'dora' | 'carried' | 'wall';
  seat: Rel;
}

export interface TruePicture {
  file: string;
  /** Milliseconds since the film began. */
  at: number;
  /** Place in `states`. */
  state: number;
  /** How far the picture moved while the shutter was open, in pixels. */
  swing: number;
  /** Hands that are moving: seat, and 0 left or 1 right. */
  busy: [number, number][];
  /** Camera: place, right, up, forward in millimetres on the table. */
  cam: number[];
  tiles: TrueTile[];
}

export interface Truth {
  film: Film;
  house: HouseRules;
  width: number;
  height: number;
  rate: number;
  tile: {width: number; height: number; depth: number};
  /** Half the length of the table's side. */
  half: number;
  /** What is on every physical tile, in the engine's numbers. */
  values: Tile[];
  length: number;
  ends: 'win' | 'wall' | 'cut';
  states: State[];
  actions: {at: number; action: Action}[];
  moves: Move[];
  pictures: TruePicture[];
}

/** How often things go wrong with a tile that is in full view and not smeared. */
export interface Mistakes {
  /** Error of place and size, as a share of the tile. */
  place: number;
  /** Wrong name in my row, and on the table. */
  mine: number;
  table: number;
  lost: number;
  /** Things that are no tile but look like one, per picture. */
  ghosts: number;
}

export const EXPECTED: Mistakes = {place: 0.03, mine: 0.03, table: 0.08, lost: 0.07, ghosts: 0.25};
export const NONE: Mistakes = {place: 0, mine: 0, table: 0, lost: 0, ghosts: 0};

/** What each face is most often taken for. */
const ALIKE: Record<number, number[]> = {
  0: [1, 2], 1: [0, 2], 2: [1, 0], 3: [4, 8], 4: [3, 36, 5], 5: [7, 6], 6: [8, 5], 7: [5, 6], 8: [6, 3],
  9: [34, 35, 15], 10: [11, 12], 11: [10, 13], 12: [13, 14, 16], 13: [12, 37, 14], 14: [17, 12, 16], 15: [17, 14], 16: [14, 12, 17], 17: [14, 15],
  18: [34, 19], 19: [20, 21], 20: [22, 19], 21: [22, 23, 25], 22: [21, 38, 20], 23: [24, 25, 26], 24: [23, 26], 25: [26, 23], 26: [25, 23],
  27: [29, 28], 28: [29, 30, 32], 29: [27, 28], 30: [28, 5], 31: [36, 30], 32: [34, 28], 33: [39, 18], 34: [9, 32, 35], 35: [34, 9], 36: [4, 31], 37: [13], 38: [22],
};

export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const bell = (next: () => number) => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Centre, size, angle and skew of a face, the way the finder states them. */
export function shapeOf(quad: readonly (readonly [number, number])[]): Pick<Sighting, 'x' | 'y' | 'w' | 'h' | 'angle' | 'skew'> {
  const [tl, tr, br, bl] = quad as [[number, number], [number, number], [number, number], [number, number]];
  const across = [(tr[0] + br[0] - tl[0] - bl[0]) / 2, (tr[1] + br[1] - tl[1] - bl[1]) / 2] as const;
  const down = [(br[0] + bl[0] - tl[0] - tr[0]) / 2, (br[1] + bl[1] - tl[1] - tr[1]) / 2] as const;
  const turned = Math.atan2(across[1], across[0]);
  const wrap = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
  const skew = wrap(Math.atan2(down[1], down[0]) - Math.PI / 2 - turned);
  return {
    x: (tl[0] + tr[0] + br[0] + bl[0]) / 4, y: (tl[1] + tr[1] + br[1] + bl[1]) / 4,
    w: Math.hypot(...across), h: Math.hypot(...down), angle: wrap(turned + skew / 2), skew,
  };
}

const unit = (v: Float32Array) => {
  const length = Math.hypot(...v) || 1;
  return v.map(value => value / length);
};

/** The readings of every picture of a film. */
export function glancesOf(truth: Truth, mistakes: Mistakes, seed = 1): Glance[] {
  const next = random(seed * 977 + truth.film.seed);
  const words = [...truth.film.set].reduce((sum, letter) => sum * 31 + letter.charCodeAt(0), 7);
  const looks = Array.from({length: ANSWERS}, (_, answer) => {
    const own = random(words + answer * 131);
    const family = random(words + 5000 + (answer < 27 ? Math.floor(answer / 9) : 3));
    return unit(Float32Array.from({length: LOOK}, () => bell(own) + 0.6 * bell(family)));
  });
  /** How this tile in this place gets read: some are hard, and then they are hard every time. */
  const cases = new Map<string, {hard: boolean; wrong: number; tint: Float32Array}>();
  const caseOf = (tile: TrueTile) => {
    const key = `${tile.id} ${tile.where}`;
    let known = cases.get(key);
    if (!known) {
      const alike = ALIKE[tile.answer]!;
      const wrong = next() < 0.75 ? alike[Math.floor(next() * alike.length)]! : Math.floor(next() * (NOT_A_TILE + 1));
      cases.set(key, (known = {hard: next() < 0.25, wrong: wrong === tile.answer ? alike[0]! : wrong, tint: Float32Array.from({length: LOOK}, () => 0.02 * bell(next))}));
    }
    return known;
  };
  const named = (answer: number, right: number, sure: number, tint?: Float32Array): Pick<Sighting, 'odds' | 'look'> => {
    const odds = Float32Array.from({length: ANSWERS}, () => 0.002 * next());
    const rest = 1 - sure;
    odds[answer]! += sure;
    // When the first answer is wrong, the right one is usually not far behind.
    odds[answer === right ? ALIKE[right]?.[0] ?? NOT_A_TILE : right]! += rest * (0.5 + 0.4 * next());
    odds[Math.floor(next() * ANSWERS)]! += rest * 0.2;
    const total = odds.reduce((sum, value) => sum + value, 0);
    const base = answer === right ? looks[right]! : looks[right]!.map((value, i) => value * 0.75 + looks[answer]![i]! * 0.5);
    return {odds: odds.map(value => value / total), look: unit(base.map((value, i) => value + (tint?.[i] ?? 0) + 0.035 * bell(next)))};
  };
  // Two things on the table that keep being taken for a tile: a back that looks like a blank face, and a die or a cup.
  const phantoms = [
    {x: (next() - 0.5) * truth.half, y: -truth.half * 0.62, answer: 33, share: 0.5},
    {x: (next() < 0.5 ? -1 : 1) * truth.half * 0.85, y: (next() - 0.2) * truth.half, answer: NOT_A_TILE, share: 0.8},
  ];

  return truth.pictures.map(picture => {
    const smear = picture.swing;
    const sightings: Sighting[] = [];
    for (const tile of picture.tiles) {
      const shape = shapeOf(tile.quad);
      const small = Math.min(shape.w, shape.h);
      const {hard, wrong, tint} = caseOf(tile);
      const share = hard ? 2.86 : 0.38;                                       // a quarter of the tiles makes most of the mistakes
      const clear = between((tile.seen - 0.35) / 0.4, 0, 1) * (smear > 14 ? 0.12 : smear > 6 ? 0.7 : 1) * between((small - 6) / 4, 0, 1);
      if (next() > clear * (1 - mistakes.lost * share)) continue;
      const rate = (tile.standing ? mistakes.mine : mistakes.table) * share * (small < 11 ? 2 : 1)
        + (mistakes.table > 0 ? (1 - tile.seen) * 0.5 + (smear > 6 ? 0.15 : 0) : 0);
      const missed = next() < rate;
      const answer = missed ? (next() < 0.8 ? wrong : Math.floor(next() * ANSWERS)) : tile.answer;
      const sure = missed ? 0.4 + 0.45 * next() : hard || smear > 6 ? 0.6 + 0.38 * next() : 0.8 + 0.199 * next();
      const off = mistakes.place;
      sightings.push({
        x: shape.x + off * shape.w * bell(next), y: shape.y + off * shape.h * bell(next),
        w: shape.w * (1 + off * bell(next)), h: shape.h * (1 + off * bell(next)),
        angle: shape.angle + off * bell(next), skew: shape.skew + off * bell(next),
        score: between((0.7 + 0.28 * next()) * (0.5 + 0.5 * tile.seen), 0.1, 0.99),
        standing: tile.standing ? 1 - 0.12 * next() ** 2 : 0.12 * next() ** 2,
        ...named(answer, tile.answer, sure, tint),
      });
    }
    for (const phantom of phantoms) {
      if (next() > mistakes.ghosts / 2) continue;
      const at = project(truth, picture.cam, [phantom.x, phantom.y, 20]);
      if (!at || at[0] < 0 || at[0] > truth.width || at[1] < 0 || at[1] > truth.height) continue;
      const answer = next() < phantom.share ? phantom.answer : Math.floor(next() * ANSWERS);
      sightings.push({
        x: at[0] + bell(next), y: at[1] + bell(next), w: at[2] * truth.tile.width, h: at[2] * truth.tile.height * 0.7, angle: 0.1 * bell(next), skew: 0.05 * bell(next),
        score: 0.2 + 0.35 * next(), standing: 0.3 * next(), ...named(answer, answer, 0.35 + 0.4 * next()),
      });
    }
    return {at: picture.at, width: truth.width, height: truth.height, sharp: 1 / (1 + (smear / 7) ** 2), light: 0.45, sightings};
  });
}

/** A point of the table in the picture, and how many pixels a millimetre is there. */
export function project({width, height}: Pick<Truth, 'width' | 'height'>, cam: readonly number[], point: readonly [number, number, number]): [number, number, number] | null {
  const from = point.map((value, i) => value - cam[i]!);
  const along = (start: number) => from.reduce((sum, value, i) => sum + value * cam[start + i]!, 0);
  const deep = along(9);
  const focal = (695 * width) / 720;
  return deep < 60 ? null : [width / 2 + (focal * along(3)) / deep, height / 2 - (focal * along(6)) / deep, focal / deep];
}

/** Glances written to a file hold plain lists; this gives them back their arrays. */
export function readGlances<T extends Glance | null>(text: string): T[] {
  return (JSON.parse(text) as T[]).map(glance => glance && ({
    ...glance, sightings: glance.sightings.map(own => ({...own, odds: Float32Array.from(own.odds), look: Float32Array.from(own.look)})),
  }));
}

export const loadTruth = (folder: string, film: string) => JSON.parse(readFileSync(`${folder}/${film}/truth.json`, 'utf8')) as Truth;
export const filmsIn = (folder: string) => readdirSync(folder).filter(name => existsSync(`${folder}/${name}/truth.json`)).sort();

if (import.meta.main) {
  const [folder, ...only] = process.argv.slice(2);
  if (!folder) throw new Error('Say where the films are');
  for (const film of only.length > 0 ? only : filmsIn(folder)) {
    const glances = glancesOf(loadTruth(folder, film), EXPECTED);
    const short = (value: number) => Number(value.toPrecision(4));
    const text = JSON.stringify(glances, (key, value: unknown) =>
      value instanceof Float32Array ? Array.from(value, entry => Number(entry.toFixed(4))) : typeof value === 'number' && key !== 'at' ? short(value) : value);
    writeFileSync(`${folder}/glances-${film}.json`, text);
    console.log(`${film}: ${glances.length} glances, ${(glances.reduce((sum, own) => sum + own.sightings.length, 0) / glances.length).toFixed(1)} tiles each, ${(text.length / 1e6).toFixed(1)} MB`);
  }
}
