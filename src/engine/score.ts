import {expandCard, scoreAmerican, type CardLine, type Target} from './american.ts';
import {scoreHk} from './hk.ts';
import {scoreRiichi} from './riichi.ts';
import type {Hand, HouseRules, Score, Win} from './types.ts';

const expanded = new WeakMap<readonly CardLine[], Target[]>();

/** Every concrete hand on the wearer's card. Worked out once per card. */
export function targetsOf(card: readonly CardLine[]): Target[] {
  let targets = expanded.get(card);
  if (!targets) expanded.set(card, (targets = expandCard(card)));
  return targets;
}

/** Scores a finished hand under the table's rules; null when the tile does not finish it. */
export function scoreWin(house: HouseRules, card: readonly CardLine[], hand: Hand, win: Win): Score | null {
  if (house.rules === 'hk') return scoreHk(hand, win, house);
  if (house.rules === 'riichi') return scoreRiichi(hand, win, house);
  return scoreAmerican(hand, win, targetsOf(card));
}

/** "5 faan · 24 points", "3 han 40 fu · 5200", "25 points". */
export function scoreLabel(score: Score, house: HouseRules): string {
  if (house.rules === 'american') return `${score.units} points`;
  const paid = score.pay.discarder ?? score.points;
  if (house.rules === 'hk') return `${score.units} faan · ${paid} points`;
  if (score.units >= 13) return `Yakuman · ${paid}`;
  return `${score.units} han ${score.fu} fu · ${paid}`;
}

/** One label for several winning tiles: "3 to 10 faan · 8 to 128 points". */
export function scoreRange(scores: readonly Score[], house: HouseRules): string {
  const sorted = [...scores].sort((a, b) => a.points - b.points || a.units - b.units);
  const [low, high] = [sorted[0]!, sorted[sorted.length - 1]!];
  if (scoreLabel(low, house) === scoreLabel(high, house)) return scoreLabel(low, house);
  const range = (value: (score: Score) => number) => (value(low) === value(high) ? `${value(low)}` : `${value(low)} to ${value(high)}`);
  if (house.rules === 'american') return `${range(score => score.units)} points`;
  const paid = range(score => score.pay.discarder ?? score.points);
  return house.rules === 'hk' ? `${range(score => score.units)} faan · ${paid} points` : `${range(score => score.units)} han · ${paid}`;
}
