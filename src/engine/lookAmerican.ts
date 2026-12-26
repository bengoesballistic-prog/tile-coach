import {americanHelpful, canUseJokers, shapesFor, shortage, type CardLine, type Shape, type Shortage} from './american.ts';
import {appeal, arrivals} from './chance.ts';
import {IMPOSSIBLE} from './distance.ts';
import {tileCounts, type Look, type Ready, type View, type Wait} from './look.ts';
import {scoreWin, targetsOf} from './score.ts';
import {winNow} from './table.ts';
import {countKinds, JOKER} from './tiles.ts';
import type {Hand} from './types.ts';

/** American: every line of the wearer's card is a plan. */

export interface LineLook {
  line: CardLine;
  away: number;
}

export interface AmericanLook extends Look {
  lines: LineLook[];
}

/** How far beyond the closest line a line may be and still be considered. */
const REACH = 2;

interface Near {
  shape: Shape;
  short: Shortage;
}

interface Judged extends Near {
  missing: number;
  value: number;
}

export function shapesOf(view: View, hand: Hand): Shape[] {
  return shapesFor(targetsOf(view.state.card), hand.melds);
}

export function lookAmerican(view: View, hand: Hand, shapes: readonly Shape[]): AmericanLook {
  const {unseen} = view;
  const counts = countKinds(hand.concealed);
  const jokers = counts[JOKER]!;
  const near: Near[] = [];
  let closest = IMPOSSIBLE;
  for (const shape of shapes) {
    const short = shortage(shape, counts, unseen);
    if (!short) continue;
    closest = Math.min(closest, short.missing);
    if (short.missing <= closest + REACH) near.push({shape, short});
  }
  const judged: Judged[] = near
    .filter(({short}) => short.missing <= closest + REACH)
    .map(entry => ({...entry, missing: entry.short.missing, value: lineValue(view, entry, jokers)}));
  if (judged.length === 0) return {away: IMPOSSIBLE, helps: [], total: 0, plan: '', value: 0, ready: null, lines: []};

  // Lines that share tiles support each other, but not in full.
  const value = Math.cbrt(judged.reduce((total, entry) => total + entry.value ** 3, 0));
  const best = judged.reduce((a, b) => (b.value > a.value || (b.value === a.value && b.missing < a.missing) ? b : a));
  const goals = judged.filter(entry => entry.missing === best.missing && entry.value >= best.value * 0.3).map(entry => entry.shape);
  const helps = tileCounts(americanHelpful(goals, counts, unseen), unseen);
  const ready = best.missing === 1 ? readyLines(view, hand, judged, counts) : null;

  const lines = new Map<string, LineLook & {value: number}>();
  for (const entry of judged) {
    const {line} = entry.shape.target;
    const known = lines.get(line.id);
    if (!known || entry.value > known.value) lines.set(line.id, {line, away: entry.missing - 1, value: entry.value});
  }
  return {
    away: best.missing - 1,
    helps: ready ? ready.waits.map(({kind, left}) => ({kind, left})) : helps,
    total: ready ? ready.left : helps.reduce((total, entry) => total + entry.left, 0),
    plan: best.shape.target.line.text,
    value,
    ready,
    lines: [...lines.values()].sort((a, b) => b.value - a.value).slice(0, 3).map(({line, away}) => ({line, away})),
  };
}

/** A thrown tile can be called from three players, but only for the last tile of a group or of the hand. */
const CALLS = 2;

/** Turns I can expect to get before somebody else wins. */
function turnsLeft({time: {draws, hazard}}: View): number {
  let alive = 1;
  let turns = 0;
  for (let turn = 0; turn < draws; turn++) {
    turns += alive;
    alive *= 1 - hazard[Math.min(turn, hazard.length - 1)]!;
  }
  return turns;
}

/** Value of the line times the chance that all its missing tiles still arrive. */
function lineValue(view: View, {shape, short}: Near, jokers: number): number {
  const {unseen, time: {unseenTotal}} = view;
  const {line} = shape.target;
  const rate = turnsLeft(view) / Math.max(1, unseenTotal);
  const last = short.missing === 1;
  let chance = 1;
  // How many tiles of the larger groups are still missing in the end: entry n is the chance for n.
  let gaps = [1];
  shape.kinds.forEach((kind, i) => {
    const left = unseen[kind]! * rate;
    // Singles and pairs only come from my own draws, unless they are the last tile.
    if (short.firm[i]! > 0) chance *= reached(short.firm[i]!, left * (last ? 1 + CALLS : 1));
    const need = short.loose[i]!;
    if (need === 0) return;
    const come = arrivals(left, need);
    const call = last || !line.concealed ? 1 - Math.exp(-left * CALLS) : 0;
    const next = new Array<number>(gaps.length + need).fill(0);
    for (let got = 0; got <= need; got++) {
      const gap = need - got;
      gaps.forEach((weight, before) => {
        // With one gap left in the group, or a joker for the others, a thrown tile closes it.
        if (gap > 0) next[before + gap - 1]! += weight * come[got]! * call;
        next[before + gap]! += weight * come[got]! * (gap > 0 ? 1 - call : 1);
      });
    }
    gaps = next;
  });
  const drawn = arrivals(unseen[JOKER]! * rate, gaps.length);
  let filled = 0;
  gaps.forEach((weight, gap) => {
    filled += weight * (gap <= jokers ? 1 : drawn.slice(gap - jokers).reduce((sum, share) => sum + share, 0));
  });
  const jokerless = canUseJokers(shape.target) && jokers === 0 ? 1.15 : 1;
  return appeal(line.value * 2 * jokerless, view.state.house) * chance * filled;
}

/** Chance that at least `needed` copies arrive when `expected` are expected. */
const reached = (needed: number, expected: number) => arrivals(expected, needed)[needed]!;

function readyLines(view: View, hand: Hand, judged: readonly Judged[], counts: Uint8Array): Ready | null {
  const {state, unseen} = view;
  const shapes = judged.filter(entry => entry.missing === 1).map(entry => entry.shape);
  const waits: Wait[] = [];
  for (const {kind, left} of tileCounts(americanHelpful(shapes, counts, unseen), unseen)) {
    const by = kind === JOKER ? 'self' : 'discard';
    const score = scoreWin(state.house, state.card, hand, winNow(state, kind, by));
    if (score) waits.push({kind, left, score, claimed: score.units, onDiscard: by === 'discard', worth: score.points});
  }
  if (waits.length === 0) return null;
  waits.sort((a, b) => a.kind - b.kind);
  return {waits, left: waits.reduce((total, wait) => total + wait.left, 0), furiten: false, needsRiichi: false};
}
