import {BONUS, EAST, FLOWER, GREEN, JOKER, kindOf, NORTH, RED, RED_FIVE, SOUTH, WEST, WHITE} from './tiles.ts';
import type {Kind, Rel, RuleSet, Tile, Wind} from './types.ts';

/**
 * Turns dictated or handwritten text into tiles and table events. Voice input returns words, digits,
 * homophones and odd punctuation, so matching is loose and anything not understood is reported back.
 */

export type SpokenAction = 'draw' | 'discard' | 'seen' | 'pung' | 'kong' | 'quint' | 'chow' | 'pass' | 'undo';

export interface SpokenEvent {
  action: SpokenAction;
  who: Rel;
  /** One tile, but a spoken run keeps all of its tiles, a set its jokers, and a set may come without any. */
  tiles: Tile[];
}

export interface Listening {
  /** My hand is being entered, so "pung" is only a count. */
  dealing?: boolean;
  /** My seat wind during play: players may then be called by their wind. */
  seat?: Wind;
}

export interface Spoken {
  /** Every tile named, in order, with pairs and pungs written out. */
  tiles: Tile[];
  /** Tiles named before the first player or action: they belong to whoever is next. */
  first?: Tile[];
  /** Filled only when the text talks about players or actions. */
  events: SpokenEvent[];
  unknown: string[];
}

type Token =
  | {t: 'num'; n: number; plural: boolean; red: boolean; text: string}
  | {t: 'suit'; suit: number; text: string}
  | {t: 'honor'; kind: Kind; count: number; colour: boolean; text: string}
  | {t: 'bonus'; first: number; text: string}
  | {t: 'flower'; season: boolean; text: string}
  | {t: 'joker'; text: string}
  | {t: 'times'; n: number; claim?: 'pung' | 'kong' | 'quint'; text: string}
  | {t: 'who'; who: Rel; text: string}
  | {t: 'verb'; action: 'draw' | 'discard' | 'chow' | 'pass' | 'undo'; text: string}
  | {t: 'range' | 'to' | 'for' | 'of' | 'break' | 'dragon'; text: string}
  | {t: 'word'; text: string};

const list = (text: string) => text.split(' ');

const NUMBERS: Record<string, number> = {};
[
  'one won ones', 'two too twos', 'three tree free threes', 'four fore fours', 'five fife fives',
  'six sicks sixes', 'seven sevens', 'eight ate eights', 'nine nein niner nines',
].forEach((words, index) => list(words).forEach(word => { NUMBERS[word] = index + 1; }));
const PLURAL = new Set(list('ones twos threes fours fives sixes sevens eights nines'));

const SUITS: Record<string, number> = {};
[
  'character characters char chars crack cracks crak craks krak kraks wan wans man',
  'bamboo bamboos bam bams bamb stick sticks sou',
  'dot dots circle circles ball balls coin coins pin pins wheel wheels',
].forEach((words, suit) => list(words).forEach(word => { SUITS[word] = suit; }));

const HONORS: Record<string, Kind> = {
  east: EAST, easts: EAST, south: SOUTH, souths: SOUTH, west: WEST, wests: WEST, north: NORTH, norths: NORTH,
  chun: RED, zhong: RED, fa: GREEN, hatsu: GREEN, haku: WHITE, bai: WHITE, blank: WHITE, soap: WHITE, soaps: WHITE,
};
const COLOURS: Record<string, Kind> = {red: RED, reds: RED, green: GREEN, greens: GREEN, white: WHITE, whites: WHITE};
const LETTERS: Record<string, Kind> = {e: EAST, s: SOUTH, w: WEST, n: NORTH, r: RED, g: GREEN};
const BONUS_NAMES: Record<string, number> = {
  plum: 0, orchid: 1, chrysanthemum: 2, spring: 4, summer: 5, autumn: 6, fall: 6, winter: 7,
};
const TIMES: Record<string, number> = {
  pair: 2, pairs: 2, double: 2, triple: 3, triples: 3, triplet: 3, triplets: 3, quad: 4, quads: 4,
};
const PLAYERS: Record<string, Rel> = {right: 1, across: 2, opposite: 2, left: 3};
const VERBS: Record<string, 'draw' | 'discard' | 'chow' | 'pass' | 'undo'> = {};
for (const word of list('draw draws drew drawn got pick picked')) VERBS[word] = 'draw';
for (const word of list('discard discards discarded throw throws threw thrown toss tossed drop dropped play plays played')) {
  VERBS[word] = 'discard';
}
for (const word of list('chow chows chowed chi chee')) VERBS[word] = 'chow';
VERBS.pass = 'pass';
VERBS.skip = 'pass';
VERBS.undo = 'undo';
const PUNG = new Set(list('pung pungs punged pong pongs ponged pon'));
const KONG = new Set(list('kong kongs konged kan'));
const QUINT = new Set(list('quint quints quinted'));
const CLAIMS = new Set<SpokenAction>(['pung', 'kong', 'quint', 'chow']);
const RANGE = new Set(list('through thru until till'));
const FILLER = new Set(list(
  'a an and the then next please have has my mine me i is are with in on it um uh er tile tiles number suit wind winds '
  + 'concealed run runs sequence single so player from',
));

function tokenize(text: string): Token[] {
  const words = text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[,.;:!?\n]+/g, ' | ')
    .replace(/[^a-z0-9|]+/g, ' ')
    .trim();
  if (!words) return [];
  return words.split(/\s+/).flatMap(readWord);
}

function readWord(word: string): Token[] {
  const digits = (run: string): Token[] =>
    [...run].map(digit => digit === '0'
      ? {t: 'word', text: '0'}
      : {t: 'num', n: Number(digit), plural: false, red: false, text: digit});
  if (word === '|') return [{t: 'break', text: ''}];
  if (/^\d+$/.test(word)) return digits(word);
  const short = /^(\d+)(b|s|d|p|c|m)$/.exec(word);
  if (short) return [...digits(short[1]!), {t: 'suit', suit: 'cmbsdp'.indexOf(short[2]!) >> 1, text: short[2]!}];
  if (word in NUMBERS) return [{t: 'num', n: NUMBERS[word]!, plural: PLURAL.has(word), red: false, text: word}];
  if (word in SUITS) return [{t: 'suit', suit: SUITS[word]!, text: word}];
  if (word in HONORS) return [{t: 'honor', kind: HONORS[word]!, count: 1, colour: false, text: word}];
  if (word in COLOURS) return [{t: 'honor', kind: COLOURS[word]!, count: 1, colour: true, text: word}];
  if (/^(e+|s+|w+|n+|r+|g+)$/.test(word)) {
    return [{t: 'honor', kind: LETTERS[word[0]!]!, count: word.length, colour: false, text: word}];
  }
  if (word in BONUS_NAMES) return [{t: 'bonus', first: BONUS_NAMES[word]!, text: word}];
  if (word in TIMES) return [{t: 'times', n: TIMES[word]!, text: word}];
  if (word in PLAYERS) return [{t: 'who', who: PLAYERS[word]!, text: word}];
  if (word in VERBS) return [{t: 'verb', action: VERBS[word]!, text: word}];
  if (PUNG.has(word)) return [{t: 'times', n: 3, claim: 'pung', text: word}];
  if (KONG.has(word)) return [{t: 'times', n: 4, claim: 'kong', text: word}];
  if (QUINT.has(word)) return [{t: 'times', n: 5, claim: 'quint', text: word}];
  if (RANGE.has(word)) return [{t: 'range', text: word}];
  if (word === 'to' || word === 'for' || word === 'of') return [{t: word, text: word}];
  if (word === 'dragon' || word === 'dragons') return [{t: 'dragon', text: word}];
  if (word === 'flower' || word === 'flowers') return [{t: 'flower', season: false, text: word}];
  if (word === 'season' || word === 'seasons') return [{t: 'flower', season: true, text: word}];
  if (word === 'joker' || word === 'jokers') return [{t: 'joker', text: word}];
  if (FILLER.has(word)) return [];
  return [{t: 'word', text: word}];
}

/** "3 to 5" is a run, "7 to 4" is 7 2 4; "three for five" is 3 4 5. */
function resolveHomophones(tokens: Token[]): Token[] {
  const out: Token[] = [];
  const number = (n: number, text: string): Token => ({t: 'num', n, plural: false, red: false, text});
  tokens.forEach((token, index) => {
    const before = out[out.length - 1];
    const after = tokens[index + 1];
    if (token.t === 'for') {
      if (before?.t === 'num' || after?.t === 'num' || after?.t === 'suit') out.push(number(4, 'for'));
      return;
    }
    if (token.t === 'to') {
      const isRun = before?.t === 'num' && after?.t === 'num' && after.n > before.n;
      if (isRun) out.push({t: 'range', text: 'to'});
      else if (before?.t === 'num' || after?.t === 'num' || after?.t === 'suit') out.push(number(2, 'to'));
      return;
    }
    out.push(token);
  });
  return out;
}

function sameRun(a: Tile, b: Tile): boolean {
  const [low, high] = [Math.min(kindOf(a), kindOf(b)), Math.max(kindOf(a), kindOf(b))];
  return high < EAST && high - low <= 2 && high > low && Math.floor(low / 9) === Math.floor(high / 9);
}

export function parseSpeech(text: string, rules: RuleSet, {dealing = false, seat}: Listening = {}): Spoken {
  const tokens = resolveHomophones(tokenize(text));
  const spoken: Spoken = {tiles: [], events: [], unknown: []};
  const first: Tile[] = [];
  const numbers: {n: number; plural: boolean; red: boolean; text: string; copies?: number; fresh?: boolean}[] = [];
  /** A suit said before its numbers: "bamboo three four". */
  let leadingSuit = -1;
  const suitComesFirst = tokens.find(token => token.t === 'suit' || token.t === 'num')?.t === 'suit';
  /** "pair of ...", waiting for its tile. */
  let times = 1;
  let event: SpokenEvent | null = null;
  /** True right after a tile, when "pair" or "pung" would refer to it. */
  let justNamed = false;

  const add = (tile: Tile, count: number) => {
    for (let i = 0; i < count; i++) (event ? spoken.tiles : first).push(tile);
    if (event) {
      const {action, who, tiles} = event;
      const isRun = action === 'chow' && tiles.length < 3 && tiles.every(own => sameRun(own, tile));
      const isSame = CLAIMS.has(action) && action !== 'chow' && (tiles.includes(tile) || (tile === JOKER && tiles.length > 0));
      if (tiles.length > 0 && !isRun && !isSame) {
        // After taking a set comes a throw.
        event = {action: !CLAIMS.has(action) ? action : who === 0 ? 'discard' : 'seen', who, tiles: []};
        spoken.events.push(event);
      }
      if (isSame && tile === JOKER) event.tiles.push(...new Array<Tile>(count).fill(tile));
      else if (!isSame) event.tiles.push(tile);
    }
    justNamed = true;
  };
  const begin = (action: SpokenAction, who: Rel) => {
    flushNumbers();
    event = {action, who, tiles: []};
    spoken.events.push(event);
    justNamed = false;
  };
  const addNumbers = (suit: number) => {
    for (let i = 0; i < numbers.length; i++) {
      const {n, plural, red, copies = 1} = numbers[i]!;
      const next = numbers[i + 1];
      // "two fives" is a count and a tile.
      if (next?.plural && !plural) {
        add(suit * 9 + next.n - 1, n);
        i++;
      } else {
        add(red ? RED_FIVE + suit : suit * 9 + n - 1, copies);
      }
    }
    numbers.length = 0;
    times = 1;
  };
  const flushNumbers = () => {
    if (numbers.length === 0) return;
    if (leadingSuit >= 0) addNumbers(leadingSuit);
    else for (const {text: said, n} of numbers.splice(0)) spoken.unknown.push(/\d/.test(said) ? said : String(n));
  };
  /** Count said before an honor, flower or joker: "two red dragons". */
  const takeCount = (many = false): number => {
    const last = numbers[numbers.length - 1];
    const count = last && (leadingSuit < 0 || many || (last.fresh && numbers.length > 1)) ? numbers.pop()!.n : times;
    flushNumbers();
    times = 1;
    return count;
  };

  /** "East throws", "east pungs", "east pung five dots", but "east pung" is my own set of east winds. */
  const namesPlayer = (at: number): boolean => {
    const [next, after] = [tokens[at + 1], tokens[at + 2]];
    if (next?.t === 'verb') return next.action === 'draw' || next.action === 'discard' || next.action === 'chow';
    if (next?.t !== 'times' || !next.claim) return false;
    return /(s|ed)$/.test(next.text) || (after !== undefined && ['num', 'suit', 'honor', 'times', 'of'].includes(after.t));
  };
  /** After a set without a tile only a pause leads to the next player: in "right pungs east" the wind is the tile. */
  const startsAnew = (at: number) => CLAIMS.has(event!.action) && tokens[at - 1]?.t === 'break';

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const next = tokens[i + 1];
    switch (token.t) {
      case 'num':
        numbers.push({...token, copies: times, fresh: tokens[i - 1]?.t === 'break'});
        times = 1;
        justNamed = false;
        break;
      case 'range': {
        const from = numbers[numbers.length - 1];
        if (!from || next?.t !== 'num' || next.n <= from.n) break;
        for (let n = from.n + 1; n < next.n; n++) numbers.push({n, plural: false, red: false, text: String(n)});
        break;
      }
      case 'suit':
        if (suitComesFirst) {
          flushNumbers();
          leadingSuit = token.suit;
        } else if (numbers.length > 0) {
          addNumbers(token.suit);
        } else {
          spoken.unknown.push(token.text);
        }
        break;
      case 'honor':
        if (token.colour && token.kind === RED && rules === 'riichi' && next?.t === 'num' && next.n === 5) {
          next.red = true;
          break;
        }
        // "East threw five dots": a wind that nobody is about to draw, throw or take, right before a verb.
        if (seat !== undefined && token.kind <= NORTH && token.count === 1 && namesPlayer(i)
          && numbers.length === 0 && times === 1 && (event === null || (event as SpokenEvent).tiles.length > 0 || startsAnew(i))) {
          const who = ((token.kind - EAST - seat + 4) % 4) as Rel;
          if (who !== 0) begin('seen', who);
          break;
        }
        add(token.kind, takeCount(/s$/.test(token.text) || (next?.t === 'dragon' && next.text === 'dragons')) * token.count);
        if (next?.t === 'dragon') i++;
        break;
      case 'joker':
      case 'flower':
      case 'bonus': {
        const count = takeCount();
        if (rules === 'american' && token.t === 'joker') add(JOKER, count);
        else if (rules === 'american' && token.t === 'flower') add(FLOWER, count);
        else if (rules === 'hk' && token.t === 'bonus') add(BONUS + token.first, 1);
        else if (rules === 'hk' && token.t === 'flower' && next?.t === 'num' && next.n <= 4) {
          add(BONUS + (token.season ? 4 : 0) + next.n - 1, 1);
          i++;
        } else spoken.unknown.push(token.text);
        break;
      }
      case 'times': {
        const current = event as SpokenEvent | null;
        const isLeading = next?.t === 'of' || !justNamed;
        if (token.claim && !dealing) {
          if (current?.action === 'seen' && current.tiles.length === 0) {
            current.action = token.claim;
            break;
          }
          if (current || (first.length === 0 && numbers.length === 0)) {
            begin(token.claim, 0);
            if (next) times = token.n;
            break;
          }
          // During play "five dots pung" is a set, not three tiles.
          if (seat !== undefined && !isLeading && first.length === 1) {
            begin(token.claim, 0);
            add(first.pop()!, 1);
            break;
          }
        }
        if (isLeading) {
          flushNumbers();
          times = token.n;
        } else {
          const named = event ? spoken.tiles : first;
          const last = named[named.length - 1]!;
          for (let copy = 1; copy < token.n; copy++) named.push(last);
          justNamed = false;
        }
        break;
      }
      case 'who':
        begin('seen', token.who);
        break;
      case 'verb': {
        const current = event as SpokenEvent | null;
        const describesPlayer = current?.action === 'seen' && current.tiles.length === 0;
        if (describesPlayer && (token.action === 'discard' || token.action === 'draw')) break;
        if (describesPlayer && token.action === 'chow') current.action = 'chow';
        // "right pung five dots and throws north" is still about Right.
        else if (token.action === 'discard' && current && CLAIMS.has(current.action) && current.who !== 0) begin('seen', current.who);
        else begin(token.action, 0);
        break;
      }
      case 'break':
        justNamed = false;
        break;
      case 'dragon':
      case 'word':
        spoken.unknown.push(token.text);
        justNamed = false;
        break;
      default:
        break;
    }
  }
  flushNumbers();
  // A bare player name says nothing.
  spoken.events = spoken.events.filter(e => e.tiles.length > 0 || !['draw', 'discard', 'seen'].includes(e.action));
  return {...spoken, tiles: [...first, ...spoken.tiles], ...(spoken.events.length > 0 && first.length > 0 ? {first} : {})};
}
