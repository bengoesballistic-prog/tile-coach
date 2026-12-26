import {describe, expect, test} from 'vitest';
import type {CardLine} from '../src/engine/american.ts';
import {advise, adviseClaim} from '../src/engine/coach.ts';
import {newPractice, play, step, tilesInPlay, type Practice} from '../src/engine/practice.ts';
import {worstDiscards} from '../src/engine/review.ts';
import {copiesOf, countKinds, kindOf} from '../src/engine/tiles.ts';
import type {HouseRules, RuleSet, Wind} from '../src/engine/types.ts';

const CARD: CardLine[] = [
  {id: 'A', text: 'FF 111a 4444a 77b DDDb', slide: false, concealed: false, value: 25},
  {id: 'C', text: 'FF 22a 555a 8888a DDDa', slide: true, concealed: false, value: 30},
  {id: 'E', text: '111a 444a 777b DDDb FF', slide: false, concealed: false, value: 25},
  {id: 'F', text: '2222a 5555b 88c RRR F', slide: false, concealed: false, value: 35},
];
const house = (rules: RuleSet, seat: Wind = 1, minFaan = 3): HouseRules => ({rules, seat, round: 0, minFaan, redFives: true});
const start = (rules: RuleSet, seed: number, minFaan = 3) =>
  newPractice(house(rules, (seed % 4) as Wind, minFaan), rules === 'american' ? CARD : [], seed);

/** Plays my seat with the coach's own advice until the hand ends. */
function finish(p: Practice, check?: (p: Practice) => void): Practice {
  for (let guard = 0; guard < 2000 && p.table.phase !== 'over'; guard++) {
    check?.(p);
    const {table} = p;
    if (table.phase === 'turn') {
      const advice = advise(table);
      p = advice.win?.score.ok ? play(p, {do: 'win'}) : play(p, {do: 'discard', tile: advice.best!.tile});
    } else if (table.phase === 'claim') {
      const claim = adviseClaim(table);
      p = claim.verdict === 'take' ? play(p, {do: 'claim', claim: claim.best!}) : play(p, {do: 'pass'});
    } else {
      p = step(p);
    }
  }
  return p;
}

describe.each(['hk', 'riichi', 'american'] as const)('%s practice', rules => {
  test('30 hands finish, and every tile of the set is accounted for at every step', () => {
    let wins = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const over = finish(start(rules, seed), p => {
        const all = countKinds(tilesInPlay(p));
        all.forEach((count, kind) => {
          const expected = kind === 34 && rules === 'hk' ? 8 : copiesOf(kind, rules);
          expect(count, `kind ${kind}`).toBe(expected);
        });
      });
      expect(over.table.phase).toBe('over');
      if (over.table.result!.winner !== null) wins++;
    }
    expect(wins).toBeGreaterThan(5);
  });

  test('a winner always has a hand that may be declared', () => {
    for (let seed = 100; seed < 130; seed++) {
      const {result} = finish(start(rules, seed)).table;
      if (result!.winner !== null) expect(result!.score!.ok).toBe(true);
    }
  });

  test('the same seed deals the same hand', () => {
    expect(start(rules, 7).table.hand).toEqual(start(rules, 7).table.hand);
    expect(start(rules, 7).table.hand).not.toEqual(start(rules, 8).table.hand);
  });
});

test('what I see never includes hidden tiles', () => {
  for (let seed = 1; seed < 12; seed++) {
    finish(start('riichi', seed), p => {
      const shown = JSON.stringify(p.table);
      expect(shown).not.toContain('"wall"');
      expect(p.table.others.every(other => !('concealed' in other))).toBe(true);
    });
  }
});

test('computer players decide without looking at hidden tiles', () => {
  // Shuffling what a player cannot see must not change what they do.
  const p = start('hk', 5);
  const once = step(p);
  const twice = step({...p, wall: [...p.wall.slice(0, -1).reverse(), p.wall[p.wall.length - 1]!]});
  expect(once.table.discards).toEqual(twice.table.discards);
});

describe('review', () => {
  test('lists my costliest discards first, three at most, only real mistakes', () => {
    // Throw badly on purpose: always the lowest-ranked tile.
    let p = start('riichi', 12);
    for (let guard = 0; guard < 2000 && p.table.phase !== 'over'; guard++) {
      if (p.table.phase === 'turn') {
        const {options} = advise(p.table);
        p = play(p, {do: 'discard', tile: options[options.length - 1]!.tile});
      } else if (p.table.phase === 'claim') p = play(p, {do: 'pass'});
      else p = step(p);
    }
    const worst = worstDiscards(p.decisions, 3);
    expect(worst).toHaveLength(3);
    expect(worst.map(w => w.cost)).toEqual([...worst.map(w => w.cost)].sort((a, b) => b - a));
    for (const entry of worst) {
      expect(entry.cost).toBeGreaterThan(0);
      expect(entry.table.hand.concealed).toContain(entry.thrown);
      expect(kindOf(entry.better)).not.toBe(kindOf(entry.thrown));
      expect(entry.why.length).toBeGreaterThan(0);
    }
  });

  test('perfect play leaves nothing to review', () => {
    expect(worstDiscards(finish(start('riichi', 12)).decisions, 3)).toEqual([]);
  });
});

test('a practice hand survives being saved and loaded', () => {
  let p = start('hk', 21);
  for (let i = 0; i < 6 && p.table.phase === 'wait'; i++) p = step(p);
  const loaded = JSON.parse(JSON.stringify(p)) as Practice;
  expect(finish(loaded).table.result).toEqual(finish(p).table.result);
});
