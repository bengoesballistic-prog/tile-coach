import type {CardLine} from '../../../src/engine/american.ts';
import type {RuleSet, Wind} from '../../../src/engine/types.ts';

/** The films that get made. What a film needs beyond the hand itself is read by the renderer (world.py). */
export interface Film {
  name: string;
  rules: RuleSet;
  /** Rows of six before each player, or a loose heap in the middle. */
  style: 'rows' | 'heap';
  seat: Wind;
  round?: Wind;
  /** Which hand is dealt, and every other chance in the film. */
  seed: number;
  /** Tile design. Only designs that no network trains on: HELD_OUT and DRAWN_TEST of the bank. */
  set: string;
  light: 'day' | 'evening' | 'lamp' | 'office' | 'dim';
  /** Longest play in seconds. */
  most?: number;
  /** Above 1 everybody thinks longer. */
  pace?: number;
  /** The rack is in order when the film starts. */
  sorted?: boolean;
  /** What I do with a tile I keep: put it where it belongs, or leave it at the end. */
  habit: 'tidy' | 'lazy';
  honoursFirst?: boolean;
  /** Declare every kong I am dealt. */
  kongs?: boolean;
  minFaan?: number;
}

/** Invented lines, the same as the app's own samples. No printed card is used. */
export const CARD: CardLine[] = [
  {id: 's1', text: 'FF 111a 4444a 77b DDDb', slide: false, concealed: false, value: 25},
  {id: 's2', text: '222a 55a 8888b 000 EE', slide: false, concealed: false, value: 25},
  {id: 's3', text: '1111a 66b 888c RRR GG', slide: false, concealed: false, value: 30},
  {id: 's4', text: 'FF 22a 555a 8888a DDDa', slide: true, concealed: false, value: 30},
  {id: 's5', text: '222a 55a 7777a DDDb EE', slide: false, concealed: false, value: 35},
  {id: 's6', text: 'SSS 333a 8888b NN FF', slide: false, concealed: false, value: 25},
  {id: 's7', text: '111a 444b 777c WWW FF', slide: false, concealed: false, value: 30},
  {id: 's8', text: '147a 258b 168c NN EE 0', slide: false, concealed: true, value: 60},
];

export const FILMS: Film[] = [
  // Two short ones to start with.
  {name: 'hk-first', rules: 'hk', style: 'heap', seat: 1, seed: 1, set: 'S9', light: 'evening', most: 80, habit: 'tidy'},
  {name: 'riichi-first', rules: 'riichi', style: 'rows', seat: 1, seed: 1, set: 'S12', light: 'office', most: 80, habit: 'tidy', sorted: true},
  // I am East in hk-heap-day, riichi-rows-day and american-heap-evening: 14 tiles from the start.
  {name: 'hk-heap-day', rules: 'hk', style: 'heap', seat: 0, seed: 24, set: 'S11', light: 'day', habit: 'tidy'},
  {name: 'hk-heap-dim', rules: 'hk', style: 'heap', seat: 3, seed: 112, set: 'S12', light: 'dim', habit: 'lazy'},
  {name: 'hk-heap-lamp', rules: 'hk', style: 'heap', seat: 3, seed: 238, set: 'U7', light: 'lamp', habit: 'tidy', kongs: true},
  {name: 'hk-heap-evening', rules: 'hk', style: 'heap', seat: 1, seed: 61, set: 'S1', light: 'evening', most: 200, habit: 'tidy', sorted: true},
  {name: 'hk-rows-office', rules: 'hk', style: 'rows', seat: 2, seed: 84, set: 'U6', light: 'office', habit: 'tidy', honoursFirst: true},
  {name: 'hk-rows-day', rules: 'hk', style: 'rows', seat: 2, seed: 92, set: 'D5009', light: 'day', habit: 'lazy'},
  {name: 'riichi-rows-day', rules: 'riichi', style: 'rows', seat: 0, seed: 30, set: 'U3', light: 'day', habit: 'tidy'},
  {name: 'riichi-rows-lamp', rules: 'riichi', style: 'rows', seat: 1, seed: 67, set: 'U4', light: 'lamp', habit: 'tidy', honoursFirst: true},
  {name: 'riichi-rows-dim', rules: 'riichi', style: 'rows', seat: 2, seed: 98, set: 'S11', light: 'dim', habit: 'lazy'},
  {name: 'riichi-rows-evening', rules: 'riichi', style: 'rows', seat: 3, seed: 110, set: 'U5', light: 'evening', habit: 'tidy', sorted: true},
  {name: 'american-heap-evening', rules: 'american', style: 'heap', seat: 0, seed: 20, set: 'S9', light: 'evening', most: 180, habit: 'tidy'},
  {name: 'american-heap-day', rules: 'american', style: 'heap', seat: 1, seed: 394, set: 'D5004', light: 'day', habit: 'tidy', sorted: true},
  // The one that Chromium's fake camera plays: short, brisk, and I take two tiles.
  {name: 'hk-video', rules: 'hk', style: 'heap', seat: 2, seed: 495, set: 'U6', light: 'office', most: 86, pace: 0.8, habit: 'tidy'},
  {name: 'american-rows-office', rules: 'american', style: 'rows', seat: 2, seed: 93, set: 'U5', light: 'office', most: 200, habit: 'lazy'},
];
