/**
 * A camera that sees a scripted hand: no picture is read. It lets the screens be tested without a real reader.
 * Used by building with TILE_COACH_STAND_IN=1; never part of the app.
 */
import {advise, adviseClaim} from '../../../src/engine/coach.ts';
import {fullSet} from '../../../src/engine/practice.ts';
import {dealSize, type Action, type TableState} from '../../../src/engine/table.ts';
import {sortTiles} from '../../../src/engine/tiles.ts';
import type {Tile} from '../../../src/engine/types.ts';
import type {Glance, Sighting} from '../../../src/camera/types.ts';

export interface CameraView {
  row: {tile: Tile | null; sure: number}[];
  ready: number;
  onTable: number;
  hint: 'look-at-hand' | 'closer' | 'hold-still' | 'light' | null;
}
export interface Watch { wall: Tile[]; hand: Tile[]; looks: number; next: number }
export type Looks = {entries: never[]};
export const emptyLooks = (): Looks => ({entries: []});

function shuffled(seed: number): Tile[] {
  let state = seed;
  const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
  const wall = fullSet({rules: 'hk', seat: 1, round: 0, minFaan: 3, redFives: true}).filter(tile => tile < 34);
  for (let i = wall.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [wall[i], wall[j]] = [wall[j]!, wall[i]!]; }
  return wall;
}

export function newWatch(_last?: readonly Tile[]): Watch {
  const wall = shuffled(Number(new URLSearchParams(typeof location === 'undefined' ? '' : location.search).get('seed') ?? 4));
  return {hand: wall.splice(0, 14), wall, looks: 0, next: 0};
}

/** One glance is half a second of play. */
export function look(watch: Watch, _glance: Glance, table: TableState, looks: Looks): {watch: Watch; actions: Action[]; view: CameraView; looks: Looks} {
  const seen = watch.looks + 1;
  const size = dealSize(table.house);
  const own = sortTiles(watch.hand.slice(0, size));
  const onTable = table.discards.length;
  if (table.phase === 'deal') {
    const clear = Math.min(size, seen * 2);
    const row = own.map((tile, index) => ({tile: index < clear ? tile : null, sure: index < clear ? 0.97 : 0.4}));
    const done = clear === size && seen * 2 > size + 2;
    return {
      watch: {...watch, looks: seen, next: seen + 4}, looks, actions: done ? own.map(tile => ({do: 'add' as const, tile})) : [],
      view: {row, ready: clear, onTable: 0, hint: clear < 6 ? 'closer' : null},
    };
  }
  const view: CameraView = {row: [], ready: table.hand.concealed.length, onTable, hint: null};
  const actions: Action[] = [];
  let wall = watch.wall;
  if (seen >= watch.next) {
    if (table.phase === 'wait') {
      const [tile, ...rest] = wall;
      if (tile !== undefined) { actions.push(table.who === 0 ? {do: 'draw', tile} : {do: 'seen', seat: table.who, tile}); wall = rest; }
    } else if (table.phase === 'claim') {
      const advice = adviseClaim(table);
      actions.push(advice.verdict === 'take' && advice.best && advice.best.type !== 'win' ? {do: 'claim', claim: advice.best} : {do: 'pass'});
    } else if (table.phase === 'turn') {
      const advice = advise(table);
      if (!advice.win?.score.ok && advice.best) actions.push({do: 'discard', tile: advice.best.tile});
    }
  }
  return {watch: {...watch, wall, looks: seen, next: actions.length > 0 ? seen + 3 : watch.next}, looks, actions, view};
}

export interface Eye { see: (video: HTMLVideoElement) => void; close: () => void }
export type EyeEnd = 'unable' | 'crashed';

export function openEye({onGlance}: {base: string; onGlance: (glance: Glance) => void; onProblem: (problem: 'loading' | EyeEnd) => void}): Eye {
  const sighting = (x: number, y: number, standing: number): Sighting => ({
    x, y, w: 40, h: standing ? 44 : 38, angle: standing ? 0 : x / 200, skew: 0, score: 0.9, standing, odds: new Float32Array(40), look: new Float32Array(48),
  });
  const clock = window.setInterval(() => {
    const sightings = [
      ...Array.from({length: 13}, (_, index) => sighting(80 + index * 43, 1080, 1)),
      ...Array.from({length: 9}, (_, index) => sighting(220 + (index % 3) * 110, 420 + Math.floor(index / 3) * 80, 0)),
    ];
    onGlance({at: performance.now(), width: 720, height: 1280, sharp: 1, light: 0.5, sightings});
  }, 500);
  return {see: () => undefined, close: () => window.clearInterval(clock)};
}
