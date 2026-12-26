/**
 * Measures how many helpful tiles are usually left at each distance, per kind of plan, by playing
 * greedy solitaire draws, and how often a hand waiting for fewer than that finds a better shape. The `usual`
 * tables in src/engine/plans.ts and `improving` in src/engine/chance.ts come from this output.
 * Run: node tools/calibrate.ts
 */
import {helpful, missing, type Route} from '../src/engine/distance.ts';
import {EAST, isOrphan, PLAIN_KINDS, suitOf} from '../src/engine/tiles.ts';

let seed = 12345;
const next = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const mask = (test: (kind: number) => boolean) => {
  const allow = new Uint8Array(PLAIN_KINDS);
  for (let kind = 0; kind < PLAIN_KINDS; kind++) if (test(kind)) allow[kind] = 1;
  return allow;
};
const PLANS: Record<string, {route: Route; start: (counts: Uint8Array) => boolean}> = {
  any: {route: {}, start: () => true},
  runs: {route: {pungs: false}, start: () => true},
  simples: {route: {allow: mask(kind => !isOrphan(kind))}, start: c => held(c, kind => !isOrphan(kind)) >= 8},
  mixed: {route: {allow: mask(kind => suitOf(kind) === 0 || kind >= EAST)}, start: c => held(c, kind => suitOf(kind) === 0 || kind >= EAST) >= 8},
  pure: {route: {allow: mask(kind => suitOf(kind) === 0)}, start: c => held(c, kind => suitOf(kind) === 0) >= 8},
  pungs: {route: {runs: false}, start: c => c.filter(n => n >= 2).length >= 4},
  pairs: {route: {pairs: true}, start: c => c.filter(n => n >= 2).length >= 4},
  orphans: {route: {orphans: true}, start: c => c.filter((n, kind) => n > 0 && isOrphan(kind)).length >= 9},
};
function held(counts: Uint8Array, test: (kind: number) => boolean): number {
  let sum = 0;
  for (let kind = 0; kind < PLAIN_KINDS; kind++) if (test(kind)) sum += counts[kind]!;
  return sum;
}
const GAMES = Number(process.argv[2] ?? 250);
for (const [name, plan] of Object.entries(PLANS)) {
  const total = new Array<number>(14).fill(0);
  const times = new Array<number>(14).fill(0);
  // Turns without progress at two or three missing, by helpful tiles in steps of four: how many, and how many improved.
  const poor = Array.from({length: 6}, () => [0, 0] as [number, number]);
  for (let game = 0, tries = 0; game < GAMES && tries < 400000; tries++) {
    const wall: number[] = [];
    for (let kind = 0; kind < PLAIN_KINDS; kind++) for (let copy = 0; copy < 4; copy++) wall.push(kind);
    for (let i = wall.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [wall[i], wall[j]] = [wall[j]!, wall[i]!];
    }
    const counts = new Uint8Array(PLAIN_KINDS);
    for (const kind of wall.splice(0, 13)) counts[kind]! += 1;
    if (!plan.start(counts)) continue;
    game++;
    const unseen = new Uint8Array(PLAIN_KINDS);
    for (let kind = 0; kind < PLAIN_KINDS; kind++) unseen[kind] = 4 - counts[kind]!;
    let last = {short: 99, left: 0};
    for (let draw = 0; draw < 40; draw++) {
      const kind = wall.pop()!;
      counts[kind]! += 1;
      unseen[kind]! -= 1;
      const caps = counts.map((n, k) => n + unseen[k]!);
      if (missing(counts, caps, 4, plan.route) === 0) break;
      let best = {short: 99, left: -1, out: 0};
      for (let out = 0; out < PLAIN_KINDS; out++) {
        if (counts[out] === 0) continue;
        counts[out]! -= 1;
        caps[out]! -= 1;
        const short = missing(counts, caps, 4, plan.route);
        if (short <= best.short) {
          const left = helpful(counts, caps, 4, plan.route).reduce((sum, k) => sum + unseen[k]!, 0);
          if (short < best.short || left > best.left) best = {short, left, out};
        }
        counts[out]! += 1;
        caps[out]! += 1;
      }
      counts[best.out]! -= 1;
      if (best.short > 13) break;
      const bin = poor[Math.floor(last.left / 4)];
      if (bin && best.short === last.short && (best.short === 2 || best.short === 3)) {
        bin[0]++;
        if (best.left > last.left * 1.15 + 0.5) bin[1]++;
      }
      last = best;
      total[best.short]! += best.left;
      times[best.short]! += 1;
    }
  }
  console.log(name.padEnd(8), total.map((sum, i) => (times[i]! > 20 ? (sum / times[i]!).toFixed(1) : '-')).slice(1).join(', '));
  console.log('  improved', poor.map(([turns, better], i) => `${i * 4}+: ${turns > 20 ? Math.round((100 * better) / turns) : '-'}%`).join('  '));
}
