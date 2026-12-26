import type {Risk} from './danger.ts';
import {rankOf, isSuited, kindOf, PLAIN_KINDS, shortName, suitOf} from './tiles.ts';
import type {Kind, RuleSet, Tile} from './types.ts';

/** One-line explanations. Every sentence here has at most seven words. */

export interface Because {
  /** Full help: why this tile. */
  reason: string;
  /** Hint: points at the idea without naming the tile. */
  nudge: string;
}

export interface Case {
  rules: RuleSet;
  tile: Tile;
  /** Concealed counts before the discard. */
  counts: Uint8Array;
  unseen: Uint8Array;
  /** The throw leaves a ready hand that may be declared. */
  ready: boolean;
  total: number;
  plan: string;
  /** Kinds the plan uses, when it is limited to some. */
  allow?: Uint8Array;
  /** A better hand was given up to throw this safer tile. */
  forSafety: boolean;
  risk: Risk;
  /** American: no line that is close needs this tile. */
  unused: boolean;
}

export function because(c: Case): Because {
  const kind = kindOf(c.tile);
  if (c.forSafety) return {reason: 'Safer while someone looks ready', nudge: 'Think safety first'};
  if (c.ready) {
    return {reason: `Ready now: ${tilesLeft(c.total, 'winning')} left`, nudge: 'One throw makes you ready'};
  }
  if (c.unused) return {reason: 'Not used in your closest hands', nudge: 'One tile fits none of your hands'};
  if (c.allow && !c.allow[kind]) {
    const nudge = !isSuitPlan(c.allow) ? 'Middle tiles are your strength' : oneSuitLeads(c) ? 'One suit is pulling ahead' : 'One tile does not fit your plan';
    return {reason: `Not part of your ${c.plan || 'simples'} hand`, nudge};
  }
  const held = c.counts[kind]!;
  if (!isSuited(kind)) {
    if (held === 1) {
      return c.unseen[kind]! <= 1
        ? {reason: 'Most copies are already gone', nudge: 'Check what is already gone'}
        : {reason: `Lone ${shortName(kind, c.rules)}, hard to pair up`, nudge: 'Do you need every honor?'};
    }
    return held === 2 && pairCount(c.counts) >= 3
      ? {reason: 'You have pairs to spare', nudge: 'Count your pairs'}
      : {reason: `Keeps ${c.total} helpful tiles`, nudge: 'Compare what each tile does'};
  }
  const near = neighbours(c.counts, kind);
  if (held === 1 && near === 0) {
    const edge = rankOf(kind) === 1 || rankOf(kind) === 9;
    return edge
      ? {reason: 'Edge tile with nothing beside it', nudge: 'Look at your edge tiles'}
      : {reason: 'Nothing nearby to build on', nudge: 'One tile has no neighbors'};
  }
  if (held >= 2 && pairCount(c.counts) >= 3) return {reason: 'You have pairs to spare', nudge: 'Count your pairs'};
  if (held >= 2) return {reason: 'Spare copy: the rest still works', nudge: 'You hold a copy too many'};
  if (near === 1) return {reason: `Weakest start: keeps ${c.total} helpful tiles`, nudge: 'Compare your unfinished runs'};
  return {reason: `Keeps ${c.total} helpful tiles`, nudge: 'Compare what each tile does'};
}

/** A plan for one suit leaves out the middle tiles of the others. */
const isSuitPlan = (allow: Uint8Array) => !allow[4] || !allow[13];

function oneSuitLeads({allow, counts}: Case): boolean {
  const held = [0, 1, 2].map(suit => counts.slice(suit * 9, suit * 9 + 9).reduce((sum, count) => sum + count, 0));
  const own = [0, 1, 2].find(suit => allow![suit * 9 + 4])!;
  return held.every((count, suit) => suit === own || count + 2 <= held[own]!);
}

export const tilesLeft = (count: number, kind: string) => `${count} ${kind} tile${count === 1 ? '' : 's'}`;

function neighbours(counts: Uint8Array, kind: Kind): number {
  let near = 0;
  for (const step of [-2, -1, 1, 2]) {
    const other = kind + step;
    if (other >= 0 && other < PLAIN_KINDS && suitOf(other) === suitOf(kind) && isSuited(other)) near += counts[other]!;
  }
  return near;
}

function pairCount(counts: Uint8Array): number {
  let pairs = 0;
  for (let kind = 0; kind < PLAIN_KINDS; kind++) if (counts[kind] === 2) pairs++;
  return pairs;
}

export function words(text: string): number {
  return text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
}
