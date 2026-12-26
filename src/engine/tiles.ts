import type {Kind, RuleSet, Tile} from './types.ts';

export const CHARS = 0;
export const BAMS = 9;
export const DOTS = 18;
export const EAST = 27;
export const SOUTH = 28;
export const WEST = 29;
export const NORTH = 30;
export const RED = 31;
export const GREEN = 32;
export const WHITE = 33;
export const FLOWER = 34;
export const JOKER = 35;
export const RED_FIVE = 36;
export const BONUS = 40;

/** The 34 kinds that make sets; flowers and jokers come after them. */
export const PLAIN_KINDS = 34;
export const ALL_KINDS = 36;

const WIND_NAMES = ['east', 'south', 'west', 'north'] as const;
const SUIT_FULL = ['characters', 'bamboo', 'dots'] as const;
const SUIT_SHORT = ['char', 'bam', 'dots'] as const;
const SUIT_AMERICAN = ['crak', 'bam', 'dot'] as const;
/** z digits: East South West North White Green Red. */
const HONOR_FROM_DIGIT = [EAST, SOUTH, WEST, NORTH, WHITE, GREEN, RED] as const;

export function isRedFive(tile: Tile): boolean {
  return tile >= RED_FIVE && tile < RED_FIVE + 3;
}

export function isBonus(tile: Tile): boolean {
  return tile >= BONUS && tile < BONUS + 8;
}

export function kindOf(tile: Tile): Kind {
  if (tile < ALL_KINDS) return tile;
  if (isRedFive(tile)) return (tile - RED_FIVE) * 9 + 4;
  return FLOWER;
}

export function isSuited(kind: Kind): boolean {
  return kind < EAST;
}

/** 0 characters, 1 bamboo, 2 dots, 3 honors, 4 flowers and jokers. */
export function suitOf(kind: Kind): number {
  if (kind < EAST) return Math.floor(kind / 9);
  return kind < PLAIN_KINDS ? 3 : 4;
}

/** 1-9 for suited kinds. */
export function rankOf(kind: Kind): number {
  return (kind % 9) + 1;
}

/** Terminals and honors. */
export function isOrphan(kind: Kind): boolean {
  return kind >= EAST ? kind < PLAIN_KINDS : kind % 9 === 0 || kind % 9 === 8;
}

/** How many of exactly this tile the set contains. */
export function copiesOf(tile: Tile, rules: RuleSet): number {
  if (tile < PLAIN_KINDS) return 4;
  if (tile === FLOWER || tile === JOKER) return rules === 'american' ? 8 : 0;
  if (isRedFive(tile)) return rules === 'riichi' ? 1 : 0;
  return isBonus(tile) && rules === 'hk' ? 1 : 0;
}

export function countKinds(tiles: readonly Tile[]): Uint8Array {
  const counts = new Uint8Array(ALL_KINDS);
  for (const tile of tiles) counts[kindOf(tile)]! += 1;
  return counts;
}

function sortKey(tile: Tile): number {
  if (isBonus(tile)) return 1000 + tile;
  return kindOf(tile) * 2 - (isRedFive(tile) ? 1 : 0);
}

export function sortTiles(tiles: readonly Tile[]): Tile[] {
  return [...tiles].sort((a, b) => sortKey(a) - sortKey(b));
}

/** Reads "123m0p55z"; see design/spec.md. */
export function parseTiles(text: string, rules: RuleSet = 'hk'): Tile[] {
  const tiles: Tile[] = [];
  const pattern = /([0-9]+)([mspzfj])|\s+|(.)/gy;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match[3] !== undefined) throw new Error(`Cannot read tiles from "${text}"`);
    if (match[1] === undefined) continue;
    for (const digit of match[1]) tiles.push(readTile(Number(digit), match[2]!, rules, text));
  }
  return tiles;
}

function readTile(digit: number, letter: string, rules: RuleSet, text: string): Tile {
  const suit = 'msp'.indexOf(letter);
  if (suit >= 0) return digit === 0 ? RED_FIVE + suit : suit * 9 + digit - 1;
  if (letter === 'z' && digit >= 1 && digit <= 7) return HONOR_FROM_DIGIT[digit - 1]!;
  if (letter === 'j' && digit === 1) return JOKER;
  if (letter === 'f') {
    if (rules === 'american' && digit === 1) return FLOWER;
    if (rules !== 'american' && digit >= 1 && digit <= 8) return BONUS + digit - 1;
  }
  throw new Error(`No tile ${digit}${letter} in "${text}"`);
}

function writeTile(tile: Tile): [number, string] {
  if (isRedFive(tile)) return [0, 'msp'[tile - RED_FIVE]!];
  if (isBonus(tile)) return [tile - BONUS + 1, 'f'];
  if (tile < EAST) return [rankOf(tile), 'msp'[suitOf(tile)]!];
  if (tile < PLAIN_KINDS) return [(HONOR_FROM_DIGIT as readonly number[]).indexOf(tile) + 1, 'z'];
  return [1, tile === JOKER ? 'j' : 'f'];
}

export function formatTiles(tiles: readonly Tile[]): string {
  let text = '';
  let letter = '';
  for (const tile of tiles) {
    const [digit, next] = writeTile(tile);
    if (letter && next !== letter) text += letter;
    text += digit;
    letter = next;
  }
  return text + letter;
}

/** Full name, used for labels read aloud. */
export function tileName(tile: Tile, rules: RuleSet): string {
  if (isBonus(tile)) {
    const index = tile - BONUS;
    return index < 4 ? `flower ${index + 1}` : `season ${index - 3}`;
  }
  const kind = kindOf(tile);
  if (kind === FLOWER) return 'flower';
  if (kind === JOKER) return 'joker';
  if (kind >= RED) {
    if (kind === WHITE) return rules === 'american' ? 'soap' : 'white dragon';
    return kind === RED ? 'red dragon' : 'green dragon';
  }
  if (kind >= EAST) return `${WIND_NAMES[kind - EAST]} wind`;
  const suits = rules === 'american' ? SUIT_AMERICAN : SUIT_FULL;
  return `${isRedFive(tile) ? 'red ' : ''}${rankOf(kind)} ${suits[suitOf(kind)]}`;
}

/** Compact name for one-line reasons. */
export function shortName(tile: Tile, rules: RuleSet): string {
  const kind = kindOf(tile);
  if (isBonus(tile) || kind === FLOWER) return 'flower';
  if (kind === JOKER) return 'joker';
  if (kind >= RED) {
    if (kind === WHITE) return rules === 'american' ? 'soap' : 'white';
    return kind === RED ? 'red' : 'green';
  }
  if (kind >= EAST) return WIND_NAMES[kind - EAST]!;
  const suits = rules === 'american' ? SUIT_AMERICAN : SUIT_SHORT;
  return `${rankOf(kind)} ${suits[suitOf(kind)]}`;
}

export function suitName(suit: number, rules: RuleSet): string {
  if (suit === 3) return 'honors';
  return rules === 'american' ? ['craks', 'bams', 'dots'][suit]! : SUIT_FULL[suit]!;
}

export function windName(wind: number): string {
  return ['East', 'South', 'West', 'North'][wind]!;
}
