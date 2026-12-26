import {appeal, arrives, spread, type Time, type Usual} from './chance.ts';
import type {Route} from './distance.ts';
import {hkPoints} from './hk.ts';
import {doraFrom, riichiPay} from './riichi.ts';
import {drawsLeft, type TableState} from './table.ts';
import {
  BONUS, countKinds, EAST, isOrphan, isRedFive, kindOf, PLAIN_KINDS, RED, suitName, suitOf,
} from './tiles.ts';
import type {Hand, Kind} from './types.ts';

/**
 * The directions a Hong Kong or Riichi hand can take. Each plan limits which sets count and says what
 * the finished hand should be worth, so a fast hand that scores nothing loses to a slower one that wins.
 */
export interface Plan {
  /** "mixed bamboo"; empty for "any hand". */
  label: string;
  /** Plans with the same route object differ only in how the hand is finished. */
  route: Route;
  usual: Usual;
  /** May I call tiles on the way? */
  open: boolean;
  /** Does it win on a discard? Otherwise only a self-draw is worth enough. */
  claims: boolean;
  /** What calls add on average in the steps I cannot count yet. */
  build: number;
  /** How much finishing this hand is worth, on average. */
  worth(hand: Hand, unseen: Uint8Array, time: Time): number;
}

/** Helpful tiles usually left at 1, 2, 3... tiles missing; measured by tools/calibrate.ts. */
const ANY_USUAL = [0, 6.3, 15.5, 24, 39, 62, 78, 86, 88];
const RUNS_USUAL = [0, 5.9, 12.8, 21.1, 34.1, 57.3, 63.4, 67.1];
const SIMPLES_USUAL = [0, 5.7, 15.2, 24.4, 36, 49, 57, 60];
const MIXED_USUAL = [0, 5.4, 12.1, 20, 26, 30.5, 33.3, 36.5, 40.7];
const PURE_USUAL = [0, 6.8, 16.3, 21, 25, 27, 28, 30];
const PUNGS_USUAL = [0, 4, 6.1, 9.2, 12.9, 23, 30];
const PAIRS_USUAL = [0, 3, 9, 15, 21, 27];
const ORPHANS_USUAL = [0, 4, 8.1, 12.8, 18.7, 25, 30, 34];

function mask(test: (kind: Kind) => boolean): Uint8Array {
  const allow = new Uint8Array(PLAIN_KINDS);
  for (let kind = 0; kind < PLAIN_KINDS; kind++) if (test(kind)) allow[kind] = 1;
  return allow;
}
const MIXED = [0, 1, 2].map(suit => mask(kind => suitOf(kind) === suit || kind >= EAST));
const PURE = [0, 1, 2].map(suit => mask(kind => suitOf(kind) === suit));
const SIMPLES = mask(kind => !isOrphan(kind));

const meldKinds = (hand: Hand) => hand.melds.flatMap(meld => meld.tiles).map(kindOf);
const isClosed = (hand: Hand) => hand.melds.every(meld => meld.type === 'ckong');

export function plansFor(state: TableState): Plan[] {
  return state.house.rules === 'hk' ? hongKongPlans(state) : riichiPlans(state);
}

function shared(state: TableState) {
  const {hand} = state;
  const inMelds = meldKinds(hand);
  const counts = countKinds([...hand.concealed, ...inMelds]);
  const fits = (allow: Uint8Array) => inMelds.every(kind => allow[kind]);
  /** Enough tiles already fit for the plan to be worth looking at. */
  const enough = (allow: Uint8Array, atLeast: number) => {
    let held = 0;
    for (let kind = 0; kind < PLAIN_KINDS; kind++) if (allow[kind]) held += counts[kind]!;
    return held >= atLeast;
  };
  const noRuns = hand.melds.every(meld => meld.type !== 'chow');
  let orphans = 0;
  for (let kind = 0; kind < PLAIN_KINDS; kind++) if (isOrphan(kind) && counts[kind]! > 0) orphans++;
  let pairs = 0;
  for (let kind = 0; kind < PLAIN_KINDS; kind++) if (counts[kind]! >= 2) pairs++;
  return {hand, fits, enough, noRuns, orphans, pairs};
}

/** A pair that could be a pung may also be needed as the pair. */
const PAIR_GROWS = 0.7;
/** Share of wins that I draw myself, when a discard would do too. */
const SELF_SHARE = 0.35;

function hongKongPlans(state: TableState): Plan[] {
  const {house, hand} = state;
  const {fits, enough, noRuns, orphans, pairs} = shared(state);
  const plans: Plan[] = [];
  const faanOf = (kind: Kind) =>
    (kind >= RED ? 1 : 0) + (kind === EAST + house.seat ? 1 : 0) + (kind === EAST + house.round ? 1 : 0);
  const closedNow = isClosed(hand);
  const onlyRuns = hand.melds.every(meld => meld.type === 'chow');
  // One of eight flowers in the wall ends "No Flowers", and one in four of them is my own.
  const noFlower = Math.exp(-0.03 * drawsLeft(state));
  const flower = noFlower + (1 - noFlower) * 0.25;

  const worth = (route: Route, base: number, closed: boolean, claims: boolean): Plan['worth'] => (own, unseen, time) => {
    let sure = base + (closed ? 1 : 0) + (claims ? 0 : 1);
    const extras: [number, number][] = claims ? [[SELF_SHARE, 1]] : [];
    const counts = countKinds(own.concealed);
    for (const meld of own.melds) if (meld.type !== 'chow') sure += faanOf(kindOf(meld.tiles[0]!));
    for (let kind = EAST; kind < PLAIN_KINDS && route.pungs !== false; kind++) {
      const faan = faanOf(kind);
      if (faan === 0 || (route.allow && !route.allow[kind])) continue;
      if (counts[kind]! >= 3 || route.forced?.includes(kind)) sure += faan;
      else if (counts[kind]! === 2) extras.push([arrives(unseen[kind]!, !closed, time) * (route.runs === false ? 1 : PAIR_GROWS), faan]);
    }
    if (own.bonus.length === 0) extras.push([flower, 1]);
    else for (const first of [BONUS, BONUS + 4]) if (own.bonus.includes(first + house.seat)) sure += 1;
    return spread(sure, extras, faan => (faan >= house.minFaan ? appeal(hkPoints(faan) * (claims ? 1 : 1.5), house) : 0));
  };
  const add = (label: string, route: Route, base: number, usual: Usual, build: number) => {
    const style = (open: boolean, claims: boolean) =>
      plans.push({label, route, usual, open, claims, build: open ? build : 0, worth: worth(route, base, closedNow && !open, claims)});
    if (closedNow) {
      style(false, true);
      style(false, false);
    } else style(true, false);
    style(true, true);
  };

  add('', {}, 0, ANY_USUAL, 0.25);
  if (onlyRuns) add('all runs', {pungs: false}, 1, RUNS_USUAL, 0.25);
  const counts = countKinds(hand.concealed);
  for (let kind = EAST; kind < PLAIN_KINDS; kind++) {
    if (faanOf(kind) > 0 && counts[kind] === 2) add('', {forced: [kind]}, 0, ANY_USUAL, 0.5);
  }
  for (const suit of [0, 1, 2]) {
    const name = suitName(suit, house.rules);
    if (fits(MIXED[suit]!) && enough(MIXED[suit]!, 7)) add(`mixed ${name}`, {allow: MIXED[suit]!}, 3, MIXED_USUAL, 0.7);
    if (fits(PURE[suit]!) && enough(PURE[suit]!, 8)) add(`all ${name}`, {allow: PURE[suit]!}, 7, PURE_USUAL, 0.25);
  }
  if (noRuns && pairs >= 3) add('all pungs', {runs: false}, 3, PUNGS_USUAL, 1.9);
  if (hand.melds.length === 0 && orphans >= 9) {
    plans.push({
      label: 'thirteen orphans', route: {orphans: true}, usual: ORPHANS_USUAL, open: false, claims: true, build: 0,
      worth: () => appeal(hkPoints(13), house),
    });
  }
  return plans;
}

function riichiPlans(state: TableState): Plan[] {
  const {house} = state;
  const {hand, fits, enough, noRuns, orphans, pairs} = shared(state);
  const closedNow = isClosed(hand);
  const dealer = house.seat === 0;
  const doraKinds = state.dora.map(doraFrom);
  const isValue = (kind: Kind) => kind >= RED || kind === EAST + house.seat || kind === EAST + house.round;
  const hanOf = (kind: Kind) =>
    (kind >= RED ? 1 : 0) + (kind === EAST + house.seat ? 1 : 0) + (kind === EAST + house.round ? 1 : 0);

  /** What the plan itself guarantees is `yaku`; `closed` hands can also call riichi. */
  const worth = (yaku: number, allow: Uint8Array | null, shape: 'runs' | 'pungs' | 'pairs', closed: boolean, forced?: Kind): Plan['worth'] =>
    (own, unseen, time) => {
      const counts = countKinds(own.concealed);
      let sure = yaku;
      const extras: [number, number][] = [];
      for (const meld of own.melds) if (meld.type !== 'chow') sure += hanOf(kindOf(meld.tiles[0]!));
      let maybeYaku = 0;
      for (let kind = EAST; kind < PLAIN_KINDS && shape !== 'pairs'; kind++) {
        const han = hanOf(kind);
        if (han === 0 || (allow && !allow[kind])) continue;
        if (counts[kind]! >= 3 || kind === forced) sure += han;
        else if (counts[kind]! === 2) {
          const chance = arrives(unseen[kind]!, !closed, time) * PAIR_GROWS;
          extras.push([chance, han]);
          maybeYaku = 1 - (1 - maybeYaku) * (1 - chance);
        }
      }
      let valid = sure > 0 ? 1 : maybeYaku;
      if (closed) {
        valid = 1;
        extras.push([0.85, 1], [0.35, 1], [0.12, 1], [0.3, 1]); // riichi, self-draw, ippatsu, ura dora
        if (shape === 'runs' && sure === 0) extras.push([0.35, 1]); // pinfu
      }
      const tiles = [...own.concealed, ...own.melds.flatMap(meld => meld.tiles)];
      for (const tile of tiles) {
        const kind = kindOf(tile);
        if (allow && !allow[kind]) continue;
        const bonus = doraKinds.filter(dora => dora === kind).length + (isRedFive(tile) ? 1 : 0);
        if (bonus > 0) extras.push([own.concealed.includes(tile) ? 0.8 : 1, bonus]);
      }
      const fu = shape === 'pairs' ? 25 : shape === 'pungs' ? 40 : 30;
      return valid * spread(sure, extras, han => (han > 0 ? appeal(riichiPay(Math.min(han, 13), fu, 0, dealer, 'discard').points, house) : 0));
    };
  const plans: Plan[] = [];
  const style = (label: string, route: Route, usual: Usual, open: boolean, value: Plan['worth'], build = 0.7) =>
    plans.push({label, route, usual, open, claims: true, build: open ? build : 0, worth: value});
  /** A closed hand may stay closed or open up; an open one has no choice. */
  const add = (label: string, allow: Uint8Array, usual: Usual, [closed, open]: [number, number]) => {
    const route = {allow};
    if (closedNow) style(label, route, usual, false, worth(closed, allow, 'runs', true));
    style(label, route, usual, true, worth(open, allow, 'runs', false));
  };

  style('', {}, ANY_USUAL, !closedNow, worth(0, null, 'runs', closedNow));
  if (fits(SIMPLES) && enough(SIMPLES, 8)) add(closedNow ? '' : 'all simples', SIMPLES, SIMPLES_USUAL, [1, 1]);
  for (const suit of [0, 1, 2]) {
    const name = suitName(suit, house.rules);
    if (fits(MIXED[suit]!) && enough(MIXED[suit]!, 8)) add(`mixed ${name}`, MIXED[suit]!, MIXED_USUAL, [3, 2]);
    if (fits(PURE[suit]!) && enough(PURE[suit]!, 9)) add(`all ${name}`, PURE[suit]!, PURE_USUAL, [6, 5]);
  }
  if (noRuns && pairs >= 4) style('all pungs', {runs: false}, PUNGS_USUAL, true, worth(2, null, 'pungs', false), 1.9);
  if (!hand.melds.some(meld => meld.type !== 'chow' && isValue(kindOf(meld.tiles[0]!)))) {
    // Open and without a yaku: one of these pungs has to come true.
    const counts = countKinds(hand.concealed);
    for (let kind = EAST; kind < PLAIN_KINDS; kind++) {
      if (isValue(kind) && counts[kind]! >= 2) style('', {forced: [kind]}, ANY_USUAL, true, worth(0, null, 'runs', false, kind), 0.9);
    }
  }
  if (hand.melds.length === 0 && pairs >= 4) style('seven pairs', {pairs: true}, PAIRS_USUAL, false, worth(2, null, 'pairs', true));
  if (hand.melds.length === 0 && orphans >= 9) {
    style('thirteen orphans', {orphans: true}, ORPHANS_USUAL, false, () => appeal(riichiPay(13, 0, 1, dealer, 'discard').points, house));
  }
  return plans;
}
