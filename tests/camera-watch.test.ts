import {expect, it} from 'vitest';
import {newWatch} from '../src/camera/watch.ts';
import {assign, assignInOrder} from '../src/camera/watchMatch.ts';
import {countKinds, parseTiles, sortTiles} from '../src/engine/tiles.ts';
import type {HouseRules, Tile} from '../src/engine/types.ts';
import {Game, type Lying} from './camera-sim.ts';

const tiles = (text: string): Tile[] => parseTiles(text);
const tile = (text: string): Tile => tiles(text)[0]!;
const HK: HouseRules = {rules: 'hk', seat: 1, round: 0, minFaan: 3, redFives: false};
const RIICHI: HouseRules = {rules: 'riichi', seat: 1, round: 0, minFaan: 0, redFives: false};
const HAND = '1479m258s369p127z';

/** South's place at the table: East, on my left, throws first. */
function dealt(house = HK, hand = HAND): Game {
  const game = new Game(house);
  game.hand = tiles(hand);
  game.see(8);
  return game;
}

const held = (game: Game) => sortTiles(game.table.hand.concealed);
const does = (game: Game) => game.told.map(action => action.do);

it('begins with my hand once it is read, and tells nothing else', () => {
  const game = dealt();
  expect(held(game)).toEqual(sortTiles(tiles(HAND)));
  expect(game.table.phase).toBe('wait');
  expect(new Set(does(game))).toEqual(new Set(['add']));
  expect(game.see(10)).toEqual([]);
});

it('puts a row together that never fits into one picture', () => {
  const game = new Game(HK);
  game.hand = tiles(HAND);
  for (let round = 0; round < 6; round++) {
    game.see(1, {only: place => place < 10});
    game.see(1, {only: place => place > 2});
  }
  expect(held(game)).toEqual(sortTiles(tiles(HAND)));
});

it('adds only what is missing when I have entered some tiles by hand', () => {
  const game = new Game(HK);
  game.hand = tiles(HAND);
  for (const own of tiles('147m')) game.enter({do: 'add', tile: own});
  game.see(8);
  expect(held(game)).toEqual(sortTiles(tiles(HAND)));
});

it('does not take the row of the hand before for the new one', () => {
  const game = new Game(HK);
  game.hand = tiles(HAND);
  game.watch = newWatch(tiles(HAND));
  expect(game.see(14)).toEqual([]);
  expect(game.view!.row).toEqual([]);
  game.hand = [];
  game.see(3);
  game.hand = tiles('2358m1346s4478p6z');
  game.see(12);
  expect(held(game)).toEqual(sortTiles(game.hand));
});

it('follows a round: three throws in turn, my draw and my throw', () => {
  const game = dealt();
  game.lay(-3, 12, tile('3m'), 0.4);
  expect(game.see(4)).toEqual([{do: 'seen', seat: 3, tile: tile('3m')}]);
  game.drawn = tile('6s');
  expect(game.see(4)).toEqual([{do: 'draw', tile: tile('6s')}]);
  game.hand = tiles('1479m2568s369p12z');
  game.drawn = null;
  game.lay(1, 9, tile('7z'), 2);
  expect(game.see(4)).toEqual([{do: 'discard', tile: tile('7z')}]);
  game.lay(4, 13, tile('9s'), 1);
  game.see(4);
  game.lay(-1, 16, tile('2m'), 3);
  game.see(4);
  expect(game.table.discards.map(({seat}) => seat)).toEqual([3, 0, 1, 2]);
  expect(held(game)).toEqual(sortTiles(game.hand));
  // Nothing happens, so nothing is told.
  expect(game.see(12)).toEqual([]);
});

it('knows by place and direction who threw in Riichi, whatever the order', () => {
  const game = dealt(RIICHI);
  game.lay(1, 22, tile('4z'), 0);
  game.see(1);
  game.see(20);
  const side = Math.PI / 2;
  game.lay(5.5, 12, tile('8p'), side);
  game.see(4);
  game.lay(-2, 13, tile('5m'), side);
  game.see(4);
  game.lay(1.5, 17.5, tile('9s'), 0);
  game.see(4);
  expect(game.table.discards.map(({seat, tile: thrown}) => [seat, thrown])).toEqual([[1, tile('8p')], [3, tile('5m')], [2, tile('9s')]]);
});

it('tells no throw because of something that only looks like a tile now and then', () => {
  const game = dealt();
  let flower: Lying | null = null;
  for (let i = 0; i < 40; i++) {
    if (flower) game.take(flower);
    flower = null;
    if (i % 3 === 0) {
      [flower] = game.lay(2, 10, tile('1s')) as [Lying];
      flower.score = 0.5;
    }
    game.see(1);
  }
  expect(game.table.discards).toEqual([]);
  expect(Math.max(...game.table.extra)).toBe(0);
});

it('counts a tile once when it is pushed aside', () => {
  const game = dealt();
  const [thrown] = game.lay(-3, 12, tile('3m'), 0.4) as [Lying];
  game.lay(3, 17, tile('6z'), 1);
  game.see(8);
  game.take(thrown);
  game.lay(-1, 14, tile('3m'), 0.9);
  game.see(12);
  expect(countKinds(game.table.discards.map(entry => entry.tile))[tile('3m')]! + game.table.extra[tile('3m')]!).toBe(1);
});

it('is not disturbed by an arm in front of my row or a look elsewhere', () => {
  const game = dealt();
  expect(game.see(3, {only: place => place < 4 || place > 8})).toEqual([]);
  expect(game.see(5, {tilt: 0.2})).toEqual([]);
  expect(game.see(4)).toEqual([]);
});

it('notices a pung I made while nobody looked, and my throw after it', () => {
  const game = dealt(HK, '1479m258s369p155z');
  game.lay(-3, 12, tile('3m'), 0.4);
  game.see(4);
  // The camera was off: somebody threw a red dragon, I took it and threw the one of characters.
  game.at += 30_000;
  game.drop(...tiles('55z'), tile('1m'));
  game.lay(6, 1.6, tiles('555z'));
  game.lay(0, 9, tile('1m'), 0.7);
  game.see(12);
  expect(held(game)).toEqual(sortTiles(game.hand));
  expect(game.table.hand.melds.map(({type}) => type)).toEqual(['pung']);
});

it('sees another player take the last tile', () => {
  const game = dealt();
  const [thrown] = game.lay(-3, 12, tile('3m'), 0.4) as [Lying];
  game.see(4);
  game.take(thrown);
  game.lay(11, 15, tiles('333m'), Math.PI / 2);
  game.see(8);
  expect(game.table.others[1]!.melds).toMatchObject([{type: 'pung', from: 3}]);
  expect(game.table.discards).toMatchObject([{tile: tile('3m'), claimed: true}]);
});

it('knows who took the last tile when only one face of the set can be seen', () => {
  const game = dealt();
  const [thrown] = game.lay(-3, 12, tile('3m'), 0.4) as [Lying];
  game.see(4);
  game.take(thrown);
  game.lay(11, 15, tile('3m'), Math.PI / 2);
  game.see(10);
  expect(game.table.others[1]!.melds).toMatchObject([{type: 'pung', from: 3}]);
  // The turn goes on from there.
  game.lay(4, 13, tile('9s'), 1);
  game.see(5);
  expect(game.table.discards.at(-1)).toMatchObject({seat: 1, tile: tile('9s')});
});

it('logs the same tile thrown again, though a set that holds the others is out of sight', () => {
  const game = dealt();
  const [thrown] = game.lay(-3, 12, tile('3m'), 0.4) as [Lying];
  game.see(4);
  game.take(thrown);
  const set = game.lay(11, 15, tiles('333m'), Math.PI / 2);
  game.see(6);
  set.forEach(own => game.take(own));
  game.see(8);
  game.lay(1, 14, tile('3m'), 2);
  game.see(6);
  expect(game.table.discards).toMatchObject([{tile: tile('3m'), seat: 3, claimed: true}, {tile: tile('3m'), seat: 1}]);
});

it('finds my row again within three seconds when the map of the table went wrong', () => {
  const game = dealt();
  game.lay(-3, 12, [tile('3m'), tile('6z')], 0.4);
  game.see(10);
  game.watch.map.rack = {...game.watch.map.rack!, y: 4, turn: 0.6};
  game.drawn = tile('6s');
  expect(game.see(6)).toContainEqual({do: 'draw', tile: tile('6s')});
});

it('goes on when my rack is moved', () => {
  const game = dealt();
  game.lay(-3, 12, [tile('3m'), tile('6z')], 0.4);
  game.lay(3, 15, tile('9s'), 1);
  game.see(10);
  const logged = game.told.length;
  game.row = {x: 2.5, y: 1.4};
  game.drawn = tile('6s');
  expect(game.see(6)).toEqual([{do: 'draw', tile: tile('6s')}]);
  expect(game.told).toHaveLength(logged + 1);
});

it('does not think that I took tiles because an arm covers one end of my row', () => {
  const game = dealt(HK, '1479m2586s44p255z');
  game.lay(-3, 12, tile('3m'), 0.4);
  game.see(4);
  expect(game.see(16, {only: place => place < 8})).toEqual([]);
  expect(game.see(6)).toEqual([]);
});

it('sees the tile I drew across the top of my row, with a set of mine lying behind it', () => {
  const game = dealt(HK, '1479m2589s33p127z');
  const [thrown] = game.lay(-3, 12, tile('3p'), 0.4) as [Lying];
  game.see(4);
  game.take(thrown);
  game.drop(...tiles('33p'), tile('9m'));
  game.lay(0, 2.3, tiles('333p'));
  game.lay(0, 9, tile('9m'), 0.7);
  game.see(12);
  game.across = true;
  game.drawn = tile('6s');
  expect(game.see(6)).toEqual([{do: 'draw', tile: tile('6s')}]);
});

it('tells two kinds apart that are often mixed up by the tile beside them', () => {
  const game = new Game(HK);
  game.hand = tiles('1233479m258s127z');
  game.doubtful = {place: 3, as: tile('2m')};
  game.see(16);
  expect(held(game)).toEqual(sortTiles(game.hand));
});

it('believes my own set more than a throw that was misread', () => {
  const game = dealt(HK, '1479m2589s33p127z');
  game.lay(-3, 12, tile('3p'), 0.4);
  game.see(4);
  game.lay(3, 13, tile('5p'), 1)[0]!.readAs = tile('3p');
  game.see(6);
  game.lay(-1, 16, tile('9s'), 3);
  game.see(6);
  // The fourth one was thrown and taken while nobody looked, so there seem to be five.
  game.at += 20_000;
  game.drop(...tiles('33p'));
  game.lay(6, 1.6, tiles('333p'));
  game.see(12);
  expect(game.table.hand.melds).toMatchObject([{type: 'pung'}]);
  expect(held(game)).toEqual(sortTiles(game.hand));
});

it('does not fight a correction, and learns from it', () => {
  const game = new Game(HK);
  game.hand = tiles(HAND);
  game.misread.set(tile('8s'), tile('6s'));
  game.see(8);
  expect(held(game)).toContain(tile('6s'));
  game.enter({do: 'fix', from: tile('6s'), to: tile('8s')});
  expect(game.see(30)).toEqual([]);
  expect(held(game)).toEqual(sortTiles(tiles(HAND)));
  expect(game.looks.known).toMatchObject([{answer: tile('8s')}]);
});

it('does not repeat what I took back', () => {
  const game = dealt();
  const before = game.table;
  game.lay(-3, 12, tile('3m'), 0.4);
  expect(game.see(4)).toHaveLength(1);
  game.table = before;
  expect(game.see(20)).toEqual([]);
  // But I can enter it myself, and then it counts once.
  game.enter({do: 'seen', seat: 2, tile: tile('3m')});
  expect(game.see(20)).toEqual([]);
});

it('finds the tile I entered before the camera saw it', () => {
  const game = dealt();
  game.enter({do: 'seen', seat: 3, tile: tile('3m')});
  game.see(1);
  game.lay(-3, 12, tile('3m'), 0.4);
  expect(game.see(12)).toEqual([]);
});

it('counts a flower of mine once, in my row and when it lies beside it', () => {
  const game = dealt();
  game.lay(-3, 12, tile('3m'), 0.4);
  game.see(4);
  const flower = 40;
  game.drawn = flower;
  game.see(6);
  expect(game.table.hand.bonus).toHaveLength(1);
  game.drawn = null;
  game.lay(9, 1.6, flower);
  game.see(12);
  expect(game.table.hand.bonus).toHaveLength(1);
  expect(held(game)).toEqual(sortTiles(tiles(HAND)));
});

it('says what would help', () => {
  const game = new Game(HK);
  game.see(6);
  expect(game.view!.hint).toBe('look-at-hand');
  game.hand = tiles(HAND);
  game.see(1);
  expect(game.view!.hint).toBeNull();
});

it('pairs tiles in their order even when their names say otherwise', () => {
  // The second and third tile are misread as each other.
  const gain = Float64Array.of(3, 0, 0, 0, 1, 2, 0, 2, 1);
  expect([...assign(gain, 3, 3, -1)]).toEqual([0, 2, 1]);
  expect(assignInOrder(gain, 3, 3, -1)).toEqual({total: 5, colOf: Int16Array.of(0, 1, 2)});
});
