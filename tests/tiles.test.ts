import {describe, expect, test} from 'vitest';
import {
  copiesOf, countKinds, formatTiles, kindOf, parseTiles, shortName, sortTiles, tileName,
} from '../src/engine/tiles.ts';

describe('tile notation', () => {
  test('reads suits, honors, red fives, flowers and jokers', () => {
    expect(parseTiles('19m19s19p')).toEqual([0, 8, 9, 17, 18, 26]);
    expect(parseTiles('1234567z')).toEqual([27, 28, 29, 30, 33, 32, 31]);
    expect(parseTiles('0m0s0p')).toEqual([36, 37, 38]);
    expect(parseTiles('18f')).toEqual([40, 47]);
    expect(parseTiles('11f1j', 'american')).toEqual([34, 34, 35]);
  });

  test('round-trips through text', () => {
    for (const text of ['123m456s789p1122z', '0m55p', '55567z', '16f']) {
      expect(formatTiles(parseTiles(text))).toBe(text);
    }
    expect(formatTiles(parseTiles('11f111j', 'american'))).toBe('11f111j');
  });

  test('rejects nonsense', () => {
    expect(() => parseTiles('12')).toThrow();
    expect(() => parseTiles('8z')).toThrow();
    expect(() => parseTiles('3q')).toThrow();
  });
});

describe('tile facts', () => {
  test('a red five is a five and a Hong Kong bonus tile is a flower', () => {
    expect([36, 37, 38].map(kindOf)).toEqual([4, 13, 22]);
    expect([40, 47].map(kindOf)).toEqual([34, 34]);
    expect(Array.from(countKinds(parseTiles('055m')))[4]).toBe(3);
  });

  test('copies in the set depend on the rules', () => {
    expect(copiesOf(4, 'hk')).toBe(4);
    expect(copiesOf(36, 'riichi')).toBe(1);
    expect(copiesOf(36, 'hk')).toBe(0);
    expect(copiesOf(42, 'hk')).toBe(1);
    expect(copiesOf(42, 'american')).toBe(0);
    expect(copiesOf(34, 'american')).toBe(8);
    expect(copiesOf(35, 'american')).toBe(8);
    expect(copiesOf(35, 'riichi')).toBe(0);
  });

  test('names are what people at that table say', () => {
    expect(tileName(11, 'hk')).toBe('3 bamboo');
    expect(tileName(4, 'hk')).toBe('5 characters');
    expect(tileName(4, 'american')).toBe('5 crak');
    expect(tileName(33, 'american')).toBe('soap');
    expect(tileName(33, 'riichi')).toBe('white dragon');
    expect(tileName(27, 'hk')).toBe('east wind');
    expect(tileName(38, 'riichi')).toBe('red 5 dots');
    expect(tileName(40, 'hk')).toBe('flower 1');
    expect(tileName(47, 'hk')).toBe('season 4');
    expect(shortName(11, 'hk')).toBe('3 bam');
    expect(shortName(31, 'hk')).toBe('red');
    expect(shortName(27, 'hk')).toBe('east');
  });

  test('sorting puts suits together and a red five next to the other fives', () => {
    expect(formatTiles(sortTiles(parseTiles('9p7z1m0m4m6m5m')))).toBe('14056m9p7z');
  });
});
