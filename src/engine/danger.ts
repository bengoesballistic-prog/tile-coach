import {shapesFor, type Shape} from './american.ts';
import {anyHandWins} from './chance.ts';
import {targetsOf} from './score.ts';
import {isSuited, JOKER, kindOf, PLAIN_KINDS, RED, suitName, suitOf} from './tiles.ts';
import {unseen as unseenOf, type Opponent, type TableState} from './table.ts';
import type {HouseRules, Kind, Rel, RuleSet} from './types.ts';

/** How likely a discard is to be the tile somebody is waiting for. */

export interface Risk {
  level: 'safe' | 'caution' | 'risky';
  /** Chance of paying for this discard. */
  chance: number;
  /** Expected cost, on the scale of what a win is worth (`appeal`). */
  cost: number;
  why?: string;
}

interface Threat {
  seat: Rel;
  /** Chance that this player is ready. */
  ready: number;
  riichi: boolean;
  /** Suit they seem to collect, or -1. */
  suit: number;
  dragons: number;
  melds: number;
  thrown: Set<Kind>;
  /** Thrown by anyone since their riichi or, otherwise, since their last turn. */
  passed: Set<Kind>;
  /** What paying them costs. Winning matters more to the wearer than paying, so it is less than the bare points. */
  loss: number;
  /** American: how often the lines they can still make use each kind. */
  wanted: Float32Array | null;
}

export const SEAT_NAMES = ['You', 'Right', 'Across', 'Left'] as const;

const RISKY = 0.08;
const CAUTION = 0.04;

export type RiskMeter = (kind: Kind) => Risk;

export function riskMeter(state: TableState): RiskMeter {
  const unseen = unseenOf(state);
  const threats = ([1, 2, 3] as const).map(seat => threatOf(state, seat));
  const known = new Map<Kind, Risk>();
  return kind => {
    let risk = known.get(kind);
    if (!risk) known.set(kind, (risk = measure(state, threats, unseen, kind)));
    return risk;
  };
}

/** Rows by turn, three turns to a step: how often a player who shows nothing is ready. */
const QUIET: Record<RuleSet, readonly number[]> = {
  hk: [0.01, 0.01, 0.02, 0.04, 0.07, 0.11, 0.15, 0.18],
  riichi: [0.01, 0.01, 0.01, 0.01, 0.02, 0.02, 0.03, 0.03],
  american: [0, 0, 0.01, 0.02, 0.04, 0.06, 0.09, 0.12],
};
/** What each shown set adds early and late in the hand. Measured in practice games, a little higher for real players. */
const SHOWN: Record<RuleSet, {early: readonly number[]; late: readonly number[]}> = {
  hk: {early: [0, 0, 0.02, 0.2, 0.9], late: [0, 0.01, 0.06, 0.3, 0.9]},
  riichi: {early: [0, 0.01, 0.04, 0.25, 0.95], late: [0, 0.1, 0.25, 0.55, 0.95]},
  american: {early: [0, 0.01, 0.08, 0.5, 0.95], late: [0, 0.05, 0.2, 0.6, 0.95]},
};
/** Closed Riichi players who will have called riichi by then. */
const WILL_CALL = [0, 0, 0.02, 0.06, 0.1, 0.15, 0.2, 0.24];
/** Without a minimum everybody is ready this much more often. */
const HURRY = 1.8;
/** Chance that a ready player wins in one round. */
const WINS = 0.19;

/** Chance that this player is ready at a turn of the hand. */
function readyAt({rules, minFaan}: HouseRules, {riichi, melds}: Opponent, turn: number): number {
  if (riichi) return 1;
  const step = Math.min(QUIET[rules].length - 1, Math.floor(turn / 3));
  const {early, late} = SHOWN[rules];
  const sets = Math.min(4, melds.length);
  const grown = Math.min(1, turn / 15);
  const usual = QUIET[rules][step]! + early[sets]! * (1 - grown) + late[sets]! * grown;
  return Math.min(0.97, anyHandWins({rules, minFaan}) ? usual * HURRY : usual);
}

/** Chance that another player ends the hand, for each of the coming turns. */
export function hazardOf(state: TableState, draws: number): number[] {
  const {rules} = state.house;
  return Array.from({length: Math.max(1, draws)}, (_, ahead) => {
    const turn = state.turns + ahead;
    let lasts = 1;
    for (const seat of [1, 2, 3]) {
      const other = state.others[seat]!;
      const calls = rules === 'riichi' && !other.riichi && ahead > 0 ? WILL_CALL[Math.min(WILL_CALL.length - 1, Math.floor(turn / 3))]! : 0;
      lasts *= 1 - Math.min(1, readyAt(state.house, other, turn) + calls) * WINS;
    }
    return 1 - lasts;
  });
}

function threatOf(state: TableState, seat: Rel): Threat {
  const other = state.others[seat]!;
  const {rules} = state.house;
  const melds = other.melds.length;
  const kinds = other.melds.flatMap(meld => meld.tiles).map(kindOf).filter(kind => kind !== JOKER);
  const suits = new Set(kinds.filter(isSuited).map(suitOf));
  const dragons = other.melds.filter(meld => kindOf(meld.tiles[0]!) >= RED && kindOf(meld.tiles[0]!) < PLAIN_KINDS).length;
  const suit = melds >= 2 && suits.size === 1 && rules !== 'american' ? [...suits][0]! : -1;
  const own = state.discards.map((entry, index) => ({...entry, index})).filter(entry => entry.seat === seat);
  const lastOwn = own[own.length - 1]?.index ?? state.discards.length;
  const since = other.riichi ? riichiAt(own.map(entry => entry.index), other.since ?? 0) : lastOwn;
  const dealer = (state.house.seat + seat) % 4 === 0;
  return {
    seat,
    ready: readyAt(state.house, other, state.turns),
    riichi: other.riichi,
    suit,
    dragons,
    melds,
    thrown: new Set(own.map(entry => kindOf(entry.tile))),
    passed: new Set(state.discards.slice(since).map(entry => kindOf(entry.tile))),
    loss: rules === 'hk' ? (suit >= 0 || dragons >= 2 ? 10 : 4)
      : rules === 'american' ? 40
        : (other.riichi ? 6000 : 4500) * (dealer ? 1.5 : 1),
    wanted: rules === 'american' && melds > 0 ? wantedBy(shapesFor(targetsOf(state.card), other.melds)) : null,
  };
}

/**
 * Where in the discards the riichi was called. It may have been logged a few throws late, and the tile it
 * came with may be missing; only what was thrown after it is known to be safe.
 */
function riichiAt(own: readonly number[], since: number): number {
  const after = own.find(index => index >= since);
  if (after !== undefined) return after;
  const before = own[own.length - 1];
  return before !== undefined && since - before <= 3 ? before : since;
}

/** Share of the lines still open to this player that need each kind. */
function wantedBy(shapes: readonly Shape[]): Float32Array {
  const wanted = new Float32Array(36);
  if (shapes.length === 0) return wanted;
  for (const shape of shapes) for (const kind of shape.kinds) wanted[kind]! += 1 / shapes.length;
  return wanted;
}

function measure(state: TableState, threats: readonly Threat[], unseen: Uint8Array, kind: Kind): Risk {
  if (kind === JOKER) return {level: 'safe', chance: 0, cost: 0};
  let safe = 1;
  let cost = 0;
  let worst: Threat | null = null;
  let worstChance = 0;
  for (const threat of threats) {
    const chance = threat.ready * hitChance(state, threat, unseen, kind);
    safe *= 1 - chance;
    cost += chance * threat.loss;
    if (chance > worstChance) [worst, worstChance] = [threat, chance];
  }
  const chance = 1 - safe;
  const level = chance >= RISKY ? 'risky' : chance >= CAUTION ? 'caution' : 'safe';
  return {level, chance, cost, ...(level !== 'safe' && worst ? {why: reasonFor(state, worst, kind)} : {})};
}

/** Chance that a ready player is waiting on exactly this kind. */
function hitChance(state: TableState, threat: Threat, unseen: Uint8Array, kind: Kind): number {
  const {rules} = state.house;
  if (rules === 'riichi' && threat.thrown.has(kind)) return 0;
  if (threat.riichi && threat.passed.has(kind)) return 0;
  const left = unseen[kind]!;
  if (rules === 'american') {
    if (threat.wanted) return Math.min(0.35, 0.02 + threat.wanted[kind]! * 0.3) * (left === 0 ? 0.5 : 1);
    return [0.02, 0.05, 0.08, 0.1][Math.min(3, left)]!;
  }
  // Waits by shape: a pair tile, two pairs, and runs from either side.
  let weight = (left >= 1 ? 0.5 : 0) + (left >= 2 ? 0.9 : 0);
  if (isSuited(kind)) {
    const rank = kind % 9;
    const both = (a: number, b: number) =>
      a >= 0 && b < 9 ? (unseen[kind - rank + a]! * unseen[kind - rank + b]!) / 12 : 0;
    const furiten = (other: number) => rules === 'riichi' && other >= 0 && other < 9 && threat.thrown.has(kind - rank + other);
    // (b, c) wins on both ends unless it sits at the edge or they threw the far end.
    weight += furiten(rank - 3) ? 0 : both(rank - 2, rank - 1) * (rank >= 3 ? 1.6 : 0.4);
    weight += furiten(rank + 3) ? 0 : both(rank + 1, rank + 2) * (rank <= 5 ? 1.6 : 0.4);
    weight += both(rank - 1, rank + 1) * 0.5;
  } else {
    weight *= 1.5;
  }
  let chance = weight * (rules === 'hk' ? 0.05 : 0.04);
  if (threat.suit >= 0) chance *= isSuited(kind) ? (suitOf(kind) === threat.suit ? 1.9 : 0.35) : 1.3;
  if (threat.dragons >= 2 && kind >= RED && left > 0) chance *= 3;
  if (rules === 'hk') {
    if (threat.passed.has(kind)) chance *= 0.2;
    else if (threat.thrown.has(kind)) chance *= 0.5;
  }
  return Math.min(0.4, chance);
}

function reasonFor(state: TableState, threat: Threat, kind: Kind): string {
  const name = SEAT_NAMES[threat.seat];
  if (threat.riichi) return `${name} called riichi`;
  if (threat.dragons >= 2 && kind >= RED) return `${name} has two dragon pungs`;
  if (threat.suit >= 0 && (suitOf(kind) === threat.suit || !isSuited(kind))) {
    return `${name} collects ${suitName(threat.suit, state.house.rules)}`;
  }
  if (threat.melds >= 2) return `${name} looks close to winning`;
  return 'Late, and few have been thrown';
}
