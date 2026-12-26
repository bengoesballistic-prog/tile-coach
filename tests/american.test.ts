import {describe, expect, test} from 'vitest';
import {
  americanHelpful, americanMissing, expandCard, parseLine, scoreAmerican, shapesFor, tidyLine, type CardLine,
} from '../src/engine/american.ts';
import {copiesOf, countKinds, formatTiles, JOKER, parseTiles} from '../src/engine/tiles.ts';
import type {Meld, Win} from '../src/engine/types.ts';

// Invented lines. They use number families that no printed card uses.
const line = (id: string, text: string, extra: Partial<CardLine> = {}): CardLine =>
  ({id, text, slide: false, concealed: false, value: 25, ...extra});
const A = line('A', 'FF 111a 4444a 77b DDDb');
const B = line('B', '258a 258b 258c NN EE S', {concealed: true, value: 50});
const C = line('C', 'FF 22a 555a 8888a DDDa', {slide: true, value: 30});
const D = line('D', '44444a 777b 1111c NN', {value: 45});

const meld = (tiles: string): Meld => {
  const parsed = parseTiles(tiles, 'american');
  return {type: (['pung', 'kong', 'quint', 'sextet'] as const)[parsed.length - 3]!, tiles: parsed};
};
const state = (card: CardLine[], concealed: string, exposed: string[] = []) => {
  const melds = exposed.map(meld);
  const tiles = parseTiles(concealed, 'american');
  const counts = countKinds(tiles);
  const unseen = new Uint8Array(36);
  const mine = countKinds([...tiles, ...melds.flatMap(m => m.tiles)]);
  for (let kind = 0; kind < 36; kind++) unseen[kind] = copiesOf(kind, 'american') - mine[kind]!;
  return {shapes: shapesFor(expandCard(card), melds), counts, unseen, hand: {concealed: tiles, melds, bonus: []}};
};
const away = (...args: Parameters<typeof state>) => {
  const s = state(...args);
  return americanMissing(s.shapes, s.counts, s.unseen) - 1;
};
const waits = (...args: Parameters<typeof state>) => {
  const s = state(...args);
  return formatTiles(americanHelpful(s.shapes, s.counts, s.unseen));
};

describe('reading a line the wearer typed', () => {
  test('groups, colours and totals', () => {
    const parsed = parseLine('FF 111a 4444a 77b DDDb');
    expect(parsed.error).toBeUndefined();
    expect(parsed.tiles).toBe(14);
    expect(parsed.groups.map(g => [g.symbol, g.size, g.colour])).toEqual([
      ['F', 2, 0], ['1', 3, 0], ['4', 4, 0], ['7', 2, 1], ['D', 3, 1],
    ]);
  });

  test('says what is wrong instead of guessing', () => {
    expect(parseLine('FF 111a').error).toBe('5 of 14 tiles');
    expect(parseLine('FF 111a 4444a 77b DDDb 9').error).toBe('15 of 14 tiles');
    expect(parseLine('FF 11x').error).toBe('Cannot read "11x"');
    expect(parseLine('').error).toBe('0 of 14 tiles');
  });

  test('forgives handwriting and dictation', () => {
    expect(tidyLine('ff 111A 4444a 77B dddb')).toBe('FF 111a 4444a 77b DDDb');
    expect(tidyLine('flower flower one one one four four four four')).toBe('FF 111 4444');
    expect(tidyLine('north north soap soap O 2 2 2')).toBe('NN 000 222');
    expect(tidyLine('pair of flowers, kong of 4, pung of dragons')).toBe('FF 4444 DDD');
  });
});

describe('every way a line can be made', () => {
  test('colours are different suits, slides move all numbers together', () => {
    expect(expandCard([A])).toHaveLength(6);
    expect(expandCard([B])).toHaveLength(1);
    expect(expandCard([C])).toHaveLength(9);
    expect(expandCard([line('bad', 'FF 111a')])).toHaveLength(0);
  });

  test('the matching dragon follows the suit', () => {
    const kinds = expandCard([line('E', '1111a DDDDa 4444a FF')]).map(t => t.groups[1]!.kind).sort((a, b) => a - b);
    expect(kinds).toEqual([31, 32, 33]);
  });
});

describe('distance, winning tiles and jokers', () => {
  test('one tile short', () => {
    expect(away([A], '11f1114444m77s66z')).toBe(0);
    expect(waits([A], '11f1114444m77s66z')).toBe('6z1j');
  });

  test('a joker never completes a pair', () => {
    expect(waits([A], '11f1114444m7s66z1j')).toBe('7s');
  });

  test('a fifth copy can only be a joker', () => {
    expect(waits([D], '4444m777s1111p44z')).toBe('1j');
  });

  test('singles and pairs get no help from jokers', () => {
    expect(away([B], '258m258s259p44z11z')).toBe(1);
    expect(away([B], '258m258s259p44z1z1j')).toBe(2);
  });

  test('exposures must match a group exactly', () => {
    expect(away([A], '11f4444m77s66z', ['111m'])).toBe(0);
    expect(away([A], '11f444m77s66z', ['1111m'])).toBeGreaterThan(20);
    expect(waits([A], '11f111m77s66z', ['44m11j'])).toBe('6z1j');
  });

  test('a concealed line allows no exposure', () => {
    expect(state([B], '258m258s25p44z', ['111z']).shapes).toHaveLength(0);
  });

  test('tiles that are gone rule a line out', () => {
    const s = state([A], '11f1114444m7s666z');
    expect(americanMissing(s.shapes, s.counts, s.unseen)).toBe(1);
    s.unseen[15] = 0; // every other 7 bam is on the table
    expect(americanMissing(s.shapes, s.counts, s.unseen)).toBeGreaterThan(1);
  });
});

describe('what a win pays', () => {
  const win = (card: CardLine[], concealed: string, tile: string, by: Win['by'], exposed: string[] = []) =>
    scoreAmerican(state(card, concealed, exposed).hand, {tile: parseTiles(tile, 'american')[0]!, by}, expandCard(card));

  test('the discarder pays double, jokerless doubles again', () => {
    expect(win([A], '11f1114444m77s66z', '6z', 'discard')).toMatchObject({units: 25, pay: {discarder: 100, others: 50}, points: 200});
    expect(win([A], '11f1114444m7s6z11j', '7s', 'discard')).toMatchObject({units: 25, pay: {discarder: 50, others: 25}, points: 100});
  });

  test('self-drawn: everyone pays double', () => {
    expect(win([A], '11f1114444m7s6z11j', '7s', 'self')).toMatchObject({pay: {others: 50}, points: 150});
  });

  test('lines that cannot use jokers get no jokerless bonus', () => {
    expect(win([B], '258m258s258p44z1z2z', '1z', 'discard')).toMatchObject({units: 50, pay: {discarder: 100, others: 50}});
  });

  test('a joker can be drawn to win but never taken from a discard', () => {
    expect(win([A], '11f1114444m77s66z', '1j', 'self')).toMatchObject({units: 25});
    expect(win([A], '11f1114444m77s66z', '1j', 'discard')).toBeNull();
  });

  test('no line, no win', () => {
    expect(win([A], '11f1114444m77s66z', '5p', 'discard')).toBeNull();
  });

  test('the best paying line counts', () => {
    const cheap = {...A, id: 'cheap', value: 25};
    const dear = {...A, id: 'dear', value: 40};
    expect(win([cheap, dear], '11f1114444m77s66z', '6z', 'discard')?.units).toBe(40);
  });
});

test('jokers are not a kind any line asks for', () => {
  for (const target of expandCard([A, B, C, D])) expect(target.groups.every(g => g.kind !== JOKER)).toBe(true);
});
