import {IMPOSSIBLE} from './distance.ts';
import {ALL_KINDS, countKinds, EAST, FLOWER, GREEN, JOKER, kindOf, NORTH, RED, SOUTH, WEST, WHITE} from './tiles.ts';
import type {Hand, Kind, Meld, Score, ScoreItem, Win} from './types.ts';

/**
 * American mahjong with the wearer's own card. The app ships no printed card: every line is typed in.
 * Rules and payments: design/rules-american.md.
 */

export interface CardLine {
  id: string;
  /** Groups as printed, with a, b, c for the three print colours: "FF 111a 4444a 77b DDDb". */
  text: string;
  /** The numbers may move up or down together. */
  slide: boolean;
  /** No exposures allowed; a discard may only be taken to win. */
  concealed: boolean;
  value: number;
}

export interface LineGroup {
  /** 1-9, 0 (soap), F, N, E, W, S, D (dragon of the suit), R, G. */
  symbol: string;
  size: number;
  colour: number;
}

export interface ParsedLine {
  groups: LineGroup[];
  tiles: number;
  error?: string;
}

export interface TargetGroup {
  kind: Kind;
  size: number;
}

/** One line of the card with suits and numbers filled in. */
export interface Target {
  line: CardLine;
  groups: TargetGroup[];
}

/** What the concealed tiles must still become for one target. */
export interface Shape {
  target: Target;
  kinds: Kind[];
  /** Copies needed in singles and pairs, where jokers are not allowed. */
  firm: number[];
  /** Copies needed in groups of three or more. */
  loose: number[];
}

const HAND_SIZE = 14;
const COLOURS = 'abc';
const FIXED: Record<string, Kind> = {
  0: WHITE, F: FLOWER, E: EAST, S: SOUTH, W: WEST, N: NORTH, R: RED, G: GREEN,
};
/** Dragon that belongs to characters, bamboo, dots. */
const DRAGON_OF_SUIT = [RED, GREEN, WHITE] as const;

const WORDS: Record<string, string> = {
  flower: 'F', flowers: 'F', dragon: 'D', dragons: 'D', north: 'N', east: 'E', west: 'W', south: 'S',
  soap: '0', soaps: '0', zero: '0', oh: '0', o: '0', white: '0', red: 'R', green: 'G',
  one: '1', ones: '1', won: '1', two: '2', twos: '2', too: '2', to: '2', three: '3', threes: '3',
  four: '4', fours: '4', for: '4', five: '5', fives: '5', six: '6', sixes: '6', seven: '7', sevens: '7',
  eight: '8', eights: '8', ate: '8', nine: '9', nines: '9',
};
const TIMES: Record<string, number> = {
  single: 1, pair: 2, pung: 3, pong: 3, triple: 3, kong: 4, quint: 5, sextet: 6,
};
const COLOUR_WORDS: Record<string, string> = {a: 'a', b: 'b', c: 'c', bee: 'b', be: 'b', see: 'c', sea: 'c'};
const SKIP = new Set(['of', 'and', 'the', 'then', 'suit', 'colour', 'color']);

/** Rewrites handwriting or dictation into the card notation. */
export function tidyLine(text: string): string {
  interface Piece {
    symbols: string;
    colour: string;
    /** Said one tile at a time, so equal neighbours belong together. */
    loose: boolean;
  }
  const pieces: Piece[] = [];
  let times = 1;
  let afterColourWord = false;
  for (const raw of text.replace(/[,.;:|/+&()-]+/g, ' ').trim().split(/\s+/)) {
    if (!raw) continue;
    const word = raw.toLowerCase();
    const last = pieces[pieces.length - 1];
    if (SKIP.has(word)) continue;
    if (word in TIMES) {
      times = TIMES[word]!;
      continue;
    }
    if (afterColourWord && (word === 'dragon' || word === 'dragons')) {
      afterColourWord = false;
      continue;
    }
    if (word in COLOUR_WORDS && last && !last.colour) {
      last.colour = COLOUR_WORDS[word]!;
      last.loose = false;
      continue;
    }
    afterColourWord = word === 'white' || word === 'red' || word === 'green';
    const said = WORDS[word];
    const written = /^([0-9fnewsdrgo]+)([abc]?)$/.exec(word);
    if (!said && !written) {
      pieces.push({symbols: raw, colour: '', loose: false});
      continue;
    }
    const symbols = said ? said.repeat(times) : written![1]!.toUpperCase().replace(/O/g, '0');
    const colour = said ? '' : written![2]!;
    const joins = last && last.loose && times === 1 && symbols.length === 1 && last.symbols.endsWith(symbols);
    if (joins) {
      last.symbols += symbols;
      if (colour) Object.assign(last, {colour, loose: false});
    } else {
      pieces.push({symbols: said ? symbols : symbols.repeat(symbols.length === 1 ? times : 1), colour, loose: times === 1 && symbols.length === 1 && !colour});
    }
    times = 1;
  }
  return pieces.map(piece => piece.symbols + piece.colour).join(' ');
}

export function parseLine(text: string): ParsedLine {
  const groups: LineGroup[] = [];
  let tiles = 0;
  for (const token of tidyLine(text).split(' ').filter(Boolean)) {
    const match = /^([0-9FNEWSDRG]+)([abc]?)$/.exec(token);
    if (!match) return {groups, tiles, error: `Cannot read "${token}"`};
    const colour = match[2] ? COLOURS.indexOf(match[2]) : 0;
    for (const run of match[1]!.match(/(.)\1*/g)!) {
      groups.push({symbol: run[0]!, size: run.length, colour});
      tiles += run.length;
    }
  }
  return tiles === HAND_SIZE ? {groups, tiles} : {groups, tiles, error: `${tiles} of ${HAND_SIZE} tiles`};
}

/** Writes groups back to the stored notation. */
export function formatLine(groups: LineGroup[]): string {
  return groups
    .map(group => group.symbol.repeat(group.size) + (usesSuit(group) ? COLOURS[group.colour] : ''))
    .join(' ');
}

export function usesSuit(group: LineGroup): boolean {
  return group.symbol === 'D' || (group.symbol >= '1' && group.symbol <= '9');
}

const SUIT_ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] as const;

export function expandCard(lines: readonly CardLine[]): Target[] {
  const targets: Target[] = [];
  for (const line of lines) {
    const parsed = parseLine(line.text);
    if (parsed.error) continue;
    const digits = parsed.groups.filter(group => /[1-9]/.test(group.symbol)).map(group => Number(group.symbol));
    const lowest = line.slide && digits.length ? 1 - Math.min(...digits) : 0;
    const highest = line.slide && digits.length ? 9 - Math.max(...digits) : 0;
    const seen = new Set<string>();
    for (const suits of SUIT_ORDERS) {
      for (let shift = lowest; shift <= highest; shift++) {
        const groups = parsed.groups.map(({symbol, size, colour}) => ({kind: kindFor(symbol, suits[colour]!, shift), size}));
        const key = groups.map(group => `${group.kind}x${group.size}`).sort().join(' ');
        if (seen.has(key)) continue;
        seen.add(key);
        targets.push({line, groups});
      }
    }
  }
  return targets;
}

function kindFor(symbol: string, suit: number, shift: number): Kind {
  if (symbol === 'D') return DRAGON_OF_SUIT[suit]!;
  return FIXED[symbol] ?? suit * 9 + Number(symbol) + shift - 1;
}

/** The tile an exposure stands for: its natural tiles, whatever jokers it also holds. */
export function exposureKind(meld: Meld): Kind {
  return kindOf(meld.tiles.find(tile => tile !== JOKER) ?? JOKER);
}

/** Targets that agree with the exposures already made, reduced to what is still concealed. */
export function shapesFor(targets: readonly Target[], melds: readonly Meld[]): Shape[] {
  const shapes: Shape[] = [];
  for (const target of targets) {
    if (melds.length > 0 && target.line.concealed) continue;
    const groups = [...target.groups];
    const fits = melds.every(meld => {
      const kind = exposureKind(meld);
      const index = groups.findIndex(group => group.size === meld.tiles.length && (kind === JOKER || group.kind === kind));
      if (index < 0) return false;
      groups.splice(index, 1);
      return true;
    });
    if (!fits) continue;
    const shape: Shape = {target, kinds: [], firm: [], loose: []};
    for (const {kind, size} of groups) {
      let at = shape.kinds.indexOf(kind);
      if (at < 0) {
        at = shape.kinds.push(kind) - 1;
        shape.firm.push(0);
        shape.loose.push(0);
      }
      (size < 3 ? shape.firm : shape.loose)[at]! += size;
    }
    shapes.push(shape);
  }
  return shapes;
}

export interface Shortage {
  /** Tiles still missing after jokers in hand are used. */
  missing: number;
  /** Missing in singles and pairs, per kind of the shape. */
  firm: number[];
  /** Missing in larger groups before jokers are used. */
  loose: number[];
  looseTotal: number;
}

/** What one shape still needs; null when the tiles for it no longer exist. */
export function shortage(shape: Shape, counts: Uint8Array, unseen: Uint8Array): Shortage | null {
  const jokers = counts[JOKER]!;
  const firm: number[] = [];
  const loose: number[] = [];
  let firmTotal = 0;
  let looseTotal = 0;
  let onlyJokers = 0;
  for (let i = 0; i < shape.kinds.length; i++) {
    const kind = shape.kinds[i]!;
    const held = counts[kind]!;
    const needFirm = Math.max(0, shape.firm[i]! - held);
    if (needFirm > unseen[kind]!) return null;
    const needLoose = Math.max(0, shape.loose[i]! - Math.max(0, held - shape.firm[i]!));
    firm.push(needFirm);
    loose.push(needLoose);
    firmTotal += needFirm;
    looseTotal += needLoose;
    onlyJokers += Math.max(0, needLoose - (unseen[kind]! - needFirm));
  }
  if (onlyJokers > jokers + unseen[JOKER]!) return null;
  return {missing: firmTotal + Math.max(0, looseTotal - jokers), firm, loose, looseTotal};
}

/** Fewest missing tiles over every shape. */
export function americanMissing(shapes: readonly Shape[], counts: Uint8Array, unseen: Uint8Array): number {
  let best = IMPOSSIBLE;
  for (const shape of shapes) best = Math.min(best, shortage(shape, counts, unseen)?.missing ?? IMPOSSIBLE);
  return best;
}

/** Kinds that bring one of the closest shapes a tile nearer. For a ready hand: the winning tiles. */
export function americanHelpful(shapes: readonly Shape[], counts: Uint8Array, unseen: Uint8Array): Kind[] {
  const best = americanMissing(shapes, counts, unseen);
  const helps = new Uint8Array(ALL_KINDS);
  if (best === 0 || best >= IMPOSSIBLE) return [];
  for (const shape of shapes) {
    const short = shortage(shape, counts, unseen);
    if (!short || short.missing !== best) continue;
    const jokersUsedUp = short.looseTotal > counts[JOKER]!;
    if (jokersUsedUp && unseen[JOKER]! > 0) helps[JOKER] = 1;
    shape.kinds.forEach((kind, i) => {
      if (unseen[kind]! > 0 && (short.firm[i]! > 0 || (jokersUsedUp && short.loose[i]! > 0))) helps[kind] = 1;
    });
  }
  return [...helps.keys()].filter(kind => helps[kind]);
}

/** Lines made only of singles and pairs cannot hold jokers, so they earn no bonus for having none. */
export function canUseJokers(target: Target): boolean {
  return target.groups.some(group => group.size >= 3);
}

export function scoreAmerican(hand: Hand, win: Win, targets: readonly Target[]): Score | null {
  if (win.by === 'discard' && win.tile === JOKER) return null;
  const counts = countKinds([...hand.concealed, win.tile]);
  const nothing = new Uint8Array(ALL_KINDS);
  let best: Score | null = null;
  const jokerless = counts[JOKER] === 0 && hand.melds.every(meld => !meld.tiles.includes(JOKER));
  for (const shape of shapesFor(targets, hand.melds)) {
    const wanted = shape.firm.reduce((sum, n) => sum + n, 0) + shape.loose.reduce((sum, n) => sum + n, 0);
    if (wanted !== hand.concealed.length + 1 || shortage(shape, counts, nothing)?.missing !== 0) continue;
    const score = payFor(shape.target, win, jokerless && canUseJokers(shape.target));
    if (!best || score.points > best.points) best = score;
  }
  return best;
}

function payFor(target: Target, win: Win, jokerless: boolean): Score {
  const {value} = target.line;
  const items: ScoreItem[] = [{name: target.line.text, value}];
  if (win.by === 'self') items.push({name: 'Self-drawn', value: 2});
  if (jokerless) items.push({name: 'No jokers', value: 2});
  const each = value * (jokerless ? 2 : 1);
  return win.by === 'self'
    ? {ok: true, units: value, items, pay: {others: each * 2}, points: each * 6}
    : {ok: true, units: value, items, pay: {discarder: each * 2, others: each}, points: each * 4};
}
