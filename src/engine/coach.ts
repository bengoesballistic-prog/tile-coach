import {anyHandWins} from './chance.ts';
import {riskMeter, type Risk} from './danger.ts';
import {IMPOSSIBLE} from './distance.ts';
import {lookAfterEach, lookStandard, myThrown, viewOf, type Look, type Ready, type TileCount, type View} from './look.ts';
import {lookAmerican, shapesOf, type AmericanLook, type LineLook} from './lookAmerican.ts';
import {because, tilesLeft, words} from './reasons.ts';
import {standing} from './ready.ts';
import {act, claimOptions, drawsLeft, lastDiscard, selfDrawnWin, swapOptions, type Claim, type TableState} from './table.ts';
import {countKinds, EAST, isOrphan, JOKER, kindOf, PLAIN_KINDS, RED, shortName, sortTiles, tileName} from './tiles.ts';
import type {Hand, HouseRules, Kind, Rel, RuleSet, Score, Tile} from './types.ts';

export {words};
export type {Ready, Risk, TileCount};

/** One tile I could throw and what the hand looks like afterwards. */
export interface Option extends Look {
  tile: Tile;
  risk: Risk;
  /** Value of the hand after the discard, less what the discard risks. */
  net: number;
}

export interface Advice {
  /** Null while waiting, or when the hand is already won. */
  best: Option | null;
  /** Every different discard, best first. */
  options: Option[];
  away: number;
  helps: TileCount[];
  total: number;
  /** "mixed bamboo", or the card line; empty for a plain hand. */
  plan: string;
  ready: Ready | null;
  /** Ready in shape but it may not be declared: "Only 2 faan, need 3". */
  stuck?: string;
  /** The hand is complete right now. */
  win: {score: Score; tile: Tile} | null;
  reason: string;
  nudge: string;
  risk: Risk;
  /** American: the closest hands on the card. */
  lines: LineLook[];
  /** American: a joker on the table worth taking before I throw. */
  swap: Swap | null;
}

/** Trades my tile for the joker in somebody's exposure. */
export interface Swap {
  seat: Rel;
  meld: number;
  tile: Tile;
}

export interface Feedback {
  good: boolean;
  text: string;
  why: string;
  /** How much the discard gave away; about 1 for a serious mistake. */
  cost: number;
}

export interface ClaimAdvice {
  verdict: 'take' | 'pass';
  best: Claim | null;
  reason: string;
  nudge: string;
  /** Distance and discard if the best claim is taken. */
  after: Option | null;
}

/** Showing a set gives information and freedom away, so it has to be clearly better: by this much. */
const WORTH_SHOWING = 1.15;
/** Where every finished hand wins, or only my card counts, a call that brings it closer costs little. */
const WORTH_HURRYING = 0.8;
/** The same when the claim brings the hand no closer. */
const WORTH_REBUILDING = 1.35;
/** Below this a hand is only kept for its shape: it cannot be declared. */
const HOPELESS = 0.01;
const NO_RISK: Risk = {level: 'safe', chance: 0, cost: 0};
const SCALE: Record<RuleSet, number> = {hk: 10, riichi: 2000, american: 15};

const remembered = new WeakMap<TableState, Advice>();

export function advise(state: TableState): Advice {
  let advice = remembered.get(state);
  if (!advice) remembered.set(state, (advice = work(state)));
  return advice;
}

function work(state: TableState): Advice {
  if (state.phase !== 'turn') return waiting(viewOf(state));
  // My next throw ends the furiten of a tile I let go by, except after riichi.
  const view = viewOf(state.riichi ? state : {...state, missedWin: false});
  const win = selfDrawnWin(state);
  const options = discardOptions(view, state.hand);
  const best = options[0] ?? null;
  if (win?.score.ok || !best) {
    return {...blank(), win, options, away: 0, reason: win?.score.ok ? 'Your hand is complete' : '', nudge: 'Look closely: is it complete?'};
  }
  const why = because({
    rules: state.house.rules, tile: best.tile, counts: countKinds(state.hand.concealed), unseen: view.unseen,
    ready: best.ready?.waits.some(wait => wait.worth > 0) ?? false, total: best.total, plan: best.plan, forSafety: gaveWayToSafety(best, options), risk: best.risk,
    unused: state.house.rules === 'american' && !usedByLines(view, state.hand, best),
    ...(best.allow ? {allow: best.allow} : {}),
  });
  const swap = bestSwap(state, best);
  const {away, helps, total, plan, ready, risk} = best;
  return {
    best, options, away, helps, total, plan, ready, risk, win, swap,
    ...(swap ? {reason: `Swap ${shortName(swap.tile, 'american')} for the joker first`, nudge: 'Look at the jokers on the table'} : why), ...(best.stuck ? {stuck: best.stuck} : {}),
    lines: (best as Option & Partial<AmericanLook>).lines ?? [],
  };
}

/** A joker is nearly always worth more than the tile it costs, unless that tile belongs to a pair I need. */
function bestSwap(state: TableState, best: Option): Swap | null {
  let found: Swap | null = null;
  let most = best.net;
  for (const swap of swapOptions(state)) {
    const after = act(state, {do: 'swap', seat: swap.seat, meld: swap.meld});
    const net = after.ok ? discardOptions(viewOf(after.state), after.state.hand)[0]?.net ?? 0 : 0;
    if (net > most) [found, most] = [swap, net];
  }
  return found;
}

const blank = (): Advice => ({
  best: null, options: [], away: IMPOSSIBLE, helps: [], total: 0, plan: '', ready: null, win: null,
  reason: '', nudge: '', risk: NO_RISK, lines: [], swap: null,
});

function waiting(view: View): Advice {
  const look = lookAt(view, view.state.hand, myThrown(view.state), true);
  const {away, helps, total, plan, ready} = look;
  return {
    ...blank(), away, helps, total, plan, ready, lines: (look as Partial<AmericanLook>).lines ?? [],
    ...(look.stuck ? {stuck: look.stuck} : {}),
  };
}

function lookAt(view: View, hand: Hand, thrown: ReadonlySet<Kind>, deep: boolean): Look {
  return view.state.house.rules === 'american'
    ? lookAmerican(view, hand, shapesOf(view, hand))
    : lookStandard(view, hand, thrown, deep);
}

/** All discards from a 14-tile hand, best first. */
function discardOptions(view: View, hand: Hand): Option[] {
  const {state} = view;
  const american = state.house.rules === 'american';
  const risks = riskMeter(state);
  const thrown = myThrown(state);
  const shapes = american ? shapesOf(view, hand) : [];
  const allowed = [...new Set(sortTiles(hand.concealed))].filter(tile => {
    if (state.riichi && state.drawn !== null) return tile === state.drawn;
    // Riichi has been pressed: only a tile that leaves me ready may be thrown now.
    if (state.declaring && standing(state.house.rules, state.card, without(hand, tile)).away !== 0) return false;
    return !state.forbidden.includes(kindOf(tile));
  });
  const looks = american
    ? allowed.map(tile => lookAmerican(view, without(hand, tile), shapes))
    : lookAfterEach(view, hand, allowed, thrown);
  const options = allowed
    .map((tile, index): Option => {
      const look = looks[index]!;
      const risk = risks(kindOf(tile));
      return {...look, tile, risk, net: look.value - risk.cost};
    })
    .sort((a, b) => b.net - a.net || a.away - b.away || b.total - a.total || worthKeeping(a.tile) - worthKeeping(b.tile));
  // A joker fits every line and cannot be called, but it never comes back. It goes last unless all else is dangerous.
  const joker = options.findIndex(option => option.tile === JOKER);
  if (joker >= 0 && options.some(option => option.tile !== JOKER && option.risk.level !== 'risky')) options.push(...options.splice(joker, 1));
  return options;
}

function without(hand: Hand, tile: Tile): Hand {
  const concealed = [...hand.concealed];
  concealed.splice(concealed.indexOf(tile), 1);
  return {...hand, concealed};
}

/** Ties: throw what is least useful in general. */
function worthKeeping(tile: Tile): number {
  const kind = kindOf(tile);
  if (kind === JOKER) return 99;
  if (tile !== kind) return 50;
  if (kind >= EAST) return kind >= RED ? 2 : 1;
  return 3 + Math.min(kind % 9, 8 - (kind % 9));
}

function gaveWayToSafety(best: Option, options: Option[]): boolean {
  return options.some(other =>
    other.value > best.value * 1.08 + 0.01 && other.risk.level !== 'safe' && best.risk.chance < other.risk.chance / 2);
}

function usedByLines(view: View, hand: Hand, best: Option): boolean {
  const lines = new Set((best as Option & Partial<AmericanLook>).lines?.map(entry => entry.line.id));
  const kind = kindOf(best.tile);
  return shapesOf(view, hand).some(shape => lines.has(shape.target.line.id) && shape.kinds.includes(kind)
    && shape.kinds[0] !== undefined && best.plan === shape.target.line.text);
}

/** Check level: what I think of the tile that was thrown. `state` is the table before the discard. */
export function feedback(state: TableState, advice: Advice, tile: Tile): Feedback {
  const {best} = advice;
  const {rules} = state.house;
  if (advice.win?.score.ok) return {good: false, text: 'That was a winning hand', why: 'You could have declared it', cost: 3};
  const mine = advice.options.find(option => option.tile === tile) ?? advice.options.find(option => kindOf(option.tile) === kindOf(tile));
  if (!best || !mine) return {good: true, text: 'Good throw', why: '', cost: 0};
  const cost = Math.max(0, best.net - mine.net) / SCALE[rules] + Math.max(0, mine.away - best.away) * 0.25;
  const close = kindOf(best.tile) === kindOf(tile) || cost < 0.03
    || (mine.away === best.away && mine.risk.level === best.risk.level && mine.net > best.net * 0.95 && mine.total >= best.total * 0.9);
  if (close) return {good: true, text: 'Good throw', why: advice.reason, cost: 0};
  return {good: false, text: `Better: ${shortName(best.tile, rules)}`, why: shortfall(best, mine), cost};
}

function shortfall(best: Option, mine: Option): string {
  if (mine.risk.level === 'risky' && best.risk.level !== 'risky') return `Risky: ${mine.risk.why ?? 'it could win'}`.slice(0, 60);
  if (mine.away > best.away) {
    const steps = mine.away - best.away;
    return steps === 1 ? 'One step further from ready' : `${steps} steps further from ready`;
  }
  if (mine.plan !== best.plan && best.plan && words(best.plan) <= 3) return `Gives up ${best.plan}`;
  if (mine.total < best.total) return `${best.total - mine.total} fewer helpful tiles`;
  if (mine.ready?.problem && !best.ready?.problem) return 'Leaves a hand that cannot win';
  return 'Leads to a weaker hand';
}

/** Somebody threw a tile I can use. */
export function adviseClaim(state: TableState): ClaimAdvice {
  const last = lastDiscard(state);
  const pass: ClaimAdvice = {verdict: 'pass', best: null, reason: 'Nothing here helps you', nudge: 'You may let this go', after: null};
  if (state.phase !== 'claim' || !last) return pass;
  const claims = claimOptions(state, last.seat, last.tile);
  const win = claims.find(claim => claim.type === 'win');
  if (win) return {verdict: 'take', best: win, reason: 'This tile wins the hand', nudge: 'Look closely at this one', after: null};

  const view = viewOf(state);
  const now = lookAt(view, state.hand, myThrown(state), true);
  let best: {claim: Claim; option: Option; options: Option[]; net: number} | null = null;
  for (const claim of claims) {
    const options = afterClaim(state, claim);
    const option = options[0];
    if (!option) continue;
    const net = option.net * (claim.type === 'kong' && state.house.rules !== 'american' ? 1.05 : 1);
    if (!best || net > best.net) best = {claim, option, options, net};
  }
  if (!best) return pass;
  const {claim, option, options} = best;
  const enough = option.away >= now.away ? WORTH_REBUILDING : anyHandWins(state.house) || state.house.rules === 'american' ? WORTH_HURRYING : WORTH_SHOWING;
  if (best.net > now.value * enough + 0.01) {
    return {verdict: 'take', best: claim, after: option, reason: whyTake(state, claim, option, now), nudge: 'This one could speed you up'};
  }
  return {verdict: 'pass', best: claim, after: option, reason: whyPass(state, claim, options, now), nudge: 'Think about what you give up'};
}

/** The table once I have taken the tile, with the throws that are not allowed right after it. */
function withClaim(state: TableState, claim: Claim): TableState | null {
  const taken = act(state, {do: 'claim', claim});
  return taken.ok ? taken.state : null;
}

/** What I could throw after taking the tile, best first; a kong draws another tile before that. */
function afterClaim(state: TableState, claim: Claim): Option[] {
  const taken = withClaim(state, claim);
  if (!taken) return [];
  // The plans depend on which sets are open, so the view is built for the new hand.
  const view = viewOf(taken);
  if (taken.phase === 'turn') return discardOptions(view, taken.hand);
  const look = lookAt(view, taken.hand, myThrown(taken), true);
  return [{...look, tile: claim.tile, risk: NO_RISK, net: look.value}];
}

function whyTake(state: TableState, claim: Claim, after: Option, now: Look): string {
  if (after.away === 0 && after.ready?.problem) return 'Ready, but only your own draw wins';
  if (after.away === 0 && now.away > 0) return `Makes you ready: ${tilesLeft(after.total, 'winning')}`;
  const kind = kindOf(claim.tile);
  const {house, hand} = state;
  const held = hand.concealed.filter(tile => kindOf(tile) === kind).length;
  // With three in hand the set already counts.
  if (house.rules !== 'american' && isValued(house, kind) && claim.type !== 'chow' && held === 2) {
    if (house.rules === 'hk') return 'Adds a sure faan';
    return hand.melds.some(meld => meld.type !== 'chow' && isValued(house, kindOf(meld.tiles[0]!))) ? 'Adds one more han' : 'Gives you a yaku';
  }
  if (after.away < now.away) return 'One step closer to ready';
  return after.plan && words(after.plan) <= 2 ? `Fits your ${after.plan} hand` : 'Keeps your best hand moving';
}

const isValued = (house: HouseRules, kind: Kind) =>
  (kind >= RED && kind < PLAIN_KINDS) || kind === EAST + house.seat || kind === EAST + house.round;

function whyPass(state: TableState, claim: Claim, options: Option[], now: Look): string {
  const after = options[0]!;
  if (gaveWayToSafety(after, options)) return 'The throw after it is too risky';
  const {house, hand, card} = state;
  const {hand: taken, forbidden, phase} = withClaim(state, claim)!;
  const shapes = phase === 'turn'
    ? [...new Set(taken.concealed)].filter(tile => !forbidden.includes(kindOf(tile))).map(tile => standing(house.rules, card, without(taken, tile)).away)
    : [standing(house.rules, card, taken).away];
  const quickest = Math.min(...shapes);
  const closer = quickest < standing(house.rules, card, hand).away;
  const open = hand.melds.some(meld => meld.type !== 'ckong');
  if (house.rules !== 'american') {
    if (after.ready?.problem !== undefined || after.value < HOPELESS) {
      if (after.away >= drawsLeft(state)) return 'Too few turns are left for it';
      if (house.rules === 'hk') return 'Would score under your minimum';
      if (after.ready?.furiten) return 'Furiten: only a self-draw wins';
      return open ? 'Your open hand would lack a yaku' : 'No yaku if you open';
    }
    if (closer && after.away > quickest) {
      if (house.rules === 'hk') return 'The quick way scores too little';
      if (!hasYaku(house, taken)) return 'The quick way has no yaku';
    }
  }
  if (!closer && after.away >= now.away) return 'It brings you no closer';
  if (open) return 'Closer, but to a weaker hand';
  return house.rules === 'riichi' ? 'Stay closed and aim for riichi' : 'Better to keep your hand hidden';
}

/** Holds or can still make a pung that is a yaku by itself, or is one throw from only middle tiles. */
function hasYaku(house: HouseRules, hand: Hand): boolean {
  const shown = hand.melds.flatMap(meld => meld.tiles).map(kindOf);
  if (!shown.some(isOrphan) && hand.concealed.filter(tile => isOrphan(kindOf(tile))).length <= 1) return true;
  const counts = countKinds([...hand.concealed, ...shown]);
  return counts.some((count, kind) => count >= 2 && isValued(house, kind));
}

/** Spoken summary for screen readers. */
export function describe(advice: Advice, rules: RuleSet): string {
  if (advice.win?.score.ok) return 'You have won.';
  const distance = advice.away === 0 ? 'Ready.' : `${advice.away} from ready.`;
  return advice.best ? `Throw ${tileName(advice.best.tile, rules)}. ${distance} ${advice.reason}.` : distance;
}
