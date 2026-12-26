import {americanHelpful, americanMissing, shapesFor, type CardLine} from './american.ts';
import {helpful, IMPOSSIBLE, missing, type Route} from './distance.ts';
import {targetsOf} from './score.ts';
import {ALL_KINDS, copiesOf, countKinds, kindOf, PLAIN_KINDS} from './tiles.ts';
import type {Hand, Kind, RuleSet} from './types.ts';

const ROUTES: Record<'hk' | 'riichi', Route[]> = {
  hk: [{}, {orphans: true}],
  riichi: [{}, {pairs: true}, {orphans: true}],
};

export interface Standing {
  /** Tiles away from a ready hand; 0 is ready. */
  away: number;
  /** Winning tiles when ready. */
  waits: Kind[];
}

/**
 * Where a 13-tile hand stands on its own, whatever the other players have shown. A tile I already hold
 * four of cannot be a winning tile. The coach uses the stricter count that also leaves out tiles seen
 * on the table.
 */
export function standing(rules: RuleSet, card: readonly CardLine[], hand: Hand): Standing {
  const counts = countKinds(hand.concealed);
  if (rules === 'american') {
    const mine = countKinds([...hand.concealed, ...hand.melds.flatMap(meld => meld.tiles)]);
    const unseen = new Uint8Array(ALL_KINDS);
    for (let kind = 0; kind < ALL_KINDS; kind++) unseen[kind] = Math.max(0, copiesOf(kind, rules) - mine[kind]!);
    const shapes = shapesFor(targetsOf(card), hand.melds);
    const short = americanMissing(shapes, counts, unseen);
    return {away: short - 1, waits: short === 1 ? americanHelpful(shapes, counts, unseen) : []};
  }
  const caps = new Uint8Array(PLAIN_KINDS).fill(4);
  for (const tile of hand.melds.flatMap(meld => meld.tiles)) caps[kindOf(tile)]! -= 1;
  const sets = 4 - hand.melds.length;
  let best = IMPOSSIBLE;
  const waits = new Set<Kind>();
  for (const route of ROUTES[rules]) {
    const short = missing(counts, caps, sets, route);
    best = Math.min(best, short);
    if (short === 1) for (const kind of helpful(counts, caps, sets, route)) waits.add(kind);
  }
  return {away: best - 1, waits: [...waits].sort((a, b) => a - b)};
}
