import {describe, expect, test} from 'vitest';
import type {CardLine} from '../src/engine/american.ts';
import {advise, adviseClaim, feedback, words} from '../src/engine/coach.ts';
import {act, newTable, type Action, type TableState} from '../src/engine/table.ts';
import {formatTiles, kindOf, parseTiles, sortTiles} from '../src/engine/tiles.ts';
import type {HouseRules, RuleSet, Wind} from '../src/engine/types.ts';
import {random, shuffledWall} from './helpers.ts';

const CARD: CardLine[] = [
  {id: 'A', text: 'FF 111a 4444a 77b DDDb', slide: false, concealed: false, value: 25},
  {id: 'C', text: 'FF 22a 555a 8888a DDDa', slide: true, concealed: false, value: 30},
  {id: 'D', text: '44444a 777b 1111c NN', slide: false, concealed: false, value: 45},
];
const house = (rules: RuleSet, extra: Partial<HouseRules> = {}): HouseRules =>
  ({rules, seat: 1, round: 0, minFaan: 3, redFives: true, ...extra});
const tile = (text: string, rules: RuleSet = 'hk') => parseTiles(text, rules)[0]!;

function play(state: TableState, ...actions: Action[]): TableState {
  for (const action of actions) {
    const result = act(state, action);
    if (!result.ok) throw new Error(`${action.do}: ${result.message}`);
    state = result.state;
  }
  return state;
}

/** 13 tiles in hand and one drawn. */
function turn(rules: RuleSet, hand: string, drawn: string, extra: Partial<HouseRules> = {}, before: Action[] = []): TableState {
  return play(
    newTable(house(rules, extra), rules === 'american' ? CARD : []),
    ...parseTiles(hand, rules).map((t): Action => ({do: 'add', tile: t})),
    ...(rules === 'riichi' ? [{do: 'dora', tile: null} as Action] : []),
    ...before,
    {do: 'who', seat: 0},
    {do: 'draw', tile: tile(drawn, rules)},
  );
}
const best = (state: TableState) => formatTiles([advise(state).best!.tile]);

describe('best discard: things every teacher agrees on', () => {
  test.each<[string, RuleSet, string, string, string[]]>([
    ['a lone wind before useful tiles', 'riichi', '234567m3467p55s2z', '8p', ['2z']],
    ['ready on two sides beats ready on one', 'riichi', '234m567789p34s11z', '6s', ['6s']],
  ])('%s', (_name, rules, hand, drawn, accepted) => {
    expect(accepted).toContain(best(turn(rules, hand, drawn)));
  });

  test('Hong Kong: a hand full of one suit throws the others, even good ones', () => {
    const state = turn('hk', '2345678s1177z4p5p', '9m');
    expect(advise(state).plan).toBe('mixed bamboo');
    expect(['9m', '4p', '5p']).toContain(best(state));
  });

  test('Hong Kong: with no minimum the quick hand wins instead', () => {
    const quick = turn('hk', '123456m234p5677s', '1z', {minFaan: 0});
    expect(best(quick)).toBe('1z');
    expect(advise(quick).away).toBe(0);
  });

  test('American: keeps what the closest line needs and never a joker', () => {
    const state = turn('american', '11f1114444m7s66z1j', '9p');
    expect(best(state)).toBe('9p');
    expect(advise(state).away).toBe(0);
    expect(advise(state).plan).toContain('FF 111');
  });
});

describe('what helps and what is left', () => {
  test('counts exactly the copies nobody has shown', () => {
    const state = turn('riichi', '23m456p789s11z555s', '9m', {}, [
      {do: 'who', seat: 3}, {do: 'seen', seat: 3, tile: tile('1m')}, {do: 'seen', seat: 1, tile: tile('4m')},
      {do: 'seen', seat: 2, tile: tile('4m')},
    ]);
    const advice = advise(state);
    expect(formatTiles([advice.best!.tile])).toBe('9m');
    expect(advice.helps).toEqual([{kind: 0, left: 3}, {kind: 3, left: 2}]);
    expect(advice.total).toBe(5);
  });

  test('ready: winning tiles, how many are left and what each scores', () => {
    const {ready} = advise(turn('hk', '2345678999s777z', '4p'));
    expect(ready!.waits.map(w => [formatTiles([w.kind]), w.left])).toEqual([
      ['1s', 4], ['2s', 3], ['4s', 3], ['5s', 3], ['7s', 3], ['8s', 3],
    ]);
    expect(ready!.waits.every(w => w.score!.ok)).toBe(true);
    expect(ready!.left).toBe(19);
  });

  test('a wait whose tiles are all visible is reported as gone, and the coach moves on', () => {
    const gone: Action[] = [1, 2, 3].map(seat => ({do: 'seen', seat, tile: tile('8m')}) as Action);
    const state = turn('riichi', '12345679m123p11z', '5p', {}, [...gone, {do: 'seen', seat: 1, tile: tile('8m')}]);
    expect(advise(state).away).toBeGreaterThan(0);
  });
});

describe('ready is never oversold', () => {
  test('Hong Kong: ready but below the minimum says so', () => {
    const state = play(turn('hk', '1f23m45699p789s333z', '5z'), {do: 'discard', tile: tile('5z')});
    const {stuck, ready} = advise(state);
    expect(stuck ?? ready?.problem).toBe('Only 2 faan, need 3');
  });

  test('Hong Kong: one faan short means only a self-draw wins', () => {
    expect(advise(turn('hk', '23m45699p789s333z', '5z')).ready!.problem).toBe('Self-draw only: 2 faan, need 3');
  });

  test('Riichi: waiting on a tile I threw is furiten', () => {
    let state = turn('riichi', '23456m789s5578p1z', '7m');
    state = play(state, {do: 'discard', tile: tile('7m')}, {do: 'who', seat: 0}, {do: 'draw', tile: tile('9p')});
    expect(advise(state).ready!.furiten).toBe(true);
  });
});

describe('safety', () => {
  const riichiTable = (hand: string, drawn: string) => turn('riichi', hand, drawn, {}, [
    {do: 'who', seat: 1}, {do: 'seen', seat: 1, tile: tile('4p')}, {do: 'otherRiichi', seat: 1},
    {do: 'who', seat: 0},
  ]);

  test('warns about a middle tile against a riichi, not about one they threw', () => {
    const state = riichiTable('147m258s369p1234z', '4p');
    const risk = (text: string) => advise(state).options.find(o => o.tile === tile(text))!.risk;
    expect(risk('4p').level).toBe('safe');
    expect(risk('5s').level).toBe('risky');
    expect(risk('5s').why).toBe('Right called riichi');
  });

  test('a hopeless hand folds: throws the safe tile', () => {
    expect(best(riichiTable('147m258s369p1234z', '4p'))).toBe('4p');
  });

  test('Hong Kong: feeding a player who shows three sets of one suit is risky', () => {
    const others: Action[] = [
      {do: 'who', seat: 3}, {do: 'seen', seat: 3, tile: tile('2p')}, {do: 'called', seat: 1, type: 'pung'},
      {do: 'who', seat: 3}, {do: 'seen', seat: 3, tile: tile('8p')}, {do: 'called', seat: 1, type: 'pung'},
      {do: 'who', seat: 3}, {do: 'seen', seat: 3, tile: tile('7z')}, {do: 'called', seat: 1, type: 'pung'},
    ];
    const state = turn('hk', '1234456m789s5p11z', '9m', {}, others);
    const five = advise(state).options.find(o => o.tile === tile('5p'))!;
    expect(five.risk).toMatchObject({level: 'risky', why: 'Right collects dots'});
  });
});

describe('take it or pass', () => {
  const thrown = (rules: RuleSet, hand: string, seat: 1 | 2 | 3, text: string, extra: Partial<HouseRules> = {}) => play(
    newTable(house(rules, extra), rules === 'american' ? CARD : []),
    ...parseTiles(hand, rules).map((t): Action => ({do: 'add', tile: t})),
    ...(rules === 'riichi' ? [{do: 'dora', tile: null} as Action] : []),
    {do: 'who', seat}, {do: 'seen', seat, tile: tile(text, rules)},
  );

  test('always take the winning tile', () => {
    expect(adviseClaim(thrown('hk', '2345678999s777z', 2, '1s'))).toMatchObject({verdict: 'take', best: {type: 'win'}});
  });

  test('take a dragon pung that brings value and speed', () => {
    const advice = adviseClaim(thrown('hk', '1m35p23456799s77z', 1, '7z'));
    expect(advice.verdict).toBe('take');
    expect(advice.best!.type).toBe('pung');
  });

  test('do not break a closed hand that is nearly ready', () => {
    expect(adviseClaim(thrown('riichi', '23456789m45p688s', 3, '1m')).verdict).toBe('pass');
  });

  test('Riichi: opening without a yaku in sight is refused', () => {
    expect(adviseClaim(thrown('riichi', '234m78p2245699s1z', 1, '2s'))).toMatchObject({
      verdict: 'pass', reason: 'The quick way has no yaku',
    });
  });

  test('American: call for the group the line needs', () => {
    const advice = adviseClaim(thrown('american', '11f114444m7s66z1j9p', 2, '1m'));
    expect(advice).toMatchObject({verdict: 'take', best: {type: 'pung'}});
  });
});

describe('Hint and Check', () => {
  test('the nudge never names the tile', () => {
    const next = random(5);
    for (let i = 0; i < 300; i++) {
      const [state] = deals(next, 'riichi');
      const advice = advise(state!);
      if (!advice.best) continue;
      const kind = kindOf(advice.best.tile);
      expect(advice.nudge).not.toMatch(/\d/);
      if (kind >= 27) expect(advice.nudge.toLowerCase()).not.toMatch(/east|south|west|north|red|green|white/);
    }
  });

  test('praise for the best tile, a better idea otherwise', () => {
    const state = turn('riichi', '234567m3467p55s2z', '8p');
    const advice = advise(state);
    expect(feedback(state, advice, tile('2z'))).toMatchObject({good: true, text: 'Good throw'});
    const poor = feedback(state, advice, tile('5m'));
    expect(poor.good).toBe(false);
    expect(poor.text).toBe('Better: south');
    expect(poor.cost).toBeGreaterThan(0);
  });
});

/** Random mid-game positions. */
function* deals(next: () => number, rules: RuleSet): Generator<TableState> {
  const wall = shuffledWall(next);
  if (rules === 'american') for (let i = 0; i < 8; i++) wall.splice(Math.floor(next() * wall.length), 0, 34, 35);
  let state = newTable(house(rules, {seat: Math.floor(next() * 4) as Wind}), rules === 'american' ? CARD : []);
  const feed = (action: Action) => {
    const result = act(state, action);
    if (result.ok) state = result.state;
    return result.ok;
  };
  while (state.phase === 'deal') feed({do: 'add', tile: wall.pop()!});
  if (state.phase === 'dora') feed({do: 'dora', tile: wall.pop()!});
  const rounds = Math.floor(next() * 12);
  for (let i = 0; i < rounds; i++) {
    if (state.phase === 'turn') feed({do: 'discard', tile: sortTiles(state.hand.concealed)[Math.floor(next() * state.hand.concealed.length)]!});
    for (const seat of [1, 2, 3] as const) {
      feed({do: 'seen', seat, tile: wall.pop()!});
      if (state.phase === 'claim') feed({do: 'pass'});
    }
    if (next() < 0.1) feed({do: 'otherRiichi', seat: 1});
    feed({do: 'draw', tile: wall.pop()!});
  }
  if (state.phase !== 'turn') feed({do: 'draw', tile: wall.pop()!});
  if (state.phase === 'turn') yield state;
}

test('every reason, nudge, warning and verdict stays under 8 words, and advice is always legal', () => {
  const next = random(11);
  let seen = 0;
  for (const rules of ['hk', 'riichi', 'american'] as const) {
    for (let i = 0; i < 130; i++) {
      for (const state of deals(next, rules)) {
        const advice = advise(state);
        seen++;
        const texts = [advice.reason, advice.nudge, advice.risk.why ?? '', ...advice.options.map(o => o.risk.why ?? '')];
        for (const text of texts) expect(words(text), text).toBeLessThan(8);
        if (!advice.best) {
          expect(advice.win).not.toBeNull();
          continue;
        }
        expect(state.hand.concealed).toContain(advice.best.tile);
        expect(act(state, {do: 'discard', tile: advice.best.tile}).ok).toBe(true);
        const worst = advice.options[advice.options.length - 1]!;
        const note = feedback(state, advice, worst.tile);
        expect(words(note.why), note.why).toBeLessThan(8);
        const after = act(state, {do: 'discard', tile: advice.best.tile});
        if (!after.ok) continue;
        const thrown = act({...after.state, who: 3}, {do: 'seen', seat: 3, tile: Math.floor(next() * 34)});
        if (thrown.ok && thrown.state.phase === 'claim') {
          expect(words(adviseClaim(thrown.state).reason)).toBeLessThan(8);
        }
      }
    }
  }
  expect(seen).toBeGreaterThan(300);
});

test('a suggestion takes well under 200 ms', () => {
  const next = random(21);
  const times: number[] = [];
  for (const rules of ['hk', 'riichi', 'american'] as const) {
    for (let i = 0; i < 60; i++) {
      for (const state of deals(next, rules)) {
        const start = performance.now();
        advise(state);
        times.push(performance.now() - start);
      }
    }
  }
  times.sort((a, b) => a - b);
  expect(times[times.length - 1]!).toBeLessThan(200);
});
