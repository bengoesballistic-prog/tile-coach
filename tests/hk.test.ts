import {describe, expect, test} from 'vitest';
import {scoreHk} from '../src/engine/hk.ts';
import {parseTiles} from '../src/engine/tiles.ts';
import type {HouseRules, Meld, MeldType, Tile, Win, Wind} from '../src/engine/types.ts';

const house = (seat: Wind = 1, round: Wind = 0, minFaan = 3): HouseRules =>
  ({rules: 'hk', seat, round, minFaan, redFives: false});
const melds = (...texts: string[]): Meld[] => texts.map(text => {
  const [type, tiles] = text.split(':') as [MeldType, string];
  return {type, tiles: parseTiles(tiles)};
});
const score = (
  concealed: string, tile: string, by: Win['by'] = 'discard',
  options: {melds?: Meld[]; bonus?: string; win?: Partial<Win>; house?: HouseRules} = {},
) => scoreHk(
  {concealed: parseTiles(concealed), melds: options.melds ?? [], bonus: parseTiles(options.bonus ?? '3f') as Tile[]},
  {tile: parseTiles(tile)[0]!, by, ...options.win},
  options.house ?? house(),
);
const items = (result: ReturnType<typeof score>) =>
  Object.fromEntries((result?.items ?? []).map(item => [item.name, item.value]));

describe('ordinary hands', () => {
  test('all chows, concealed, self-drawn', () => {
    const won = score('123456789m23p55s', '4p', 'self');
    expect(items(won)).toEqual({'Common Hand': 1, 'Fully Concealed Hand': 1, 'Self-Pick': 1});
    expect(won).toMatchObject({units: 3, ok: true, pay: {others: 4}, points: 12});
  });

  test('a cheap hand is complete but may not be declared', () => {
    const won = score('456789m23p55s', '4p', 'discard', {melds: melds('chow:123m')});
    expect(items(won)).toEqual({'Common Hand': 1});
    expect(won).toMatchObject({units: 1, ok: false, problem: 'Only 1 faan, need 3'});
  });

  test('pungs, one suit with honors, dragon and both winds', () => {
    const won = score('222s99s77z', '7z', 'discard', {melds: melds('pung:111z', 'pung:555s'), house: house(0, 0)});
    expect(items(won)).toEqual({
      'All in Triplets': 3, 'Mixed One Suit': 3, 'Red Dragon': 1, 'Seat Wind': 1, 'Round Wind': 1,
    });
    expect(won).toMatchObject({units: 9, pay: {discarder: 96}, points: 96});
  });

  test('takes the better of two readings', () => {
    // 111222333m is three pungs here, three chows would be worth less.
    const won = score('111222333m5p', '5p', 'discard', {melds: melds('pung:999s')});
    expect(items(won)).toEqual({'All in Triplets': 3});
  });

  test('small dragons already contain their pungs; great dragons too', () => {
    expect(items(score('6667z123m', '7z', 'discard', {melds: melds('pung:555z', 'chow:456p')})))
      .toEqual({'Small Dragons': 5});
    expect(items(score('66677z11m', '7z', 'discard', {melds: melds('pung:555z', 'chow:456p')})))
      .toEqual({'Great Dragons': 8});
  });

  test('flowers: none, own, others, a full set', () => {
    expect(items(score('123456789m23p55s', '4p', 'discard', {bonus: ''}))).toMatchObject({'No Flowers': 1});
    expect(items(score('123456789m23p55s', '4p', 'discard', {bonus: '2f6f'}))).toMatchObject({'Own Flower': 1, 'Own Season': 1});
    expect(items(score('123456789m23p55s', '4p', 'discard', {bonus: '1234f'}))).toMatchObject({'All Four Flowers': 2});
    expect(items(score('123456789m23p55s', '4p', 'discard', {bonus: '1234f'}))).not.toHaveProperty('Own Flower');
  });

  test('replacement tiles, robbing a kong, last tile', () => {
    expect(items(score('123456789m23p55s', '4p', 'self', {win: {afterKong: true}})))
      .toMatchObject({'Win by Kong': 2});
    expect(items(score('123456789m23p55s', '4p', 'self', {win: {afterKong: true}}))).not.toHaveProperty('Self-Pick');
    expect(items(score('123456789m23p55s', '4p', 'discard', {win: {robKong: true}}))).toMatchObject({'Robbing the Kong': 1});
    expect(items(score('123456789m23p55s', '4p', 'self', {win: {lastTile: true}})))
      .toMatchObject({'Last Catch': 1, 'Self-Pick': 1});
  });

  test('a concealed kong keeps the hand concealed', () => {
    const won = score('456789m23p55s', '4p', 'discard', {melds: melds('ckong:1111m')});
    expect(items(won)).toEqual({'Fully Concealed Hand': 1});
  });
});

describe('limit hands', () => {
  test('thirteen orphans', () => {
    expect(score('19m19s19p1234567z', '7z')).toMatchObject({units: 13, pay: {discarder: 384}});
  });

  test('nine gates needs a concealed hand', () => {
    expect(items(score('1112345678999m', '5m', 'discard'))).toMatchObject({'Nine Gates': 10});
  });

  test('great winds and all honors never pass the cap', () => {
    const won = score('444z5z', '5z', 'self', {melds: melds('pung:111z', 'pung:222z', 'pung:333z')});
    expect(won?.units).toBe(13);
    expect(items(won)).toMatchObject({'Great Winds': 13});
  });

  test('self triplets when the pair completes', () => {
    const won = score('111m333s555p888m2z', '2z', 'discard');
    expect(items(won)).toEqual({'Self Triplets': 10});
  });

  test('a limit hand never lowers a better ordinary count', () => {
    // All One Suit 7 + All in Triplets 3 + concealed 1 + self-draw 1 beats Self Triplets 10 + 1.
    expect(score('111222333444m5m', '5m', 'self')?.units).toBeGreaterThanOrEqual(12);
  });
});

describe('not a win', () => {
  test('wrong tile, wrong count, fifth copy', () => {
    expect(score('123456789m23p55s', '7z')).toBeNull();
    expect(score('123456789m23p5s', '4p')).toBeNull();
    expect(score('1111m234567p789s', '1m')).toBeNull();
  });

  test('seven pairs is not a hand at a Hong Kong table', () => {
    expect(score('1122m3344p5566s7z', '7z')).toBeNull();
  });
});
