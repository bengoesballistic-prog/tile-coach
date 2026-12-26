import {readFileSync} from 'node:fs';
import {describe, expect, test} from 'vitest';
import type {CardLine} from '../src/engine/american.ts';
import {standing} from '../src/engine/ready.ts';
import {scoreWin} from '../src/engine/score.ts';
import {formatTiles, parseTiles} from '../src/engine/tiles.ts';
import type {RuleSet} from '../src/engine/types.ts';
import {asFixture, readHand, type KnownHand} from './fixture.ts';

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./known/${name}`, import.meta.url), 'utf8')) as T;
const sorted = (text: string, rules: RuleSet) => formatTiles(parseTiles(text, rules).sort((a, b) => a - b));

function check(rules: RuleSet, file: string, card: CardLine[] = []) {
  const hands = read<KnownHand[]>(file);
  const ready = hands.filter(known => known.distance === 0 && known.waits !== '' && known.score !== null);

  test('has at least 50 ready hands with winning tiles and a score', () => {
    expect(ready.length).toBeGreaterThanOrEqual(50);
    expect(new Set(hands.map(known => known.id)).size).toBe(hands.length);
  });

  test.each(hands.map(known => [known.id, known.name, known] as const))('%s %s', (_id, _name, known) => {
    const {hand, house, win} = readHand(known, rules);
    const {away, waits} = standing(rules, card, hand);
    expect(away, 'distance').toBe(known.distance);
    expect(formatTiles(waits), 'winning tiles').toBe(sorted(known.waits, rules));
    if (!win) return;
    const score = asFixture(scoreWin(house, card, hand, win), rules, win.by);
    const expected = known.score && {...known.score};
    if (expected && rules === 'american') delete expected.line;
    expect(score, 'score').toEqual(expected);
  });
}

describe('Hong Kong', () => check('hk', 'hk.json'));
describe('Riichi', () => check('riichi', 'riichi.json'));
describe('American, on an invented card', () => check('american', 'american.json', read<{lines: CardLine[]}>('american-card.json').lines));
