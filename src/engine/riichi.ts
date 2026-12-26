import {readings, type Block} from './readings.ts';
import {
  countKinds, EAST, GREEN, isOrphan, isRedFive, kindOf, PLAIN_KINDS, rankOf, RED, suitOf, WHITE,
} from './tiles.ts';
import type {Hand, HouseRules, Kind, Pay, Score, ScoreItem, Tile, Win} from './types.ts';

/** Riichi scoring. Every rule choice is listed in design/rules-riichi.md. */

const YAKUMAN = 13;

interface Part extends Block {
  kong: boolean;
  /** Part of an exposed meld. */
  open: boolean;
}

interface Counted {
  items: ScoreItem[];
  han: number;
  fu: number;
  yakuman: number;
}

/** The dora an indicator points to. */
export function doraFrom(indicator: Tile): Kind {
  const kind = kindOf(indicator);
  if (kind < EAST) return kind % 9 === 8 ? kind - 8 : kind + 1;
  if (kind < RED) return kind === EAST + 3 ? EAST : kind + 1;
  // White, green, red, white.
  return kind === WHITE ? GREEN : kind === GREEN ? RED : WHITE;
}

const roundUp = (value: number, step: number) => Math.ceil(value / step) * step;

function basePoints(han: number, fu: number, yakuman: number): number {
  if (yakuman > 0) return 8000 * yakuman;
  if (han >= 13) return 8000;
  if (han >= 11) return 6000;
  if (han >= 8) return 4000;
  if (han >= 6) return 3000;
  if (han >= 5) return 2000;
  return Math.min(2000, fu * 2 ** (2 + han));
}

/** What a hand of this size pays; used for exact scores and for estimates. */
export function riichiPay(han: number, fu: number, yakuman: number, dealer: boolean, by: Win['by']): {pay: Pay; points: number} {
  const base = basePoints(han, fu, yakuman);
  if (by === 'discard') {
    const discarder = roundUp(base * (dealer ? 6 : 4), 100);
    return {pay: {discarder}, points: discarder};
  }
  const twice = roundUp(base * 2, 100);
  if (dealer) return {pay: {others: twice}, points: twice * 3};
  const once = roundUp(base, 100);
  return {pay: {others: once, dealer: twice}, points: once * 2 + twice};
}

export function scoreRiichi(hand: Hand, win: Win, house: HouseRules): Score | null {
  const winning = kindOf(win.tile);
  const counts = countKinds(hand.concealed);
  const inMelds = countKinds(hand.melds.flatMap(meld => meld.tiles));
  const setsLeft = 4 - hand.melds.length;
  if (winning >= PLAIN_KINDS || counts[winning]! + inMelds[winning]! >= 4) return null;
  if (hand.concealed.length + 1 !== setsLeft * 3 + 2) return null;
  const before = counts.slice();
  counts[winning]! += 1;
  const closed = hand.melds.every(meld => meld.type === 'ckong');

  const results: Counted[] = [];
  const luck = luckItems(win, closed);
  const bonus = bonusItems(hand, win);

  if (hand.melds.length === 0) {
    if (isKokushi(counts)) {
      const wide = before.every((count, kind) => kind >= PLAIN_KINDS || !isOrphan(kind) || count === 1);
      results.push(yakumanResult([wide ? {name: 'kokushi 13-wait', value: 2 * YAKUMAN} : {name: 'kokushi', value: YAKUMAN}, ...opening(win)], 0));
    }
    const pairs = sevenPairs(counts, luck, bonus, win);
    if (pairs) results.push(pairs);
  }

  const declared: Part[] = hand.melds.map(meld => ({
    run: meld.type === 'chow',
    kind: Math.min(...meld.tiles.map(kindOf)),
    kong: meld.type === 'kong' || meld.type === 'ckong',
    open: meld.type !== 'ckong',
  }));
  for (const reading of readings(counts, setsLeft)) {
    const spots = new Set<number>();
    reading.blocks.forEach((block, index) => {
      if (block.run ? winning >= block.kind && winning <= block.kind + 2 : winning === block.kind) spots.add(index);
    });
    if (reading.pair === winning) spots.add(-1);
    for (const spot of spots) {
      results.push(count(declared, reading.blocks, reading.pair, spot, {hand, win, house, closed, counts, before, luck, bonus}));
    }
  }
  if (results.length === 0) return null;

  const dealer = house.seat === 0;
  const best = results
    .map(result => ({result, ...riichiPay(result.han, result.fu, result.yakuman, dealer, win.by)}))
    .reduce((a, b) => {
      if (a.points !== b.points) return b.points > a.points ? b : a;
      if ((a.result.yakuman > 0) !== (b.result.yakuman > 0)) return b.result.yakuman > 0 ? b : a;
      if (a.result.han !== b.result.han) return b.result.han > a.result.han ? b : a;
      return b.result.fu > a.result.fu ? b : a;
    });
  if (best.result.han === 0 && best.result.yakuman === 0) {
    return {ok: false, problem: 'No yaku', units: 0, fu: best.result.fu, items: [], pay: {}, points: 0};
  }
  return {
    ok: true,
    units: best.result.yakuman > 0 ? best.result.yakuman * YAKUMAN : best.result.han,
    fu: best.result.fu,
    items: best.result.items,
    pay: best.pay,
    points: best.points,
  };
}

interface Context {
  hand: Hand;
  win: Win;
  house: HouseRules;
  closed: boolean;
  counts: Uint8Array;
  before: Uint8Array;
  luck: ScoreItem[];
  bonus: ScoreItem[];
}

/** Yaku that come from how the hand was won. */
function luckItems(win: Win, closed: boolean): ScoreItem[] {
  const items: ScoreItem[] = [];
  if (closed && win.riichi === 1) items.push({name: 'riichi', value: 1});
  if (closed && win.riichi === 2) items.push({name: 'double riichi', value: 2});
  if (closed && win.riichi && win.ippatsu) items.push({name: 'ippatsu', value: 1});
  if (closed && win.by === 'self') items.push({name: 'menzen tsumo', value: 1});
  if (win.by === 'self' && win.afterKong) items.push({name: 'rinshan', value: 1});
  else if (win.by === 'self' && win.lastTile) items.push({name: 'haitei', value: 1});
  if (win.by === 'discard' && win.robKong) items.push({name: 'chankan', value: 1});
  else if (win.by === 'discard' && win.lastTile) items.push({name: 'houtei', value: 1});
  return items;
}

/** Dora of every sort: they add han but are not a reason to win. */
function bonusItems(hand: Hand, win: Win): ScoreItem[] {
  const tiles = [...hand.concealed, win.tile, ...hand.melds.flatMap(meld => meld.tiles)];
  const matching = (indicators: Tile[] = []) =>
    indicators.reduce((sum, tile) => sum + tiles.filter(held => kindOf(held) === doraFrom(tile)).length, 0);
  const items: ScoreItem[] = [];
  const add = (name: string, value: number) => { if (value > 0) items.push({name, value}); };
  add('dora', matching(win.dora));
  add('aka dora', tiles.filter(isRedFive).length);
  if (win.riichi) add('ura dora', matching(win.ura));
  return items;
}

function opening(win: Win): ScoreItem[] {
  if (win.heavenly) return [{name: 'tenhou', value: YAKUMAN}];
  return win.earthly ? [{name: 'chiihou', value: YAKUMAN}] : [];
}

function yakumanResult(items: ScoreItem[], fu: number): Counted {
  const yakuman = items.reduce((sum, item) => sum + item.value / YAKUMAN, 0);
  return {items, han: yakuman * YAKUMAN, fu, yakuman};
}

function finish(yaku: ScoreItem[], bonus: ScoreItem[], fu: number): Counted {
  if (yaku.length === 0) return {items: [], han: 0, fu, yakuman: 0};
  const items = [...yaku, ...bonus];
  return {items, han: items.reduce((sum, item) => sum + item.value, 0), fu, yakuman: 0};
}

function isKokushi(counts: Uint8Array): boolean {
  for (let kind = 0; kind < PLAIN_KINDS; kind++) {
    if (isOrphan(kind) ? counts[kind] === 0 : counts[kind]! > 0) return false;
  }
  return true;
}

/** Flush, simples and terminals look only at which kinds are present. */
function colourItems(kinds: Kind[], closed: boolean): ScoreItem[] {
  const suits = new Set(kinds.map(suitOf));
  const honors = suits.delete(3);
  if (suits.size !== 1) return [];
  return honors
    ? [{name: 'honitsu', value: closed ? 3 : 2}]
    : [{name: 'chinitsu', value: closed ? 6 : 5}];
}

function sevenPairs(counts: Uint8Array, luck: ScoreItem[], bonus: ScoreItem[], win: Win): Counted | null {
  const kinds: Kind[] = [];
  for (let kind = 0; kind < PLAIN_KINDS; kind++) {
    if (counts[kind] === 0) continue;
    if (counts[kind] !== 2) return null;
    kinds.push(kind);
  }
  if (kinds.length !== 7) return null;
  const yakuman = opening(win);
  if (kinds.every(kind => kind >= EAST)) yakuman.unshift({name: 'tsuuiisou', value: YAKUMAN});
  if (yakuman.length > 0) return yakumanResult(yakuman, 25);
  const items = [...luck, {name: 'chiitoitsu', value: 2}];
  if (kinds.every(kind => !isOrphan(kind))) items.push({name: 'tanyao', value: 1});
  if (kinds.every(isOrphan)) items.push({name: 'honroutou', value: 2});
  items.push(...colourItems(kinds, true));
  return finish(items, bonus, 25);
}

const ALL_GREEN = new Set([10, 11, 12, 14, 16, GREEN]);

function count(declared: Part[], blocks: Block[], pair: Kind, spot: number, context: Context): Counted {
  const {win, house, closed, counts, before, luck, bonus} = context;
  const byDiscard = win.by === 'discard';
  const winning = kindOf(win.tile);
  const own: Part[] = blocks.map((block, index) => ({
    ...block,
    kong: false,
    // A pung finished with someone else's tile does not count as concealed.
    open: byDiscard && index === spot && !block.run,
  }));
  const parts = [...declared, ...own];
  const runs = parts.filter(part => part.run);
  const pungs = parts.filter(part => !part.run);
  const kongs = parts.filter(part => part.kong).length;
  const hiddenPungs = pungs.filter(part => !part.open).length;
  const kinds = [...parts.map(part => part.kind), pair];
  const seatWind = EAST + house.seat;
  const roundWind = EAST + house.round;
  const has = (kind: Kind) => pungs.some(part => part.kind === kind);
  const dragons = [WHITE, GREEN, RED].filter(has).length;
  const winds = pungs.filter(part => part.kind >= EAST && part.kind < RED).length;

  const top: ScoreItem[] = [];
  const limit = (name: string, times = 1) => top.push({name, value: YAKUMAN * times});
  if (hiddenPungs === 4) spot === -1 ? limit('suuankou tanki', 2) : limit('suuankou');
  if (dragons === 3) limit('daisangen');
  if (winds === 4) limit('daisuushii', 2);
  if (winds === 3 && pair >= EAST && pair < RED) limit('shousuushii');
  if (kinds.every(kind => kind >= EAST)) limit('tsuuiisou');
  if (runs.length === 0 && kinds.every(kind => kind < EAST && isOrphan(kind))) limit('chinroutou');
  if (parts.every(part => (part.run ? part.kind === 10 : ALL_GREEN.has(part.kind))) && ALL_GREEN.has(pair)) limit('ryuuiisou');
  if (kongs === 4) limit('suukantsu');
  if (context.hand.melds.length === 0) {
    const gates = nineGates(counts, before);
    if (gates) limit(gates, gates === 'chuuren' ? 1 : 2);
  }
  top.push(...opening(win));

  const wait = waitType(spot, blocks, winning);
  const pairFu = (pair >= RED ? 2 : 0) + (pair === seatWind ? 2 : 0) + (pair === roundWind ? 2 : 0);
  const pinfu = closed && runs.length === 4 && pairFu === 0 && wait === 'two-sided';
  const fu = fuOf(parts, pairFu, wait, pinfu, closed, byDiscard);
  if (top.length > 0) return yakumanResult(top, fu);

  const yaku = [...luck];
  const add = (name: string, value: number) => yaku.push({name, value});
  const less = closed ? 0 : 1;
  if (pinfu) add('pinfu', 1);
  if (closed) {
    const twins = twinRuns(runs);
    if (twins === 2) add('ryanpeikou', 3);
    else if (twins === 1) add('iipeikou', 1);
  }
  const orphanParts = parts.map(part => (part.run ? isOrphan(part.kind) || isOrphan(part.kind + 2) : isOrphan(part.kind)));
  const simple = orphanParts.every(orphan => !orphan) && !isOrphan(pair);
  if (simple) add('tanyao', 1);
  if (has(WHITE)) add('yakuhai white', 1);
  if (has(GREEN)) add('yakuhai green', 1);
  if (has(RED)) add('yakuhai red', 1);
  if (has(seatWind)) add('yakuhai seat wind', 1);
  if (has(roundWind)) add('yakuhai round wind', 1);
  if (straight(runs)) add('ittsu', 2 - less);
  if (sameInAllSuits(runs)) add('sanshoku doujun', 2 - less);
  if (sameInAllSuits(pungs)) add('sanshoku doukou', 2);
  if (runs.length === 0) add('toitoi', 2);
  if (hiddenPungs === 3) add('sanankou', 2);
  if (kongs === 3) add('sankantsu', 2);
  if (dragons === 2 && pair >= RED) add('shousangen', 2);
  if (orphanParts.every(Boolean) && isOrphan(pair)) {
    if (runs.length === 0) add('honroutou', 2);
    else if (kinds.every(kind => kind < EAST)) add('junchan', 3 - less);
    else add('chanta', 2 - less);
  }
  yaku.push(...colourItems(kinds, closed));
  return finish(yaku, bonus, fu);
}

type Wait = 'two-sided' | 'pungs' | 'narrow';

function waitType(spot: number, blocks: Block[], winning: Kind): Wait {
  if (spot === -1) return 'narrow';
  const block = blocks[spot]!;
  if (!block.run) return 'pungs';
  if (winning === block.kind + 1) return 'narrow';
  const edge = (winning === block.kind && rankOf(winning) === 7) || (winning === block.kind + 2 && rankOf(winning) === 3);
  return edge ? 'narrow' : 'two-sided';
}

function fuOf(parts: Part[], pairFu: number, wait: Wait, pinfu: boolean, closed: boolean, byDiscard: boolean): number {
  if (pinfu) return byDiscard ? 30 : 20;
  let fu = 20 + pairFu + (wait === 'narrow' ? 2 : 0);
  if (byDiscard) fu += closed ? 10 : 0;
  else fu += 2;
  for (const part of parts) {
    if (part.run) continue;
    fu += (isOrphan(part.kind) ? 4 : 2) * (part.open ? 1 : 2) * (part.kong ? 4 : 1);
  }
  // An open hand with nothing extra is still paid as 30 fu.
  return fu === 20 ? 30 : roundUp(fu, 10);
}

function twinRuns(runs: Part[]): number {
  const seen = new Map<Kind, number>();
  for (const run of runs) seen.set(run.kind, (seen.get(run.kind) ?? 0) + 1);
  return [...seen.values()].reduce((sum, times) => sum + Math.floor(times / 2), 0);
}

function straight(runs: Part[]): boolean {
  const has = new Set(runs.map(run => run.kind));
  return [0, 9, 18].some(from => has.has(from) && has.has(from + 3) && has.has(from + 6));
}

function sameInAllSuits(parts: Part[]): boolean {
  const has = new Set(parts.map(part => part.kind));
  for (let rank = 0; rank < 9; rank++) if (has.has(rank) && has.has(rank + 9) && has.has(rank + 18)) return true;
  return false;
}

function nineGates(counts: Uint8Array, before: Uint8Array): string | null {
  for (const from of [0, 9, 18]) {
    let inSuit = 0;
    let shape = true;
    let pure = true;
    for (let rank = 0; rank < 9; rank++) {
      const wanted = rank === 0 || rank === 8 ? 3 : 1;
      inSuit += counts[from + rank]!;
      if (counts[from + rank]! < wanted) shape = false;
      if (before[from + rank] !== wanted) pure = false;
    }
    if (shape && inSuit === 14) return pure ? 'chuuren 9-wait' : 'chuuren';
  }
  return null;
}
