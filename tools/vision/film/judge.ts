/**
 * Lets the finished chain follow a filmed hand and compares what it tells the engine with what really happened.
 *
 *   node tools/vision/film/judge.ts <folder of films> [options] [film ...]
 *   (nothing)        the watcher alone, on readings made from the truth with the mistakes of a good reader
 *   --pictures       the whole chain: pictures through the reader, then the watcher. While a film is still being drawn it
 *                    goes by every 2nd, 4th or 8th picture, whatever is complete
 *   --networks dir   with --pictures: takes finder.tcn and namer.tcn from there when they are there. The shipped namer has
 *                    seen every design of the photo sets (S.. and U..) in training, so what it scores on those films is not
 *                    what a stranger's tiles would get; a namer trained without the film's design family tells that
 *   --perfect        the watcher alone, on readings without a mistake
 *   --seeds n        the same hands with n different sets of mistakes
 *   --every n        only every n-th picture, as on slow glasses (2 pictures a second = 1)
 *   --dark 60-90     the camera is off between these seconds of the film
 *   --detail         also lists the first errors, with picture numbers
 *   --keep           with --pictures: saves the readings as <folder>/read-<film>.json; --kept uses them again
 *   --check          tests the judge itself with a watcher whose mistakes are known
 */
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {act, dealSize, newTable, onTable, type Action, type TableState} from '../../../src/engine/table.ts';
import {countKinds, isBonus, JOKER, kindOf, shortName, sortTiles} from '../../../src/engine/tiles.ts';
import type {Kind, Tile} from '../../../src/engine/types.ts';
import {FLOWER_SEEN, NOT_A_TILE, type Glance, type Sighting} from '../../../src/camera/types.ts';
import {CARD} from './films.ts';
import {EXPECTED, filmsIn, glancesOf, loadTruth, NONE, readGlances, shapeOf, type Truth, type TruePicture} from './glances.ts';

/** The parts of the chain, as design/camera.md describes them. They are loaded when they exist. */
interface Seen {
  watch: unknown;
  actions: Action[];
  looks?: unknown;
}
type Look = (watch: unknown, glance: Glance, table: TableState, looks: unknown) => Seen;
interface Watcher {
  start: () => unknown;
  look: Look;
  looks: () => unknown;
}
interface Reader {
  read: (rgba: Uint8ClampedArray, width: number, height: number, at: number) => Glance;
}

const SEATS = [1, 2, 3] as const;
const camera = (name: string) => new URL(`../../../src/camera/${name}.ts`, import.meta.url);
const reader = (name: string) => new URL(`../../../public/reader/${name}`, import.meta.url);

async function loadWatcher(): Promise<Watcher | null> {
  if (!existsSync(camera('watch'))) return null;
  const watch: {newWatch: () => unknown; look: Look} = await import(camera('watch').href);
  const looks: Record<string, unknown> = existsSync(camera('looks')) ? await import(camera('looks').href) : {};
  const make = ['emptyLooks', 'newLooks', 'noLooks'].map(name => looks[name]).find(entry => entry !== undefined);
  return {start: watch.newWatch, look: watch.look, looks: () => (typeof make === 'function' ? make() : make ?? [])};
}

export async function loadReader(networks: string | undefined): Promise<Reader | null> {
  if (!existsSync(camera('reader')) || !existsSync(reader('reader.wasm'))) return null;
  const {createReader}: {createReader: (files: Record<string, ArrayBuffer>) => Promise<Reader>} = await import(camera('reader').href);
  const file = (name: string) => new Uint8Array(readFileSync(networks && existsSync(`${networks}/${name}`) ? `${networks}/${name}` : reader(name))).buffer;
  return createReader({wasm: file('reader.wasm'), finder: file('finder.tcn'), namer: file('namer.tcn')});
}

/** Everything the chain told the engine, and the engine's state after every picture. */
export interface Run {
  actions: {at: number; picture: number; action: Action}[];
  refused: {at: number; picture: number; action: Action; why: string}[];
  tables: {at: number; picture: number; table: TableState}[];
}

function follow(truth: Truth, glances: readonly (Glance | null)[], every: number, watcher: Watcher): Run {
  let table = newTable(truth.house, truth.house.rules === 'american' ? CARD : []);
  let watch = watcher.start();
  let looks = watcher.looks();
  const run: Run = {actions: [], refused: [], tables: [{at: 0, picture: -1, table}]};
  for (let picture = 0; picture < glances.length; picture += every) {
    const glance = glances[picture];
    if (!glance) continue;
    const seen = watcher.look(watch, glance, table, looks);
    watch = seen.watch;
    looks = seen.looks ?? looks;
    for (const action of seen.actions) {
      const result = act(table, action);
      if (result.ok) {
        table = result.state;
        run.actions.push({at: glance.at, picture, action});
      } else run.refused.push({at: glance.at, picture, action, why: result.message});
    }
    run.tables.push({at: glance.at, picture, table});
  }
  return run;
}

/** What the engine must have been told between two states, for a run that only leaves its states behind. */
export function actionsBetween(before: TableState, after: TableState): Action[] {
  const thrown = after.discards.slice(before.discards.length).filter(entry => entry.seat !== 0);
  return [
    ...thrown.map(({seat, tile}): Action => ({do: 'seen', seat, tile})),
    ...SEATS.flatMap(seat => after.others[seat]!.melds.slice(before.others[seat]!.melds.length).map((meld): Action => (meld.type === 'ckong'
      ? {do: 'shown', seat, meld}
      : {do: 'called', seat, type: meld.type, low: Math.min(...meld.tiles.map(kindOf)), jokers: meld.tiles.filter(tile => tile === JOKER).length}))),
  ];
}

// --- comparing

export interface Score {
  film: string;
  /** Seconds from when my hand was complete until play began, and whether the hand was right then. */
  start: number | null;
  startRight: boolean;
  /** My own moves: how many there were, how many the chain followed, how late it was with each. */
  moves: number;
  followed: number;
  moveLate: number[];
  /** Share of the pictures in which the known hand was my real hand, or had been a moment before. */
  handRight: number;
  thrown: number;
  logged: number;
  whoRight: number;
  throwLate: number[];
  /** Logged throws that never happened. */
  invented: number;
  sets: number;
  setsLogged: number;
  /** At the end: tiles that lie open outside my hand, and the kinds counted too often or missed. */
  open: number;
  extra: number;
  missing: number;
  refused: number;
  errors: {picture: number; at: number; text: string}[];
}

const names = (tiles: readonly Tile[], truth: Truth) => sortTiles(tiles).map(tile => shortName(tile, truth.house.rules)).join(', ');
const handKey = (tiles: readonly Tile[]) => sortTiles(tiles).join();
/** How long the chain may take before a move counts as missed. */
const PATIENCE = 12_000;
/** The state of the table changes when a tile is let go, but it can be seen a moment earlier. */
const EARLY = 1_200;

/** What lies open outside my own tiles, by kind, as the engine counts it. */
function openTiles(truth: Truth, state: Truth['states'][number]): Uint8Array {
  const value = (tile: number) => truth.values[tile]!;
  return countKinds([
    ...state.discards.filter(entry => !entry.claimed).map(entry => value(entry.tile)),
    ...state.sets.slice(1).flat().flatMap(set => set.tiles.map(value)),
    ...state.dora.map(value),
  ]);
}

export function score(truth: Truth, run: Run): Score {
  const value = (tile: number) => truth.values[tile]!;
  const last = truth.pictures.at(-1)!;
  const errors: Score['errors'] = [];
  const pictureAt = (at: number) => { const found = truth.pictures.findIndex(picture => picture.at >= at); return found < 0 ? truth.pictures.length - 1 : found; };
  const wrong = (at: number, text: string) => { errors.push({picture: pictureAt(at), at, text}); };
  const seen = truth.states.filter(state => state.at <= last.at);

  // The start.
  const playing = seen.findIndex(state => state.phase !== 'deal' && state.phase !== 'dora');
  const dealt = seen[Math.max(0, playing)]!;
  const complete = seen.find(state => state.hand.filter(tile => !isBonus(value(tile))).length >= dealSize(truth.house)) ?? dealt;
  const began = run.tables.find(({table}) => table.phase !== 'deal' && table.phase !== 'dora');
  const flowers = (state: Truth['states'][number]) => state.flowers[0]!.length;
  let startRight = false;
  if (!began) wrong(last.at, 'play never began');
  else {
    const now = [...seen].reverse().find(state => state.at <= began.at) ?? seen[0]!;
    const mine = now.hand.map(value).filter(tile => !isBonus(tile));
    startRight = handKey(mine) === handKey(began.table.hand.concealed);
    if (!startRight) wrong(began.at, `play began with ${names(began.table.hand.concealed, truth)}; my hand was ${names(mine, truth)}`);
    else if (began.table.hand.bonus.length !== flowers(now)) wrong(began.at, `${began.table.hand.bonus.length} flowers of mine known, there were ${flowers(now)}`);
  }

  // My own moves, judged by whether the known hand became the real one.
  const steps = seen.slice(Math.max(0, playing) + 1).filter((state, index, all) => {
    const before = index === 0 ? dealt : all[index - 1]!;
    return state.hand.join() !== before.hand.join() && handKey(state.hand.map(value)) !== handKey(before.hand.map(value));
  });
  const moveLate: number[] = [];
  let from = 0;
  steps.forEach((state, index) => {
    const mine = handKey(state.hand.map(value).filter(tile => !isBonus(tile)));
    const until = Math.min(state.at + PATIENCE, (steps[index + 1]?.at ?? Infinity) + PATIENCE / 2);
    const thrown = state.discards.filter(entry => entry.seat === 0).map(entry => kindOf(value(entry.tile)));
    const newest = thrown.at(-1);
    const isThrow = state.phase !== 'turn' && newest !== undefined;
    const often = (kinds: readonly Kind[]) => kinds.filter(kind => kind === newest).length;
    const found = run.tables.findIndex(({at, table}, place) => place >= from && at >= state.at - EARLY && at <= until && handKey(table.hand.concealed) === mine
      && (!isThrow || often(table.discards.filter(entry => entry.seat === 0).map(entry => kindOf(entry.tile))) >= often(thrown)));
    if (found >= 0) {
      from = found;
      moveLate.push(Math.max(0, run.tables[found]!.at - state.at) / 1000);
    } else if (state.at < last.at - 2500) {
      const known = [...run.tables].reverse().find(({at}) => at <= until)!.table;
      wrong(state.at, `my ${isThrow ? 'throw' : 'draw'} was not followed: I hold ${names(state.hand.map(value), truth)}; known ${names(known.hand.concealed, truth)}`);
    }
  });
  const due = steps.filter((state, index) => state.at < last.at - 2500 || index < moveLate.length).length;

  let right = 0;
  let judged = 0;
  for (const {at, table} of run.tables) {
    if (!began || at < began.at) continue;
    judged++;
    const lately = seen.filter((state, index) => state.at <= at + EARLY && (seen[index + 1]?.at ?? Infinity) >= at - 2500);
    if (lately.some(state => handKey(state.hand.map(value).filter(tile => !isBonus(tile))) === handKey(table.hand.concealed))) right++;
  }

  // Tiles the others threw.
  const others = truth.moves.flatMap(move => (move.do === 'throw' && move.seat !== 0 && move.at <= last.at ? [move] : []));
  const log = run.actions.flatMap(({at, action}) => (action.do === 'seen' ? [{at, seat: action.seat, kind: kindOf(action.tile), used: false}] : []));
  const throwLate: number[] = [];
  let whoRight = 0;
  let thrown = 0;
  for (const move of others) {
    const inTime = move.at <= last.at - 1500;
    const kind = kindOf(value(move.tile));
    const fits = log.filter(entry => !entry.used && entry.kind === kind && entry.at >= move.at - EARLY && entry.at <= move.at + 2 * PATIENCE);
    const best = fits.find(entry => entry.seat === move.seat) ?? fits[0];
    if (inTime) thrown++;
    if (!inTime) { if (best) best.used = true; continue; }
    if (!best) { wrong(move.at, `not logged: ${shortName(value(move.tile), truth.house.rules)} thrown by ${move.seat}`); continue; }
    best.used = true;
    throwLate.push(Math.max(0, best.at - move.at) / 1000);
    if (best.seat === move.seat) whoRight++;
    else wrong(best.at, `${shortName(kind, truth.house.rules)} logged for ${best.seat}, ${move.seat} threw it`);
  }
  for (const entry of log) if (!entry.used) wrong(entry.at, `logged but never thrown then: ${shortName(entry.kind, truth.house.rules)} by ${entry.seat}`);

  // Sets the others made.
  const taken = truth.actions.filter(({at, action}) => at <= last.at - 2500 && (action.do === 'called' || action.do === 'shown'));
  const claims = run.actions.filter(({action}) => action.do === 'called' || action.do === 'shown').map(entry => ({...entry, used: false}));
  let setsLogged = 0;
  for (const {at, action} of taken) {
    const same = claims.find(entry => !entry.used && entry.at >= at - 2 * EARLY && entry.at <= at + 2 * PATIENCE && entry.action.do === action.do
      && 'seat' in entry.action && 'seat' in action && entry.action.seat === action.seat
      && (entry.action.do !== 'called' || action.do !== 'called' || (entry.action.type === action.type && (action.type !== 'chow' || entry.action.low === action.low))));
    if (same) { same.used = true; setsLogged++; } else wrong(at, `not logged: ${JSON.stringify(action)}`);
  }
  for (const entry of claims) if (!entry.used) wrong(entry.at, `a set that was not made: ${JSON.stringify(entry.action)}`);

  // What counts as seen when the film ends. A tile that came down in the last moments may be missing.
  const ending = run.tables.at(-1)!.table;
  const settled = [...seen].reverse().find(state => state.at <= last.at - 2500) ?? seen[0]!;
  const [must, may, have] = [openTiles(truth, settled), openTiles(truth, seen.at(-1)!), onTable(ending)];
  let [open, extra, missing] = [0, 0, 0];
  for (let kind = 0; kind < have.length; kind++) {
    if (kind === FLOWER_SEEN && truth.house.rules !== 'american') continue;
    open += must[kind]!;
    const [low, high] = [Math.min(must[kind]!, may[kind]!), Math.max(must[kind]!, may[kind]!)];
    const over = Math.max(0, have[kind]! - high);
    const under = Math.max(0, low - have[kind]!);
    if (over) wrong(last.at, `counted ${over} too many: ${shortName(kind, truth.house.rules)}`);
    if (under) wrong(last.at, `${under} missing from the count: ${shortName(kind, truth.house.rules)}`);
    extra += over;
    missing += under;
  }
  for (const {at, action, why} of run.refused) wrong(at, `refused (${why}): ${JSON.stringify(action)}`);
  errors.sort((a, b) => a.at - b.at);
  return {
    film: truth.film.name, start: began ? (began.at - complete.at) / 1000 : null, startRight, moves: due, followed: moveLate.length, moveLate,
    handRight: judged ? right / judged : 0, thrown, logged: throwLate.length, whoRight, throwLate, invented: log.filter(entry => !entry.used).length,
    sets: taken.length, setsLogged, open, extra, missing, refused: run.refused.length, errors,
  };
}

// --- what the reader finds and names

/** Counts by face width: tiles in full view, found, named right. */
interface Reading {
  mine: Map<number, [number, number, number]>;
  table: Map<number, [number, number, number]>;
  pictures: number;
  /** Tiles reported where there is none. */
  ghosts: number;
  /** For found tiles on the table: how far off the centre is as a share of the tile, the size as a factor, the turn in degrees. */
  off: [number, number, number][];
  /** Mistaken names, most frequent first. */
  mixed: Map<string, number>;
  standing: [number, number];
}

const EDGES = [0, 12, 15, 18, 22, 26, 30, 35, 40, 50];
const best = (sighting: Sighting) => sighting.odds.reduce((top, value, answer) => (value > sighting.odds[top]! ? answer : top), 0);
export const newReading = (): Reading => ({mine: new Map(), table: new Map(), pictures: 0, ghosts: 0, off: [], mixed: new Map(), standing: [0, 0]});

export function compare(reading: Reading, picture: TruePicture, glance: Glance, notes?: string[]): void {
  // Nobody can read a smeared picture, and the watcher leaves it out.
  if (picture.swing > 8) return;
  reading.pictures++;
  const truths = picture.tiles.map(tile => ({tile, shape: shapeOf(tile.quad), used: false}));
  for (const sighting of [...glance.sightings].sort((a, b) => b.score - a.score)) {
    const answer = best(sighting);
    let near: (typeof truths)[number] | null = null;
    // The same rule as in the finder's own tests (decode.py).
    let least = 0.35;
    for (const entry of truths) {
      const {x, y, w, h, angle} = entry.shape;
      const [dx, dy, c, s] = [sighting.x - x, sighting.y - y, Math.cos(angle), Math.sin(angle)];
      const off = Math.max(Math.abs(dx * c + dy * s) / w, Math.abs(dy * c - dx * s) / h);
      const size = (sighting.w * sighting.h) / (w * h);
      if (off < least && size > 0.5 && size < 2 && !entry.used) { least = off; near = entry; }
    }
    if (!near) { if (answer !== NOT_A_TILE) reading.ghosts++; continue; }
    near.used = true;
    const {tile, shape} = near;
    if (tile.seen < 0.8 || tile.where === 'carried') continue;
    const row = tally(tile.standing ? reading.mine : reading.table, shape.w);
    row[0]++; row[1]++;
    if (!tile.standing) {
      const turn = Math.abs(sighting.angle - shape.angle) % Math.PI;
      reading.off.push([least, Math.exp(Math.abs(Math.log((sighting.w * sighting.h) / (shape.w * shape.h)))), (Math.min(turn, Math.PI - turn) * 180) / Math.PI]);
    }
    if (answer === tile.answer) row[2]++;
    else {
      const key = `${tile.answer} read as ${answer}`;
      reading.mixed.set(key, (reading.mixed.get(key) ?? 0) + 1);
      notes?.push(`${picture.file}: ${key} at ${Math.round(shape.x)},${Math.round(shape.y)}, ${shape.w.toFixed(0)} px wide`);
    }
    reading.standing[0]++;
    if ((sighting.standing > 0.5) === (tile.standing === 1)) reading.standing[1]++;
  }
  for (const {tile, shape, used} of truths) {
    if (used || tile.seen < 0.8 || tile.where === 'carried') continue;
    tally(tile.standing ? reading.mine : reading.table, shape.w)[0]++;
    notes?.push(`${picture.file}: ${tile.answer} not found at ${Math.round(shape.x)},${Math.round(shape.y)}, ${shape.w.toFixed(0)} px wide`);
  }
}

function tally(rows: Map<number, [number, number, number]>, width: number): [number, number, number] {
  const edge = [...EDGES].reverse().find(low => width >= low)!;
  let row = rows.get(edge);
  if (!row) rows.set(edge, (row = [0, 0, 0]));
  return row;
}

const share = (part: number, whole: number) => (whole === 0 ? '-' : `${((100 * part) / whole).toFixed(1)} %`);

export function printReading(reading: Reading): void {
  for (const [title, rows] of [['my row', reading.mine], ['table', reading.table]] as const) {
    console.log(`  ${title}: face width, tiles, found, named right of those found`);
    for (const edge of EDGES) {
      const row = rows.get(edge);
      if (row) console.log(`    ${String(edge).padStart(3)}-${String(EDGES[EDGES.indexOf(edge) + 1] ?? '').padEnd(3)} ${String(row[0]).padStart(6)} ${share(row[1], row[0]).padStart(8)} ${share(row[2], row[1]).padStart(8)}`);
    }
    const all = [...rows.values()].reduce((sum, row) => [sum[0] + row[0], sum[1] + row[1], sum[2] + row[2]] as [number, number, number], [0, 0, 0] as [number, number, number]);
    console.log(`    all     ${String(all[0]).padStart(6)} ${share(all[1], all[0]).padStart(8)} ${share(all[2], all[1]).padStart(8)}`);
  }
  console.log(`  standing or lying told right ${share(reading.standing[1], reading.standing[0])}; named where there is no tile: ${(reading.ghosts / Math.max(1, reading.pictures)).toFixed(2)} per picture; ${reading.pictures} pictures`);
  const middle = (pick: 0 | 1 | 2, share: number) => [...reading.off.map(entry => entry[pick])].sort((a, b) => a - b)[Math.floor(reading.off.length * share)] ?? 0;
  if (reading.off.length > 0) {
    console.log(`  boxes on the table, half of them within (9 of 10 within): place ${(100 * middle(0, 0.5)).toFixed(0)} % (${(100 * middle(0, 0.9)).toFixed(0)} %) of the tile, area by a factor ${middle(1, 0.5).toFixed(2)} (${middle(1, 0.9).toFixed(2)}), turn ${middle(2, 0.5).toFixed(0)} (${middle(2, 0.9).toFixed(0)}) degrees`);
  }
  const mixed = [...reading.mixed].sort((a, b) => b[1] - a[1]).slice(0, 12);
  if (mixed.length > 0) console.log(`  most often: ${mixed.map(([key, count]) => `${key} (${count})`).join(', ')}`);
}

/** Every how many pictures a film is drawn so far, or null when it has hardly begun. */
function drawnEvery(folder: string, truth: Truth): number | null {
  const there = truth.pictures.map(picture => existsSync(`${folder}/${truth.film.name}/${picture.file}`));
  return [1, 2, 4, 8].find(step => there.every((drawn, index) => drawn || index % step !== 0)) ?? null;
}

/** Readings of every n-th picture; the others, and those not drawn yet, stay empty. */
export async function readPictures(folder: string, truth: Truth, eyes: Reader, every: number): Promise<(Glance | null)[]> {
  const sharp = createRequire(import.meta.url)('sharp');
  const glances: (Glance | null)[] = truth.pictures.map(() => null);
  for (let index = 0; index < truth.pictures.length; index += every) {
    const picture = truth.pictures[index]!;
    const file = `${folder}/${truth.film.name}/${picture.file}`;
    if (!existsSync(file)) continue;
    const {data, info} = await sharp(file).ensureAlpha().raw().toBuffer({resolveWithObject: true});
    glances[index] = eyes.read(new Uint8ClampedArray(data), info.width, info.height, picture.at);
  }
  return glances;
}

// --- printing

const mean = (values: number[]) => (values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length);
const worst = (values: number[]) => values.reduce((most, value) => Math.max(most, value), 0);

export function line(result: Score): string {
  return [
    result.film.padEnd(17),
    `start ${result.start === null ? 'never' : `${result.start.toFixed(1)} s`.padStart(6)} ${result.startRight ? 'right' : 'WRONG'}`,
    `mine ${`${result.followed}/${result.moves}`.padStart(6)} late ${mean(result.moveLate).toFixed(1)} (${worst(result.moveLate).toFixed(1)}) s, hand right ${share(result.handRight, 1)}`,
    `thrown ${`${result.logged}/${result.thrown}`.padStart(6)} by whom ${result.whoRight}, late ${mean(result.throwLate).toFixed(1)} (${worst(result.throwLate).toFixed(1)}) s, invented ${result.invented}`,
    `sets ${result.setsLogged}/${result.sets}`,
    `at the end ${result.open} open: ${result.extra} too many, ${result.missing} missing`,
    `refused ${result.refused}`,
  ].join(' | ');
}

export function total(results: Score[]): string {
  const sum = (pick: (result: Score) => number) => results.reduce((all, result) => all + pick(result), 0);
  const [moves, thrown, open] = [sum(r => r.moves), sum(r => r.thrown), sum(r => r.open)];
  return [
    `TOTAL ${results.length} hands`,
    `started right ${results.filter(result => result.startRight).length}`,
    `my moves followed ${sum(r => r.followed)}/${moves} (${share(sum(r => r.followed), moves)}), late ${mean(results.flatMap(r => r.moveLate)).toFixed(1)} s`,
    `whole hands followed ${results.filter(r => r.startRight && r.followed === r.moves).length}/${results.length}`,
    `hand right ${share(mean(results.map(r => r.handRight)), 1)}`,
    `thrown logged ${sum(r => r.logged)}/${thrown} (${share(sum(r => r.logged), thrown)}), by whom ${share(sum(r => r.whoRight), sum(r => r.logged))}, late ${mean(results.flatMap(r => r.throwLate)).toFixed(1)} s, invented ${sum(r => r.invented)}`,
    `sets ${sum(r => r.setsLogged)}/${sum(r => r.sets)}`,
    `open at the end ${open}: too many ${sum(r => r.extra)} (${share(sum(r => r.extra), open)}), missing ${sum(r => r.missing)} (${share(sum(r => r.missing), open)})`,
    `refused ${sum(r => r.refused)}`,
  ].join(' | ');
}

// --- a watcher that knows the truth, for testing the judge

type Slip = 'none' | 'lost throw' | 'wrong seat' | 'invented' | 'lost draw' | 'wrong start' | 'fixed late';

/** Repeats the script's actions half a second late, with one known mistake. */
function parrot(truth: Truth, slip: Slip): Watcher {
  const list = truth.actions.map(({at, action}) => ({at: at + 500, action}));
  const find = (what: Action['do'], nth: number) => list.flatMap(({action}, index) => (action.do === what ? [index] : []))[nth]!;
  if (slip === 'lost throw') list.splice(find('seen', 2), 1);
  if (slip === 'wrong seat') { const entry = list[find('seen', 2)]!; if (entry.action.do === 'seen') entry.action = {...entry.action, seat: entry.action.seat === 1 ? 2 : 1}; }
  if (slip === 'invented') { const place = find('seen', 2); list.splice(place, 0, {...list[place]!}); }
  if (slip === 'lost draw') list.splice(find('draw', 1), 2);
  if (slip === 'wrong start' || slip === 'fixed late') {
    const first = list[0]!;
    if (first.action.do === 'add') {
      const {tile} = first.action;
      const other = [0, 8, 9, 17, 18].find(kind => list.filter(({action}) => action.do === 'add' && action.tile === kind).length === 0 && kind !== tile)!;
      first.action = {do: 'add', tile: other};
      if (slip === 'fixed late') list.splice(find('seen', 1), 0, {at: list[find('seen', 1)]!.at, action: {do: 'fix', from: other, to: tile}});
    }
  }
  let next = 0;
  return {
    start: () => null, looks: () => null,
    look: (_, glance) => {
      const actions: Action[] = [];
      while (next < list.length && list[next]!.at <= glance.at) actions.push(list[next++]!.action);
      return {watch: null, actions};
    },
  };
}

function checkJudge(folder: string, films: string[]): boolean {
  const expected: Record<Slip, (result: Score) => boolean> = {
    none: r => r.startRight && r.followed === r.moves && r.logged === r.thrown && r.whoRight === r.thrown && r.extra + r.missing + r.invented + r.refused === 0 && r.setsLogged === r.sets && r.handRight > 0.999,
    'lost throw': r => r.logged === r.thrown - 1 && r.missing === 1 && r.extra === 0,
    'wrong seat': r => r.logged === r.thrown && r.whoRight === r.thrown - 1,
    invented: r => r.invented === 1 && r.extra === 1 || r.refused > 0,
    'lost draw': r => r.followed < r.moves,
    'wrong start': r => !r.startRight && r.handRight < 0.6,
    'fixed late': r => !r.startRight && r.followed >= r.moves - 2,
  };
  let good = true;
  for (const film of films) {
    const truth = loadTruth(folder, film);
    const glances = glancesOf(truth, NONE);
    for (const slip of Object.keys(expected) as Slip[]) {
      const result = score(truth, follow(truth, glances, 1, parrot(truth, slip)));
      const fine = expected[slip](result);
      good &&= fine;
      console.log(`${fine ? 'ok  ' : 'FAIL'} ${slip.padEnd(12)} ${line(result)}`);
      if (!fine) result.errors.slice(0, 5).forEach(({picture, text}) => console.log(`       picture ${picture}: ${text}`));
    }
  }
  return good;
}

if (import.meta.main) {
  const words = process.argv.slice(2);
  const flag = (name: string) => words.includes(`--${name}`);
  const option = (name: string) => { const at = words.indexOf(`--${name}`); return at < 0 ? undefined : words.splice(at, 2)[1]; };
  const [every, seeds, networks] = [Number(option('every') ?? 1), Number(option('seeds') ?? 1), option('networks')];
  const [darkFrom, darkTo] = (option('dark') ?? '0-0').split('-').map(second => Number(second) * 1000) as [number, number];
  const [folder, ...only] = words.filter(word => !word.startsWith('--'));
  if (!folder) throw new Error('Say where the films are');
  const films = only.length > 0 ? only : filmsIn(folder);
  if (flag('check')) {
    process.exitCode = checkJudge(folder, films) ? 0 : 1;
  } else {
    const watcher = await loadWatcher();
    const eyes = flag('pictures') && !flag('kept') ? await loadReader(networks) : null;
    if (!watcher) console.log('There is no watcher yet (src/camera/watch.ts), so nothing follows the game.');
    if (flag('pictures') && !flag('kept') && !eyes) throw new Error('There is no reader yet: src/camera/reader.ts and public/reader');
    const results: Score[] = [];
    const reading = newReading();
    const notes: string[] = [];
    for (const film of films) {
      const truth = loadTruth(folder, film);
      const drawn = flag('pictures') ? drawnEvery(folder, truth) : 1;
      if (drawn === null) { console.log(`${film.padEnd(17)} | not drawn yet`); continue; }
      const step = Math.max(every, drawn);
      for (let seed = 1; seed <= (flag('pictures') || flag('perfect') ? 1 : seeds); seed++) {
        let glances: (Glance | null)[];
        if (flag('pictures')) {
          glances = eyes ? await readPictures(folder, truth, eyes, step) : readGlances(readFileSync(`${folder}/read-${film}.json`, 'utf8'));
          if (flag('keep')) writeFileSync(`${folder}/read-${film}.json`, JSON.stringify(glances, (_, value: unknown) => (value instanceof Float32Array ? Array.from(value, entry => Number(entry.toFixed(4))) : value)));
          glances.forEach((glance, index) => { if (glance) compare(reading, truth.pictures[index]!, glance, notes); });
        } else glances = glancesOf(truth, flag('perfect') ? NONE : EXPECTED, seed);
        if (!watcher) continue;
        const lit = glances.map(glance => (glance && glance.at >= darkFrom && glance.at < darkTo ? null : glance));
        const result = score(truth, follow(truth, lit, step, watcher));
        results.push(result);
        console.log(`${line(result)}${step > 1 ? ` | every ${step}. picture` : ''}`);
        if (flag('detail')) result.errors.slice(0, 12).forEach(({picture, at, text}) => console.log(`    picture ${picture} (${(at / 1000).toFixed(1)} s): ${text}`));
      }
    }
    if (results.length > 1) console.log(total(results));
    if (reading.pictures > 0) {
      printReading(reading);
      if (flag('detail')) notes.slice(0, 40).forEach(note => console.log(`    ${note}`));
    }
  }
}
