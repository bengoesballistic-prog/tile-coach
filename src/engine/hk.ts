import {readings, type Block} from './readings.ts';
import {BONUS, countKinds, EAST, isOrphan, kindOf, PLAIN_KINDS, RED, suitOf} from './tiles.ts';
import type {Hand, HouseRules, Kind, Score, ScoreItem, Win} from './types.ts';

/** Hong Kong Old Style. The table and every choice in it: design/rules-hong-kong.md. */

export const HK_CAP = 13;

/** Discarder pays all, half-spicy scale. On a self-draw each player pays half of it. */
const DISCARDER_PAYS = [1, 2, 4, 8, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384] as const;

const LIMIT_ORDER = [
  'All Honors', 'Self Triplets', 'Orphans', 'Nine Gates', 'Great Winds', 'All Kongs', 'Thirteen Orphans',
  'Heavenly Hand', 'Earthly Hand',
];
const DRAGON_ITEMS = ['Red Dragon', 'Green Dragon', 'White Dragon'] as const;

interface FullSet extends Block {
  kong: boolean;
}

const total = (items: ScoreItem[]) => items.reduce((sum, item) => sum + item.value, 0);

/** What the discarder pays at this many faan. */
export function hkPoints(faan: number): number {
  return DISCARDER_PAYS[Math.max(0, Math.min(HK_CAP, faan))]!;
}

export function scoreHk(hand: Hand, win: Win, house: HouseRules): Score | null {
  const winning = kindOf(win.tile);
  const counts = countKinds(hand.concealed);
  const inMelds = countKinds(hand.melds.flatMap(meld => meld.tiles));
  const setsLeft = 4 - hand.melds.length;
  if (winning >= PLAIN_KINDS || counts[winning]! + inMelds[winning]! >= 4) return null;
  if (hand.concealed.length + 1 !== setsLeft * 3 + 2) return null;
  counts[winning]! += 1;

  const condition = winningCondition(win);
  const closed = hand.melds.every(meld => meld.type === 'ckong');
  const concealedItem: ScoreItem[] = closed ? [{name: 'Fully Concealed Hand', value: 1}] : [];
  const candidates: ScoreItem[][] = [];

  if (hand.melds.length === 0) {
    if (isThirteenOrphans(counts)) candidates.push([{name: 'Thirteen Orphans', value: 13}, ...condition]);
    if (isNineGates(counts)) candidates.push([{name: 'Nine Gates', value: 10}, ...condition]);
  }

  const declared: FullSet[] = hand.melds.map(meld => ({
    run: meld.type === 'chow',
    kind: Math.min(...meld.tiles.map(kindOf)),
    kong: meld.type === 'kong' || meld.type === 'ckong',
  }));
  for (const reading of readings(counts, setsLeft)) {
    const sets = [...declared, ...reading.blocks.map(block => ({...block, kong: false}))];
    const {pair} = reading;
    for (const [name, value] of limitHands(sets, pair, closed && (win.by === 'self' || pair === winning))) {
      candidates.push([{name, value}, ...condition, ...(name === 'Self Triplets' ? [] : concealedItem)]);
    }
    candidates.push([
      ...handItems(sets, pair, house), ...flowerItems(hand, house), ...condition, ...concealedItem,
    ]);
  }
  if (candidates.length === 0) return null;
  if (win.heavenly) candidates.push([{name: 'Heavenly Hand', value: 13}]);
  if (win.earthly) candidates.push([{name: 'Earthly Hand', value: 13}]);

  const items = candidates.reduce((best, next) => (isBetter(next, best) ? next : best));
  const faan = Math.min(HK_CAP, total(items));
  const pays = hkPoints(faan);
  const ok = total(items) >= house.minFaan;
  return {
    ok,
    ...(ok ? {} : {problem: `Only ${faan} faan, need ${house.minFaan}`}),
    units: faan,
    items,
    pay: win.by === 'self' ? {others: pays / 2} : {discarder: pays},
    points: win.by === 'self' ? (pays * 3) / 2 : pays,
  };
}

function isBetter(next: ScoreItem[], best: ScoreItem[]): boolean {
  const [a, b] = [total(next), total(best)];
  const [cappedA, cappedB] = [Math.min(HK_CAP, a), Math.min(HK_CAP, b)];
  if (cappedA !== cappedB) return cappedA > cappedB;
  const rank = (items: ScoreItem[]) => {
    const index = LIMIT_ORDER.indexOf(items[0]?.name ?? '');
    return index < 0 ? LIMIT_ORDER.length : index;
  };
  const [limitA, limitB] = [rank(next), rank(best)];
  if ((limitA < LIMIT_ORDER.length) !== (limitB < LIMIT_ORDER.length)) return limitA < limitB;
  return a !== b ? a > b : limitA < limitB;
}

function winningCondition(win: Win): ScoreItem[] {
  const items: ScoreItem[] = [];
  if (win.by === 'self') {
    if (win.doubleKong) items.push({name: 'Win by Double Kong', value: 8});
    else if (win.afterKong) items.push({name: 'Win by Kong', value: 2});
    else items.push({name: 'Self-Pick', value: 1});
  } else if (win.robKong) {
    items.push({name: 'Robbing the Kong', value: 1});
  }
  if (win.lastTile && !win.robKong) items.push({name: 'Last Catch', value: 1});
  return items;
}

function limitHands(sets: FullSet[], pair: Kind, triplesAreMine: boolean): [string, number][] {
  const found: [string, number][] = [];
  const pungs = sets.every(set => !set.run);
  const kinds = [...sets.map(set => set.kind), pair];
  if (pungs && kinds.every(kind => kind >= EAST)) found.push(['All Honors', 10]);
  if (pungs && triplesAreMine) found.push(['Self Triplets', 10]);
  if (pungs && kinds.every(kind => kind < EAST && isOrphan(kind))) found.push(['Orphans', 10]);
  if (sets.filter(set => isWind(set.kind)).length === 4) found.push(['Great Winds', 13]);
  if (sets.every(set => set.kong)) found.push(['All Kongs', 13]);
  return found;
}

const isWind = (kind: Kind) => kind >= EAST && kind < RED;
const isDragon = (kind: Kind) => kind >= RED && kind < PLAIN_KINDS;

function handItems(sets: FullSet[], pair: Kind, house: HouseRules): ScoreItem[] {
  const items: ScoreItem[] = [];
  const add = (name: string, value: number) => items.push({name, value});
  const kinds = [...sets.map(set => set.kind), pair];
  const pungs = sets.every(set => !set.run);
  const windSets = sets.filter(set => isWind(set.kind)).length;
  const dragonSets = sets.filter(set => isDragon(set.kind)).length;
  const smallWinds = windSets === 3 && isWind(pair);

  if (sets.every(set => set.run)) add('Common Hand', 1);
  if (pungs) {
    add('All in Triplets', 3);
    if (kinds.every(isOrphan)) add('Mixed Orphans', 1);
  }
  const suits = new Set(kinds.map(suitOf));
  if (suits.size === 1 && !suits.has(3)) add('All One Suit', 7);
  else if (suits.size === 2 && suits.has(3) && !smallWinds) add('Mixed One Suit', 3);

  if (smallWinds) add('Small Winds', 6);
  if (dragonSets === 3) add('Great Dragons', 8);
  else if (dragonSets === 2 && isDragon(pair)) add('Small Dragons', 5);
  else for (const set of sets) if (isDragon(set.kind)) add(DRAGON_ITEMS[set.kind - RED]!, 1);
  for (const set of sets) {
    if (set.kind === EAST + house.seat) add('Seat Wind', 1);
    if (set.kind === EAST + house.round) add('Round Wind', 1);
  }
  return items;
}

function flowerItems(hand: Hand, house: HouseRules): ScoreItem[] {
  if (hand.bonus.length === 0) return [{name: 'No Flowers', value: 1}];
  const items: ScoreItem[] = [];
  const held = new Set(hand.bonus);
  const group = (first: number, full: string, own: string) => {
    if ([0, 1, 2, 3].every(step => held.has(first + step))) items.push({name: full, value: 2});
    else if (held.has(first + house.seat)) items.push({name: own, value: 1});
  };
  group(BONUS, 'All Four Flowers', 'Own Flower');
  group(BONUS + 4, 'All Four Seasons', 'Own Season');
  return items;
}

function isThirteenOrphans(counts: Uint8Array): boolean {
  for (let kind = 0; kind < PLAIN_KINDS; kind++) {
    if (isOrphan(kind) ? counts[kind] === 0 : counts[kind]! > 0) return false;
  }
  return true;
}

function isNineGates(counts: Uint8Array): boolean {
  for (const from of [0, 9, 18]) {
    let inSuit = 0;
    let shape = true;
    for (let rank = 0; rank < 9; rank++) {
      const held = counts[from + rank]!;
      inSuit += held;
      if (held < (rank === 0 || rank === 8 ? 3 : 1)) shape = false;
    }
    if (shape && inSuit === 14) return true;
  }
  return false;
}
