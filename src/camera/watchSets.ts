import {act, lastDiscard, onTable, type Action, type ClaimType} from '../engine/table.ts';
import {isSuited, JOKER, kindOf, PLAIN_KINDS, rankOf, sortTiles} from '../engine/tiles.ts';
import type {Kind, MeldType, Rel, Tile} from '../engine/types.ts';
import {isSure, isThere, type Spot} from './tableMap.ts';
import {NOT_A_TILE} from './types.ts';
import {isNew, nextSeat, noteTurn, oddsOf, turnAt, type Game} from './watchGame.ts';
import {assign} from './watchMatch.ts';
import {axisOf, groupsOf, zoneOf, type Group} from './watchPlaces.ts';

/** Sets laid down in front of a player: who took the last discard, and what for. */

const BY_SIZE: MeldType[] = ['pung', 'kong', 'quint', 'sextet'];

/** What a face says for being this kind, in logs. One that cannot be read says nothing, neither for nor against. */
const says = (spot: Spot, kind: Kind): number => Math.log(oddsOf(spot, kind) * 34 + spot.odds[NOT_A_TILE]! + 0.02);

/** How well a few faces agree with being exactly these kinds; faces that were not found cost a little. */
export function agreement(spots: readonly Spot[], kinds: readonly Kind[]): number {
  const n = kinds.length;
  const gain = new Float64Array(spots.length * n);
  spots.forEach((spot, i) => kinds.forEach((kind, j) => { gain[i * n + j] = says(spot, kind); }));
  let sum = 0;
  let found = 0;
  assign(gain, spots.length, n, -3).forEach((j, i) => {
    sum += j < 0 ? -3 : gain[i * n + j]!;
    if (j >= 0) found += 1;
  });
  return sum - (n - found) * 1.2;
}

/** Runs that hold this kind, lowest first. */
export function runsWith(kind: Kind): Kind[][] {
  if (!isSuited(kind)) return [];
  return [kind - 2, kind - 1, kind].filter(low => low >= 0 && low <= kind && rankOf(low) <= 7 && Math.floor(low / 9) === Math.floor(kind / 9)
    && Math.floor((low + 2) / 9) === Math.floor(kind / 9)).map(low => [low, low + 1, low + 2]);
}

/** Clear views of the last discard's place without it: 0 while it is seen there, 3 when it has long gone. */
export function lastGone(game: Game): number | null {
  const {last} = game.watch;
  if (!last || last.spot === null) return null;
  const spot = game.spot(last.spot);
  if (!spot) return 3;
  return spot.last === game.watch.at ? 0 : Math.max(0.1, Math.min(3, spot.gone));
}

/** Faces side by side at the players' edges, or at mine, that the engine does not know about. */
export function newGroups(game: Game, mine: boolean): Group[] {
  const {map} = game.watch;
  const spots = map.spots.filter(spot => {
    if (spot.as !== null || spot.denied || !isThere(spot)) return false;
    const {zone} = zoneOf(game.places, map, spot);
    return zone === 'mine' || zone === 'edge' || zone === 'off';
  });
  // One tile of a set may lie across, so the set as a whole says whose it is.
  return groupsOf(map, game.places, spots).filter(({seat, spots: own}) => (seat === 0) === mine && own.some(isSure));
}

interface SetIdea {
  type: ClaimType;
  kinds: Kind[];
  taken: Tile;
  total: number;
}

/** Sets that hold the thrown tile and look like this group. */
export function setsFor(game: Game, group: Group, taken: Tile, from: Rel): SetIdea[] {
  const {rules} = game.state.house;
  const kind = kindOf(taken);
  const {spots, seat} = group;
  const ideas: SetIdea[] = [];
  const add = (type: ClaimType, kinds: Kind[], prior: number) => ideas.push({type, kinds, taken, total: agreement(spots, kinds) + prior});
  if (rules === 'american') {
    for (let size = 3; size <= 6; size++) {
      if (spots.length > size || spots.length < size - 1) continue;
      for (let jokers = 0; jokers < size; jokers++) {
        add(BY_SIZE[size - 3]!, [...new Array<Kind>(size - jokers).fill(kind), ...new Array<Kind>(jokers).fill(JOKER)], -1 - (size - 3) * 0.7);
      }
    }
    return ideas;
  }
  if (kind >= PLAIN_KINDS) return ideas;
  if (spots.length <= 3) add('pung', [kind, kind, kind], -1);
  if (spots.length === 3 || spots.length === 4) add('kong', [kind, kind, kind, kind], -2.5);
  if (spots.length <= 3 && seat === nextSeat(from)) for (const run of runsWith(kind)) add('chow', run, -1.5);
  return ideas;
}

/** Another player's new set. */
export function othersSet(game: Game): boolean {
  const groups = newGroups(game, false).filter(({seat}) => seat !== 0);
  if (called(game, groups)) return true;
  // A third face that was not found by now will not be found any more.
  const lying = ({spots}: Group) => spots.length >= 3 ? spots.every(spot => spot.views >= 3) : spots.length === 2 && spots.every(spot => isNew(spot) && spot.views >= 12);
  return joined(groups).some(group => (lying(group) && lateCall(game, group)) || (group.spots.length >= 2 && shownKong(game, group)));
}

/** Faces of one set with a hidden one between them belong together. */
function joined(groups: readonly Group[]): Group[] {
  const pairs = groups.flatMap((a, i) => groups.slice(i + 1).flatMap(b => {
    const near = a.seat === b.seat && a.spots.length + b.spots.length <= 3 && a.spots.some(p => b.spots.some(q => Math.hypot(p.x - q.x, p.y - q.y) < 2.4));
    return near ? [{seat: a.seat, spots: [...a.spots, ...b.spots]}] : [];
  }));
  return [...groups, ...pairs];
}

/** Every face by itself, for its neighbours may be misread. */
const lone = (groups: readonly Group[]): Group[] => groups.flatMap(({seat, spots}) => (spots.length > 1 ? spots.map(spot => ({seat, spots: [spot]})) : []));

/** The last thrown tile lies in front of somebody now. */
function called(game: Game, groups: readonly Group[]): boolean {
  const {state, watch} = game;
  const last = lastDiscard(state);
  if (!last || last.claimed || (state.phase !== 'wait' && state.phase !== 'claim')) return false;
  const gone = lastGone(game);
  // Nobody but a player who takes it moves a thrown tile, so once it has gone, little has to be seen of the set.
  const taken = gone !== null && gone >= 3;
  const trust = gone === null ? 0 : gone === 0 ? -7 : gone < 1 ? 0 : taken ? 4 : 2;
  const came = game.spot(watch.last?.spot ?? null)?.first ?? Infinity;
  const ideas: {group: Group; idea: SetIdea}[] = [];
  for (const group of taken ? [...joined(groups), ...lone(groups)] : joined(groups)) {
    const {seat, spots} = group;
    if (seat === last.seat) continue;
    const moved = taken && spots.every(isNew) && spots.some(spot => spot.views >= 3 && (spot.first > came - 1000 || oddsOf(spot, kindOf(last.tile)) > 0.5));
    if (spots.length < 3 && !moved && (spots.length < 2 || spots.some(spot => spot.views < (taken ? 2 : 3)))) continue;
    for (const idea of setsFor(game, group, last.tile, last.seat)) ideas.push({group, idea});
  }
  ideas.sort((x, y) => y.idea.total - x.idea.total);
  const [best] = ideas;
  if (!best || best.idea.total + trust < (best.group.spots.length > 1 ? 4.5 : 2)) return false;
  // One face alone may belong to a pung or to one of three runs. The next player's turn comes all the same, so that can wait.
  const name = ({idea}: {idea: SetIdea}) => idea.kinds.join();
  const rival = ideas.find(other => name(other) !== name(best) && other.group.seat === best.group.seat);
  if (rival && best.idea.total - rival.idea.total < 1) return false;
  const {group: {seat, spots}, idea: {kinds, type}} = best;
  const jokers = kinds.filter(kind => kind === JOKER).length;
  if (!game.tell({do: 'called', seat, type: type as Exclude<MeldType, 'ckong'>, low: Math.min(...kinds), jokers})) return false;
  settleSet(game, spots, kinds, watch.last?.spot ?? null);
  noteTurn(watch, Math.min(...spots.map(spot => spot.first)), seat);
  watch.last = null;
  return true;
}

/** Gives the faces of a set their names, and takes the thrown tile from its old place. */
export function settleSet(game: Game, spots: readonly Spot[], kinds: readonly Kind[], thrown: number | null) {
  const n = kinds.length;
  const gain = new Float64Array(spots.length * n);
  spots.forEach((spot, i) => kinds.forEach((kind, j) => { gain[i * n + j] = says(spot, kind); }));
  assign(gain, spots.length, n, -9).forEach((j, i) => { if (j >= 0) game.change(spots[i]!.id, {as: kinds[j]!, known: true}); });
  if (thrown !== null && !spots.some(spot => spot.id === thrown)) game.remove([thrown]);
}

/** A set noticed when the game has gone on, or whose thrown tile was never seen. */
function lateCall(game: Game, {seat, spots}: Group): boolean {
  const {state, watch} = game;
  const {rules} = state.house;
  const ideas: {kinds: Kind[]; type: MeldType; total: number}[] = [];
  const consider = (type: MeldType, kinds: Kind[]) => ideas.push({kinds, type, total: agreement(spots, kinds)});
  for (let kind = 0; kind < PLAIN_KINDS; kind++) {
    if (spots.length <= 6) {
      const size = Math.max(3, rules === 'american' ? spots.length : Math.min(4, spots.length));
      for (let jokers = 0; jokers < (rules === 'american' ? size : 1); jokers++) {
        consider(BY_SIZE[size - 3]!, [...new Array<Kind>(size - jokers).fill(kind), ...new Array<Kind>(jokers).fill(JOKER)]);
      }
    }
    if (rules !== 'american' && isSuited(kind) && rankOf(kind) <= 7 && spots.length <= 3) consider('chow', [kind, kind + 1, kind + 2]);
  }
  const [found, rival] = ideas.sort((a, b) => b.total - a.total);
  if (!found || found.total < spots.length * 2.4 || (rival && spots.length < 3 && found.total - rival.total < 1)) return false;
  // I may have thrown it a moment ago; then my own throw has to be told first.
  if (state.phase === 'turn' && (found.type !== 'chow' || seat === 1) && found.kinds.some(kind => kind !== JOKER && state.hand.concealed.some(tile => kindOf(tile) === kind))) return false;
  if (isKnownSet(game, seat, spots, found.kinds)) return false;
  const at = Math.min(...spots.map(spot => spot.first));
  const before = found.type === 'chow' ? ((seat + 3) % 4) as Rel : turnAt(watch, at - 1).next;
  if (state.phase !== 'turn' && before !== seat) {
    const taken = takenTile(game, spots, found.kinds);
    if (taken && throwAndCall(game, before, seat, taken, found, spots)) return true;
  }
  if (state.phase === 'claim') return false;
  // One of its tiles was thrown a while ago and still counts as lying there.
  const lying = found.kinds.find(kind => kind !== JOKER && watch.map.spots.some(spot =>
    spot.as !== null && kindOf(spot.as) === kind && !isThere(spot) && state.discards.slice(-5).some(entry => !entry.claimed && kindOf(entry.tile) === kind)));
  if (lying !== undefined) {
    const seen = Array.from(onTable(state));
    seen[lying] = Math.max(0, seen[lying]! - 1);
    if (!game.tell({do: 'board', seen})) return false;
  }
  if (!game.tell({do: 'shown', seat, meld: {type: found.type, tiles: sortTiles(found.kinds), from: ((seat + 3) % 4) as Rel}})) return false;
  settleSet(game, spots, found.kinds, null);
  noteTurn(watch, at, seat);
  if (game.state.phase === 'wait' && !turnAt(watch, at).later && game.state.who !== seat) game.tell({do: 'who', seat});
  return true;
}

/** A set like one that is known already has to be in one picture with it, or it is the same one seen in the wrong place. */
function isKnownSet(game: Game, seat: Rel, spots: readonly Spot[], kinds: readonly Kind[]): boolean {
  const {watch, state} = game;
  const same = state.others[seat]!.melds.filter(({tiles}) => tiles.length === kinds.length && sortTiles(tiles).every((tile, i) => kindOf(tile) === sortTiles(kinds)[i]));
  if (same.length === 0) return false;
  const together = watch.map.spots.filter(spot => spot.as !== null && kinds.includes(kindOf(spot.as)) && spots.some(own => own.last === spot.last));
  return together.length < same.length * kinds.length;
}

/** The tile of a set that was thrown and taken before it could be told: all the same in a pung, else the one seen lying there or turned aside. */
function takenTile(game: Game, spots: readonly Spot[], kinds: readonly Kind[]): {kind: Kind; spot: number | null} | null {
  const {map} = game.watch;
  const natural = [...new Set(kinds.filter(kind => kind !== JOKER))];
  const at = Math.min(...spots.map(spot => spot.first));
  let best: {kind: Kind; spot: number; odds: number} | null = null;
  for (const spot of map.spots) {
    if (spot.as !== null || spots.includes(spot) || spot.gone < 0.5 || spot.last > at + 1500 || spot.last < at - 12000) continue;
    if (zoneOf(game.places, map, spot).zone !== 'pond') continue;
    for (const kind of natural) {
      const odds = oddsOf(spot, kind);
      if (odds > (best?.odds ?? 0.3)) best = {kind, spot: spot.id, odds};
    }
  }
  if (best) return best;
  if (natural.length === 1) return {kind: natural[0]!, spot: null};
  if (game.state.house.rules !== 'riichi') return null;
  const across = spots.filter(spot => axisOf(map, spot) !== null && spots.every(other => other === spot || axisOf(map, other) !== axisOf(map, spot)));
  const [aside] = across;
  if (across.length !== 1 || !aside) return null;
  const kind = natural.reduce((a, b) => (oddsOf(aside, b) > oddsOf(aside, a) ? b : a));
  return {kind, spot: null};
}

/** Tells a throw that nobody saw together with the call that took it. */
function throwAndCall(game: Game, from: Rel, seat: Rel, {kind, spot}: {kind: Kind; spot: number | null}, set: {kinds: Kind[]; type: MeldType}, spots: readonly Spot[]): boolean {
  const {watch, state} = game;
  const jokers = set.kinds.filter(own => own === JOKER).length;
  const call: Action = {do: 'called', seat, type: set.type as Exclude<MeldType, 'ckong'>, low: Math.min(...set.kinds), jokers};
  // One of mine that was taken at once: I can only have drawn it a moment before, and it was seen lying there.
  if (from === 0 && spot === null) return false;
  const actions: Action[] = from === 0 ? [{do: 'draw', tile: kind}, {do: 'discard', tile: kind}, call] : [{do: 'seen', seat: from, tile: kind}, call];
  let after = state;
  for (const action of actions) {
    const result = act(after, action);
    if (!result.ok) return false;
    after = result.state;
  }
  for (const action of actions) game.tell(action, spot);
  settleSet(game, spots, set.kinds, spot);
  noteTurn(watch, Math.min(...spots.map(own => own.first)), seat);
  watch.last = null;
  return true;
}

/** Four of a kind nobody threw, or a fourth tile laid on a pung. */
function shownKong(game: Game, {seat, spots}: Group): boolean {
  const {state} = game;
  if (state.house.rules === 'american' || lastGone(game) !== 0 && lastGone(game) !== null) return false;
  // Two equal faces are most likely a pung of which one tile was not found. Only Riichi players turn two of four face down.
  if (spots.length !== 4 && !(spots.length === 2 && state.house.rules === 'riichi')) return false;
  if (spots.some(spot => spot.views < (spots.length === 4 ? 3 : 24))) return false;
  for (let kind = 0; kind < PLAIN_KINDS; kind++) {
    const total = spots.reduce((sum, spot) => sum + Math.log(oddsOf(spot, kind) * 34 + 0.02), 0);
    if (total < spots.length * 3) continue;
    const tiles = [kind, kind, kind, kind];
    if (!game.tell({do: 'shown', seat, meld: {type: 'ckong', tiles}})) continue;
    for (const spot of spots) game.change(spot.id, {as: kind});
    return true;
  }
  return false;
}

/** A single new tile beside a pung that lies there already. */
export function addedKong(game: Game): boolean {
  const {state, watch} = game;
  for (const {spots} of newGroups(game, false)) {
    if (spots.length !== 1 || spots[0]!.views < 3 || state.house.rules === 'american') continue;
    const [spot] = spots as [Spot];
    for (const other of [1, 2, 3] as const) {
      for (const meld of state.others[other]!.melds) {
        const kind = kindOf(meld.tiles[0]!);
        if (meld.type !== 'pung' || oddsOf(spot, kind) < 0.5) continue;
        // All four have to be in one picture, or the fourth is one of the three seen twice.
        const beside = watch.map.spots.filter(own => own.as !== null && kindOf(own.as) === kind && own.last === spot.last && Math.hypot(own.x - spot.x, own.y - spot.y) < 4.2);
        if (beside.length < 3) continue;
        if (!game.tell({do: 'shown', seat: other, meld: {type: 'kong', tiles: [kind, kind, kind, kind], ...(meld.from === undefined ? {} : {from: meld.from})}})) continue;
        game.change(spot.id, {as: kind});
        return true;
      }
    }
  }
  return false;
}
