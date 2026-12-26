import {dealSize, onTable, type Action, type TableState} from '../engine/table.ts';
import {FLOWER, JOKER, kindOf, RED_FIVE} from '../engine/tiles.ts';
import type {HouseRules, Tile} from '../engine/types.ts';
import {recall, remember, type Looks} from './looks.ts';
import {sortSightings} from './rows.ts';
import {isSure, isThere, newMap, placeGlance, worthOf} from './tableMap.ts';
import {ANSWERS, NOT_A_TILE, type Glance, type Sighting} from './types.ts';
import {digestOf, flowersOfMine, freeFlower, Game, isNew, newsOf, oddsOf, type Watch} from './watchGame.ts';
import {answerOf, asLook, BLANK, fitOf, isCovered, less, orderOf, readRow, rowLookOf, showsMine, topOf, type ReadTile} from './watchHand.ts';
import {placesOf} from './watchPlaces.ts';
import {follow} from './watchPlay.ts';

export type {Watch} from './watchGame.ts';

/**
 * Turns readings of single pictures into moves of the game. Two things are followed over time: the tiles in my row and
 * the tiles on the table. What the engine is told always follows from both, and the engine's answer is the truth.
 */

/** What the wearer sees of all this. */
export interface CameraView {
  /** My row as read now, left to right; tile is null while unsure. */
  row: {tile: Tile | null; sure: number}[];
  /** How many of the tiles needed now are read, for the progress line. */
  ready: number;
  /** Face-up tiles on the table that are placed and named. */
  onTable: number;
  /** One thing the wearer can do to help, or null. */
  hint: 'look-at-hand' | 'closer' | 'hold-still' | 'light' | null;
}

export interface Looked {
  watch: Watch;
  actions: Action[];
  view: CameraView;
  /** The corrections known now; the same object when nothing was learned. */
  looks: Looks;
}

/** `last` is my hand of the round before: its tiles may still stand in my rack, and are not the new hand. */
export function newWatch(last: readonly Tile[] = []): Watch {
  return {
    old: [...last], map: newMap(), places: null, rows: [], order: [], draws: {seen: 0, unseen: 0}, blind: false, short: [], doubts: [], left: null, done: [], denied: [], byHand: [], awaited: [], last: null, drewAt: 0, turns: [], threwAt: -1e9, calm: [], glimpsed: [],
    owed: [], over: false, at: 0, rowAt: 0, haze: 0,
  };
}

/** Below these a picture is too smeared to trust, too dark to read, and my tiles are too small, in pixels. */
const CRISP = 0.45;
const DARK = 0.1;
const SMALL = 18;
/** Pictures of my row that are kept. */
const MEMORY = 8;
/** How long my row has to stay short before blanks are taken for overlooked. */
const PATIENCE = 6000;
/** How long an idea stays away once the wearer took it back. */
const DENIED = 30000;

/** What this set of tiles does not have is no tile, and red fives count as fives where they are not used. */
function possible(sighting: Sighting, house: HouseRules): Sighting {
  const odds = sighting.odds.slice();
  if (house.rules !== 'riichi' || !house.redFives) {
    for (let suit = 0; suit < 3; suit++) {
      odds[suit * 9 + 4]! += odds[RED_FIVE + suit]!;
      odds[RED_FIVE + suit] = 0;
    }
  }
  for (const answer of [house.rules === 'american' ? -1 : JOKER, house.rules === 'riichi' ? FLOWER : -1]) {
    if (answer < 0) continue;
    odds[NOT_A_TILE]! += odds[answer]!;
    odds[answer] = 0;
  }
  let sum = 1e-9;
  for (let i = 0; i < ANSWERS; i++) sum += odds[i]!;
  for (let i = 0; i < ANSWERS; i++) odds[i]! /= sum;
  return {...sighting, odds};
}

export function look(before: Watch, glance: Glance, table: TableState, looks: Looks): Looked {
  let watch: Watch = {...before, at: glance.at, denied: before.denied.filter(entry => entry.until > glance.at)};
  const empty = table.phase === 'deal' && table.hand.concealed.length + table.hand.bonus.length === 0;
  if (empty && watch.left && (watch.left.hand.length > 0 || watch.over)) {
    // Another hand: the table is cleared, but the camera, the tiles and my seat are the same.
    const {ratio, zoom, bend, pace} = watch.map;
    watch = {...newWatch(watch.left.hand), at: glance.at, draws: watch.draws, map: {...newMap(), ratio, zoom, bend, pace}};
  }
  const learned = notice(watch, table, looks);

  const sightings = glance.sightings.map(sighting => recall(learned, possible(sighting, table.house)));
  const sorted = sortSightings({...glance, sightings});
  const crisp = glance.sharp >= CRISP;
  watch.haze += ((crisp ? 0 : 1) - watch.haze) * 0.25;
  if (before.at > 0) watch.map = {...watch.map, pace: watch.map.pace + (Math.min(3000, glance.at - before.at) - watch.map.pace) * 0.2};
  const row = sorted.mine.length < 2 ? null : rowLookOf(sorted, glance, worthOf(glance.at - watch.rowAt), watch.blind, watch.byHand);
  const own = row !== null && showsMine(row, table.phase === 'deal' ? readRow(watch.rows).map(tile => topOf(tile.odds)) : table.hand.concealed);
  const placed = placeGlance(watch.map, glance, sorted.mine, sorted.table, own);
  watch.map = placed.map;
  if (crisp && placed.fits) watch.places = placesOf(watch.map, table.house.rules, watch.places);
  if (crisp && placed.mineFits && row) {
    if (table.phase !== 'deal') {
      watch.order = orderOf(row, table.hand.concealed) ?? watch.order;
      row.cut ||= isCovered(row, table.hand.concealed, watch.order);
    }
    watch.rows = [...watch.rows, row].slice(table.phase === 'deal' ? -MEMORY * 2 : -MEMORY);
    watch.rowAt = glance.at;
  }

  const game = new Game(watch, table, glance.at);
  if (table.phase === 'deal') begin(game);
  if (game.state.phase !== 'deal' && game.state.phase !== 'over') follow(game);
  watch.left = {
    digest: digestOf(game.state), hand: [...game.state.hand.concealed], sets: game.state.hand.melds.length, thrown: game.state.discards.length,
    table: Array.from(onTable(game.state)), claimed: game.state.discards.map(entry => entry.claimed === true),
  };
  return {watch, actions: game.actions, view: viewOf(game, glance), looks: learned};
}

/** Finds out what the wearer did by hand since the last look, and learns from it. */
function notice(watch: Watch, table: TableState, looks: Looks): Looks {
  const {left} = watch;
  const now = digestOf(table);
  if (!left || left.digest === now) return looks;
  watch.turns = [{at: watch.at, next: table.who}];
  const back = watch.done.findIndex(entry => entry.before === now);
  if (back >= 0) {
    // Undone: whatever it was, it does not come back by itself.
    const undone = watch.done.slice(back);
    const spots = new Set(undone.map(entry => entry.spot));
    watch.denied = [...watch.denied, ...undone.map(({what}) => ({what, until: watch.at + DENIED}))];
    watch.map = {...watch.map, spots: watch.map.spots.map(spot => (spots.has(spot.id) ? {...spot, as: null, denied: true} : spot))};
    watch.done = watch.done.slice(0, back);
    return looks;
  }
  watch.done = [];
  const [gone, came] = [less(left.hand, table.hand.concealed), less(table.hand.concealed, left.hand)];
  for (const entry of table.discards.slice(left.thrown)) {
    // It may be the very tile whose story was taken back a moment ago.
    const lying = watch.map.spots.filter(spot => spot.as === null && isThere(spot) && oddsOf(spot, kindOf(entry.tile)) > 0.3).sort((a, b) => b.first - a.first)[0];
    if (lying) {
      watch.map = {...watch.map, spots: watch.map.spots.map(spot => (spot === lying ? {...spot, as: entry.tile, known: true, denied: false} : spot))};
    } else watch.awaited = [...watch.awaited, {tile: entry.tile, at: watch.at - 6000, mine: entry.seat === 0}];
    watch.last = {spot: lying?.id ?? null, tile: entry.tile, seat: entry.seat};
  }
  // A tile that no longer counts was no tile, or not that one: what was taken for it is left alone.
  const counts = Array.from(onTable(table));
  counts.forEach((count, kind) => {
    const over = left.table[kind]! - count - table.discards.slice(0, left.thrown).filter((entry, i) => entry.claimed && !left.claimed[i] && kindOf(entry.tile) === kind).length;
    if (over <= 0) return;
    const out = new Set(watch.map.spots.filter(spot => spot.as !== null && kindOf(spot.as) === kind).sort((a, b) => b.first - a.first).slice(0, over));
    watch.map = {...watch.map, spots: watch.map.spots.map(spot => (out.has(spot) ? {...spot, as: null, denied: true} : spot))};
  });
  if (gone.length + came.length === 0) return looks;
  watch.byHand = [...less(watch.byHand, gone), ...came];
  watch.rows = watch.rows.slice(-3).map(row => ({...row, byHand: watch.byHand}));
  watch.drewAt = watch.at;
  if (gone.length !== 1 || came.length !== 1 || left.thrown !== table.discards.length || left.sets !== table.hand.melds.length) return looks;
  // One tile became another one: that is what a correction looks like. It was about the sighting that was taken for it.
  const last = watch.rows[watch.rows.length - 1];
  if (!last) return looks;
  const {placeOf} = fitOf(last, left.hand);
  const to = answerOf(came[0]!);
  let about = -1;
  placeOf.forEach((j, i) => {
    if (j >= 0 && left.hand[j] === gone[0] && (about < 0 || last.logs[i]![to]! > last.logs[about]![to]!)) about = i;
  });
  return about < 0 ? looks : remember(looks, to, last.looks[about]!);
}

/** The deal: my hand is read as a whole, and only told once it stays the same. */
function begin(game: Game) {
  const {watch, state} = game;
  // As East I may have thrown before my hand was read; that tile lies on the table then.
  const thrown = state.house.seat === 0
    ? newsOf(game).find(({zone, seat, spot, sure}) => zone === 'pond' && isNew(spot) && sure > 0.95 && (state.house.rules !== 'riichi' || seat === 0)) : undefined;
  const size = dealSize(state.house) - (thrown ? 1 : 0);
  const read = readRow(watch.rows).filter(tile => tile.looks >= 2);
  if (standsStill(watch, read)) return;
  // One tile too many and it is not mine to begin: the others have started, and I have drawn already.
  const ahead = state.house.seat !== 0 && read.length === size + 1;
  const blanks = ahead || read.length === size ? 0 : overlooked(watch, read, size, state.house);
  if (read.length + blanks !== size && !ahead) return;
  // A flower in my row is about to be put aside and replaced.
  if (read.some(tile => topOf(tile.odds) === FLOWER && state.house.rules === 'hk')) return;
  // The wearer may have entered some of them already; only the others are missing.
  const {placeOf} = fitOf(asLook(read), state.hand.concealed);
  const missing = read.filter((_, i) => placeOf[i]! < 0);
  if (state.hand.concealed.length > 0 && (ahead || missing.length + blanks !== size - state.hand.concealed.length)) return;
  if (!read.every(({odds, looks, views, against}) => looks >= 2 && views >= (against > 0 ? 6 : 3) && (odds[topOf(odds)]! > 0.97 || views >= 12))) return;
  const drawn = ahead ? read.find(tile => tile.apart) ?? read[read.length - 1]! : null;
  for (const _ of flowersOfMine(game)) {
    const flower = freeFlower(game.state);
    if (flower !== null) game.tell({do: 'add', tile: flower});
  }
  for (const tile of missing) if (tile !== drawn) addLikeliest(game, tile);
  if (thrown) game.tell({do: 'add', tile: thrown.tile});
  for (let i = 0; i < blanks; i++) if (!game.tell({do: 'add', tile: BLANK})) return;
  watch.blind = blanks > 0;
  watch.drewAt = game.now;
  watch.turns = [{at: 0, next: game.state.who}];
}

/** Whether the row is still that of the hand before. Once another one stands there it is forgotten. */
function standsStill(watch: Watch, read: readonly ReadTile[]): boolean {
  if (watch.old.length === 0 || read.length < 4) return watch.old.length > 0;
  const names = read.map(({odds}) => topOf(odds));
  const strange = less(names, watch.old.map(answerOf)).length;
  if (strange <= read.length * 0.4) return true;
  watch.old = [];
  watch.rows = watch.rows.slice(-1);
  return true;
}

/**
 * How many blank tiles my row must hold that are never found. Riichi white dragons have an empty face, and when the row
 * stays short by the same number for long, that is what is missing.
 */
function overlooked(watch: Watch, read: readonly ReadTile[], size: number, {rules}: HouseRules): number {
  const missing = size - read.length;
  // Now and then one of them is seen after all, so the others are counted.
  const others = read.filter(({odds}) => topOf(odds) !== BLANK).length;
  if (rules !== 'riichi' || missing < 1 || missing > 2 || size - others > 4) return 0;
  // A picture may miss a tile or show one too many now and then.
  watch.short = [...watch.short.filter(({at}) => at > watch.at - PATIENCE - 3000), {at: watch.at, count: others}];
  const share = (test: (count: number) => boolean) => watch.short.filter(({count}) => test(count)).length / watch.short.length;
  const steady = watch.short[0]!.at <= watch.at - PATIENCE && share(count => count === others) > 0.5 && share(count => count > others) < 0.2;
  return steady ? missing : 0;
}

/** The likeliest tile that the set still allows. */
function addLikeliest(game: Game, {odds}: ReadTile) {
  const refused = new Set<number>();
  for (let tries = 0; tries < 6; tries++) {
    const answer = topOf(odds, other => !refused.has(other));
    if (game.tell({do: 'add', tile: answer})) return;
    refused.add(answer);
  }
}

/** What the wearer can do to help. In play only what lasts is worth a word. */
function hintOf({watch, state}: Game, {light, width, height}: Glance): CameraView['hint'] {
  if (light < DARK) return 'light';
  if (watch.haze > 0.7) return 'hold-still';
  const unseen = watch.at - watch.rowAt;
  if (state.phase === 'deal') {
    if (unseen > 2500 || watch.rowAt === 0) return 'look-at-hand';
    return watch.map.near > 0 && watch.map.near * Math.max(width, height) < SMALL ? 'closer' : null;
  }
  return unseen > 20000 && (state.phase === 'turn' || state.who === 0) ? 'look-at-hand' : null;
}

function viewOf(game: Game, glance: Glance): CameraView {
  const {watch, state} = game;
  const last = watch.rows[watch.rows.length - 1];
  let row: CameraView['row'] = [];
  if (watch.old.length > 0) row = [];
  else if (last && state.phase === 'deal') {
    row = readRow(watch.rows).map(({odds}) => {
      const top = topOf(odds);
      return {tile: odds[top]! > 0.7 ? top : null, sure: odds[top]!};
    });
  } else if (last) {
    // Once my hand is known the names come from there, so nothing flickers.
    const hand = state.hand.concealed;
    row = Array.from(fitOf(last, hand).placeOf, (j, i) => (j < 0 ? {tile: null, sure: 0} : {tile: hand[j]!, sure: last.odds[i]![answerOf(hand[j]!)]!}));
  }
  return {
    row, ready: row.filter(entry => entry.tile !== null).length,
    onTable: watch.map.spots.filter(spot => isThere(spot) && isSure(spot) && spot.odds[topOf(spot.odds)]! > 0.8).length,
    hint: hintOf(game, glance),
  };
}
