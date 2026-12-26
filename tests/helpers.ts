import {countKinds, parseTiles, PLAIN_KINDS} from '../src/engine/tiles.ts';
import type {Tile} from '../src/engine/types.ts';

/** Small seeded generator so failures can be repeated. */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffledWall(next: () => number): Tile[] {
  const wall: Tile[] = [];
  for (let kind = 0; kind < PLAIN_KINDS; kind++) for (let copy = 0; copy < 4; copy++) wall.push(kind);
  for (let i = wall.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [wall[i], wall[j]] = [wall[j]!, wall[i]!];
  }
  return wall;
}

export function counts(text: string): Uint8Array {
  return countKinds(parseTiles(text));
}

/** Nothing visible but the hand itself: four of every kind can be used. */
export function fullCaps(): Uint8Array {
  return new Uint8Array(PLAIN_KINDS).fill(4);
}
