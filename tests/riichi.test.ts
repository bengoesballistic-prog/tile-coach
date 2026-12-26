import {describe, expect, test} from 'vitest';
import {scoreRiichi} from '../src/engine/riichi.ts';
import {parseTiles} from '../src/engine/tiles.ts';
import type {HouseRules, Meld, MeldType, Win, Wind} from '../src/engine/types.ts';

const house = (seat: Wind = 1, round: Wind = 0): HouseRules =>
  ({rules: 'riichi', seat, round, minFaan: 0, redFives: true});
const melds = (...texts: string[]): Meld[] => texts.map(text => {
  const [type, tiles] = text.split(':') as [MeldType, string];
  return {type, tiles: parseTiles(tiles, 'riichi')};
});
const score = (
  concealed: string, tile: string, by: Win['by'] = 'discard',
  options: {melds?: Meld[]; win?: Partial<Win>; house?: HouseRules} = {},
) => scoreRiichi(
  {concealed: parseTiles(concealed, 'riichi'), melds: options.melds ?? [], bonus: []},
  {tile: parseTiles(tile, 'riichi')[0]!, by, ...options.win},
  options.house ?? house(),
);
const yaku = (result: ReturnType<typeof score>) =>
  Object.fromEntries((result?.items ?? []).map(item => [item.name, item.value]));

describe('common closed hands', () => {
  test('riichi, self-draw, pinfu, all simples: 4 han 20 fu is 1300 and 2600', () => {
    const won = score('234567m34567p88s', '8p', 'self', {win: {riichi: 1}});
    expect(yaku(won)).toEqual({riichi: 1, 'menzen tsumo': 1, pinfu: 1, tanyao: 1});
    expect(won).toMatchObject({units: 4, fu: 20, pay: {others: 1300, dealer: 2600}, points: 5200, ok: true});
  });

  test('pinfu on a discard is 30 fu', () => {
    expect(score('234567m34567p99s', '8p', 'discard')).toMatchObject({units: 1, fu: 30, pay: {discarder: 1000}});
  });

  test('seven pairs is 2 han 25 fu', () => {
    const won = score('1122m3344p5566s7z', '7z');
    expect(yaku(won)).toEqual({chiitoitsu: 2});
    expect(won).toMatchObject({units: 2, fu: 25, pay: {discarder: 1600}});
  });

  test('two identical run pairs beat seven pairs', () => {
    expect(yaku(score('223344m556677p8s', '8s'))).toEqual({ryanpeikou: 3, tanyao: 1});
  });

  test('dealer, 2 han 40 fu on a discard is 3900', () => {
    const won = score('77z123m456p78p999s', '9p', 'discard', {win: {riichi: 1, ippatsu: true, dora: parseTiles('8m')}, house: house(0, 0)});
    expect(yaku(won)).toEqual({riichi: 1, ippatsu: 1});
    expect(won).toMatchObject({units: 2, fu: 40, pay: {discarder: 3900}});
  });

  test('dora, red fives and ura dora add han but are not yaku', () => {
    const won = score('234m067p34567s88p', '8s', 'discard', {win: {riichi: 1, dora: parseTiles('7p'), ura: parseTiles('1m')}});
    expect(yaku(won)).toMatchObject({riichi: 1, pinfu: 1, tanyao: 1, dora: 2, 'aka dora': 1, 'ura dora': 1});
    expect(won?.units).toBe(7);
    expect(won?.pay).toEqual({discarder: 12000});
  });
});

describe('open hands', () => {
  test('no yaku may not be declared', () => {
    const won = score('456m78p99s', '9p', 'discard', {melds: melds('chow:123m', 'pung:222s')});
    expect(won).toMatchObject({ok: false, problem: 'No yaku'});
  });

  test('dora alone is still no yaku', () => {
    expect(score('456m78p99s', '9p', 'discard', {
      melds: melds('chow:123m', 'pung:222s'), win: {dora: parseTiles('1s')},
    })).toMatchObject({ok: false, problem: 'No yaku'});
  });

  test('open half flush with a dragon pung and both winds', () => {
    const won = score('23455m11z', '1z', 'discard', {
      melds: melds('pung:777z', 'chow:678m'), house: house(0, 0),
    });
    expect(yaku(won)).toEqual({honitsu: 2, 'yakuhai red': 1, 'yakuhai seat wind': 1, 'yakuhai round wind': 1});
    expect(won?.pay).toEqual({discarder: 12000});
  });

  test('an open hand without fu still scores 30 fu on a discard', () => {
    expect(score('456p67s88s', '8s', 'discard', {melds: melds('chow:234m', 'chow:345p')}))
      .toMatchObject({units: 1, fu: 30, pay: {discarder: 1000}});
  });

  test('open straight and mixed runs lose a han', () => {
    expect(yaku(score('789p99s23m', '1m', 'discard', {melds: melds('chow:123p', 'chow:456p')}))).toEqual({ittsu: 1});
    expect(yaku(score('123p99s78m', '9m', 'discard', {melds: melds('chow:123m', 'chow:123s')})))
      .toEqual({'sanshoku doujun': 1, junchan: 2});
  });
});

describe('pungs', () => {
  test('a pung finished on a discard is not concealed', () => {
    const ron = score('222m555p888s44m66m', '4m', 'discard');
    expect(yaku(ron)).toEqual({toitoi: 2, sanankou: 2, tanyao: 1});
    const tsumo = score('222m555p888s44m66m', '4m', 'self');
    expect(yaku(tsumo)).toEqual({suuankou: 13});
    expect(tsumo?.pay).toEqual({others: 8000, dealer: 16000});
  });

  test('three concealed pungs stay three when the winning tile fits a run', () => {
    // 4m can finish 456m, so 444m counts as concealed.
    expect(yaku(score('444m56m222p333s77s', '4m', 'discard'))).toMatchObject({sanankou: 2});
  });

  test('kong fu adds up', () => {
    // 20 + 10 closed ron + 32 closed honor kong + 2 pair wait = 64, rounds to 70.
    const won = score('123m456p789s2p', '2p', 'discard', {melds: melds('ckong:7777z')});
    expect(yaku(won)).toEqual({'yakuhai red': 1});
    expect(won).toMatchObject({fu: 70, pay: {discarder: 2300}});
  });

  test('small three dragons comes with its two dragon pungs', () => {
    expect(yaku(score('55566677z234m23s', '4s', 'discard')))
      .toEqual({shousangen: 2, 'yakuhai white': 1, 'yakuhai green': 1});
  });
});

describe('limits and yakuman', () => {
  test('full flush with a straight and twin runs is a triple mangan', () => {
    const won = score('1234567895578m', '9m', 'discard', {win: {riichi: 1}});
    expect(yaku(won)).toEqual({riichi: 1, pinfu: 1, iipeikou: 1, ittsu: 2, chinitsu: 6});
    expect(won?.pay).toEqual({discarder: 24000});
  });

  test('thirteen orphans and big three dragons', () => {
    expect(yaku(score('119m19s19p123456z', '7z'))).toEqual({kokushi: 13});
    expect(score('119m19s19p123456z', '7z')?.pay).toEqual({discarder: 32000});
    expect(yaku(score('77z234m99s', '7z', 'discard', {melds: melds('pung:555z', 'pung:666z')}))).toEqual({daisangen: 13});
  });
});

test('not complete is not a win', () => {
  expect(score('123456789m23p55s', '7z')).toBeNull();
});
