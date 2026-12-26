/**
 * Compares the engine with thousands of random hands scored by an independent solver.
 * Run: node tools/compare-random.ts riichi path/to/riichi-random.jsonl
 */
import {readFileSync} from 'node:fs';
import type {CardLine} from '../src/engine/american.ts';
import {standing} from '../src/engine/ready.ts';
import {scoreWin} from '../src/engine/score.ts';
import {formatTiles, parseTiles} from '../src/engine/tiles.ts';
import type {RuleSet} from '../src/engine/types.ts';
import {asFixture, readHand, type KnownHand} from '../tests/fixture.ts';

const [rules, file, cardFile] = process.argv.slice(2) as [RuleSet, string, string?];
const card: CardLine[] = cardFile ? JSON.parse(readFileSync(cardFile, 'utf8')).lines : [];
const same = (a: unknown, b: unknown) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
const sortKeys = (value: unknown): unknown =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, sortKeys(v)]))
    : value;
let total = 0;
let scored = 0;
const wrong: string[] = [];
for (const text of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
  const known = JSON.parse(text) as KnownHand;
  const {hand, house, win} = readHand(known, rules);
  total++;
  const {away, waits} = standing(rules, card, hand);
  const expectedWaits = formatTiles(parseTiles(known.waits, rules).sort((a, b) => a - b));
  if (away !== known.distance) wrong.push(`${known.id} ${known.hand} ${known.melds}: distance ${away}, expected ${known.distance}`);
  if (formatTiles(waits) !== expectedWaits) wrong.push(`${known.id} ${known.hand} ${known.melds}: waits ${formatTiles(waits)}, expected ${expectedWaits}`);
  if (!win) continue;
  scored++;
  const score = asFixture(scoreWin(house, card, hand, win), rules, win.by);
  const expected = known.score && {...known.score};
  if (expected && rules === 'american') delete expected.line;
  if (!same(score, expected)) wrong.push(`${known.id} ${known.hand} ${known.melds} + ${known.win!.tile}: ${JSON.stringify(score)} expected ${JSON.stringify(expected)}`);
}
console.log(`${rules}: ${total} hands, ${scored} scored, ${wrong.length} differences`);
for (const text of wrong.slice(0, 12)) console.log('  ' + text);
process.exitCode = wrong.length > 0 ? 1 : 0;
