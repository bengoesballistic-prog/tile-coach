import {describe, expect, test} from 'vitest';
import {
  act, claimOptions, kongOptions, newTable, onTable, openClaims, selfDrawnWin, unseen, type Action, type TableState,
} from '../src/engine/table.ts';
import {copiesOf, countKinds, formatTiles, JOKER, parseTiles, sortTiles} from '../src/engine/tiles.ts';
import type {HouseRules, RuleSet, Tile, Wind} from '../src/engine/types.ts';
import type {CardLine} from '../src/engine/american.ts';
import {random} from './helpers.ts';

const CARD: CardLine[] = [{id: 'A', text: 'FF 111a 4444a 77b DDDb', slide: false, concealed: false, value: 25}];
const house = (rules: RuleSet = 'hk', seat: Wind = 1, round: Wind = 0): HouseRules =>
  ({rules, seat, round, minFaan: 3, redFives: true});

function play(state: TableState, ...actions: Action[]): TableState {
  for (const action of actions) {
    const result = act(state, action);
    if (!result.ok) throw new Error(`${action.do}: ${result.message}`);
    state = result.state;
  }
  return state;
}
const tile = (text: string, rules: RuleSet = 'hk') => parseTiles(text, rules)[0]!;
const adds = (text: string, rules: RuleSet = 'hk'): Action[] => parseTiles(text, rules).map(t => ({do: 'add', tile: t}));
const deal = (text: string, rules: RuleSet = 'hk', seat: Wind = 1) =>
  play(newTable(house(rules, seat), rules === 'american' ? CARD : []), ...adds(text, rules),
    ...(rules === 'riichi' ? [{do: 'dora', tile: null} as Action] : []));
const refusal = (state: TableState, action: Action) => {
  const result = act(state, action);
  return result.ok ? 'accepted' : result.message;
};
const concealed = (state: TableState) => formatTiles(sortTiles(state.hand.concealed));

describe('dealing in', () => {
  test('South needs 13 tiles and then waits for East, on the left', () => {
    const almost = play(newTable(house(), []), ...adds('123m456p789s11z2s'));
    expect(almost.phase).toBe('deal');
    const ready = play(almost, {do: 'add', tile: tile('7z')});
    expect(ready).toMatchObject({phase: 'wait', who: 3});
  });

  test('East takes 14 and discards first', () => {
    expect(deal('123m456p789s11z2s7z', 'hk', 0).phase).toBe('deal');
    expect(deal('123m456p789s11z2s7z5p', 'hk', 0).phase).toBe('turn');
  });

  test('flowers go aside and do not count towards 13', () => {
    const state = play(newTable(house(), []), ...adds('1f123m'));
    expect(state.hand.bonus).toHaveLength(1);
    expect(state.hand.concealed).toHaveLength(3);
  });

  test('Riichi asks for the dora indicator once', () => {
    const dealt = play(newTable(house('riichi'), []), ...adds('123m456p789s11z2s7z', 'riichi'));
    expect(dealt.phase).toBe('dora');
    expect(play(dealt, {do: 'dora', tile: tile('3p')})).toMatchObject({phase: 'wait', dora: [20]});
    expect(play(dealt, {do: 'dora', tile: null}).phase).toBe('wait');
  });
});

describe('never more copies than the set has', () => {
  test('a fifth copy is refused and nothing changes', () => {
    const state = play(newTable(house(), []), ...adds('5555p'));
    expect(refusal(state, {do: 'add', tile: tile('5p')})).toBe('No 5 dots left: all four are in');
    expect(state.hand.concealed).toHaveLength(4);
  });

  test('copies on the table count too', () => {
    let state = deal('123m456p789s11z2s7z');
    state = play(state, {do: 'seen', seat: 3, tile: tile('1z')}, {do: 'pass'});
    state = play(state, {do: 'draw', tile: tile('1z')});
    expect(unseen(state)[27]).toBe(0);
    expect(refusal(play(state, {do: 'discard', tile: tile('7z')}), {do: 'seen', seat: 1, tile: tile('1z')}))
      .toBe('No east wind left: all four are in');
  });

  test('one red five per suit, and it is one of the four fives', () => {
    const state = play(newTable(house('riichi'), []), ...adds('0555p', 'riichi'));
    expect(refusal(state, {do: 'add', tile: tile('5p')})).toMatch(/all four/);
    expect(refusal(play(newTable(house('riichi'), []), ...adds('0p', 'riichi')), {do: 'add', tile: tile('0p', 'riichi')}))
      .toBe('Red 5 dots is already in');
  });

  test('eight flowers and eight jokers in American, one of each bonus tile in Hong Kong', () => {
    const us = play(newTable(house('american'), CARD), ...adds('11111111f', 'american'));
    expect(refusal(us, {do: 'add', tile: tile('1f', 'american')})).toMatch(/all eight/);
    const hk = play(newTable(house(), []), ...adds('3f'));
    expect(refusal(hk, {do: 'add', tile: tile('3f')})).toMatch(/already in/);
    expect(refusal(hk, {do: 'add', tile: 35})).toMatch(/not used/);
  });
});

describe('a round of turns', () => {
  test('draw, discard, then the others in order, then me', () => {
    let state = deal('123m456p789s11z2s7z');
    state = play(state, {do: 'seen', seat: 3, tile: tile('9m')});
    expect(state).toMatchObject({phase: 'wait', who: 0});
    state = play(state, {do: 'draw', tile: tile('3s')});
    expect(state).toMatchObject({phase: 'turn', drawn: tile('3s')});
    state = play(state, {do: 'discard', tile: tile('7z')});
    expect(state).toMatchObject({phase: 'wait', who: 1, turns: 1});
    state = play(state, {do: 'seen', seat: 1, tile: tile('8m')}, {do: 'seen', seat: 2, tile: tile('8m')});
    expect(state.who).toBe(3);
  });

  test('a wearer who only logs their own draws starts at Draw from then on', () => {
    let state = play(deal('123m456p789s11z2s7z'), {do: 'who', seat: 0}, {do: 'draw', tile: tile('3s')}, {do: 'discard', tile: tile('7z')});
    expect(state.who).toBe(0);
    state = play(state, {do: 'who', seat: 2}, {do: 'seen', seat: 2, tile: tile('9m')});
    state = play(state, {do: 'who', seat: 0}, {do: 'draw', tile: tile('4s')}, {do: 'discard', tile: tile('4s')});
    expect(state.who).toBe(1);
  });

  test('refuses what makes no sense', () => {
    const state = deal('123m456p789s11z2s7z');
    expect(refusal(state, {do: 'discard', tile: tile('7z')})).toBe('Draw a tile first');
    expect(refusal(play(state, {do: 'draw', tile: tile('3s')}), {do: 'discard', tile: tile('9m')})).toBe('You do not hold 9 characters');
    expect(refusal(play(state, {do: 'draw', tile: tile('3s')}), {do: 'draw', tile: tile('3s')})).toBe('Discard first');
  });

  test('a drawn flower is replaced before discarding', () => {
    const state = play(deal('123m456p789s11z2s7z'), {do: 'draw', tile: tile('4f')});
    expect(state).toMatchObject({phase: 'wait', who: 0, replacement: 'flower'});
    expect(state.hand.bonus).toHaveLength(1);
  });
});

describe('claims', () => {
  test('pung from anyone, chow only from the left', () => {
    const state = deal('12m235789s559p11z');
    const names = (seat: 1 | 2 | 3, text: string) => claimOptions(state, seat, tile(text)).map(c => c.type);
    expect(names(1, '5p')).toEqual(['pung']);
    expect(names(1, '3m')).toEqual([]);
    expect(names(3, '3m')).toEqual(['chow']);
    expect(claimOptions(state, 3, tile('4s')).map(c => formatTiles(c.with))).toEqual(['23s', '35s']);
  });

  test('taking a tile makes the meld and asks for a discard', () => {
    let state = play(deal('55p123m789s11z246s'), {do: 'seen', seat: 1, tile: tile('5p')});
    expect(state.phase).toBe('claim');
    const pung = claimOptions(state, 1, tile('5p'))[0]!;
    state = play(state, {do: 'claim', claim: pung});
    expect(state).toMatchObject({phase: 'turn', drawn: null});
    expect(state.hand.melds).toEqual([{type: 'pung', tiles: [22, 22, 22], from: 1}]);
    expect(state.hand.concealed).toHaveLength(11);
    expect(unseen(state)[22]).toBe(1);
  });

  test('passing moves on to the next player', () => {
    const state = play(deal('55p123m789s11z246s'), {do: 'seen', seat: 1, tile: tile('5p')}, {do: 'pass'});
    expect(state).toMatchObject({phase: 'wait', who: 2});
  });

  test('claims without logging the discard first', () => {
    const state = deal('55p123m789s11z246s');
    expect(openClaims(state, 'pung').map(c => formatTiles([c.tile]))).toEqual(['5p', '1z']);
    expect(play(state, {do: 'claim', claim: openClaims(state, 'pung')[0]!})).toMatchObject({phase: 'turn'});
  });

  test('a kong asks for a replacement tile, an added kong too', () => {
    let state = play(deal('555p123m789s11z24s'), {do: 'seen', seat: 2, tile: tile('5p')});
    state = play(state, {do: 'claim', claim: claimOptions(state, 2, tile('5p')).find(c => c.type === 'kong')!});
    expect(state).toMatchObject({phase: 'wait', who: 0, replacement: 'kong'});
    state = play(state, {do: 'draw', tile: tile('9p')});
    expect(state.phase).toBe('turn');
    const added = play(deal('55p123m789s11z246s'), {do: 'seen', seat: 1, tile: tile('5p')});
    let later = play(added, {do: 'claim', claim: claimOptions(added, 1, tile('5p'))[0]!}, {do: 'discard', tile: tile('6s')});
    later = play(later, {do: 'who', seat: 0}, {do: 'draw', tile: tile('5p')}, {do: 'kong', kind: 22});
    expect(later.hand.melds[0]).toMatchObject({type: 'kong'});
    expect(later).toMatchObject({phase: 'wait', replacement: 'kong'});
  });

  test('somebody else takes the last discard', () => {
    let state = play(deal('123m456p789s11z2s7z'), {do: 'seen', seat: 3, tile: tile('9m')});
    state = play(state, {do: 'called', seat: 2, type: 'pung'});
    expect(state.others[2]!.melds).toHaveLength(1);
    expect(unseen(state)[8]).toBe(1);
    expect(state).toMatchObject({phase: 'wait', who: 2});
  });

  test('winning on a discard ends the hand with its score', () => {
    let state = deal('2345678999s777z');
    state = play(state, {do: 'seen', seat: 2, tile: tile('1s')});
    const win = claimOptions(state, 2, tile('1s')).find(c => c.type === 'win');
    expect(win).toBeDefined();
    state = play(state, {do: 'claim', claim: win!});
    expect(state.phase).toBe('over');
    expect(state.result).toMatchObject({winner: 0, score: {ok: true}});
  });

  test('a win below the minimum is not offered', () => {
    const state = deal('23m456p789s99p333z');
    expect(claimOptions(state, 1, tile('1m'))).toEqual([]);
    const relaxed = play(state, {do: 'settings', house: {...state.house, minFaan: 1}});
    expect(claimOptions(relaxed, 1, tile('1m')).map(c => c.type)).toEqual(['win']);
  });
});

describe('American', () => {
  const us = (text: string) => deal(text, 'american');

  test('no chows, and groups may use jokers', () => {
    const state = us('11f11444m77s66z1j5p');
    expect(claimOptions(state, 3, tile('5p')).map(c => c.type)).toEqual([]);
    const pung = claimOptions(state, 2, tile('1m'))[0]!;
    expect(pung).toMatchObject({type: 'pung'});
    expect(formatTiles(pung.with)).toBe('11m');
    const kong = claimOptions(state, 1, tile('4m')).find(c => c.type === 'kong')!;
    expect(formatTiles(kong.with)).toBe('444m');
  });

  test('a natural tile frees an exposed joker', () => {
    let state = us('11f1444m77s66z11j5p');
    state = play(state, {do: 'seen', seat: 2, tile: tile('1m')});
    const pung = claimOptions(state, 2, tile('1m')).find(c => c.type === 'pung')!;
    state = play(state, {do: 'claim', claim: pung}, {do: 'discard', tile: tile('5p')});
    expect(state.hand.melds[0]!.tiles.filter(t => t === 35)).toHaveLength(1);
    state = play(state, {do: 'who', seat: 0}, {do: 'draw', tile: tile('1m')}, {do: 'swap', seat: 0, meld: 0});
    expect(state.hand.melds[0]!.tiles).toEqual([0, 0, 0]);
    expect(state.hand.concealed.filter(t => t === 35)).toHaveLength(2);
  });
});

describe('fixing and settings', () => {
  test('swap a wrong tile for the right one, in any phase', () => {
    const state = play(deal('123m456p789s11z2s7z'), {do: 'fix', from: tile('7z'), to: tile('6z')});
    expect(concealed(state)).toBe('123m2789s456p116z');
    expect(refusal(state, {do: 'fix', from: tile('9p'), to: tile('6z')})).toMatch(/do not hold/);
  });

  test('removing is only for the deal', () => {
    const dealing = play(newTable(house(), []), ...adds('12m'), {do: 'fix', from: tile('1m'), to: null});
    expect(concealed(dealing)).toBe('2m');
    expect(refusal(deal('123m456p789s11z2s7z'), {do: 'fix', from: tile('7z'), to: null})).toMatch(/instead/);
  });

  test('winds and minimum change without losing the hand; the rule set does not', () => {
    const state = deal('123m456p789s11z2s7z');
    const changed = play(state, {do: 'settings', house: {...state.house, round: 2, minFaan: 1}});
    expect(changed.house).toMatchObject({round: 2, minFaan: 1});
    expect(changed.hand).toEqual(state.hand);
    expect(refusal(state, {do: 'settings', house: {...state.house, rules: 'riichi'}})).toMatch(/new hand/);
  });

  test('a board scan sets how many of each tile are visible, never past what is possible', () => {
    let state = play(deal('123m456p789s11z2s7z'), {do: 'seen', seat: 3, tile: tile('9m')});
    const seen = new Array<number>(36).fill(0);
    seen[8] = 2; // two 9 characters on the table, one of them already logged
    seen[27] = 4; // east: I hold two, so two at most
    state = play(state, {do: 'board', seen});
    expect(unseen(state)[8]).toBe(2);
    expect(unseen(state)[27]).toBe(0);
    seen[8] = 0;
    expect(unseen(play(state, {do: 'board', seen}))[8]).toBe(4);
  });
});

describe('Riichi', () => {
  const declare = (state: TableState) =>
    play(state, {do: 'who', seat: 0}, {do: 'draw', tile: tile('9p')}, {do: 'riichi'}, {do: 'discard', tile: tile('1z')});

  test('after declaring, only the drawn tile may go', () => {
    const round = play(deal('23456m789s5578p1z', 'riichi'), {do: 'who', seat: 0}, {do: 'draw', tile: tile('7z')}, {do: 'discard', tile: tile('7z')});
    let state = declare(round);
    expect(state.riichi).toBe(1);
    state = play(state, {do: 'who', seat: 0}, {do: 'draw', tile: tile('9m')});
    expect(refusal(state, {do: 'discard', tile: tile('5p')})).toBe('After riichi, discard what you draw');
    expect(play(state, {do: 'discard', tile: tile('9m')}).phase).toBe('wait');
  });

  test('on my very first discard it is double riichi', () => {
    expect(declare(deal('23456m789s5578p1z', 'riichi')).riichi).toBe(2);
  });

  test('a hand that is open or not ready cannot declare', () => {
    const state = play(deal('2468m789s5578p1z7z', 'riichi'), {do: 'who', seat: 0}, {do: 'draw', tile: tile('9p')});
    expect(refusal(state, {do: 'riichi'})).toBe('Riichi needs a closed, ready hand');
  });

  test('my own discard makes the wait furiten: no win from others', () => {
    let state = play(deal('23456m789s5578p1z', 'riichi'), {do: 'who', seat: 0}, {do: 'draw', tile: tile('7m')}, {do: 'discard', tile: tile('7m')});
    state = play(state, {do: 'who', seat: 0}, {do: 'draw', tile: tile('9p')}, {do: 'riichi'}, {do: 'discard', tile: tile('1z')});
    expect(claimOptions(state, 1, tile('4m')).map(c => c.type)).toEqual([]);
  });
});

describe('random play, wrong taps included', () => {
  test.each(['hk', 'riichi', 'american'] as const)('%s never shows more copies than the set has', rules => {
    const next = random(rules.length * 7919);
    const pick = <T>(items: T[]) => items[Math.floor(next() * items.length)]!;
    for (let game = 0; game < 60; game++) {
      let state = newTable(house(rules, Math.floor(next() * 4) as Wind), rules === 'american' ? CARD : []);
      for (let step = 0; step < 220 && state.phase !== 'over'; step++) {
        // A narrow band of tiles makes fifth copies likely.
        const any = next() < 0.9 ? Math.floor(next() * 14) : Math.floor(next() * 48);
        const seat = Math.floor(next() * 4) as 0 | 1 | 2 | 3;
        const claims = claimOptions(state, 3, any);
        const action: Action = pick<Action>([
          {do: 'add', tile: any}, {do: 'draw', tile: any}, {do: 'seen', seat, tile: any}, {do: 'pass'},
          {do: 'discard', tile: pick([...state.hand.concealed, any])}, {do: 'dora', tile: any},
          {do: 'called', seat, type: pick(['pung', 'kong', 'chow'] as const)}, {do: 'who', seat},
          {do: 'fix', from: pick([...state.hand.concealed, any]), to: any}, {do: 'kong', kind: any},
          {do: 'board', seen: Array.from({length: 36}, () => Math.floor(next() * 6))},
          ...(claims.length > 0 ? [{do: 'claim', claim: pick(claims)} as Action] : []),
        ]);
        const result = act(state, action);
        if (result.ok) state = result.state;
        const everywhere = countKinds([...state.hand.concealed, ...state.hand.melds.flatMap(m => m.tiles)]);
        onTable(state).forEach((count, kind) => { everywhere[kind]! += count; });
        everywhere.forEach((count, kind) => {
          if (kind === 34 && rules === 'hk') return;
          expect(count, `${action.do} kind ${kind}`).toBeLessThanOrEqual(copiesOf(kind, rules));
        });
        if (state.phase === 'wait' || state.phase === 'claim') {
          expect(state.hand.concealed.length + 3 * state.hand.melds.length).toBe(rules === 'american'
            ? 13 - state.hand.melds.reduce((sum, m) => sum + m.tiles.length - 3, 0) : 13);
        }
      }
    }
  });
});

describe('corrections and unusual orders', () => {
  const entered = (state: TableState, ...actions: Action[]) => actions.reduce((now, action) => {
    const result = act(now, action, true);
    if (!result.ok) throw new Error(`${action.do}: ${result.message}`);
    return result.state;
  }, state);

  test('changing my seat to East on the dora screen asks for the 14th tile', () => {
    const south = play(newTable(house('riichi'), []), ...adds('123m456p789s11z2s7z', 'riichi'));
    expect(south.phase).toBe('dora');
    const east = play(south, {do: 'settings', house: house('riichi', 0)});
    expect(east.phase).toBe('deal');
    expect(play(east, {do: 'add', tile: tile('5p')}, {do: 'dora', tile: null})).toMatchObject({phase: 'turn'});
  });

  test('and from East to another seat the 14 tiles are ready for a throw', () => {
    const east = play(newTable(house('riichi', 0), []), ...adds('123m456p789s11z2s7z5p', 'riichi'));
    expect(play(east, {do: 'settings', house: house('riichi', 1)}, {do: 'dora', tile: null}).phase).toBe('turn');
  });

  test('before the first throw the strip follows a corrected seat', () => {
    const south = deal('123m456p789s11z2s7z');
    expect(south.who).toBe(3);
    expect(play(south, {do: 'settings', house: house('hk', 0)}).who).toBe(0);
    expect(play(south, {do: 'settings', house: house('hk', 2)}).who).toBe(2);
    const later = play(south, {do: 'seen', seat: 3, tile: tile('9m')});
    expect(play(later, {do: 'settings', house: house('hk', 2)}).who).toBe(later.who);
  });

  test('the tile thrown last can still be taken after a pass, and counts once', () => {
    const passed = play(deal('34s55p123m789m114z'), {do: 'seen', seat: 1, tile: tile('5p')}, {do: 'pass'});
    const pung = openClaims(passed, 'pung').find(claim => claim.tile === tile('5p'))!;
    const taken = play(passed, {do: 'claim', claim: pung});
    expect(unseen(taken)[tile('5p')]).toBe(1);
    expect(taken.hand.melds[0]).toMatchObject({type: 'pung', from: 1});
  });

  test('and also when no other copy is left', () => {
    const passed = play(deal('34s55p123m789m114z'), {do: 'seen', seat: 3, tile: tile('5p')}, {do: 'pass'},
      {do: 'seen', seat: 1, tile: tile('5p')}, {do: 'pass'});
    const pung = openClaims(passed, 'pung').find(claim => claim.tile === tile('5p'))!;
    expect(unseen(play(passed, {do: 'claim', claim: pung}))[tile('5p')]).toBe(0);
  });

  test('no kong between riichi and its throw', () => {
    const state = play(newTable(house('riichi', 0), []), ...adds('2222m34m456p78956s', 'riichi'), {do: 'dora', tile: null});
    expect(kongOptions(state)).toEqual([tile('2m')]);
    expect(kongOptions(play(state, {do: 'riichi'}))).toEqual([]);
  });

  test('Riichi: no chow that leaves only tiles which may not be thrown', () => {
    const open = (rest: string): TableState => {
      const melds = parseTiles('555z666z777z').reduce<Tile[][]>((sets, own, at) => { (sets[Math.floor(at / 3)] ??= []).push(own); return sets; }, []);
      const base = play(newTable(house('riichi'), []), ...adds('123m456p789s11z2s7z', 'riichi'), {do: 'dora', tile: null});
      return {...base, hand: {...base.hand, concealed: parseTiles(rest), melds: melds.map(tiles => ({type: 'pung', tiles, from: 1}))}};
    };
    expect(openClaims(open('3455s'), 'chow').some(claim => claim.tile === tile('2s'))).toBe(false);
    expect(openClaims(open('3459s'), 'chow').some(claim => claim.tile === tile('2s'))).toBe(true);
  });

  test('Riichi: a completing tile without a yaku also makes me miss', () => {
    const start = deal('345m678p44p22p78s4z', 'riichi');
    const waiting = play(start, {do: 'seen', seat: 1, tile: tile('2p')}, {do: 'claim', claim: {type: 'pung', tile: tile('2p'), with: [tile('2p'), tile('2p')]}},
      {do: 'discard', tile: tile('4z')});
    const missed = play(waiting, {do: 'seen', seat: 1, tile: tile('9s')});
    expect(missed.missedWin).toBe(true);
    const next = play(missed, {do: 'seen', seat: 2, tile: tile('6s')});
    expect(claimOptions(next, 2, tile('6s')).some(claim => claim.type === 'win')).toBe(false);
  });

  test('dealt flowers may come after the 13th tile, without a replacement', () => {
    const state = play(deal('234567m23p88p777z'), {do: 'add', tile: tile('3f')});
    expect(state).toMatchObject({phase: 'wait', replacement: 'none', who: 3});
    expect(state.hand.bonus).toEqual([tile('3f')]);
    expect(play(deal('123m456p789s11z2s7z5p', 'hk', 0), {do: 'add', tile: tile('3f')}).phase).toBe('turn');
    const later = play(state, {do: 'draw', tile: tile('9s')}, {do: 'discard', tile: tile('9s')});
    expect(refusal(later, {do: 'add', tile: tile('4f')})).toBe('Your tiles are already in');
  });

  test('American: a joker swap after a claim can finish the hand', () => {
    const start = deal('11f111m444m77s66z9p', 'american');
    const state = play(start, {do: 'shown', seat: 1, meld: {type: 'pung', tiles: [tile('9p'), tile('9p'), JOKER]}},
      {do: 'seen', seat: 2, tile: tile('4m')},
      {do: 'claim', claim: {type: 'kong', tile: tile('4m'), with: parseTiles('444m')}});
    expect(selfDrawnWin(state)).toBeNull();
    expect(selfDrawnWin(play(state, {do: 'swap', seat: 1, meld: 0}))?.score.ok).toBe(true);
  });

  test("another player's concealed kong leaves four fewer unseen, and that player throws next", () => {
    const nine = tile('9s');
    const state = play(deal('123m456p78s11z2s77z'), {do: 'who', seat: 2},
      {do: 'shown', seat: 2, meld: {type: 'ckong', tiles: [nine, nine, nine, nine]}});
    expect(unseen(state)[nine]).toBe(0);
    expect(state.who).toBe(2);
  });

  test('my own tile outweighs what was noted for others', () => {
    const five = tile('5p');
    const start = play(deal('55p123m789s11z246s'), {do: 'seen', seat: 3, tile: five}, {do: 'pass'}, {do: 'seen', seat: 1, tile: five}, {do: 'pass'});
    // The camera may be wrong about my tile, so there the count still decides.
    expect(refusal(start, {do: 'draw', tile: five})).toBe('No 5 dots left: all four are in');
    const drawn = entered(start, {do: 'draw', tile: five});
    expect(drawn.hand.concealed.filter(own => own === five)).toHaveLength(3);
    expect(onTable(drawn)[five]).toBe(1);
    const all = entered(drawn, {do: 'discard', tile: tile('2s')}, {do: 'draw', tile: five});
    expect(act(entered(all, {do: 'discard', tile: tile('4s')}), {do: 'draw', tile: five}, true).ok).toBe(false);
    expect(entered(start, {do: 'fix', from: tile('2s'), to: five}).hand.concealed.filter(own => own === five)).toHaveLength(3);
  });

  test('a red five in my hand cannot have been thrown by somebody else', () => {
    const red = parseTiles('0p', 'riichi')[0]!;
    const state = play(deal('55p123m789s11z246s', 'riichi'), {do: 'seen', seat: 1, tile: red}, {do: 'pass'});
    const drawn = entered(state, {do: 'draw', tile: red});
    expect(drawn.hand.concealed).toContain(red);
    expect(drawn.discards.map(entry => entry.tile)).toEqual([tile('5p')]);
    expect(unseen(drawn)[tile('5p')]).toBe(0);
  });

  test('a tile logged wrongly can be changed or removed later', () => {
    const state = play(deal('55p123m789s11z246s'), {do: 'seen', seat: 3, tile: tile('9p')}, {do: 'seen', seat: 1, tile: tile('4z')});
    const changed = play(state, {do: 'mend', at: 0, tile: tile('8p')});
    expect(changed.discards.map(entry => entry.tile)).toEqual([tile('8p'), tile('4z')]);
    expect(changed.who).toBe(state.who);
    expect(play(state, {do: 'mend', at: 0, tile: null}).discards).toHaveLength(1);
    // The newest one may turn out to be a tile I can take.
    expect(play(state, {do: 'mend', at: 1, tile: tile('5p')})).toMatchObject({phase: 'claim', who: 2});
    expect(play(state, {do: 'mend', at: 1, tile: null})).toMatchObject({phase: 'wait', who: 1});
  });

  test('however much is noted wrongly, my own tiles always go in and nothing is counted past its copies', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const next = random(seed);
      const any = () => Math.floor(next() * 34);
      let state = newTable(house('hk', Math.floor(next() * 4) as Wind), []);
      let refused = 0;
      for (let step = 0; step < 160; step++) {
        const roll = next();
        const mine = state.hand.concealed[Math.floor(next() * state.hand.concealed.length)]!;
        const seat = 1 + Math.floor(next() * 3) as 1 | 2 | 3;
        const kind = any();
        const action: Action = state.phase === 'deal' ? {do: 'add', tile: kind}
          : state.phase === 'turn' ? (roll < 0.8 ? {do: 'discard', tile: mine} : {do: 'fix', from: mine, to: kind})
            : roll < 0.3 ? {do: 'draw', tile: kind}
              : roll < 0.8 ? {do: 'seen', seat, tile: kind}
                : roll < 0.9 ? {do: 'shown', seat, meld: {type: 'ckong', tiles: [kind, kind, kind, kind]}}
                  : {do: 'mend', at: Math.floor(next() * (state.discards.length + 1)), tile: roll < 0.95 ? null : kind};
        const result = act(state, action, true);
        if (result.ok) state = result.state;
        else if (action.do === 'draw' && !/all four/.test(result.message)) refused++;
        const own = countKinds([...state.hand.concealed, ...state.hand.melds.flatMap(meld => meld.tiles)]);
        const table = onTable(state);
        for (let at = 0; at < 34; at++) expect(own[at]! + table[at]!).toBeLessThanOrEqual(4);
        if (!result.ok && action.do === 'draw') expect(own[kind]).toBe(4);
      }
      expect(refused).toBe(0);
    }
  });
});

describe('while my replacement tile is due', () => {
  const due = () => play(deal('12345m678p11s66s1z'), {do: 'seen', seat: 1, tile: tile('6s')}, {do: 'pass'}, {do: 'draw', tile: tile('2f')});

  test('nobody can take the tile that was thrown before I drew', () => {
    expect(refusal(due(), {do: 'called', seat: 2, type: 'pung'})).toBe('Draw your replacement tile');
  });

  test('correcting or removing that tile leaves the turn with me and asks nothing', () => {
    expect(play(due(), {do: 'mend', at: 0, tile: tile('1s')})).toMatchObject({phase: 'wait', who: 0, replacement: 'flower'});
    expect(play(due(), {do: 'mend', at: 0, tile: null})).toMatchObject({phase: 'wait', who: 0, replacement: 'flower', discards: []});
  });

  test('a throw by somebody else means that it has come and gone', () => {
    const on = play(due(), {do: 'seen', seat: 1, tile: tile('9m')});
    expect(on).toMatchObject({who: 2, replacement: 'none'});
    expect(play(on, {do: 'draw', tile: tile('9p')}).drawnAfter).toBe('none');
  });
});

test('Riichi: my five can be corrected to the red one although a red one was noted for others', () => {
  const state = play(deal('123m456s789s15p11z', 'riichi'), {do: 'seen', seat: 1, tile: tile('0p', 'riichi')});
  const result = act(state, {do: 'fix', from: tile('5p'), to: tile('0p', 'riichi')}, true);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(formatTiles(result.state.discards.map(entry => entry.tile))).toBe('5p');
  expect(result.state.extra.every(count => count === 0)).toBe(true);
});
