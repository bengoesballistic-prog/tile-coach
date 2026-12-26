import {beforeEach, describe, expect, test, vi} from 'vitest';
import {parseSpeech} from '../src/engine/dictation.ts';
import {formatTiles, parseTiles, sortTiles} from '../src/engine/tiles.ts';
import type {RuleSet} from '../src/engine/types.ts';

/** What the app remembers, and what dictation does with it, as the screens use them. */

// The toolkit brings its style sheets along, which only a browser build can read.
vi.mock('@wearables-ui-toolkit/mrbd', () => ({preserveFocusedInteractableDuringNavigation: () => undefined}));
const memory = new Map<string, string>();
vi.stubGlobal('localStorage', {getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => memory.set(key, value)});
vi.stubGlobal('window', {setTimeout, clearTimeout, addEventListener: () => undefined});
vi.stubGlobal('document', {addEventListener: () => undefined, hidden: false});
vi.stubGlobal('history', {replaceState: () => undefined, pushState: () => undefined, back: () => undefined});

type Store = typeof import('../src/ui/store.ts');
let store: Store;
let speak: (text: string) => void;

/** As when the page is opened again. */
async function openApp() {
  vi.resetModules();
  store = await import('../src/ui/store.ts');
  const {applySpoken} = await import('../src/ui/spoken.ts');
  speak = text => {
    const table = store.tableNow()!;
    applySpoken(parseSpeech(text, table.house.rules, table.phase === 'deal' ? {dealing: true} : {seat: table.house.seat}));
  };
}
const saved = () => new Promise(done => setTimeout(done, 300));
const tile = (text: string, rules: RuleSet = 'hk') => parseTiles(text, rules)[0]!;
const table = () => store.tableNow()!;
const held = () => formatTiles(sortTiles(table().hand.concealed));
const thrown = () => table().discards.map(({seat, tile: own}) => `${seat}:${formatTiles([own])}`);

/** A hand at a real table; I am South. */
function deal(text: string, rules: RuleSet = 'hk') {
  store.changeSettings({rules, seat: 1, tiles: 'hand'});
  store.startHand();
  for (const own of parseTiles(text, rules)) expect(store.perform({do: 'add', tile: own})).toBe(true);
}

beforeEach(async () => {
  memory.clear();
  await openApp();
});

describe('settings while a hand is on', () => {
  test('a swipe on Rules keeps the hand until a new one is started', () => {
    deal('55p123m789s11z246s');
    store.changeSettings({rules: 'riichi'});
    expect(store.needsNewHand()).toBe(true);
    expect(held()).toBe('123m246789s55p11z');
    store.changeSettings({rules: 'hk'});
    expect(store.needsNewHand()).toBe(false);
    store.changeSettings({rules: 'american'});
    store.keepRules();
    expect(store.current().settings.rules).toBe('hk');
  });

  test('Undo brings back the hand before an unwanted "New hand"', () => {
    deal('55p123m789s11z246s');
    store.changeSettings({rules: 'riichi'});
    store.startHand();
    expect(table().hand.concealed).toEqual([]);
    store.undo();
    expect(held()).toBe('123m246789s55p11z');
    expect(store.current().settings.rules).toBe('hk');
  });

  test('Undo takes back moves, not winds or minimum', () => {
    deal('55p123m789s11z246s');
    store.perform({do: 'seen', seat: 3, tile: tile('9p')});
    store.changeSettings({seat: 2, round: 1, minFaan: 1});
    store.undo();
    expect(thrown()).toEqual([]);
    expect(table().house).toMatchObject({seat: 2, round: 1, minFaan: 1});
    expect(store.current().settings).toMatchObject({seat: 2, round: 1, minFaan: 1});
  });

  test('practice: the minimum counts at once, other rules ask for a new hand', () => {
    store.changeSettings({mode: 'practice', rules: 'hk', minFaan: 3});
    store.startHand();
    store.changeSettings({minFaan: 0});
    const {practice} = store.current();
    expect([practice!.table, ...practice!.bots].map(own => own.house.minFaan)).toEqual([0, 0, 0, 0]);
    store.changeSettings({rules: 'riichi'});
    expect(store.needsNewHand()).toBe(true);
  });

  test('a paused hand at the table survives practice with other rules', () => {
    deal('55p123m789s11z246s');
    store.changeSettings({mode: 'practice'});
    store.changeSettings({rules: 'riichi', seat: 3});
    store.startHand();
    store.changeSettings({mode: 'live', rules: 'hk', seat: 1});
    expect(held()).toBe('123m246789s55p11z');
    expect(store.needsNewHand()).toBe(false);
  });
});

test('American practice keeps its made-up hands when the page is opened again', async () => {
  store.changeSettings({mode: 'practice', rules: 'american'});
  store.startHand();
  const lines = table().card.length;
  expect(lines).toBeGreaterThan(0);
  await saved();
  await openApp();
  const {practice} = store.current();
  expect([practice!.table, ...practice!.bots].map(own => own.card.length)).toEqual([lines, lines, lines, lines]);
});

test('moving along the seats is no step for Undo', () => {
  deal('55p123m789s11z246s');
  store.perform({do: 'seen', seat: 3, tile: tile('9p')});
  store.perform({do: 'who', seat: 1});
  store.undo();
  expect(thrown()).toEqual([]);
});

describe('spoken moves', () => {
  test('flowers said last are not lost', () => {
    store.changeSettings({rules: 'hk', seat: 1, tiles: 'hand'});
    store.startHand();
    speak('two three four characters, five six seven characters, two three dots, eight eight dots, three red dragons, flower three, season one');
    expect(table().phase).toBe('wait');
    expect(formatTiles(table().hand.bonus)).toBe('35f');
  });

  test('"kong of" makes the kong', () => {
    deal('6666z123m789s246p');
    speak('I draw nine dots, kong of green dragons');
    expect(table().hand.melds).toMatchObject([{type: 'ckong'}]);
    expect(thrown()).toEqual([]);
  });

  test('"pung of" and a spoken run make those sets', () => {
    deal('55p34s123m789m114z');
    speak('right five dots, pung of five dots, throw north');
    expect(table().hand.melds).toMatchObject([{type: 'pung', from: 1}]);
    expect(thrown()).toEqual(['1:5p', '0:4z']);
    speak('left five bamboo, chow three four five bamboo');
    expect(table().hand.melds[1]).toMatchObject({type: 'chow', tiles: parseTiles('345s')});
  });

  test('American: others take sets with jokers, and never show a kong of their own', () => {
    deal('123456789m1234p', 'american');
    speak('left nine bamboo, across pung nine bamboo with a joker');
    expect(table().others[2]!.melds).toMatchObject([{type: 'pung', tiles: [17, 17, 35]}]);
    speak('right kong three bamboo');
    expect(table().others[1]!.melds).toEqual([]);
    expect(store.current().message).toBe('First enter the tile that was thrown');
  });

  test('a claim that does not fit changes nothing and says so', () => {
    deal('55p34s123m789m114z');
    speak('left nine bamboo, pung of nine bamboo');
    expect(thrown()).toEqual(['3:9s']);
    expect(table()).toMatchObject({phase: 'wait', hand: {melds: []}});
    expect(store.current().message).toBe('No pung with that tile now');
  });

  test('sets of others get the tiles that were named', () => {
    deal('4488p123m789s147z');
    speak('left nine dots, right pung');
    expect(table().others[1]!.melds).toMatchObject([{type: 'pung'}]);
    expect(table().who).toBe(1);
    speak('right five dots, across north, left one dots, I draw one bamboo, throw four dots, right chow two three four dots');
    expect(table().others[1]!.melds[1]).toMatchObject({type: 'chow', tiles: parseTiles('234p')});
  });

  test('a run that could be several is asked for', () => {
    deal('4488p123m789s147z');
    speak('I draw one bamboo, throw four dots, right chow');
    expect(table().others[1]!.melds).toEqual([]);
    expect(store.current().message).toBe('Which run? Say all three tiles');
  });

  test("another player's own kong is entered", () => {
    deal('78s123m456p11277z');
    speak('across kong nine bamboo');
    expect(table().others[2]!.melds).toMatchObject([{type: 'ckong', tiles: parseTiles('9999s')}]);
    speak('across north');
    speak('left eight dots, across pung of eight dots, throws two dots');
    expect(table().others[2]!.melds).toHaveLength(2);
    speak('across kong eight dots');
    expect(table().others[2]!.melds[1]).toMatchObject({type: 'kong', from: 3});
  });

  test('a tile without a name goes to whoever is next', () => {
    deal('55p34s123m789m114z');
    speak('nine bamboo, right north');
    expect(thrown()).toEqual(['3:9s', '1:4z']);
  });
});
