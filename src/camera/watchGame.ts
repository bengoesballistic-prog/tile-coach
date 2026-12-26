import {act, onTable, unseen, type Action, type TableState} from '../engine/table.ts';
import {BONUS, FLOWER, isRedFive, kindOf, RED_FIVE} from '../engine/tiles.ts';
import type {Kind, Rel, Tile} from '../engine/types.ts';
import {isSolid, isSure, isThere, type Spot, type TableMap} from './tableMap.ts';
import {NOT_A_TILE} from './types.ts';
import {type RowLook, type Verdict} from './watchHand.ts';
import {placesOf, zoneOf, type Places, type Zone} from './watchPlaces.ts';

/** What the watch remembers between two pictures. Plain data, safe to copy between threads. */
export interface Watch {
  /** My hand of the round before, until another row stands in my rack. */
  old: Tile[];
  map: TableMap;
  places: Places | null;
  /** The last pictures of my row, oldest first, all of them since my hand last changed. */
  rows: RowLook[];
  /** My tiles in the order they stood in when all of them were seen last. */
  order: Tile[];
  /** The engine as the last look left it, to notice what the wearer does by hand. */
  left: Left | null;
  /** What the last looks did, newest last, so that an undo by the wearer is understood. */
  done: {before: string; what: string; spot: number | null}[];
  /** Ideas the wearer took back, not to be had again before the given time. */
  denied: {what: string; until: number}[];
  /** How often a tile I drew was seen beside my row, and how often it only came to light when it was thrown. */
  draws: {seen: number; unseen: number};
  /** Whether the reader overlooks the blank white dragons in my row, and how many tiles were read lately while the row was short. */
  blind: boolean;
  short: {at: number; count: number}[];
  /** Tiles of my hand that keep reading as something else: how much speaks for the other name, over all pictures so far. */
  doubts: {from: Tile; to: number; sum: number; looks: number}[];
  /** Tiles in my hand that the wearer put right. */
  byHand: Tile[];
  /** Tiles the engine counts as thrown that were not seen on the table yet. */
  awaited: {tile: Tile; at: number; mine: boolean}[];
  /** The spot of the last throw, and whose it was. */
  last: {spot: number | null; tile: Tile; seat: Rel} | null;
  /** When my turn began. */
  drewAt: number;
  /** Whose throw was due from when on, oldest first: a tile noticed late still finds its owner. */
  turns: {at: number; next: Rel}[];
  threwAt: number;
  /** When my row was read and showed just the hand that is known, since it last changed. */
  calm: number[];
  /** Names seen in my row since then that are not in that hand. */
  glimpsed: number[];
  /** Tiles counted during my turn whose throw is told as soon as it is over. */
  owed: {spot: number; seat: Rel}[];
  /** Somebody turned a hand over: what comes now is not play. */
  over: boolean;
  at: number;
  /** For the hints: when my row was last read, and how many of the last pictures were smeared, as a share. */
  rowAt: number;
  haze: number;
}

export interface Left {
  digest: string;
  hand: Tile[];
  sets: number;
  thrown: number;
  /** What counted as lying open, by kind, and which discards had been taken. */
  table: number[];
  claimed: boolean[];
}

export function digestOf({hand, discards, phase, extra, who}: TableState): string {
  return [[...hand.concealed].sort((a, b) => a - b).join(), hand.melds.length, hand.bonus.length, discards.length, phase, who, extra.join('')].join('|');
}

/** A spot that the engine knows nothing about yet. */
export interface Fresh {
  spot: Spot;
  tile: Tile;
  sure: number;
  zone: Zone;
  seat: Rel;
}

/** The engine as it will be once the actions so far are done. */
export class Game {
  readonly watch: Watch;
  readonly now: number;
  state: TableState;
  actions: Action[] = [];
  places: Places;

  constructor(watch: Watch, state: TableState, now: number) {
    this.watch = watch;
    this.state = state;
    this.now = now;
    this.places = watch.places ?? placesOf(watch.map, state.house.rules, null);
  }

  tell(action: Action, spot: number | null = null): boolean {
    const result = act(this.state, action);
    if (!result.ok) return false;
    const before = digestOf(this.state);
    this.state = result.state;
    this.actions.push(action);
    this.watch.done = [...this.watch.done, {before, what: whatOf(action), spot}].slice(-8);
    return true;
  }

  isDenied(action: Action): boolean {
    const what = whatOf(action);
    return this.watch.denied.some(entry => entry.what === what);
  }

  spot(id: number | null): Spot | null {
    return id === null ? null : this.watch.map.spots.find(spot => spot.id === id) ?? null;
  }

  change(id: number, change: Partial<Spot>) {
    const {map} = this.watch;
    this.watch.map = {...map, spots: map.spots.map(spot => (spot.id === id ? {...spot, ...change} : spot))};
  }

  remove(ids: readonly number[]) {
    const {map} = this.watch;
    this.watch.map = {...map, spots: map.spots.filter(spot => !ids.includes(spot.id))};
  }
}

export const whatOf = (action: Action): string => {
  switch (action.do) {
    case 'draw': case 'discard': return `${action.do} ${action.tile}`;
    case 'fix': return `fix ${action.from} ${action.to}`;
    case 'claim': return `claim ${action.claim.type} ${action.claim.tile}`;
    case 'kong': return `kong ${action.kind}`;
    default: return action.do;
  }
};

/** A move that may have happened, and what speaks for it. */
export interface Option extends Verdict {
  total: number;
  /** The likeliest so far, but nothing to act on before my row is seen again. */
  early?: boolean;
  /** What it is called when the wearer takes it back. */
  what: string;
  run: () => boolean;
}

/** From this moment on it was the turn of `next`. */
export function noteTurn(watch: Watch, at: number, next: Rel) {
  watch.turns = [...watch.turns, {at, next}].sort((a, b) => a.at - b.at).slice(-16);
}

/** Who was to throw at a moment, and whether anything is known that came after it. */
export function turnAt({turns}: Watch, at: number): {next: Rel; later: boolean} {
  let next: Rel = turns[0]?.next ?? 0;
  for (const turn of turns) if (turn.at <= at) next = turn.next;
  return {next, later: turns.some(turn => turn.at > at + 100)};
}

/** How likely it is that a tile I draw stays unseen, in logs. */
export const unseenDraw = ({draws: {seen, unseen}}: Watch): number => Math.log((unseen + 0.5) / (seen + unseen + 1.5));

/** What stands in my rack is certain. If every copy of it was seen elsewhere, one of those was logged by mistake or twice. */
function forget(game: Game, action: Action): boolean {
  const tile = action.do === 'draw' ? action.tile : action.do === 'claim' ? action.claim.tile : null;
  if (tile === null || unseen(game.state)[kindOf(tile)]! > 0) return false;
  const at = game.state.discards.map(entry => entry.seat !== 0 && !entry.claimed && kindOf(entry.tile) === kindOf(tile)).lastIndexOf(true);
  return at >= 0 && game.tell({do: 'mend', at, tile: null});
}

/** Tells one of my own moves and keeps in mind when it was. */
export function tellMine(game: Game, action: Action, since: number): boolean {
  const {watch} = game;
  if (!game.tell(action) && !(forget(game, action) && game.tell(action))) return false;
  watch.calm = [];
  watch.glimpsed = [];
  if (action.do === 'draw') {
    watch.drewAt = since || game.now;
    noteTurn(watch, watch.drewAt, 0);
  } else if (action.do === 'discard') {
    watch.threwAt = since || game.now;
    noteTurn(watch, watch.threwAt, 1);
    watch.awaited = [...watch.awaited, {tile: action.tile, at: watch.threwAt - 2500, mine: true}];
    watch.last = {spot: null, tile: action.tile, seat: 0};
  } else if (action.do === 'claim' || action.do === 'kong') {
    watch.drewAt = since || game.now;
    noteTurn(watch, watch.drewAt, 0);
  }
  return true;
}

export const nextSeat = (seat: Rel) => ((seat + 1) % 4) as Rel;

/** The flower number to use when all the camera can tell is that it is one: the lowest that is not my own. */
export function freeFlower({hand, house}: TableState): Tile | null {
  const free = [0, 1, 2, 3, 4, 5, 6, 7].map(n => BONUS + n).filter(tile => !hand.bonus.includes(tile));
  return free.find(tile => (tile - BONUS) % 4 !== house.seat) ?? free[0] ?? null;
}

/** Counts per kind of what the engine believes lies face up, my own sets included. */
function expected(state: TableState): number[] {
  const counts = Array.from(onTable(state));
  for (const meld of state.hand.melds) for (const tile of meld.tiles) counts[kindOf(tile)]! += 1;
  return counts;
}

/** How likely a spot is a tile of this kind, the red five included. */
export const oddsOf = (spot: Spot, kind: Kind): number =>
  spot.odds[kind]! + (kind < 27 && kind % 9 === 4 ? spot.odds[RED_FIVE + Math.floor(kind / 9)]! : 0);

/** Came to a place that had been seen empty. */
export const isNew = (spot: Spot): boolean => spot.empty >= 2;

/** How long a tile that is pushed along can be out of sight, in milliseconds. */
const PUSHED = 20000;

/**
 * Finds out which spots stand for tiles the engine already knows. A tile that moved takes its story along: its old
 * place is empty and the same tile lies somewhere else.
 */
export function account(game: Game): void {
  const {watch, state} = game;
  const left = expected(state);
  const spots = watch.map.spots.map(spot => ({...spot}));
  for (const spot of spots) if (spot.as !== null) left[kindOf(spot.as)]! -= 1;
  // More spots than tiles: the engine forgot one, so the spot that has gone, or else the latest, loses its name.
  const loose = [...spots].filter(spot => spot.as !== null).sort((a, b) => Number(isThere(a)) - Number(isThere(b)) || b.first - a.first);
  for (const spot of loose) {
    const kind = kindOf(spot.as!);
    if (left[kind]! >= 0) continue;
    left[kind]! += 1;
    spot.as = null;
  }
  const open = spots.filter(spot => spot.as === null && isThere(spot) && isSure(spot) && isSolid(watch.map, spot) && !spot.denied).sort((a, b) => a.first - b.first);
  const riichi = state.house.rules === 'riichi';
  for (const spot of open) {
    const {zone, seat} = zoneOf(game.places, watch.map, spot);
    let best: {worth: number; run: () => void} = {worth: 0.2, run: () => {}};
    const offer = (worth: number, run: () => void) => { if (worth > best.worth) best = {worth, run}; };
    for (const wait of watch.awaited) {
      const kind = kindOf(wait.tile);
      if (left[kind]! <= 0 || zone === 'mine' || spot.last < wait.at) continue;
      // What lay there before I threw, or was thrown by somebody else, is not mine.
      if (wait.mine && ((isNew(spot) && spot.first < wait.at) || ((spot.owner ?? 0) !== 0 && oddsOf(spot, kind) < 0.7))) continue;
      // I know what I threw, so a doubtful reading is good enough for the first new tile after it.
      const next = zone === 'pond' && isNew(spot) && spot.first >= wait.at && (riichi ? seat === 0 : spot.first < wait.at + 4500);
      if (!isSolid(watch.map, spot) || oddsOf(spot, kind) < (next ? 0.03 : 0.3)) continue;
      offer(oddsOf(spot, kind) * 6 + (next ? 0.25 : 0.1), () => {
        spot.as = wait.tile;
        spot.known = true;
        left[kind]! -= 1;
        watch.awaited = watch.awaited.filter(other => other !== wait);
        if (watch.last && watch.last.spot === null && watch.last.tile === wait.tile) watch.last = {...watch.last, spot: spot.id};
      });
    }
    for (const ghost of spots) {
      if (ghost.as === null || isThere(ghost)) continue;
      // The last thrown tile that turns up in front of a player was taken, and that is told as a call.
      if (ghost.id === watch.last?.spot && zone !== 'pond' && zone !== 'off') continue;
      // What was laid down in a set stays there, and what is pushed along turns up at once.
      if (zone === 'pond' && isNew(spot) && (zoneOf(game.places, watch.map, ghost).zone !== 'pond' || ghost.last < spot.first - PUSHED)) continue;
      offer(oddsOf(spot, kindOf(ghost.as)), () => {
        spot.as = ghost.as;
        ghost.as = null;
        ghost.gone = 99;
      });
    }
    if (!isNew(spot) || zone === 'mine' || zone === 'edge') {
      left.forEach((count, kind) => {
        if (count > 0 && !watch.awaited.some(wait => kindOf(wait.tile) === kind)) offer(oddsOf(spot, kind), () => { spot.as = kind; left[kind]! -= 1; });
      });
    }
    best.run();
  }
  watch.map = {...watch.map, spots: spots.filter(spot => spot.gone < 60)};
}

/** What a spot most likely is, given how many copies nobody has seen yet. */
export function nameOf(spot: Spot, state: TableState, free: Uint8Array): {tile: Tile; sure: number} {
  let best: Tile = 0;
  let total = spot.odds[NOT_A_TILE]! * 2;
  let most = 0;
  for (let answer = 0; answer < RED_FIVE + 3; answer++) {
    const kind = kindOf(answer);
    const copies = answer === FLOWER && state.house.rules === 'hk' ? 2 : isRedFive(answer) ? Math.min(1, free[kind]!) : free[kind]!;
    const odds = spot.odds[answer]! * (copies + 0.03);
    total += odds;
    if (odds > most) [most, best] = [odds, answer];
  }
  return {tile: best, sure: total > 0 ? most / total : 0};
}

/** Spots that the engine knows nothing about yet, in the order they came. */
export function newsOf(game: Game): Fresh[] {
  const {watch, state} = game;
  const free = unseen(state);
  return watch.map.spots.filter(spot => spot.as === null && !spot.denied && isThere(spot) && isSure(spot) && isSolid(watch.map, spot))
    .map(spot => ({spot, ...nameOf(spot, state, free), ...zoneOf(game.places, watch.map, spot)}))
    .filter(({tile, zone}) => zone !== 'off' && !(tile === FLOWER && state.house.rules === 'hk'))
    .sort((a, b) => a.spot.first - b.spot.first || a.spot.id - b.spot.id);
}

/** Flowers lying by my rack are the ones I put aside. */
export function flowersOfMine(game: Game): Spot[] {
  const {watch, state} = game;
  if (state.house.rules !== 'hk' || !watch.map.rack) return [];
  return watch.map.spots.filter(spot =>
    spot.views >= 4 && spot.proof > 6 && isThere(spot) && spot.odds[FLOWER]! > 0.8 && zoneOf(game.places, watch.map, spot).zone === 'mine');
}

/** Two equal tiles must have been in one picture before they count as two, for a picture may lie wrong. */
export function isAnother({spot, tile}: Fresh, spots: readonly Spot[]): boolean {
  return spots.every(other => other === spot || other.as === null || kindOf(other.as) !== kindOf(tile) || !isThere(other)
    || other.last === spot.last || spot.views >= 10);
}
