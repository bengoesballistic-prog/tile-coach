/**
 * Writes the script of a filmed hand: which physical tile is drawn, thrown or taken, by whom and when.
 * The wearer does what the coach says; the other three are the computer players of practice mode.
 * Run: node tools/vision/film/script.ts <folder> [film ...]             writes <folder>/<film>/script.json
 *      node tools/vision/film/script.ts --search <rules> <from> <to> [seat]   lists hands worth filming
 */
import {mkdirSync, writeFileSync} from 'node:fs';
import {exposureKind} from '../../../src/engine/american.ts';
import {advise, adviseClaim} from '../../../src/engine/coach.ts';
import {newPractice, play, step, type Practice} from '../../../src/engine/practice.ts';
import {act, canRiichi, kongOptions, newTable, winningKinds, type Action, type TableState} from '../../../src/engine/table.ts';
import {isBonus, JOKER, kindOf, sortTiles, suitOf} from '../../../src/engine/tiles.ts';
import type {HouseRules, Meld, MeldType, Rel, RuleSet, Tile, Wind} from '../../../src/engine/types.ts';
import {CARD, FILMS, type Film} from './films.ts';

/** A physical tile: its place in `Script.tiles`. */
export type Id = number;

type Doing =
  /** From the front of the wall, its far end (replacements), or the dead wall. */
  | {do: 'draw'; tile: Id; from: 'wall' | 'end' | 'dead'}
  | {do: 'flower'; tile: Id}
  | {do: 'throw'; tile: Id; riichi: boolean}
  | {do: 'claim'; type: MeldType; tile: Id; with: Id[]; from: Rel}
  | {do: 'kong'; type: 'kong' | 'ckong'; tiles: Id[]}
  | {do: 'swap'; tile: Id; joker: Id; owner: Rel; meld: number}
  | {do: 'dora'; tile: Id}
  /** I moved tiles in my rack: all of them from left to right. */
  | {do: 'sort'; order: Id[]}
  | {do: 'win'; by: 'self' | 'discard'; tile: Tile; from: Rel | null};

/** Something that happens on the table. `at` is when it is finished, `took` how long the hands moved. */
export type Move = {at: number; took: number; seat: Rel} & Doing;

export interface Placed {
  type: MeldType;
  tiles: Id[];
  from: Rel | null;
}

/** What everybody can see, and what I hold, after a move. */
export interface State {
  at: number;
  phase: TableState['phase'];
  who: Rel;
  hand: Id[];
  drawn: Id | null;
  discards: {seat: Rel; tile: Id; claimed: boolean}[];
  /** By seat, mine first. */
  sets: Placed[][];
  flowers: Id[][];
  dora: Id[];
}

export interface Script {
  film: Film;
  house: HouseRules;
  /** What is on each physical tile, in the engine's numbers. */
  tiles: Tile[];
  /** Hands as first dealt, mine from left to right. */
  hands: Id[][];
  /** Tiles still to be drawn, next one last. */
  wall: Id[];
  dead: Id[];
  moves: Move[];
  states: State[];
  /** What a watcher that misses nothing would tell the engine. */
  actions: {at: number; action: Action}[];
  /** Milliseconds. */
  length: number;
  ends: 'win' | 'wall' | 'cut';
}

interface Player {
  hand: Id[];
  drawn: Id | null;
  sets: Placed[];
  flowers: Id[];
}

const SEATS = [0, 1, 2, 3] as const;
const tableOf = (p: Practice, seat: number): TableState => (seat === 0 ? p.table : p.bots[seat - 1]!);
const jokersIn = (meld: Meld | undefined) => meld?.tiles.filter(tile => tile === JOKER).length ?? 0;

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Plays one hand and puts it on the clock. */
export function write(film: Film): Script {
  const house: HouseRules = {rules: film.rules, seat: film.seat, round: film.round ?? 0, minFaan: film.minFaan ?? 3, redFives: film.rules === 'riichi'};
  const next = random(film.seed * 7919 + 17);
  const between = (low: number, high: number) => low + (high - low) * next();
  /** Mostly short, now and then long: people hurry and people think. */
  const pause = (low: number, high: number) => (low + (high - low) * next() ** 2.2) * (film.pace ?? 1);

  let p = newPractice(house, film.rules === 'american' ? CARD : [], film.seed);
  const tiles: Tile[] = [];
  const id = (tile: Tile): Id => tiles.push(tile) - 1;
  const valueOf = (tile: Id) => tiles[tile]!;
  const players: Player[] = SEATS.map(() => ({hand: [], drawn: null, sets: [], flowers: []}));
  const me = players[0]!;
  const discards: State['discards'] = [];
  const dora: Id[] = [];
  const moves: Move[] = [];
  const states: State[] = [];
  const actions: Script['actions'] = [];
  let now = 0;

  const move = (seat: Rel, took: number, what: Doing, at = now) => { moves.push({at: Math.round(at), took: Math.round(took), seat, ...what}); };
  const tell = (action: Action) => { actions.push({at: Math.round(now), action}); };
  const note = (phase: TableState['phase'], who: Rel, drawn: Id | null = null) => {
    states.push({
      at: Math.round(now), phase, who, hand: [...me.hand, ...(me.drawn === null ? [] : [me.drawn])], drawn,
      discards: discards.map(entry => ({...entry})), sets: players.map(({sets}) => sets.map(set => ({...set, tiles: [...set.tiles]}))),
      flowers: players.map(({flowers}) => [...flowers]), dora: [...dora],
    });
  };

  // --- the deal. Nobody knows the order of the wall, so the flowers may as well have come in the first hands.
  const spare = SEATS.map(seat => {
    const {concealed, bonus} = tableOf(p, seat).hand;
    const kept = concealed.length - bonus.length;
    players[seat]!.hand = [...bonus, ...concealed.slice(0, kept)].map(id);
    return concealed.slice(kept).map(id);
  });
  const wall = p.wall.map(id);
  const dead = p.dead.map(id);
  const turnOrder = SEATS.map(turn => ((4 - house.seat + turn) % 4) as Rel);
  for (const seat of [...turnOrder].reverse()) wall.push(...[...spare[seat]!].reverse());
  if (house.rules === 'riichi') dora.push(dead[4]!);

  /** My own idea of order: the suits one after the other, honours on one side. */
  const suits = [0, 1, 2].map(suit => ({suit, by: next()})).sort((a, b) => a.by - b.by).map(({suit}) => suit);
  const place = (tile: Id) => {
    const kind = kindOf(valueOf(tile));
    const suit = suitOf(kind);
    if (kind === JOKER) return -100;
    return suit > 2 ? (film.honoursFirst ? -50 : 300) + kind : suits.indexOf(suit) * 20 + (kind % 9);
  };
  const inOrder = (hand: readonly Id[]) => [...hand].sort((a, b) => place(a) - place(b) || a - b);
  me.hand = film.sorted ? inOrder(me.hand) : me.hand.map(tile => ({tile, by: next()})).sort((a, b) => a.by - b.by).map(({tile}) => tile);
  const start = {hands: players.map(({hand}) => [...hand]), wall: [...wall], dead: [...dead]};

  const tidy = (order: Id[], took: number, at: number) => {
    me.hand = order;
    move(0, took, {do: 'sort', order: [...order]}, at);
  };
  for (const tile of me.hand) tell({do: 'add', tile: valueOf(tile)});
  note('deal', 0);
  now = between(1500, 2600);
  // A few tiles at a time, the way people put their hand in order.
  for (let guard = 0; guard < 10 && !film.sorted; guard++) {
    const target = inOrder(me.hand);
    const at = target.findIndex((tile, index) => me.hand[index] !== tile);
    if (at < 0) break;
    const group = [target[at]!];
    while (group.length < 3 && at + group.length < target.length) {
      const more = target[at + group.length]!;
      if (kindOf(valueOf(more)) !== kindOf(valueOf(group[0]!)) && next() < 0.45) break;
      group.push(more);
    }
    const rest = me.hand.filter(tile => !group.includes(tile));
    const took = between(550, 1000);
    now += took + between(100, 450);
    tidy(guard === 9 ? target : [...rest.slice(0, at), ...group, ...rest.slice(at)], took, now);
  }
  for (const seat of turnOrder) {
    const player = players[seat]!;
    for (const flower of player.hand.filter(tile => isBonus(valueOf(tile)))) {
      const shown = between(700, 1100);
      now += shown + between(200, 700);
      player.hand.splice(player.hand.indexOf(flower), 1);
      player.flowers.push(flower);
      move(seat, shown, {do: 'flower', tile: flower});
      const took = between(900, 1400);
      now += took + between(100, 400);
      const tile = wall.pop()!;
      move(seat, took, {do: 'draw', tile, from: 'wall'});
      player.hand.push(tile);
      if (seat === 0) {
        tell({do: 'add', tile: valueOf(tile)});
        if (film.habit === 'tidy') tidy(inOrder(me.hand), 500, now + 700);
      }
      note('deal', 0);
    }
  }
  now += between(900, 2200);
  if (dora[0] !== undefined) tell({do: 'dora', tile: valueOf(dora[0])});
  note(p.table.phase, p.table.who);

  // --- the hand
  /** The physical tile behind a tile the engine names. Of two equal ones mostly the one just drawn. */
  const take = (seat: Rel, value: Tile): Id => {
    const player = players[seat]!;
    const at = player.hand.findIndex(tile => valueOf(tile) === value);
    const {drawn} = player;
    if (drawn !== null && valueOf(drawn) === value && (at < 0 || next() < 0.7)) {
      player.drawn = null;
      return drawn;
    }
    if (at < 0) throw new Error(`Seat ${seat} does not hold ${value}`);
    return player.hand.splice(at, 1)[0]!;
  };
  const settle = (seat: Rel) => {
    const player = players[seat]!;
    if (player.drawn !== null) player.hand.push(player.drawn);
    player.drawn = null;
  };

  const draws = (before: Practice, seat: Rel) => {
    const again = tableOf(before, seat).replacement !== 'none';
    const fromDead = again && house.rules === 'riichi';
    let tile: Id;
    if (fromDead) {
      const at = 3 - Math.min(3, before.kongs - 1);
      tile = dead[at]!;
      dead.splice(at, 1, wall.shift()!);
    } else {
      tile = again ? wall.shift()! : wall.pop()!;
    }
    const took = between(900, 1500);
    now += pause(150, 900) + took;
    move(seat, took, {do: 'draw', tile, from: fromDead ? 'dead' : again ? 'end' : 'wall'});
    const player = players[seat]!;
    settle(seat);
    player.drawn = tile;
    if (seat === 0) tell({do: 'draw', tile: valueOf(tile)});
    if (!isBonus(valueOf(tile))) return note(seat === 0 ? 'turn' : 'wait', seat, seat === 0 ? tile : null);
    note('wait', seat);
    const shown = between(700, 1100);
    now += shown + between(200, 900);
    player.drawn = null;
    player.flowers.push(tile);
    move(seat, shown, {do: 'flower', tile});
    note('wait', seat);
  };

  const throws = (before: Practice, after: Practice, seat: Rel) => {
    const {tile: value} = after.table.discards.at(-1)!;
    const riichi = seat === 0 ? before.table.declaring : after.table.others[seat]!.riichi && !before.table.others[seat]!.riichi;
    const took = between(550, 900);
    now += (seat === 0 ? pause(1500, 6500) : pause(500, 5200)) + took;
    const tile = take(seat, value);
    if (seat !== 0) settle(seat);
    discards.push({seat, tile, claimed: false});
    move(seat, took, {do: 'throw', tile, riichi});
    tell(seat === 0 ? {do: 'discard', tile: value} : {do: 'seen', seat, tile: value});
    if (riichi && seat !== 0) tell({do: 'otherRiichi', seat});
    note(after.table.phase === 'over' ? 'wait' : after.table.phase, after.table.who);
    if (seat !== 0 || me.drawn === null) return;
    // I put the tile I kept where it belongs a moment later, while the others go on.
    settle(0);
    const short = between(500, 1100);
    tidy(film.habit === 'tidy' ? inOrder(me.hand) : [...me.hand], short, now + between(250, 1300) + short);
  };

  const claims = (before: Practice, after: Practice) => {
    const seat = SEATS.find(at => tableOf(after, at).hand.melds.length > tableOf(before, at).hand.melds.length)!;
    const meld = tableOf(after, seat).hand.melds.at(-1)!;
    const last = discards.at(-1)!;
    const need = [...meld.tiles];
    need.splice(need.indexOf(valueOf(last.tile)), 1);
    settle(seat);
    const used = need.map(tile => take(seat, tile));
    const took = between(1500, 2500);
    // The wearer waits for the coach before calling out.
    now += (seat === 0 ? between(1800, 3600) : between(500, 1400)) + took;
    last.claimed = true;
    players[seat]!.sets.push({type: meld.type, tiles: [...used, last.tile], from: last.seat});
    move(seat, took, {do: 'claim', type: meld.type, tile: last.tile, with: used, from: last.seat});
    tell(seat === 0
      ? {do: 'claim', claim: {type: meld.type, tile: valueOf(last.tile), with: need}}
      : {do: 'called', seat, type: meld.type as Exclude<MeldType, 'ckong'>, low: Math.min(...meld.tiles.map(kindOf)), jokers: jokersIn({...meld, tiles: need})});
    note(after.table.phase, after.table.who);
  };

  const kongs = (before: Practice, after: Practice, seat: Rel) => {
    const was = tableOf(before, seat).hand.melds;
    tableOf(after, seat).hand.melds.forEach((meld, index) => {
      const old = was[index];
      const added = old?.type === 'pung' && meld.type === 'kong';
      if (!added && !(meld.type === 'ckong' && !old)) return;
      const took = between(1100, 1700);
      now += pause(700, 2800) + took;
      const player = players[seat]!;
      settle(seat);
      const used = (added ? [kindOf(meld.tiles[0]!)] : meld.tiles).map(tile => {
        const own = player.hand.find(held => valueOf(held) === tile) ?? player.hand.find(held => kindOf(valueOf(held)) === kindOf(tile))!;
        return take(seat, valueOf(own));
      });
      if (added) Object.assign(player.sets[index]!, {type: 'kong', tiles: [...player.sets[index]!.tiles, ...used]});
      else player.sets.push({type: 'ckong', tiles: used, from: null});
      move(seat, took, {do: 'kong', type: added ? 'kong' : 'ckong', tiles: used});
      tell(seat === 0 ? {do: 'kong', kind: kindOf(meld.tiles[0]!)} : {do: 'shown', seat, meld});
      note('wait', seat);
    });
  };

  /** American: a natural tile takes the place of a joker in somebody's exposure. */
  const swaps = (before: Practice, after: Practice, seat: Rel) => {
    for (const owner of SEATS) {
      tableOf(before, owner).hand.melds.forEach((old, index) => {
        for (let left = jokersIn(old) - jokersIn(tableOf(after, owner).hand.melds[index]); left > 0; left--) {
          const set = players[owner]!.sets[index]!;
          const tile = take(seat, exposureKind(old));
          const joker = set.tiles.find(held => valueOf(held) === JOKER)!;
          set.tiles[set.tiles.indexOf(joker)] = tile;
          settle(seat);
          players[seat]!.hand.push(joker);
          const took = between(1500, 2300);
          now += pause(500, 2000) + took;
          move(seat, took, {do: 'swap', tile, joker, owner, meld: index});
          if (seat === 0) tell({do: 'swap', seat: owner, meld: index});
          note(seat === 0 ? 'turn' : 'wait', seat);
        }
      });
    }
  };

  /** Finds out what one step of the practice hand did. */
  const record = (before: Practice, after: Practice, seat: Rel, drew: boolean) => {
    if (drew) draws(before, seat);
    if (house.rules === 'american') swaps(before, after, seat);
    else kongs(before, after, seat);
    if (after.table.discards.length > before.table.discards.length) throws(before, after, seat);
    if (after.table.discards.at(-1)?.claimed && !discards.at(-1)!.claimed) claims(before, after);
    if (after.table.dora.length > dora.length) {
      const tile = dead[4 + after.kongs * 2]!;
      now += 900;
      dora.push(tile);
      move(seat, 700, {do: 'dora', tile});
      tell({do: 'dora', tile: valueOf(tile)});
      note(after.table.phase, after.table.who);
    }
  };

  const limit = (film.most ?? 240) * 1000;
  while (now < limit && p.table.phase !== 'over') {
    const before = p;
    const {table} = p;
    if (table.phase === 'turn') {
      const advice = advise(table);
      const kong = film.kongs ? kongOptions(table)[0] : undefined;
      if (advice.win?.score.ok) p = play(p, {do: 'win'});
      else if (kong !== undefined) record(before, (p = play(p, {do: 'kong', kind: kong})), 0, false);
      else {
        const {tile} = advice.best!;
        const concealed = [...table.hand.concealed];
        concealed.splice(concealed.indexOf(tile), 1);
        const calls = canRiichi(table) && p.wall.length >= 4 && winningKinds(table, {...table.hand, concealed}).length > 0;
        const ready = calls ? play(p, {do: 'riichi'}) : p;
        record(ready, (p = play(ready, {do: 'discard', tile})), 0, false);
      }
    } else if (table.phase === 'claim') {
      const claim = adviseClaim(table);
      record(before, (p = play(p, claim.verdict === 'take' ? {do: 'claim', claim: claim.best!} : {do: 'pass'})), 0, false);
    } else {
      const seat = table.who;
      // A player who has just taken a discard throws without drawing.
      const drew = p.wall.length > 0 && (seat === 0 || tableOf(p, seat).phase !== 'turn');
      record(before, (p = step(p)), seat, drew);
    }
  }
  const {result} = p.table;
  if (result?.winner !== undefined && result.winner !== null) {
    now += 900;
    move(result.winner, 400, {do: 'win', by: result.by!, tile: result.tile!, from: result.from ?? null});
  }
  moves.sort((a, b) => a.at - b.at);
  const problem = check(house, actions, states, valueOf);
  if (problem) throw new Error(`${film.name} (seed ${film.seed}): ${problem}`);
  return {
    film, house, tiles, ...start, moves, states, actions, length: Math.round(now + 1800),
    ends: p.table.phase !== 'over' ? 'cut' : result!.winner === null ? 'wall' : 'win',
  };
}

/** Plays the actions through the engine: every one must be allowed and lead to what the script says. */
function check(house: HouseRules, actions: Script['actions'], states: State[], valueOf: (tile: Id) => Tile): string | null {
  let table = newTable(house, house.rules === 'american' ? CARD : []);
  for (const {at, action} of actions) {
    const result = act(table, action);
    if (!result.ok) return `at ${at} ms the engine refuses ${JSON.stringify(action)}: ${result.message}`;
    table = result.state;
  }
  const last = states.at(-1)!;
  const hand = sortTiles(last.hand.map(valueOf)).join();
  if (hand !== sortTiles(table.hand.concealed).join()) return `my hand ends as ${hand}, the engine has ${sortTiles(table.hand.concealed).join()}`;
  const thrown = last.discards.map(entry => `${entry.seat}:${valueOf(entry.tile)}${entry.claimed ? '*' : ''}`).join();
  const known = table.discards.map(entry => `${entry.seat}:${entry.tile}${entry.claimed ? '*' : ''}`).join();
  return thrown === known ? null : `discards ${thrown}, the engine has ${known}`;
}

/** What happens in a script, in one line. */
export function summary({film, moves, length, ends}: Script): string {
  const count = (test: (move: Move) => boolean) => moves.filter(test).length;
  return [
    `${film.name.padEnd(16)} ${String(film.seed).padStart(4)} ${(length / 1000).toFixed(0).padStart(4)} s, ends ${ends.padEnd(4)}`,
    `thrown ${count(move => move.do === 'throw')} (me ${count(move => move.do === 'throw' && move.seat === 0)})`,
    `taken by me ${moves.flatMap(move => (move.do === 'claim' && move.seat === 0 ? [move.type] : [])).join('+') || 0}, others ${count(move => move.do === 'claim' && move.seat !== 0)}`,
    `kongs ${count(move => move.do === 'kong' && move.seat === 0)}/${count(move => move.do === 'kong' && move.seat !== 0)}`,
    `flowers ${count(move => move.do === 'flower' && move.seat === 0)}/${count(move => move.do === 'flower' && move.seat !== 0)}`,
    `riichi ${count(move => move.do === 'throw' && move.riichi && move.seat === 0)}/${count(move => move.do === 'throw' && move.riichi && move.seat !== 0)}`,
    `swaps ${count(move => move.do === 'swap')}`,
  ].join(', ');
}

if (import.meta.main) {
  const [first, ...rest] = process.argv.slice(2);
  if (first === '--search') {
    const [rules, from, to, seat] = rest as [RuleSet, string, string, string?];
    for (let seed = Number(from); seed <= Number(to); seed++) {
      const film: Film = {name: rules, rules, style: 'heap', seat: (seat === undefined ? seed % 4 : Number(seat)) as Wind, seed, set: '', light: 'day', habit: 'tidy', kongs: true};
      console.log(summary(write(film)), `seat ${film.seat}`);
    }
  } else if (first) {
    for (const film of FILMS.filter(({name}) => rest.length === 0 || rest.includes(name))) {
      const script = write(film);
      mkdirSync(`${first}/${film.name}`, {recursive: true});
      writeFileSync(`${first}/${film.name}/script.json`, JSON.stringify(script));
      console.log(summary(script));
    }
  } else {
    console.log('Say where the scripts go: node tools/vision/film/script.ts <folder> [film ...]');
  }
}
