/** Compares the chance to finish with simulated solitaire. Run: node tools/check-chance.ts any 400 */
import {improving, perTurn, stepBefore, usually, type Curve, type Time} from '../src/engine/chance.ts';
import {helpful, missing} from '../src/engine/distance.ts';
import {EAST, PLAIN_KINDS, suitOf} from '../src/engine/tiles.ts';

const USUAL: Record<string, number[]> = {
  any: [0, 6.3, 15.5, 24, 39, 62, 78, 86, 88], mixed: [0, 5.4, 12.1, 20, 26, 30.5, 33.3, 36.5, 40.7], pungs: [0, 4, 6.1, 9.2, 12.9, 23, 30],
};
const plan = process.argv[2] ?? 'any';
const games = Number(process.argv[3] ?? 300);
let seed = Number(process.argv[4] ?? 1);
const next = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const allow = new Uint8Array(PLAIN_KINDS);
for (let kind = 0; kind < PLAIN_KINDS; kind++) allow[kind] = suitOf(kind) === 0 || kind >= EAST ? 1 : 0;
const route = plan === 'mixed' ? {allow} : plan === 'pungs' ? {runs: false} : {};
const DRAWS = 14;
/** As in src/engine/look.ts, but without calls and without other players. */
function finishChance(short: number, helps: number, unseenTotal: number): number {
  const usual = USUAL[plan]!;
  const time: Time = {unseenTotal, draws: DRAWS, hazard: [0]};
  const chance = (tiles: number) => perTurn({tiles, calls: 0}, unseenTotal);
  const curves: (Curve | null)[] = [null];
  for (let left = 1; left <= short; left++) curves.push(stepBefore(chance(usually(usual, left)), curves[left - 1]!, time));
  return stepBefore(chance(helps), curves[short - 1]!, time, curves[short]!, improving(helps, usually(usual, short)))[0]!;
}
const sums = new Map<number, {n: number; predicted: number; won: number}>();
for (let game = 0; game < games;) {
  const wall: number[] = [];
  for (let kind = 0; kind < PLAIN_KINDS; kind++) for (let copy = 0; copy < 4; copy++) wall.push(kind);
  for (let i = wall.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [wall[i], wall[j]] = [wall[j]!, wall[i]!]; }
  const counts = new Uint8Array(PLAIN_KINDS);
  for (const kind of wall.splice(0, 13)) counts[kind]! += 1;
  const unseen = counts.map(n => 4 - n);
  if (plan === 'mixed' && counts.reduce((sum, n, kind) => sum + (allow[kind] ? n : 0), 0) < 8) continue;
  if (plan === 'pungs' && counts.filter(n => n >= 2).length < 4) continue;
  game++;
  const capsOf = () => counts.map((n, kind) => n + unseen[kind]!);
  const marks: {short: number; predicted: number; left: number}[] = [];
  let wonAt = -1;
  for (let draw = 0; draw < 34; draw++) {
    const caps = capsOf();
    const short = missing(counts, caps, 4, route);
    const helps = helpful(counts, caps, 4, route).reduce((sum, kind) => sum + unseen[kind]!, 0);
    const total = unseen.reduce((sum, n) => sum + n, 0);
    marks.push({short, left: draw, predicted: finishChance(short, helps, total)});
    const drawn = wall.pop()!;
    counts[drawn]! += 1;
    unseen[drawn]! -= 1;
    const now = capsOf();
    if (missing(counts, now, 4, route) === 0) { wonAt = draw; break; }
    let best = {short: 99, left: -1, out: 0};
    for (let out = 0; out < PLAIN_KINDS; out++) {
      if (counts[out] === 0) continue;
      counts[out]! -= 1; now[out]! -= 1;
      const after = missing(counts, now, 4, route);
      if (after <= best.short) {
        const left = helpful(counts, now, 4, route).reduce((sum, kind) => sum + unseen[kind]!, 0);
        if (after < best.short || left > best.left) best = {short: after, left, out};
      }
      counts[out]! += 1; now[out]! += 1;
    }
    counts[best.out]! -= 1;
  }
  for (const mark of marks) {
    if (mark.left > 34 - DRAWS) continue;
    const entry = sums.get(mark.short) ?? {n: 0, predicted: 0, won: 0};
    entry.n++; entry.predicted += mark.predicted;
    if (wonAt >= 0 && wonAt < mark.left + DRAWS) entry.won++;
    sums.set(mark.short, entry);
  }
}
for (const [short, entry] of [...sums].sort((a, b) => a[0] - b[0])) {
  if (entry.n > 60) console.log(plan, 'missing', short, 'n', entry.n, 'predicted', (entry.predicted / entry.n).toFixed(3), 'actual', (entry.won / entry.n).toFixed(3));
}
