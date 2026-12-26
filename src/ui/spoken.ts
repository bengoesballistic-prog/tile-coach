import type {Spoken, SpokenEvent} from '../engine/dictation.ts';
import {dealtFlowers, kongOptions, lastDiscard, openClaims, type Action, type Claim} from '../engine/table.ts';
import {isBonus, JOKER, kindOf} from '../engine/tiles.ts';
import type {Rel, Tile} from '../engine/types.ts';
import {runsWith, theirKong} from './commands.ts';
import {perform, refuse, tableNow, undo} from './store.ts';

/** Turns what was heard into moves of the game. What does not fit is refused with a reason, never replaced. */

/** Enters what was said, in order. Stops at the first thing that cannot be right. */
export function applySpoken({tiles, first = [], events}: Spoken): void {
  const phase = tableNow()?.phase;
  if (phase === 'deal') {
    // The last tile begins the hand, so flowers go in before it, wherever they were said.
    const inOrder = [...tiles.filter(isBonus), ...tiles.filter(tile => !isBonus(tile))];
    for (const tile of inOrder) if (!perform({do: 'add', tile})) return;
    return;
  }
  if (phase === 'dora') {
    if (tiles[0] !== undefined) perform({do: 'dora', tile: tiles[0]});
    return;
  }
  for (const tile of events.length > 0 ? first : tiles) if (!perform(nextMove(tile))) return;
  for (const event of events) if (!applyEvent(event)) return;
}

/** A tile without a name or a verb: whoever is next on the strip draws or throws it. */
function nextMove(tile: Tile): Action {
  const table = tableNow()!;
  if (isBonus(tile)) return dealtFlowers(table) ? {do: 'add', tile} : {do: 'draw', tile};
  if (table.phase === 'turn') return {do: 'discard', tile};
  return table.who === 0 ? {do: 'draw', tile} : {do: 'seen', seat: table.who, tile};
}

function applyEvent({action, who, tiles}: SpokenEvent): boolean {
  const tile = tiles[0];
  if (action === 'undo') {
    undo();
    return true;
  }
  if (action === 'pass') return perform({do: 'pass'});
  if (action === 'pung' || action === 'kong' || action === 'quint' || action === 'chow') return who === 0 ? takeSet(action, tiles) : theyTake(who, action, tiles);
  if (tile === undefined) return true;
  if (action === 'seen') return perform({do: 'seen', seat: who, tile});
  return perform({do: action, tile});
}

type SetName = 'pung' | 'kong' | 'quint' | 'chow';

const lowest = (tiles: Tile[]) => Math.min(...tiles.map(kindOf));
/** All tiles that were named are in this set. */
const holds = (set: Tile[], named: Tile[]) => named.every(tile => set.some(own => kindOf(own) === kindOf(tile)));

/** My own claim. It is the set that was named or nothing: never a throw, a draw or a pass instead. */
function takeSet(type: SetName, named: Tile[]): boolean {
  const table = tableNow()!;
  if (table.phase === 'turn') {
    if (type !== 'kong') return refuse('Throw a tile first');
    const kinds = kongOptions(table).filter(kind => holds([kind], named));
    return kinds.length === 1 ? perform({do: 'kong', kind: kinds[0]!}) : refuse(kinds.length > 1 ? 'Say which kong' : 'No kong with that tile now');
  }
  const last = lastDiscard(table);
  const possible = openClaims(table, type).filter(claim => holds([claim.tile, ...claim.with], named));
  // The tile that was just thrown is the one I take; without it, a run said by one tile means that tile.
  const isLast = (claim: Claim) => last !== null && !last.claimed && last.seat !== 0 && claim.tile === last.tile;
  const fromLast = possible.filter(isLast);
  const claims = fromLast.length > 0 ? fromLast : named.length === 0 ? [] : named.length === 1 ? possible.filter(claim => kindOf(claim.tile) === kindOf(named[0]!)) : possible;
  if (claims.length === 0) return refuse(`No ${type} with that tile now`);
  const runs = new Set(claims.map(claim => lowest([claim.tile, ...claim.with])));
  if (runs.size > 1) return refuse('Which run? Say all three tiles');
  if (type === 'chow' && claims.length > 1 && !fromLast.length) return refuse('First enter the tile that was thrown');
  return perform({do: 'claim', claim: claims[0]!});
}

/** Somebody else shows a set, with the last discard or, for a kong, on their own. */
function theyTake(who: Rel, type: SetName, tiles: Tile[]): boolean {
  const named = tiles.filter(tile => tile !== JOKER);
  const table = tableNow()!;
  const last = lastDiscard(table);
  const free = last !== null && !last.claimed && last.seat !== who;
  // American kongs are only made with a tile that was thrown.
  if (type === 'kong' && table.house.rules !== 'american' && named[0] !== undefined && !(free && kindOf(last.tile) === kindOf(named[0]))) return perform(theirKong(table, who, named[0]));
  if (!free || !(named.length === 0 || holds(named, [last.tile]))) return refuse('First enter the tile that was thrown');
  if (type !== 'chow') return perform({do: 'called', seat: who, type, jokers: tiles.length - named.length});
  const runs = runsWith(kindOf(last.tile)).filter(low => holds([low, low + 1, low + 2], named));
  return runs.length > 1 ? refuse('Which run? Say all three tiles') : perform({do: 'called', seat: who, type, low: runs[0] ?? kindOf(last.tile)});
}
