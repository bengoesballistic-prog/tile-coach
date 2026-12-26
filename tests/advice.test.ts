import {describe, expect, test} from 'vitest';
import type {CardLine} from '../src/engine/american.ts';
import {arrivals, perTurn, stepBefore, type Time} from '../src/engine/chance.ts';
import {advise, adviseClaim, type Option} from '../src/engine/coach.ts';
import {helpful, missing, throwsLeaving, type Route} from '../src/engine/distance.ts';
import {standing} from '../src/engine/ready.ts';
import {scoreRange, scoreWin} from '../src/engine/score.ts';
import {act, claimOptions, newTable, winNow, type Action, type TableState} from '../src/engine/table.ts';
import {EAST, formatTiles, JOKER, kindOf, parseTiles, PLAIN_KINDS, suitOf} from '../src/engine/tiles.ts';
import type {HouseRules, Rel, RuleSet, Tile, Wind} from '../src/engine/types.ts';
import {counts, fullCaps, random, shuffledWall} from './helpers.ts';

/** What the advice promises: closest first, ready is ready, only what can really be won, and true sentences. */

const CARD: CardLine[] = [
  {id: 'A', text: 'FF 111a 4444a 77b DDDb', slide: false, concealed: false, value: 25},
  {id: 'C', text: 'FF 22a 555a 8888a DDDa', slide: true, concealed: false, value: 30},
  {id: 'D', text: '44444a 777b 1111c NN', slide: false, concealed: false, value: 45},
  {id: 'S', text: '147a 258b 168c NN EE 0', slide: false, concealed: true, value: 60},
];
const house = (rules: RuleSet, extra: Partial<HouseRules> = {}): HouseRules =>
  ({rules, seat: 1, round: 0, minFaan: 3, redFives: true, ...extra});
const tile = (text: string, rules: RuleSet = 'hk') => parseTiles(text, rules)[0]!;
const names = (tiles: readonly Tile[]) => tiles.map(own => formatTiles([own]));

function play(state: TableState, ...actions: Action[]): TableState {
  for (const action of actions) {
    const result = act(state, action);
    if (!result.ok) throw new Error(`${action.do}: ${result.message}`);
    state = result.state;
    if (state.phase === 'claim' && action.do === 'seen' && actions.indexOf(action) < actions.length - 1) state = play(state, {do: 'pass'});
  }
  return state;
}
const deal = (rules: RuleSet, hand: string, extra: Partial<HouseRules> = {}, bonus: Tile[] = []) => play(
  newTable(house(rules, extra), rules === 'american' ? CARD : []),
  ...bonus.map((own): Action => ({do: 'add', tile: own})),
  ...parseTiles(hand, rules).map((own): Action => ({do: 'add', tile: own})),
  ...(rules === 'riichi' ? [{do: 'dora', tile: null} as Action] : []),
);
const draw = (state: TableState, text: string) => play(state, ...(state.who === 0 ? [] : [{do: 'who', seat: 0} as Action]), {do: 'draw', tile: tile(text, state.house.rules)});
const thrown = (state: TableState, seat: Rel, text: string) =>
  play(state, {do: 'who', seat}, {do: 'seen', seat, tile: tile(text, state.house.rules)});

/** A random hand on my turn, with some discards of the others on the table. */
function* turns(rules: RuleSet, count: number, seed: number, build?: (state: TableState) => TableState): Generator<TableState> {
  const next = random(seed);
  for (let made = 0; made < count;) {
    const wall = shuffledWall(next);
    if (rules === 'american') for (let i = 0; i < 8; i++) wall.splice(Math.floor(next() * wall.length), 0, 34, 35);
    let state = newTable(house(rules, {seat: Math.floor(next() * 3 + 1) as Wind}), rules === 'american' ? CARD : []);
    while (state.phase === 'deal') state = play(state, {do: 'add', tile: wall.pop()!});
    if (state.phase === 'dora') state = play(state, {do: 'dora', tile: null});
    for (let i = Math.floor(next() * 24); i > 0; i--) {
      if (state.phase === 'claim') state = play(state, {do: 'pass'});
      const seen = act(state, {do: 'seen', seat: (1 + (i % 3)) as Rel, tile: wall.pop()!});
      if (seen.ok) state = seen.state;
    }
    if (state.phase === 'claim') state = play(state, {do: 'pass'});
    const drawn = act({...state, who: 0, turns: Math.floor(next() * 10)}, {do: 'draw', tile: wall.pop()!});
    if (!drawn.ok) continue;
    made++;
    yield build ? build(drawn.state) : drawn.state;
  }
}
const after = ({hand}: TableState, own: Tile) => {
  const concealed = [...hand.concealed];
  concealed.splice(concealed.indexOf(own), 1);
  return {...hand, concealed};
};

describe('closer comes first', () => {
  test('many helpful tiles do not outweigh a step', () => {
    const state = deal('hk', '6788m2446s1366p13z', {seat: 0});
    const {best, options} = advise(state);
    expect(best!.away).toBe(Math.min(...options.map(option => option.away)));
    expect(best!.away).toBe(2);
  });

  test.each(['hk', 'riichi'] as const)('%s: on the same plan the suggestion hardly ever steps back', rules => {
    let back = 0;
    let all = 0;
    for (const state of turns(rules, 150, 71)) {
      const {best, options, win} = advise(state);
      if (!best || win?.score.ok) continue;
      all++;
      const closer = (option: Option) => option.plan === best.plan && option.away < best.away && option.risk.level === 'safe';
      if (options.some(closer)) back++;
    }
    expect(all).toBeGreaterThan(130);
    expect(back / all).toBeLessThan(0.04);
  });

  test('the curve falls with every turn and with every missing tile', () => {
    const time: Time = {unseenTotal: 90, draws: 14, hazard: [0.02]};
    const step = perTurn({tiles: 12, calls: 4}, time.unseenTotal);
    const one = stepBefore(step, null, time);
    const two = stepBefore(step, one, time);
    for (let turn = 0; turn < time.draws; turn++) {
      expect(one[turn]!).toBeGreaterThan(one[turn + 1]!);
      expect(one[turn]!).toBeGreaterThan(two[turn]!);
    }
    expect(arrivals(1.3, 4).reduce((sum, chance) => sum + chance, 0)).toBeCloseTo(1, 10);
  });
});

describe('a ready hand is shown as ready', () => {
  test('even when a bigger hand of one suit beckons', () => {
    const state = deal('hk', '12234555567m55z', {seat: 3}, [tile('4f')]);
    const {away, ready} = advise(state);
    expect(away).toBe(0);
    expect(names(ready!.waits.map(wait => wait.kind))).toContain('3m');
    expect(adviseClaim(thrown(state, 1, '3m')).best!.type).toBe('win');
  });

  test('and the suggestion does not throw it away', () => {
    const state = draw(thrown(deal('hk', '123345678999p7m'), 3, '1s'), '4z');
    const {best} = advise(state);
    expect(best!.away).toBe(0);
    expect(['7m', '4z']).toContain(formatTiles([best!.tile]));
  });

  test.each(['hk', 'riichi'] as const)('%s: exactly the tiles that may be declared are listed', rules => {
    const next = random(rules === 'hk' ? 5 : 6);
    let ready = 0;
    for (let i = 0; i < 4000 && ready < 60; i++) {
      const state = tidyHand(rules, next);
      const mine = new Set(standing(rules, [], state.hand).waits);
      if (mine.size === 0) continue;
      const may = (kind: number, by: 'self' | 'discard') =>
        scoreWin(state.house, [], state.hand, {...winNow(state, kind, by), riichi: rules === 'riichi' && state.hand.melds.length === 0 ? 1 : 0})?.ok;
      const wins = [...mine].filter(kind => may(kind, 'self'));
      if (wins.length === 0) continue;
      ready++;
      const advice = advise(state);
      expect(advice.away).toBe(0);
      expect(advice.ready!.waits.map(wait => wait.kind)).toEqual(wins.sort((a, b) => a - b));
      expect(advice.total).toBe(advice.ready!.waits.reduce((sum, wait) => sum + wait.left, 0));
      for (const wait of advice.ready!.waits) expect(wait.onDiscard).toBe(may(wait.kind, 'discard'));
    }
    expect(ready).toBe(60);
  });

  test('tiles that never reach the minimum are not counted', () => {
    const {ready, total} = advise(deal('hk', '123m456789s55p22z', {round: 1}, [tile('1f')]));
    expect(names(ready!.waits.map(wait => wait.kind))).toEqual(['2z']);
    expect(total).toBe(2);
  });

  test('tiles that only win on my own draw are marked, and the score covers what can be claimed', () => {
    const state = deal('hk', '888999m444s2223p');
    const {waits, left, problem} = advise(state).ready!;
    expect(waits.map(wait => [formatTiles([wait.kind]), wait.onDiscard])).toEqual([['1p', false], ['3p', true], ['4p', false]]);
    expect(left).toBe(11);
    expect(problem).toBeUndefined();
    expect(claimOptions(state, 1, tile('4p')).some(claim => claim.type === 'win')).toBe(false);
  });

  test('"Self-draw only" quotes the best discard', () => {
    const {ready} = advise(deal('hk', '567m2333567s456p', {seat: 2, round: 2}, [tile('4f')]));
    expect(ready!.problem).toBe('Self-draw only: 2 faan, need 3');
    expect(names(ready!.waits.map(wait => wait.kind))).toEqual(['1s', '4s']);
  });

  test('all thirteen sides of thirteen orphans', () => {
    expect(advise(deal('hk', '19m19s19p1234567z')).ready!.waits).toHaveLength(13);
  });

  test('one label for different scores', () => {
    const {waits} = advise(deal('hk', '123m456789s55p22z', {minFaan: 0, round: 1})).ready!;
    const scores = waits.map(wait => wait.score);
    const units = scores.map(score => score.units);
    expect(scoreRange(scores, house('hk'))).toContain(`${Math.min(...units)} to ${Math.max(...units)} faan`);
    expect(scoreRange([scores[0]!], house('hk'))).not.toContain(' to ');
  });
});

/** Thirteen tiles that are nearly sets: three finished ones and four loose tiles from one place. */
function tidyHand(rules: RuleSet, next: () => number): TableState {
  const used = new Uint8Array(PLAIN_KINDS);
  const take = (kinds: number[]) => {
    if (kinds.some(kind => used[kind]! + kinds.filter(own => own === kind).length > 4)) return [];
    for (const kind of kinds) used[kind]! += 1;
    return kinds;
  };
  const tiles: number[] = [];
  while (tiles.length < 9) {
    const kind = Math.floor(next() * PLAIN_KINDS);
    tiles.push(...take(kind < EAST && kind % 9 < 7 && next() < 0.7 ? [kind, kind + 1, kind + 2] : [kind, kind, kind]));
  }
  const pair = Math.floor(next() * PLAIN_KINDS);
  tiles.push(...take([pair, pair]));
  while (tiles.length < 13) tiles.push(...take([Math.floor(next() * EAST)]));
  let state = newTable(house(rules), []);
  for (const own of tiles) state = play(state, {do: 'add', tile: own});
  return state.phase === 'dora' ? play(state, {do: 'dora', tile: null}) : state;
}

describe('after pressing Riichi', () => {
  test('every suggested tile is accepted', () => {
    const next = random(12);
    let pressed = 0;
    while (pressed < 40) {
      const waiting = tidyHand('riichi', next);
      const drawn = act({...waiting, who: 0}, {do: 'draw', tile: Math.floor(next() * PLAIN_KINDS)});
      if (!drawn.ok) continue;
      const riichi = act(drawn.state, {do: 'riichi'});
      if (!riichi.ok) continue;
      pressed++;
      const {options, best} = advise(riichi.state);
      if (!best) continue;
      for (const option of options) expect(act(riichi.state, {do: 'discard', tile: option.tile}).ok).toBe(true);
    }
  });
});

describe('sentences are true', () => {
  test('"One suit is pulling ahead" needs a suit that is ahead', () => {
    let said = 0;
    for (const rules of ['hk', 'riichi'] as const) {
      for (const state of turns(rules, 150, 33)) {
        const {nudge} = advise(state);
        if (nudge !== 'One suit is pulling ahead') continue;
        said++;
        const held = [0, 1, 2].map(suit => state.hand.concealed.filter(own => suitOf(kindOf(own)) === suit).length).sort((a, b) => b - a);
        expect(held[0]! - held[1]!).toBeGreaterThanOrEqual(2);
      }
    }
    expect(said).toBeGreaterThan(3);
  });

  test('"It brings you no closer" is never said about a tile that does', () => {
    const next = random(44);
    let said = 0;
    for (const rules of ['hk', 'riichi', 'american'] as const) {
      for (const state of turns(rules, 120, 45)) {
        const waiting = play(state, {do: 'discard', tile: advise(state).best?.tile ?? state.drawn!});
        const seen = act({...waiting, who: 3}, {do: 'seen', seat: 3, tile: Math.floor(next() * PLAIN_KINDS)});
        if (!seen.ok || seen.state.phase !== 'claim') continue;
        const advice = adviseClaim(seen.state);
        if (advice.reason !== 'It brings you no closer') continue;
        said++;
        const {house: own, card, hand} = seen.state;
        const taken = act(seen.state, {do: 'claim', claim: advice.best!});
        if (!taken.ok || taken.state.phase !== 'turn') continue;
        const closest = Math.min(...taken.state.hand.concealed.map(out => standing(own.rules, card, after(taken.state, out)).away));
        expect(closest).toBeGreaterThanOrEqual(standing(own.rules, card, hand).away);
      }
    }
    expect(said).toBeGreaterThan(10);
  });

  test('a dragon pung I already hold adds nothing', () => {
    expect(adviseClaim(thrown(deal('hk', '5m1233566s4p1555z'), 3, '5z')).verdict).toBe('pass');
  });

  test('the throw pictured after a claim is allowed, and what is said about passing is true', () => {
    const next = random(91);
    let seenClaims = 0;
    let quick = 0;
    for (const state of turns('riichi', 500, 92)) {
      const waiting = play(state, {do: 'discard', tile: advise(state).best?.tile ?? state.drawn!});
      const seen = act({...waiting, who: 3}, {do: 'seen', seat: 3, tile: Math.floor(next() * PLAIN_KINDS)});
      if (!seen.ok || seen.state.phase !== 'claim') continue;
      const {best, after: picture, reason, verdict} = adviseClaim(seen.state);
      if (!best || !picture || best.type === 'win') continue;
      const taken = act(seen.state, {do: 'claim', claim: best});
      if (!taken.ok || taken.state.phase !== 'turn') continue;
      seenClaims++;
      expect(act(taken.state, {do: 'discard', tile: picture.tile}).ok).toBe(true);
      expect(taken.state.forbidden).not.toContain(kindOf(picture.tile));
      if (verdict === 'pass' && /yaku/.test(reason)) {
        quick++;
        // Only middle tiles is a yaku by itself, so nothing on that way may be said to lack one.
        if (picture.plan === 'all simples') expect(reason).not.toBe('No yaku if you open');
      }
    }
    expect(seenClaims).toBeGreaterThan(80);
    expect(quick).toBeGreaterThan(10);
  });

  test('"Ready now" is not said when none of the tiles may be declared', () => {
    const state = draw(deal('hk', '123m567p456s234p4z', {minFaan: 8, seat: 3}, [tile('4f')]), '9s');
    expect(advise({...state, turns: 21}).ready!.problem).toMatch(/^Only \d faan, need 8$/);
    expect(advise({...state, turns: 21}).reason).not.toMatch(/^Ready now/);
  });

  test('a claim that leaves only a self-draw says so', () => {
    const state = {...thrown(deal('hk', '4589m456p45566s5m', {seat: 3, round: 1}), 3, '4s'), turns: 14};
    const advice = adviseClaim(state);
    expect(advice.after!.ready!.problem).toBe('Self-draw only: 2 faan, need 3');
    expect(advice).toMatchObject({verdict: 'take', reason: 'Ready, but only your own draw wins'});
  });

  test('a winning tile I threw makes me furiten even when no copy of it is left', () => {
    // 4p and 7p win. I threw one 7p, and the other three are on the table.
    let state = deal('riichi', '234m567s56p88s777z');
    state = {...state, discards: [{seat: 0, tile: tile('7p')}, ...[1, 2, 3].map(seat => ({seat: seat as Rel, tile: tile('7p')}))]};
    const {ready} = advise(state);
    expect(names(ready!.waits.map(wait => wait.kind))).toEqual(['4p']);
    expect(ready!.furiten).toBe(true);
    expect(ready!.waits[0]!.onDiscard).toBe(false);
  });

  test('a tile let go before my throw does not make the next hand furiten', () => {
    let state = deal('riichi', '23m456p789s11z555s');
    state = play(state, {do: 'who', seat: 1}, {do: 'seen', seat: 1, tile: tile('4m')}, {do: 'who', seat: 0}, {do: 'draw', tile: tile('9m')});
    const {ready, best} = advise(state);
    expect(formatTiles([best!.tile])).toBe('9m');
    expect(ready!.furiten).toBe(false);
  });
});

test('what was thought in advance about a draw is used when the tile comes', () => {
  const state = play(deal('hk', '6788m2446s1366p1z'), {do: 'who', seat: 0});
  expect(advise(draw(state, '9p'))).toBe(advise(draw(state, '9p')));
  expect(advise(draw(state, '9p'))).not.toBe(advise(draw(state, '8p')));
});

describe('danger', () => {
  /** Right throws 9p and calls riichi; I threw 5m on my first turn and hold the last one. */
  const table = (late: boolean): TableState => {
    const log = (seat: Rel, text: string): Action[] => [{do: 'who', seat}, {do: 'seen', seat, tile: tile(text, 'riichi')}];
    let state = deal('riichi', '15899m147s1469p15z', {seat: 0});
    const go = (...actions: Action[]) => {
      for (const action of actions) {
        if (state.phase === 'claim') state = play(state, {do: 'pass'});
        state = play(state, action);
      }
    };
    go({do: 'discard', tile: tile('5m')});
    for (const [right, across, left, mine] of [['2z', '6p', '3z', '7z'], ['8s', '2m', '4z', '6z'], ['9s', '7p', '2s', '4z'], ['7z', '3z', '8s', '3z']]) {
      go(...log(1, right!), ...log(2, across!), ...log(3, left!), {do: 'who', seat: 0}, {do: 'draw', tile: tile(mine!)}, {do: 'discard', tile: tile(mine!)});
    }
    const call: Action = {do: 'otherRiichi', seat: 1};
    go(...log(1, '9p'), ...(late ? [...log(2, '1p'), call] : [call, ...log(2, '1p')]), ...log(3, '9s'), {do: 'who', seat: 0}, {do: 'draw', tile: tile('5m')});
    return state;
  };

  test.each([false, true])('a tile thrown long before their riichi is not safe (logged late: %s)', late => {
    const {options} = advise(table(late));
    const five = options.find(option => formatTiles([option.tile]) === '5m')!;
    expect(five.risk).toMatchObject({level: 'risky', why: 'Right called riichi'});
    const theirs = options.find(option => formatTiles([option.tile]) === '9p');
    expect(theirs?.risk.level).toBe('safe');
  });
});

describe('American', () => {
  test('a joker is never thrown while something else is safe enough, and never pictured after a claim', () => {
    const next = random(8);
    let held = 0;
    for (const state of turns('american', 200, 81)) {
      if (!state.hand.concealed.includes(JOKER)) continue;
      const {best, options} = advise(state);
      if (!best) continue;
      held++;
      if (options.some(option => option.tile !== JOKER && option.risk.level !== 'risky')) expect(best.tile).not.toBe(JOKER);
      const seen = act({...play(state, {do: 'discard', tile: best.tile}), who: 3}, {do: 'seen', seat: 3, tile: Math.floor(next() * PLAIN_KINDS)});
      if (!seen.ok || seen.state.phase !== 'claim') continue;
      const {after: picture} = adviseClaim(seen.state);
      if (picture) expect(picture.tile).not.toBe(JOKER);
    }
    expect(held).toBeGreaterThan(80);
  });

  test('a joker on the table is worth my spare tile', () => {
    let state = deal('american', '11f1114444m7s66z3p', {});
    state = play(state, {do: 'who', seat: 3}, {do: 'seen', seat: 3, tile: tile('3p', 'american')}, {do: 'called', seat: 1, type: 'pung', jokers: 1});
    const advice = advise(draw(state, '9p'));
    expect(advice.swap).toMatchObject({seat: 1, meld: 0, tile: kindOf(tile('3p', 'american'))});
    expect(advice.reason).toBe('Swap 3 dot for the joker first');
  });
});

describe('distance tools of the coach', () => {
  const suit = new Uint8Array(PLAIN_KINDS).fill(1, 0, 9);
  test('hands of runs only', () => {
    expect(missing(counts('123456789m123p1z'), fullCaps(), 4, {pungs: false})).toBe(1);
    expect(missing(counts('111222m456789p1z'), fullCaps(), 4, {pungs: false})).toBeGreaterThan(1);
  });

  test('throws that leave a hand at a distance, compared with trying each', () => {
    const next = random(3);
    const routes: Route[] = [{}, {pungs: false}, {runs: false}, {allow: suit}, {forced: [31]}, {pairs: true}, {orphans: true}];
    for (let i = 0; i < 200; i++) {
      const hand = new Uint8Array(PLAIN_KINDS);
      for (const kind of shuffledWall(next).slice(0, 14)) hand[kind]! += 1;
      const caps = fullCaps();
      for (const route of routes) {
        const wanted = missing(hand, caps, 4, route);
        const slow = [...hand.keys()].filter(kind => {
          if (hand[kind] === 0) return false;
          const [rest, left] = [hand.slice(), caps.slice()];
          rest[kind]! -= 1;
          left[kind]! -= 1;
          return missing(rest, left, 4, route) === wanted;
        });
        expect(throwsLeaving(wanted, hand, caps, 4, route)).toEqual(slow);
      }
      expect(helpful(hand, caps, 4).length).toBeGreaterThan(0);
    }
  });
});
