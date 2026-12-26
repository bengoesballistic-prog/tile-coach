import {EAST, PLAIN_KINDS} from './tiles.ts';
import type {Kind} from './types.ts';

/** One set: a run starting at `kind`, or three of `kind`. */
export interface Block {
  run: boolean;
  kind: Kind;
}

export interface Reading {
  blocks: Block[];
  pair: Kind;
}

/** Every way to read complete concealed tiles as `sets` sets and a pair. */
export function readings(counts: Uint8Array, sets: number): Reading[] {
  const left = counts.slice(0, PLAIN_KINDS);
  const found: Reading[] = [];
  const blocks: Block[] = [];
  const take = (pair: Kind, from: Kind) => {
    let kind = from;
    while (kind < PLAIN_KINDS && left[kind] === 0) kind++;
    if (kind === PLAIN_KINDS) {
      if (blocks.length === sets) found.push({blocks: blocks.map(block => ({...block})), pair});
      return;
    }
    if (blocks.length === sets) return;
    if (left[kind]! >= 3) {
      left[kind]! -= 3;
      blocks.push({run: false, kind});
      take(pair, kind);
      blocks.pop();
      left[kind]! += 3;
    }
    if (kind < EAST && kind % 9 < 7 && left[kind + 1]! > 0 && left[kind + 2]! > 0) {
      for (let step = 0; step < 3; step++) left[kind + step]! -= 1;
      blocks.push({run: true, kind});
      take(pair, kind);
      blocks.pop();
      for (let step = 0; step < 3; step++) left[kind + step]! += 1;
    }
  };
  for (let pair = 0; pair < PLAIN_KINDS; pair++) {
    if (left[pair]! < 2) continue;
    left[pair]! -= 2;
    take(pair, 0);
    left[pair]! += 2;
  }
  return found;
}
