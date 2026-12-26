import {describe, expect, test} from 'vitest';
import {parseSpeech} from '../src/engine/dictation.ts';
import {formatTiles, JOKER} from '../src/engine/tiles.ts';
import type {RuleSet} from '../src/engine/types.ts';

const tiles = (text: string, rules: RuleSet = 'hk') => formatTiles(parseSpeech(text, rules).tiles);
const unknown = (text: string, rules: RuleSet = 'hk') => parseSpeech(text, rules).unknown;

describe('tiles', () => {
  test("the wearer's own example", () => {
    expect(tiles('three four five bamboo, red dragon pair')).toBe('345s77z');
    expect(unknown('three four five bamboo, red dragon pair')).toEqual([]);
  });

  test.each([
    ['3 4 5 bamboo red dragon pair', '345s77z'],
    ['345 bamboo', '345s'],
    ['3, 4, 5 bamboo.', '345s'],
    ['3-4-5 bams', '345s'],
    ['Three for five bamboo', '345s'],
    ['too won ate dots', '218p'],
    ['three to five bamboo', '345s'],
    ['run of 3 to 5 dots', '345p'],
    ['one through nine characters', '123456789m'],
    ['seven two four dots', '724p'],
    ['7 to 4 dots', '724p'],
  ])('numbers: "%s"', (said, expected) => expect(tiles(said)).toBe(expected));

  test.each([
    ['two three cracks five five circles nine sticks', '23m55p9s'],
    ['bamboo three four five dots six seven', '345s67p'],
    ['345b 22d EE R', '345s22p117z'],
    ['1 wan 2 sou 3 pin', '1m2s3p'],
    ['five craks, two bams', '5m2s'],
  ])('suits: "%s"', (said, expected) => expect(tiles(said)).toBe(expected));

  test.each([
    ['pair of red dragons', '77z'],
    ['two red dragons', '77z'],
    ['pung of five dots', '555p'],
    ['triple east wind', '111z'],
    ['three north', '444z'],
    ['five dots pung', '555p'],
    ['kong of green dragon', '6666z'],
    ['red dragon, pair of two bamboo', '7z22s'],
    ['white dragon east wind south west', '5123z'],
    ['pair of fives dots', '55p'],
    ['two fives dots', '55p'],
  ])('groups and honors: "%s"', (said, expected) => expect(tiles(said)).toBe(expected));

  test.each([
    ['bamboo three four five, two red dragons', '345s77z'],
    ['dots one two three, three easts', '123p111z'],
    ['pair of fives, six, seven dots', '5567p'],
    ['pung of fives and a six dots', '5556p'],
    ['pung of five dots, red dragon pung, one two bamboo', '555p777z12s'],
  ])('counts belong to one tile only: "%s"', (said, expected) => {
    const heard = parseSpeech(said, 'hk', {dealing: true});
    expect(formatTiles(heard.tiles)).toBe(expected);
    expect(heard.unknown).toEqual([]);
  });

  test('words that belong to one rule set', () => {
    expect(tiles('two flowers, joker, soap', 'american')).toBe('11f1j5z');
    expect(tiles('red five dots five dots', 'riichi')).toBe('05p');
    expect(tiles('flower two season three', 'hk')).toBe('27f');
    expect(tiles('spring', 'hk')).toBe('5f');
  });

  test('says what it did not understand and keeps the rest', () => {
    const heard = parseSpeech('three four banana bamboo, five', 'hk');
    expect(formatTiles(heard.tiles)).toBe('34s');
    expect(heard.unknown).toEqual(['banana', '5']);
    expect(unknown('dragon', 'hk')).toEqual(['dragon']);
    expect(unknown('two jokers', 'hk')).toEqual(['jokers']);
    expect(parseSpeech('', 'hk')).toEqual({tiles: [], events: [], unknown: []});
  });

  test('filler words are ignored', () => {
    expect(tiles('um, I have the 3 of bamboo and a red dragon please')).toBe('3s7z');
  });
});

describe('table talk', () => {
  const events = (text: string, rules: RuleSet = 'hk') =>
    parseSpeech(text, rules).events.map(e => `${e.action}:${e.who}:${formatTiles(e.tiles)}`);

  test('who threw what, in one breath', () => {
    expect(events('right five dots, across north, left two bamboo')).toEqual(['seen:1:5p', 'seen:2:4z', 'seen:3:2s']);
    expect(events('right threw five dots and I drew three bamboo')).toEqual(['seen:1:5p', 'draw:0:3s']);
  });

  test('my own actions', () => {
    expect(events('draw five dots')).toEqual(['draw:0:5p']);
    expect(events('discard north')).toEqual(['discard:0:4z']);
    expect(events('pung')).toEqual(['pung:0:']);
    expect(events('pass')).toEqual(['pass:0:']);
    expect(events('undo')).toEqual(['undo:0:']);
  });

  test('claims by others', () => {
    expect(events('left pung red dragon')).toEqual(['pung:3:7z']);
    expect(events('right kong 9 dots')).toEqual(['kong:1:9p']);
  });

  test('plain tile lists carry no events', () => {
    expect(events('three four five bamboo')).toEqual([]);
  });

  const during = (text: string) => parseSpeech(text, 'hk', {seat: 1});
  const play = (text: string) => during(text).events.map(e => `${e.action}:${e.who}:${formatTiles(e.tiles)}`);

  test('a set of mine is a claim, however it is said', () => {
    expect(play('kong of green dragons')).toEqual(['kong:0:6z']);
    expect(play('right five dots, pung of five dots')).toEqual(['seen:1:5p', 'pung:0:5p']);
    expect(play('left five bamboo, chow three four five bamboo')).toEqual(['seen:3:5s', 'chow:0:345s']);
    expect(play('five dots pung')).toEqual(['pung:0:5p']);
    expect(play('pung five dots throw north')).toEqual(['pung:0:5p', 'discard:0:4z']);
  });

  test('sets of others, with or without their tile', () => {
    expect(play('right pung of nine dots')).toEqual(['pung:1:9p']);
    expect(play('left nine dots, right pung')).toEqual(['seen:3:9p', 'pung:1:']);
    expect(play('across chow')).toEqual(['chow:2:']);
    expect(play('right chow two three four dots, five dots')).toEqual(['chow:1:234p', 'seen:1:5p']);
    expect(play('right pungs five dots and throws north')).toEqual(['pung:1:5p', 'seen:1:4z']);
    expect(play('across concealed kong nine bamboo')).toEqual(['kong:2:9s']);
  });

  test('a tile before the first player is kept for whoever is next', () => {
    const heard = during('five bamboo, across north');
    expect(formatTiles(heard.first ?? [])).toBe('5s');
    expect(play('five bamboo, across north')).toEqual(['seen:2:4z']);
  });

  test('players named by their wind; I am South', () => {
    expect(play('east threw five dots')).toEqual(['seen:3:5p']);
    expect(play('south throws two dots')).toEqual(['discard:0:2p']);
    expect(play('right five dots, north threw two bamboo')).toEqual(['seen:1:5p', 'seen:2:2s']);
    expect(play('draw east throw west')).toEqual(['draw:0:1z', 'discard:0:3z']);
    expect(play('right east, across west')).toEqual(['seen:1:1z', 'seen:2:3z']);
  });

  test('a wind that takes a set is a player, unless the set is of that wind', () => {
    expect(play('east pungs five dots')).toEqual(['pung:3:5p']);
    expect(play('west pung of five dots')).toEqual(['pung:1:5p']);
    expect(play('south pungs five dots')).toEqual(['pung:0:5p']);
    expect(play('right five dots, east pungs')).toEqual(['seen:1:5p', 'pung:3:']);
    expect(play('east pung')).toEqual(['pung:0:1z']);
    expect(play('right pungs east and throws two dots')).toEqual(['pung:1:1z', 'seen:1:2p']);
    expect(play('left two dots, right pungs, east throws nine dots')).toEqual(['seen:3:2p', 'pung:1:', 'seen:3:9p']);
  });

  test('American: a quint is a set, and jokers named with a set belong to it', () => {
    const say = (text: string) => parseSpeech(text, 'american', {seat: 1}).events.map(e => `${e.action}:${e.who}:${formatTiles(e.tiles)}`);
    expect(say('right quint five dots')).toEqual(['quint:1:5p']);
    expect(say('right pung five dots with two jokers')).toEqual([`pung:1:${formatTiles([22, JOKER, JOKER])}`]);
    expect(say('right pungs five dots and throws a joker')).toEqual(['pung:1:5p', `seen:1:${formatTiles([JOKER])}`]);
  });

  test('"left draws and throws" is about Left', () => {
    expect(play('left draws and throws five dots')).toEqual(['seen:3:5p']);
  });
});
