import {adviseClaim} from './coach.ts';
import type {CardLine} from './american.ts';
import {lookStandard, myThrown, viewOf} from './look.ts';
import {lookAmerican, shapesOf} from './lookAmerican.ts';
import {standing} from './ready.ts';
import {scoreWin} from './score.ts';
import {
  act, canRiichi, claimOptions, eastSeat, freeJoker, kongOptions, newTable, selfDrawnWin, swapOptions, winNow,
  type Action, type Claim, type Result, type TableState,
} from './table.ts';
import {BONUS, copiesOf, isBonus, isRedFive, kindOf, PLAIN_KINDS, RED_FIVE, sortTiles, FLOWER, JOKER} from './tiles.ts';
import type {Hand, HouseRules, Meld, Rel, Tile, Win, Wind} from './types.ts';

/**
 * A practice hand against three simple computer players. Every player has their own table that only
 * holds what they could see, and all of them go through the same rules as the live table.
 */

export interface Decision {
  /** The table just before I threw the tile. */
  table: TableState;
  thrown: Tile;
}

export interface Practice {
  /** What I see. */
  table: TableState;
  /** What right, across and left see. */
  bots: TableState[];
  /** Tiles still to be drawn, next one last. */
  wall: Tile[];
  /** Riichi: replacement tiles, dora and ura dora indicators. */
  dead: Tile[];
  kongs: number;
  decisions: Decision[];
  /** What a computer player will do if I let the last discard go. */
  pending: Intent | null;
}

interface Intent {
  seat: Rel;
  claim: Claim;
}

function shuffle(tiles: Tile[], seed: number): Tile[] {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = tiles.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [tiles[i], tiles[j]] = [tiles[j]!, tiles[i]!];
  }
  return tiles;
}

export function fullSet(house: HouseRules): Tile[] {
  const tiles: Tile[] = [];
  for (let kind = 0; kind < PLAIN_KINDS; kind++) for (let copy = 0; copy < 4; copy++) tiles.push(kind);
  if (house.rules === 'riichi' && house.redFives) {
    for (const suit of [0, 1, 2]) tiles[tiles.indexOf(suit * 9 + 4)] = RED_FIVE + suit;
  }
  if (house.rules === 'hk') for (let i = 0; i < 8; i++) tiles.push(BONUS + i);
  for (const tile of [FLOWER, JOKER]) for (let i = 0; i < copiesOf(tile, house.rules); i++) tiles.push(tile);
  return tiles;
}

const rel = (seat: number, from: number) => ((seat - from + 4) % 4) as Rel;
const must = (table: TableState, action: Action): TableState => {
  const result = act(table, action);
  if (!result.ok) throw new Error(result.message);
  return result.state;
};
const tableOf = (p: Practice, seat: number) => (seat === 0 ? p.table : p.bots[seat - 1]!);

function withTables(p: Practice, change: (table: TableState, seat: Rel) => TableState): Practice {
  return {
    ...p,
    table: change(p.table, 0),
    bots: p.bots.map((bot, index) => change(bot, (index + 1) as Rel)),
  };
}

/** Everybody counts the wall. */
const recount = (p: Practice) =>
  withTables(p, table => ({...table, wallLeft: p.wall.length, lastTile: p.wall.length === 0}));

export function newPractice(house: HouseRules, card: readonly CardLine[], seed: number): Practice {
  const wall = shuffle(fullSet(house), seed);
  const dead = house.rules === 'riichi' ? wall.splice(0, 14) : [];
  const fresh = (seat: number): TableState => ({
    ...newTable({...house, seat: ((house.seat + seat) % 4) as Wind}, card), exact: true,
  });
  let p: Practice = {table: fresh(0), bots: [fresh(1), fresh(2), fresh(3)], wall, dead, kongs: 0, decisions: [], pending: null};
  p = withTables(p, table => {
    // East's 14th tile is an ordinary draw for the computer players, and part of the deal for me.
    const size = table === p.table && table.house.seat === 0 ? 14 : 13;
    while (table.phase === 'deal' && table.hand.concealed.length < size) {
      table = must(table, {do: 'add', tile: wall.pop()!});
    }
    return table;
  });
  p = withTables(p, (table, seat) => {
    let ready = table.phase === 'deal' ? {...table, phase: house.rules === 'riichi' ? 'dora' as const : 'wait' as const} : table;
    if (house.rules === 'riichi') {
      const drawsFirst = table.house.seat === 0;
      ready = must(ready, {do: 'dora', tile: dead[4]!});
      if (drawsFirst && seat !== 0) ready = {...ready, phase: 'wait'};
    }
    return {...ready, who: eastSeat(table.house.seat)};
  });
  return recount(p);
}

/** The table minimum counts for everybody from now on. */
export const withMinimum = (p: Practice, minFaan: number): Practice =>
  withTables(p, table => ({...table, house: {...table.house, minFaan}}));

/** Every tile of the set, wherever it is now. */
export function tilesInPlay(p: Practice): Tile[] {
  const hands = [p.table, ...p.bots].flatMap(({hand}) => [...hand.concealed, ...hand.melds.flatMap(meld => meld.tiles), ...hand.bonus]);
  return [...p.wall, ...p.dead, ...hands, ...p.table.discards.filter(entry => !entry.claimed).map(entry => entry.tile)];
}

/** Plays the next thing that does not need me: my draw, or a computer player's turn. */
export function step(p: Practice): Practice {
  if (p.table.phase !== 'wait') return p;
  const seat = p.table.who;
  const table = tableOf(p, seat);
  if (seat !== 0 && table.phase === 'turn') return botThrows(p, seat);
  if (p.wall.length === 0) return drawnHand(p);
  const replacement = table.replacement !== 'none';
  const riichiKong = replacement && table.house.rules === 'riichi';
  // Replacement tiles come from the other end of the wall.
  const wall = [...p.wall];
  const dead = [...p.dead];
  const tile = riichiKong ? dead.splice(3 - Math.min(3, p.kongs - 1), 1, wall.shift()!)[0]! : replacement ? wall.shift()! : wall.pop()!;
  let next = recount({...p, wall, dead});
  next = withTables(next, (own, at) => (at === seat ? must(own, {do: 'draw', tile}) : own));
  if (isBonus(tile) || seat === 0) return next;
  return botThrows(next, seat);
}

/** A computer player with 14 tiles: win, kong, riichi or discard. */
function botThrows(p: Practice, seat: Rel): Practice {
  const table = tableOf(p, seat);
  if (selfDrawnWin(table)?.score.ok) return wins(p, seat, {by: 'self'});
  const swap = swapOptions(table)[0];
  if (swap) return botThrows(swapped(p, seat, swap.seat, swap.meld, swap.tile), seat);
  const kong = kongOptions(table).find(kind => keepsPace(table, kind));
  if (kong !== undefined) return konged(p, seat, kong);
  const tile = simpleDiscard(table);
  const declares = canRiichi(table) && p.wall.length >= 4 && staysReady(table, tile);
  return thrown(p, seat, tile, declares);
}

/** Fast and valuable first, never careful: that is what makes these players simple. */
export function simpleDiscard(table: TableState): Tile {
  if (table.riichi && table.drawn !== null) return table.drawn;
  const view = viewOf(table);
  const american = table.house.rules === 'american';
  const shapes = american ? shapesOf(view, table.hand) : [];
  const thrownByMe = myThrown(table);
  let best: {tile: Tile; value: number} | null = null;
  for (const tile of new Set(sortTiles(table.hand.concealed).reverse())) {
    if (table.forbidden.includes(kindOf(tile))) continue;
    const hand = less(table.hand, tile);
    const value = american
      ? lookAmerican(view, hand, shapes).value - (tile === JOKER ? 1e6 : 0)
      : lookStandard(view, hand, new Set([...thrownByMe, kindOf(tile)]), false).value - (isRedFive(tile) ? 1 : 0);
    if (!best || value > best.value) best = {tile, value};
  }
  return best!.tile;
}

function less(hand: Hand, tile: Tile): Hand {
  const concealed = [...hand.concealed];
  concealed.splice(concealed.indexOf(tile), 1);
  return {...hand, concealed};
}

const staysReady = (table: TableState, tile: Tile) =>
  standing(table.house.rules, table.card, less(table.hand, tile)).waits.length > 0;

function keepsPace(table: TableState, kind: number): boolean {
  if (table.riichi) return true;
  const {rules} = table.house;
  const now = Math.min(...[...new Set(table.hand.concealed)].map(tile => standing(rules, table.card, less(table.hand, tile)).away));
  const after = must(table, {do: 'kong', kind});
  return standing(rules, table.card, after.hand).away <= now;
}

/** Puts a discard on every table and settles who wants it. */
function thrown(p: Practice, seat: Rel, tile: Tile, riichi: boolean): Practice {
  let next = withTables(p, (table, at) => {
    if (at === seat) {
      if (riichi && !table.declaring) table = must(table, {do: 'riichi'});
      return must(table, {do: 'discard', tile});
    }
    const seen = must(table, {do: 'seen', seat: rel(seat, at), tile});
    return riichi ? must(seen, {do: 'otherRiichi', seat: rel(seat, at)}) : seen;
  });
  const intent = botIntent(next, seat, tile);
  const mine = seat === 0 ? [] : claimOptions(next.table, seat, tile);
  if (intent && mine.every(claim => outranks(intent, claim, seat))) return takes(next, intent);
  if (next.table.phase === 'claim') return {...next, pending: intent};
  next = {...next, pending: null};
  return next;
}

const rankOf = (claim: Claim) => (claim.type === 'win' ? 2 : claim.type === 'chow' ? 0 : 1);

/** Winning beats a group, a group beats a run, and otherwise the next player in turn goes first. */
function outranks(intent: Intent, mine: Claim, from: Rel): boolean {
  const [theirs, own] = [rankOf(intent.claim), rankOf(mine)];
  return theirs !== own ? theirs > own : rel(intent.seat, from) < rel(0, from);
}

function botIntent(p: Practice, from: Rel, tile: Tile): Intent | null {
  let best: Intent | null = null;
  for (const seat of [1, 2, 3] as const) {
    if (seat === from) continue;
    const table = tableOf(p, seat);
    if (table.phase !== 'claim') continue;
    const options = claimOptions(table, rel(from, seat), tile);
    const win = options.find(claim => claim.type === 'win');
    const advice = win ? null : adviseClaim(table);
    const claim = win ?? (advice!.verdict === 'take' ? advice!.best : null);
    if (!claim) continue;
    const intent = {seat, claim};
    const better = !best || rankOf(claim) > rankOf(best.claim)
      || (rankOf(claim) === rankOf(best.claim) && rel(seat, from) < rel(best.seat, from));
    if (better) best = intent;
  }
  return best;
}

/** Somebody takes the last discard. */
function takes(p: Practice, {seat, claim}: Intent): Practice {
  if (claim.type === 'win') return wins(p, seat, {by: 'discard', tile: claim.tile});
  const jokers = claim.with.filter(tile => tile === JOKER).length;
  const low = Math.min(...[...claim.with, claim.tile].map(kindOf));
  const type = claim.type as Exclude<Meld['type'], 'ckong'>;
  let next = withTables(p, (table, at) => (at === seat
    ? must(table, {do: 'claim', claim})
    : must(table, {do: 'called', seat: rel(seat, at), type, low, jokers})));
  next = {...next, pending: null};
  if (type === 'kong' && p.table.house.rules !== 'american') next = afterKong(next);
  return next;
}

function afterKong(p: Practice): Practice {
  const kongs = p.kongs + 1;
  const next = {...p, kongs};
  if (p.table.house.rules !== 'riichi' || kongs > 4) return next;
  return withTables(next, table => must(table, {do: 'dora', tile: p.dead[4 + kongs * 2]!}));
}

function konged(p: Practice, seat: Rel, kind: number): Practice {
  const before = tableOf(p, seat);
  const added = before.hand.melds.some(meld => meld.type === 'pung' && kindOf(meld.tiles[0]!) === kind);
  if (added) {
    const robber = ([1, 2, 3] as const).map(step => ((seat + step) % 4) as Rel).find(at => at !== seat && robs(tableOf(p, at), kind));
    if (robber !== undefined) return wins(p, robber, {by: 'discard', tile: kind, robKong: true, from: seat});
  }
  const after = must(before, {do: 'kong', kind});
  const meld = after.hand.melds.find(own => kindOf(own.tiles[0]!) === kind && own.type !== 'chow')!;
  return afterKong(withTables(p, (table, at) => (at === seat ? after : must(table, {do: 'shown', seat: rel(seat, at), meld}))));
}

function robs(table: TableState, kind: number): boolean {
  const {house, card, hand} = table;
  if (house.rules === 'riichi' && claimOptions(table, 1, kind).every(claim => claim.type !== 'win')
    && standing('riichi', card, hand).waits.some(wait => table.discards.some(entry => entry.seat === 0 && kindOf(entry.tile) === wait))) return false;
  return scoreWin(house, card, hand, {...winNow(table, kind, 'discard'), robKong: true})?.ok ?? false;
}

function swapped(p: Practice, seat: Rel, owner: Rel, meld: number, tile: Tile): Practice {
  const target = ((seat + owner) % 4) as Rel;
  return withTables(p, (table, at) => (at === seat
    ? must(table, {do: 'swap', seat: owner, meld})
    : freeJoker(table, rel(target, at), meld, tile)));
}

function wins(
  p: Practice, seat: Rel, how: {by: Win['by']; tile?: Tile; robKong?: boolean; from?: Rel},
): Practice {
  const ura = p.dead.length > 0 ? Array.from({length: p.kongs + 1}, (_, i) => p.dead[5 + i * 2]!).filter(tile => tile !== undefined) : [];
  const table: TableState = {...tableOf(p, seat), ura};
  const {house, card, hand} = table;
  const self = how.by === 'self' ? selfDrawnWin(table)! : null;
  const tile = self?.tile ?? how.tile!;
  const score = self?.score ?? scoreWin(house, card, hand, {...winNow(table, tile, 'discard'), robKong: how.robKong ?? false})!;
  const last = p.table.discards[p.table.discards.length - 1];
  const from = how.by === 'discard' ? how.from ?? last!.seat : undefined;
  return withTables({...p, pending: null}, (own, at) => {
    const result: Result = {winner: rel(seat, at), by: how.by, tile, score, ...(from === undefined ? {} : {from: rel(from, at)})};
    return must(own, {do: 'end', result});
  });
}

const drawnHand = (p: Practice) => withTables({...p, pending: null}, table => must(table, {do: 'end', result: {winner: null}}));

/** My own move. Throws when the move is not legal. */
export function play(p: Practice, action: Action): Practice {
  switch (action.do) {
    case 'discard': {
      const decision: Decision = {table: p.table, thrown: action.tile};
      return thrown({...p, decisions: [...p.decisions, decision]}, 0, action.tile, p.table.declaring);
    }
    case 'riichi': return {...p, table: must(p.table, action)};
    case 'kong': return konged(p, 0, action.kind);
    case 'win': {
      if (!selfDrawnWin(p.table)?.score.ok) must(p.table, action);
      return wins(p, 0, {by: 'self'});
    }
    case 'swap': {
      const option = swapOptions(p.table).find(own => own.seat === action.seat && own.meld === action.meld);
      if (!option) throw new Error('No joker to swap there');
      return swapped(p, 0, action.seat, action.meld, option.tile);
    }
    case 'claim': return takes(p, {seat: 0, claim: action.claim});
    case 'pass': {
      const {pending} = p;
      const next = {...p, table: must(p.table, action), pending: null};
      return pending ? takes(next, pending) : next;
    }
    default: throw new Error('Not in practice');
  }
}
