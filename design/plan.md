# Tile Coach implementation plan

> **For agentic workers:** execute task by task, test first. Steps use checkbox (`- [ ]`) syntax.

**Goal:** a glasses web app that coaches a live mahjong hand under three rule sets, with a practice table.

**Architecture:** a pure TypeScript engine (`src/engine`, no DOM) holds rules, coach, live-table reducer and
practice; a React + UI Toolkit shell (`src/ui`) renders it; camera code (`src/camera`) loads on demand.

**Tech stack:** React 19, UI Toolkit for Meta Ray-Ban Display 131.50, Vite 8, TypeScript 5.9 strict, Vitest 5,
Playwright (preinstalled Chromium).

**Spec:** `design/spec.md`

## Global constraints

- Pure black window (`var(--uit-color-background-window)`), no large fills, text ≥ 20px (never `META3`).
- Input: ArrowUp/Down/Left/Right, Enter, browser Back, text fields. Nothing may need a pointer.
- Never more than 4 of a kind (8 flowers and 8 jokers in American, 1 of each Hong Kong bonus tile).
- Every reason and nudge has at most 7 words.
- A suggestion is computed in under 200 ms.
- First load under 300 KB and under 15 requests; camera code and models load only when Scan opens.
- No official American card hands anywhere, including tests and docs.
- Erasable TypeScript only (no enums, parameter properties, namespaces). Imports use `.ts` extensions.

## Review focus

Inputs the spec implies that are most likely to bite a wearer, each pinned by a test in the named task:

1. The wearer logs some opponent discards but not others: counts stay right and advice still appears (Task 7).
2. A tile is entered a fifth time by mistake: refused with a message, nothing else changes (Task 7).
3. Ready, but the hand is below the table minimum or has no yaku: never presented as simply "Ready" (Task 6).
4. The glasses reload the page mid-hand: hand, seen tiles and undo come back (Task 9).
5. Dictation returns digits, homophones or run-together numbers ("345 bam", "for five dots") (Task 8).

---

### Task 1: Tiles and types — `src/engine/types.ts`, `src/engine/tiles.ts`, test `tests/tiles.test.ts`

**Produces**
```ts
type RuleSet = 'hk' | 'riichi' | 'american';
type Kind = number; type Tile = number; type Wind = 0|1|2|3; type Rel = 0|1|2|3; // Rel: me, right, across, left
interface Meld { type: 'chow'|'pung'|'kong'|'ckong'|'quint'|'sextet'; tiles: Tile[]; from?: Rel }
interface Hand { concealed: Tile[]; melds: Meld[]; bonus: Tile[] }
kindOf(tile): Kind; copiesOf(tile, rules): number; parseTiles(text): Tile[]; formatTiles(tiles): string
tileName(tile, rules): string; shortName(tile, rules): string; sortTiles(tiles): Tile[]; countKinds(tiles): Uint8Array
```
- [ ] Test: notation round-trips; names; copies per rule set; red fives count as fives. Fail → implement → pass.

### Task 2: Distance and helpful tiles — `src/engine/distance.ts`, test `tests/distance.test.ts`

**Produces**
```ts
interface Route { allow?: Uint8Array; runs?: boolean; pairs?: boolean; orphans?: boolean; forced?: Kind[] }
missing(counts: Uint8Array, caps: Uint8Array, sets: number, route?: Route): number   // 0 = complete, 99 = impossible
helpful(counts, caps, sets, route?): Kind[]                                           // kinds that lower missing()
```
- [ ] Tests: textbook waits; four copies held is not a wait; caps make a dead wait impossible; agreement with a
  brute-force search on random hands. Fail → implement (per-suit DP over ranks, memoised) → pass.

### Task 3: Hong Kong scoring — `src/engine/hk.ts`, `src/engine/decompose.ts`, test `tests/hk.test.ts`
**Produces** `scoreHk(hand: Hand, win: Win, table: TableRules): Score | null`
- [ ] Fixture `tests/known/hk.json` (≥ 50 ready hands) → fail → implement → pass.

### Task 4: Riichi scoring — `src/engine/riichi.ts`, test `tests/riichi.test.ts`
**Produces** `scoreRiichi(hand, win, table): Score | null`
- [ ] Fixture `tests/known/riichi.json` (≥ 50) → fail → implement → pass.

### Task 5: American card — `src/engine/american.ts`, test `tests/american.test.ts`
**Produces**
```ts
interface CardLine { id: string; text: string; slide: boolean; concealed: boolean; value: number }
parseLine(text): { groups: Group[]; tiles: number; error?: string }
expandCard(lines: CardLine[]): Target[]
fit(target, hand, unseen): { missing: number; need: Kind[]; jokerHelps: boolean } | null
scoreAmerican(hand, win, targets): Score | null
```
- [ ] Fixture `tests/known/american.json` (≥ 50, invented card only) → fail → implement → pass.

### Task 6: Coach — `src/engine/coach.ts`, `routes.ts`, `danger.ts`, `reasons.ts`, test `tests/coach.test.ts`
**Produces**
```ts
advise(table: TableState): Advice            // turn: ranked discards; wait: distance, helpful, ready info
adviseClaim(table: TableState): ClaimAdvice  // take or pass, best option, reason
nudge(advice): string; verdict(table, tile, advice): Feedback   // Hint and Check levels
```
- [ ] Tests: obvious discards; minimum faan steers the route; no-yaku and furiten warnings; dead waits; safest tile
  against a riichi; claims taken and passed; every text ≤ 7 words over thousands of random states; < 200 ms.

### Task 7: Live table — `src/engine/table.ts`, test `tests/table.test.ts`
**Produces** `newTable(settings, card)`, `act(state, action): { state } | { error }`, `unseen(state): Uint8Array`,
`legal(state): Set<ActionName>`; actions add, draw, discard, seen, claim, pass, kong, riichi, dora, called, fix, who, undo.
- [ ] Tests: phase flow for each seat; fifth copy refused; partial logging; undo; flowers and kongs draw a replacement.

### Task 8: Dictation — `src/engine/dictation.ts`, test `tests/dictation.test.ts`
**Produces** `parseSpeech(text, rules): { tiles: Tile[]; events: SpokenEvent[]; unknown: string[] }`
- [ ] Tests: the wearer's own example; digits, homophones, run-together numbers, suits before or after, pairs and
  pungs, table talk ("right five dots, across north").

### Task 9: Practice and review — `src/engine/practice.ts`, `review.ts`, tests `tests/practice.test.ts`
**Produces** `newPractice(settings, card, seed)`, `step(p)`, `play(p, action)`, `worstDiscards(p, 3)`
- [ ] Tests: 300 full games per rule set finish legally with all copies accounted for; computer players never read
  hidden tiles; worst discards are ordered by cost; save and restore mid-hand.

### Task 10: Screens — `src/ui/*`, `index.html`, `src/main.tsx`
- [ ] Setup, Table, Say, Card, Review as in the spec; keyboard-only Playwright test `tests/e2e/ui.mjs` first.

### Task 11: Camera — `src/camera/*`, `src/ui/Scan.tsx`
- [ ] `capture.ts` from the plugin's device skill; granted, refused, unavailable, busy, ended, hidden and pending cases
  tested with a stand-in camera; results always editable.

### Task 12: Prove it
- [ ] Known-hand report, speed in Chromium with and without 12× slowdown, plugin gate, performance pass, full hand played
  with screenshots, then independent review and fixes.
