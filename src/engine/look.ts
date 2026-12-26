import {anyHandWins, appeal, arrives, blend, improving, perTurn, PUNG_CALLS, stepBefore, usually, type Curve, type Supply, type Time} from './chance.ts';
import {hazardOf} from './danger.ts';
import {helpful, IMPOSSIBLE, missing, throwsLeaving, type Route} from './distance.ts';
import {plansFor, type Plan} from './plans.ts';
import {standing} from './ready.ts';
import {scoreWin} from './score.ts';
import {drawsLeft, unseen as unseenOf, winNow, type TableState} from './table.ts';
import {countKinds, isSuited, kindOf, PLAIN_KINDS} from './tiles.ts';
import type {Hand, Kind, Score, Tile} from './types.ts';

/** What a 13-tile hand is worth and what it needs. Every piece of advice is built from this. */

export interface TileCount {
  kind: Kind;
  /** Copies nobody has shown yet. */
  left: number;
}

export interface Wait extends TileCount {
  /** Score on a discard when that wins, otherwise on a self-draw, whether or not it may be declared. */
  score: Score;
  /** Faan, han or card value when somebody else throws it, declarable or not. */
  claimed: number;
  /** May I win when somebody else throws it? */
  onDiscard: boolean;
  /** How much winning on this tile is worth; 0 when it may not be declared. */
  worth: number;
}

export interface Ready {
  waits: Wait[];
  left: number;
  furiten: boolean;
  /** The scores assume riichi is called. */
  needsRiichi: boolean;
  /** Set when the hand cannot simply win on any of these tiles. */
  problem?: string;
}

export interface Look {
  /** Tiles away from a ready hand on the recommended plan. */
  away: number;
  helps: TileCount[];
  total: number;
  plan: string;
  allow?: Uint8Array;
  value: number;
  ready: Ready | null;
  /** Ready in shape, but not one winning tile may be declared; the plan above leads elsewhere. */
  stuck?: string;
}

/** Everything about the table that stays the same while hands are compared. */
export interface View {
  state: TableState;
  unseen: Uint8Array;
  time: Time;
  /** The same once I have called riichi: the others start to fold. */
  pressed: Time;
  plans: Plan[];
  /** Per route: the supply of hands met while looking ahead, by fingerprint. */
  met: Map<Route, Map<number, Supply>>;
  curves: Map<number, Curve>;
}

export function viewOf(state: TableState): View {
  const unseen = unseenOf(state);
  const draws = drawsLeft(state);
  const hazard = hazardOf(state, draws);
  const unseenTotal = unseen.reduce((sum, left) => sum + left, 0);
  const plans = state.house.rules === 'american' ? [] : plansFor(state);
  return {
    state,
    unseen,
    time: {unseenTotal, draws, hazard},
    pressed: {unseenTotal, draws, hazard: hazard.map(chance => chance * 0.6)},
    plans,
    met: new Map(plans.map(plan => [plan.route, new Map()])),
    curves: new Map(),
  };
}

export const tileCounts = (kinds: Kind[], unseen: Uint8Array): TileCount[] =>
  kinds.map(kind => ({kind, left: unseen[kind]!})).filter(entry => entry.left > 0)
    .sort((a, b) => b.left - a.left || a.kind - b.kind);

const sum = (counts: TileCount[]) => counts.reduce((total, entry) => total + entry.left, 0);

/** Ura dora and one-shot wins add about a third to a riichi hand on average. */
const RIICHI_LUCK = 1.35;

/** Winning tiles come from all three other players; most of them do get thrown. */
const FINISH_CALLS = 1.7;
/** Winning tiles an ordinary ready hand has left. */
const USUAL_WAIT = 6;
/** While building, a run can only be called from one player. */
const RUN_CALLS = 0.6;

/** A ready hand can still turn into the hand of a plan, but it cannot chase both in full. */
const CHANGE_OF_PLAN = 0.4;

/** One plan for one hand. */
interface PlanLook {
  index: number;
  missing: number;
  helps: Kind[];
  supply: Supply;
  /** What finishing is worth, and how likely that is. */
  worth: number;
  chance: number;
}

/** A 13-tile hand before the plans are weighed against each other. */
interface Judged {
  counts: Uint8Array;
  caps: Uint8Array;
  sets: number;
  ready: {info: Ready; value: number; chance: number} | null;
  plans: PlanLook[];
  branches: Map<Route, Branch[]>;
}

/** What follows one helpful tile: how often it comes, and the best supply after it, drawing only or calling too. */
interface Branch {
  drawn: number;
  called: number;
  closed: Supply;
  open: Supply;
}

/** Hong Kong and Riichi. `thrown` are kinds I have discarded, for furiten. */
export function lookStandard(view: View, hand: Hand, thrown: ReadonlySet<Kind>, deep: boolean): Look {
  const judged = judge(view, hand, thrown);
  if (deep) for (const look of judged.plans) lookAhead(view, judged, look);
  return weigh(view, judged);
}

/** What each of these throws leaves, compared with one another. */
export function lookAfterEach(view: View, hand: Hand, tiles: readonly Tile[], thrown: ReadonlySet<Kind>): Look[] {
  const all = tiles.map(tile => {
    const concealed = [...hand.concealed];
    concealed.splice(concealed.indexOf(tile), 1);
    return judge(view, {...hand, concealed}, new Set([...thrown, kindOf(tile)]));
  });
  const top = Math.max(...all.flatMap(judged => [judged.ready?.value ?? 0, ...judged.plans.map(look => look.worth * look.chance)]));
  view.plans.forEach((_, index) => {
    const found = all.flatMap(judged => {
      const look = judged.plans.find(entry => entry.index === index);
      return look ? [{judged, look}] : [];
    });
    if (found.length === 0) return;
    const closest = Math.min(...found.map(({look}) => look.missing));
    const matters = found.some(({look}) => look.worth * look.chance > top * WORTH_A_LOOK);
    let most = 0;
    for (const {judged, look} of found) {
      if (look.missing > closest) continue;
      if (matters) lookAhead(view, judged, look);
      most = Math.max(most, look.chance);
    }
    for (const {judged, look} of found) {
      const back = look.missing - closest;
      if (back <= 0) continue;
      if (matters && back === 1 && look.chance > most * 0.8) lookAhead(view, judged, look);
      // The same plan from farther away needs every step the closer hand needs, and one more.
      look.chance = Math.min(look.chance, most * STEP_BACK ** back);
    }
  });
  return all.map(judged => weigh(view, judged));
}

/** Plans below this share of the best one are not worth the closer look. */
const WORTH_A_LOOK = 0.15;
/** Up to this many missing tiles the next step is counted exactly. */
const SHARP = 3;
const STEP_BACK = 0.85;

function judge(view: View, hand: Hand, thrown: ReadonlySet<Kind>): Judged {
  const {unseen, time} = view;
  const counts = countKinds(hand.concealed);
  const caps = capsFor(counts, unseen);
  const sets = 4 - hand.melds.length;
  const shorts = new Map<Route, number>();
  let closest = IMPOSSIBLE;
  let top = 0;
  const hopes = view.plans.map(({route, worth}, index) => {
    let short = shorts.get(route);
    if (short === undefined) shorts.set(route, (short = missing(counts, caps, sets, route)));
    closest = Math.min(closest, short);
    // A finished or ready hand is judged by its exact score.
    if (short >= IMPOSSIBLE || short <= 1) return null;
    const value = worth(hand, unseen, time);
    const hope = value * usualCurve(view, index, short)[0]!;
    top = Math.max(top, hope);
    return {index, route, missing: short, worth: value, hope};
  });
  const helping = new Map<Route, Kind[]>();
  const plans = hopes.flatMap((look, index): PlanLook[] => {
    if (!look || look.missing > closest + 4 || (look.hope < top * WORTH_A_LOOK && (index > 0 || top > 0))) return [];
    let helps = helping.get(look.route);
    if (!helps) helping.set(look.route, (helps = helpful(counts, caps, sets, look.route)));
    const supply = supplyOf(look.route, helps, counts, unseen);
    return [{index, missing: look.missing, helps, supply, worth: look.worth, chance: roughChance(view, index, look.missing, supply)}];
  });
  return {counts, caps, sets, ready: readyValue(view, hand, counts, caps, sets, thrown), plans, branches: new Map()};
}

function readyValue(
  view: View, hand: Hand, counts: Uint8Array, caps: Uint8Array, sets: number, mine: ReadonlySet<Kind>,
): Judged['ready'] {
  const info = readyInfo(view, hand, counts, caps, sets, mine);
  if (!info) return null;
  const {waits} = info;
  if (waits.every(wait => wait.worth <= 0)) return {info, value: 0, chance: 0};
  const usable = info.left;
  const claimable = waits.reduce((total, wait) => total + (wait.onDiscard ? wait.left * eagerly(wait.kind) : 0), 0);
  const time = info.needsRiichi || view.state.riichi ? view.pressed : view.time;
  const step = perTurn({tiles: usable, calls: claimable * FINISH_CALLS}, time.unseenTotal);
  // Until riichi is called, a poor wait can still be traded for an ordinary one.
  const settled = info.needsRiichi || view.state.riichi > 0;
  const improves = settled ? 0 : improving(usable, USUAL_WAIT) / 2;
  const ordinary = perTurn({tiles: USUAL_WAIT, calls: claimable > 0 ? USUAL_WAIT * FINISH_CALLS : 0}, time.unseenTotal);
  const chance = stepBefore(step, null, time, improves > 0 ? stepBefore(ordinary, null, time) : null, improves)[0]!;
  // Tiles that also win on a discard come up more often.
  const share = (wait: Wait) => wait.left * (wait.onDiscard ? 1 + FINISH_CALLS * eagerly(wait.kind) : 1);
  const worth = waits.reduce((total, wait) => total + share(wait) * wait.worth, 0) / waits.reduce((total, wait) => total + share(wait), 0);
  return {info, value: worth * chance, chance};
}

function supplyOf(route: Route, helps: readonly Kind[], counts: Uint8Array, unseen: Uint8Array): Supply {
  let tiles = 0;
  let calls = 0;
  for (const kind of helps) {
    const left = unseen[kind]!;
    tiles += left;
    calls += left * callsFor(route, counts, kind);
  }
  return {tiles, calls};
}

/** Honors are thrown sooner than suit tiles, which fit more hands. */
const eagerly = (kind: Kind) => (isSuited(kind) ? 0.85 : 1.35);

/** How much more often this tile comes when it can be called too. */
function callsFor(route: Route, counts: Uint8Array, kind: Kind): number {
  if (route.pairs || route.orphans) return 0;
  if (counts[kind]! >= 2 && route.pungs !== false) return PUNG_CALLS * eagerly(kind);
  if (route.runs === false || !isSuited(kind)) return 0;
  const rank = kind % 9;
  const has = (step: number) => rank + step >= 0 && rank + step < 9 && counts[kind + step]! > 0;
  return (has(-2) && has(-1)) || (has(-1) && has(1)) || (has(1) && has(2)) ? RUN_CALLS * eagerly(kind) : 0;
}

/** Far from ready the steps ahead are not counted one by one, so the pungs a plan depends on count apart. */
function roughChance(view: View, index: number, short: number, supply: Supply): number {
  const chance = curveFrom(view, index, short, supply)[0]!;
  const {route, open} = view.plans[index]!;
  const {unseen, time} = view;
  return (route.forced ?? []).reduce((left, kind) => left * arrives(unseen[kind]!, open, time), chance);
}

/** Chance to finish with this supply now and the usual supplies after it. */
function curveFrom(view: View, index: number, short: number, supply: Supply): Curve {
  const {usual, open, claims} = view.plans[index]!;
  const {time, curves} = view;
  const finish = claims ? FINISH_CALLS : 0;
  const calls = Math.round((short === 1 ? supply.tiles * finish : open ? supply.calls : 0) * 2);
  const key = ((index * 16 + short) * 200 + supply.tiles) * 1000 + calls;
  let curve = curves.get(key);
  if (!curve) {
    const chance = perTurn({tiles: supply.tiles, calls: calls / 2}, time.unseenTotal);
    if (short === 1) curve = stepBefore(chance, null, time);
    else {
      const improves = improving(supply.tiles, usually(usual, short));
      curve = stepBefore(chance, usualCurve(view, index, short - 1), time, improves > 0 ? usualCurve(view, index, short) : null, improves);
    }
    curves.set(key, curve);
  }
  return curve;
}

/** The same with the usual supply at every step. */
function usualCurve(view: View, index: number, short: number): Curve {
  const {time, curves, plans} = view;
  const {usual, build, claims} = plans[index]!;
  const key = -(index * 16 + short);
  let curve = curves.get(key);
  if (!curve) {
    const tiles = usually(usual, short);
    const calls = tiles * (short > 1 ? build : claims ? FINISH_CALLS : 0);
    curve = stepBefore(perTurn({tiles, calls}, time.unseenTotal), short > 1 ? usualCurve(view, index, short - 1) : null, time);
    curves.set(key, curve);
  }
  return curve;
}

/** One number per kind, so that a hand can be recognised by a sum. */
const PRINT = Float64Array.from({length: PLAIN_KINDS}, (_, kind) => Math.floor(((Math.sqrt(kind + 2) * 7919) % 1) * 2 ** 45));

/** Replaces the rough chance by one that counts what is really left after each helpful tile and the best throw. */
function lookAhead(view: View, judged: Judged, look: PlanLook): void {
  if (look.missing > SHARP) return;
  const {time} = view;
  const {route, open, usual} = view.plans[look.index]!;
  let found = judged.branches.get(route);
  if (!found) judged.branches.set(route, (found = branchesOf(view, judged, route, look)));
  const branches = found.map(branch => ({
    weight: branch.drawn + (open ? branch.called : 0),
    after: curveFrom(view, look.index, look.missing - 1, open ? branch.open : branch.closed),
  }));
  const chance = perTurn({tiles: look.supply.tiles, calls: open ? look.supply.calls : 0}, time.unseenTotal);
  const improves = improving(look.supply.tiles, usually(usual, look.missing));
  const better = improves > 0 ? usualCurve(view, look.index, look.missing) : null;
  look.chance = stepBefore(chance, blend(branches, time.draws + 1), time, better, improves)[0]!;
}

function branchesOf(view: View, {counts, caps, sets}: Judged, route: Route, look: PlanLook): Branch[] {
  const {unseen} = view;
  const met = view.met.get(route)!;
  let print = 0;
  for (let kind = 0; kind < PLAIN_KINDS; kind++) print += counts[kind]! * PRINT[kind]!;
  const wanted = look.missing - 1;
  return look.helps.map(kind => {
    const called = unseen[kind]! * callsFor(route, counts, kind);
    let closed: Supply = {tiles: 0, calls: 0};
    let open = closed;
    counts[kind]! += 1;
    unseen[kind]! -= 1;
    for (const out of throwsLeaving(wanted, counts, caps, sets, route)) {
      const code = print + PRINT[kind]! - PRINT[out]!;
      let supply = met.get(code);
      if (!supply) {
        counts[out]! -= 1;
        caps[out]! -= 1;
        met.set(code, (supply = supplyOf(route, helpful(counts, caps, sets, route), counts, unseen)));
        counts[out]! += 1;
        caps[out]! += 1;
      }
      if (supply.tiles > closed.tiles) closed = supply;
      // The winning tile may be called whatever its shape.
      if (wanted === 1 ? supply.tiles > open.tiles : supply.tiles + supply.calls > open.tiles + open.calls) open = supply;
    }
    counts[kind]! -= 1;
    unseen[kind]! += 1;
    return {drawn: unseen[kind]!, called, closed, open};
  });
}

/** Settles on a plan, and counts what the other plans add. */
function weigh(view: View, {ready, plans}: Judged): Look {
  const {unseen} = view;
  let best: PlanLook | null = null;
  let most = 0;
  // Ways to finish the same route do not add up, only different routes do.
  const routes = new Map<Route, number>();
  for (const look of plans) {
    const value = look.worth * look.chance;
    const {route} = view.plans[look.index]!;
    routes.set(route, Math.max(routes.get(route) ?? 0, value));
    if (!best || value > most || (value === most && look.missing < best.missing)) [best, most] = [look, value];
  }
  let any = 0;
  let cubes = 0;
  for (const [route, value] of routes) {
    // Where every finished hand wins, "any hand" already contains the others.
    if (Object.keys(route).length === 0 && anyHandWins(view.state.house)) any = value;
    else cubes += value ** 3;
  }
  // Plans share tiles, so they support each other, but not in full.
  const planned = Math.max(any, Math.cbrt(cubes));
  if (ready && ready.value > 0) {
    const {info} = ready;
    return {
      away: 0, helps: info.waits.map(({kind, left}) => ({kind, left})), total: info.left, plan: '', ready: info,
      value: Math.max(ready.value, planned) + (1 - ready.chance) * CHANGE_OF_PLAN * Math.min(ready.value, planned),
    };
  }
  if (!best) {
    return ready
      ? {away: 0, helps: ready.info.waits.map(({kind, left}) => ({kind, left})), total: ready.info.left, plan: '', ready: ready.info, value: 0}
      : {away: IMPOSSIBLE, helps: [], total: 0, plan: '', value: 0, ready: null};
  }
  const plan = view.plans[best.index]!;
  const helps = tileCounts(best.helps, unseen);
  return {
    away: best.missing - 1, helps, total: sum(helps), plan: plan.label, ready: null,
    // Keep a tiny pull towards speed when nothing can score.
    value: planned + 0.001 / best.missing,
    ...(plan.route.allow ? {allow: plan.route.allow} : {}),
    ...(ready ? {stuck: ready.info.problem!} : {}),
  };
}

export function capsFor(counts: Uint8Array, unseen: Uint8Array): Uint8Array {
  const caps = new Uint8Array(PLAIN_KINDS);
  for (let kind = 0; kind < PLAIN_KINDS; kind++) caps[kind] = Math.min(4, counts[kind]! + unseen[kind]!);
  return caps;
}

const READY_ROUTES: Record<'hk' | 'riichi', Route[]> = {
  hk: [{}, {orphans: true}],
  riichi: [{}, {pairs: true}, {orphans: true}],
};

function readyInfo(
  view: View, hand: Hand, counts: Uint8Array, caps: Uint8Array, sets: number, mine: ReadonlySet<Kind>,
): Ready | null {
  const {state, unseen} = view;
  const {house, card} = state;
  const kinds = new Set<Kind>();
  for (const route of READY_ROUTES[house.rules as 'hk' | 'riichi']) {
    if (route.orphans && hand.melds.length > 0) continue;
    if (missing(counts, caps, sets, route) === 1) for (const kind of helpful(counts, caps, sets, route)) kinds.add(kind);
  }
  if (kinds.size === 0) return null;
  const riichiRules = house.rules === 'riichi';
  const closed = hand.melds.every(meld => meld.type === 'ckong');
  const needsRiichi = riichiRules && closed && !state.riichi;
  // A winning tile I threw counts even when no copy of it is left.
  const furiten = riichiRules && (state.missedWin || standing(house.rules, card, hand).waits.some(kind => mine.has(kind)));
  const riichi = needsRiichi ? 1 : state.riichi;
  const waits: Wait[] = [];
  for (const {kind, left} of tileCounts([...kinds], unseen)) {
    const base = {drawnAfter: 'none' as const, lastTile: false};
    const onDiscard = scoreWin(house, card, hand, {...winNow({...state, ...base}, kind, 'discard'), riichi, heavenly: false, earthly: false});
    const drawn = scoreWin(house, card, hand, {...winNow({...state, ...base}, kind, 'self'), riichi, heavenly: false, earthly: false});
    if (!onDiscard || !drawn) continue;
    const canTake = onDiscard.ok && !furiten;
    const points = canTake ? onDiscard.points * 0.65 + drawn.points * 0.35 : drawn.ok ? drawn.points : 0;
    const worth = appeal(points * (riichi ? RIICHI_LUCK : 1), house);
    waits.push({kind, left, score: canTake ? onDiscard : drawn, claimed: onDiscard.units, onDiscard: canTake, worth});
  }
  if (waits.length === 0) return null;
  waits.sort((a, b) => a.kind - b.kind);
  // Tiles that may not be declared are no winning tiles, as long as others are.
  const usable = waits.filter(wait => wait.worth > 0);
  const shown = usable.length > 0 ? usable : waits;
  const problem = readyProblem(shown, furiten, house.minFaan, riichiRules);
  return {waits: shown, left: sum(shown), furiten, needsRiichi, ...(problem ? {problem} : {})};
}

function readyProblem(waits: Wait[], furiten: boolean, minFaan: number, riichiRules: boolean): string | undefined {
  if (waits.some(wait => wait.onDiscard)) return undefined;
  if (waits.every(wait => !wait.score.ok)) return waits.reduce((a, b) => (b.score.units > a.score.units ? b : a)).score.problem;
  if (furiten) return 'Furiten: only a self-draw wins';
  const claimed = Math.max(...waits.map(wait => wait.claimed));
  return riichiRules ? 'No yaku: only a self-draw wins' : `Self-draw only: ${claimed} faan, need ${minFaan}`;
}

export function myThrown(state: TableState): Set<Kind> {
  return new Set(state.discards.filter(entry => entry.seat === 0).map(entry => kindOf(entry.tile)));
}
