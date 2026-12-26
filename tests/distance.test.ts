import {describe, expect, test} from 'vitest';
import {helpful, IMPOSSIBLE, missing, type Route} from '../src/engine/distance.ts';
import {parseTiles, PLAIN_KINDS} from '../src/engine/tiles.ts';
import {counts, fullCaps, random, shuffledWall} from './helpers.ts';

/** Tiles away from ready, as the wearer reads it. */
const away = (text: string, sets = 4, route?: Route) => missing(counts(text), fullCaps(), sets, route) - 1;
/** Winning tiles; empty when the hand is not ready. */
const waits = (text: string, sets = 4, route?: Route) =>
  away(text, sets, route) === 0 ? helpful(counts(text), fullCaps(), sets, route) : [];
const kinds = (text: string) => parseTiles(text).sort((a, b) => a - b);

describe('distance to a ready hand', () => {
  test.each([
    ['123456789m123p1z', '1z'],
    ['12345678m123p11z', '369m'],
    ['12345679m123p11z', '8m'],
    ['12223456m123p11z', '2m1z'],
    ['2345678m123p111z', '258m'],
    ['3334567m123p111z', '24578m'],
    ['2223456777m123p', '12345678m'],
    ['1112345678999m', '123456789m'],
  ])('%s is ready and wins on %s', (hand, wins) => {
    expect(away(hand)).toBe(0);
    expect(waits(hand)).toEqual(kinds(wins));
  });

  test.each([
    ['12345679m125p11z', 1],
    ['12345679m125p1z5s', 2],
    ['1122m3344p5566s7z', 3],
    ['147m258p369s1234z', 8],
    ['19m19s19p1234567z', 8],
  ])('%s is %i away', (hand, distance) => {
    expect(away(hand)).toBe(distance);
    expect(waits(hand)).toEqual([]);
  });

  test('melds already made reduce the sets still needed', () => {
    expect(away('23m11z', 1)).toBe(0);
    expect(waits('23m11z', 1)).toEqual(kinds('14m'));
    expect(away('5z', 0)).toBe(0);
    expect(waits('5z', 0)).toEqual(kinds('5z'));
  });

  test('a complete hand is missing nothing', () => {
    expect(missing(counts('123456789m123p11z'), fullCaps(), 4)).toBe(0);
  });
});

describe('tiles that cannot come', () => {
  test('holding all four of a tile is not a wait on it', () => {
    expect(waits('1111m234567p789s')).toEqual([]);
    expect(away('1111m234567p789s')).toBe(1);
  });

  test('a set whose tiles are all visible is no longer counted', () => {
    const caps = fullCaps();
    const hand = counts('12456789m123p11z');
    expect(missing(hand, caps, 4)).toBe(1);
    caps[2] = 0; // every 3 of characters is on the table
    expect(missing(hand, caps, 4)).toBe(2);
    expect(helpful(hand, caps, 4)).not.toContain(2);
  });

  test('nothing possible at all', () => {
    expect(missing(counts('1z'), new Uint8Array(PLAIN_KINDS), 4)).toBe(IMPOSSIBLE);
  });
});

describe('routes', () => {
  test('one suit with honors ignores the other suits', () => {
    const allow = new Uint8Array(PLAIN_KINDS);
    for (let kind = 9; kind < 18; kind++) allow[kind] = 1;
    for (let kind = 27; kind < 34; kind++) allow[kind] = 1;
    expect(missing(counts('123m456789s11122z'), fullCaps(), 4, {allow})).toBe(3);
  });

  test('all pungs cannot use runs', () => {
    expect(away('111222333m456p1z')).toBe(0);
    expect(away('111222333m456p1z', 4, {runs: false})).toBe(2);
  });

  test('seven pairs needs seven different pairs', () => {
    expect(waits('1122m3344p5566s7z', 4, {pairs: true})).toEqual(kinds('7z'));
    expect(away('1111m3344p5566s7z', 4, {pairs: true})).toBe(2);
  });

  test('thirteen orphans', () => {
    expect(waits('19m19s19p1234567z', 4, {orphans: true})).toEqual(kinds('19m19s19p1234567z'));
    expect(waits('119m19s19p123456z', 4, {orphans: true})).toEqual(kinds('7z'));
    expect(away('123m19s19p123456z', 4, {orphans: true})).toBe(2);
  });

  test('a forced pung must be made', () => {
    expect(away('77z123456789m12p')).toBe(0);
    expect(away('77z123456789m12p', 4, {forced: [31]})).toBe(1);
  });
});

/** Every way to make `sets` sets and a pair, checked one by one. */
function bruteMissing(have: Uint8Array, caps: Uint8Array, sets: number, runs: boolean): number {
  const shapes: number[][] = [];
  for (let kind = 0; kind < PLAIN_KINDS; kind++) shapes.push([kind, kind, kind]);
  if (runs) for (let kind = 0; kind < 27; kind++) if (kind % 9 < 7) shapes.push([kind, kind + 1, kind + 2]);
  const need = new Uint8Array(PLAIN_KINDS);
  let best = IMPOSSIBLE;
  const cost = () => {
    let total = 0;
    for (let kind = 0; kind < PLAIN_KINDS; kind++) {
      if (need[kind]! > caps[kind]!) return IMPOSSIBLE;
      total += Math.max(0, need[kind]! - have[kind]!);
    }
    return total;
  };
  const place = (left: number, from: number) => {
    if (left === 0) {
      for (let kind = 0; kind < PLAIN_KINDS; kind++) {
        need[kind]! += 2;
        best = Math.min(best, cost());
        need[kind]! -= 2;
      }
      return;
    }
    for (let i = from; i < shapes.length; i++) {
      for (const kind of shapes[i]!) need[kind]! += 1;
      place(left - 1, i);
      for (const kind of shapes[i]!) need[kind]! -= 1;
    }
  };
  place(sets, 0);
  return best;
}

test('agrees with trying every possible hand', () => {
  const next = random(20261224);
  for (let round = 0; round < 60; round++) {
    const sets = round % 3 === 0 ? 1 : 2;
    const wall = shuffledWall(next);
    const have = new Uint8Array(PLAIN_KINDS);
    // Draw from a narrow slice of kinds so that hands are interesting.
    const pool = wall.filter(kind => kind < 12 || kind === 31);
    for (const kind of pool.slice(0, sets * 3 + 1)) have[kind]! += 1;
    const caps = new Uint8Array(PLAIN_KINDS);
    for (let kind = 0; kind < PLAIN_KINDS; kind++) {
      caps[kind] = Math.max(have[kind]!, Math.floor(next() * 5));
    }
    const runs = next() < 0.8;
    expect(missing(have, caps, sets, {runs})).toBe(bruteMissing(have, caps, sets, runs));
  }
});

test('helpful tiles are exactly those that lower the distance', () => {
  const next = random(7);
  for (let round = 0; round < 200; round++) {
    const have = new Uint8Array(PLAIN_KINDS);
    for (const kind of shuffledWall(next).slice(0, 13)) have[kind]! += 1;
    const before = missing(have, fullCaps(), 4);
    const expected: number[] = [];
    for (let kind = 0; kind < PLAIN_KINDS; kind++) {
      if (have[kind]! >= 4) continue;
      have[kind]! += 1;
      if (missing(have, fullCaps(), 4) < before) expected.push(kind);
      have[kind]! -= 1;
    }
    expect(helpful(have, fullCaps(), 4)).toEqual(expected);
  }
});

test('is fast: a thousand fresh hands with helpful tiles in well under a second', () => {
  const next = random(99);
  const hands = Array.from({length: 1000}, () => {
    const have = new Uint8Array(PLAIN_KINDS);
    for (const kind of shuffledWall(next).slice(0, 13)) have[kind]! += 1;
    return have;
  });
  const start = performance.now();
  for (const have of hands) helpful(have, fullCaps(), 4);
  expect(performance.now() - start).toBeLessThan(1000);
});
