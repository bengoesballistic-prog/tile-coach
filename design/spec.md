# Tile Coach: design

A web app for Meta Ray-Ban Display glasses that coaches one mahjong player at a real table.
It knows the wearer's tiles and what has been seen on the board, and shows the best move in
their eye. It also has a practice table with three computer players.

## 1. What the wearer asked for (binding)

| # | Requirement | Where it lives |
|---|---|---|
| 1 | Setup: swipe to change, pinch to start, choices remembered | `ui/Setup.tsx`, `ui/storage.ts` |
| 2 | Rules: Hong Kong (default), Riichi, American. American hands are typed by the wearer from their own card. **The official card's hands are never included.** | `engine/hk.ts`, `riichi.ts`, `american.ts`, `ui/CardList.tsx` |
| 3 | Help level: Full (best move), Hint (a nudge), Check (only after I discard) | `engine/coach.ts` |
| 4 | Seat wind and round wind | Setup |
| 5 | Tile entry: left/right picks a tile, up/down changes suit, pinch adds | `ui/TilePad.tsx` |
| 6 | Dictation in a text field: "three four five bamboo, red dragon pair" | `engine/dictation.ts`, `ui/Say.tsx` |
| 7 | One-step actions: draw, discard, chow, pung, kong, undo | `ui/Table.tsx` |
| 8 | Quick entry for other players' discards | `ui/Table.tsx` (seat strip + pad) |
| 9 | Hand in one row, suggested discard lifted and glowing | `ui/HandRow.tsx` |
| 10 | Distance to a ready hand, helpful tiles, unseen count of each | `engine/coach.ts` |
| 11 | One reason, under 8 words | `engine/reasons.ts` |
| 12 | When ready: winning tiles, how many left, what the hand scores | `engine/coach.ts` |
| 13 | On a usable discard: "Take it" or "Pass", and why | `engine/coach.ts` |
| 14 | Safety warning on a risky discard | `engine/danger.ts` |
| 15 | Practice against 3 simple computer players, then review the 3 worst discards | `engine/practice.ts`, `review.ts` |
| 16 | 600×600, pure black, bright tile outlines, no big filled areas, text at least 20px | `ui/styles.css` |
| 17 | Input only swipes (arrow keys), pinch (Enter), Back, dictation in text fields | whole UI |
| 18 | Tests: never over 4 of a kind; 50+ known hands per rule set for distance, winning tiles and score; suggestions under 200 ms | `tests/` |
| 19 | (added later) Change settings by hand at any time | Settings button on the table |
| 20 | (added later) Camera sees my hand **and the board**; always fixable; app works fully without it | `camera/`, `ui/Scan.tsx` |
| 21 | (added later) Possible sets always up to date | recalculated on every change with the tiles still unseen; American card carries its year |

## 2. Platform rules we follow (from Meta's `meta-wearables-webapp` plugin)

- UI Toolkit for Meta Ray-Ban Display is used (required unless the user opts out). Window colour is
  `var(--uit-color-background-window)`, which resolves to `#000`.
- Arrow keys move focus, Enter activates. **Back never arrives as Escape**: it is `history.back()`.
  Every screen the wearer opens gets its own history entry; at most five entries deep; no in-app
  Back button; focus returns to the control that opened the screen.
- Text entry only through real text fields that the wearer focuses and pinches. No custom keyboard.
- Camera only through `getUserMedia`, only after an explicit action, with every rejection handled.
  On the glasses it works only with software v131+ and verified Developer Mode.
- Under 300 KB first load, fewer than 15 requests, 30 Hz panel, no animation loops.
- The plugin's `check-webapp.mjs` gate must pass with zero failures.

Where the wearer's own display rules are stricter than the Toolkit defaults they win: Toolkit list rows
are large grey fills, so we use outline-only controls instead; the 18px `META3` text style is banned.

## 3. Approaches considered

1. **Toolkit shell + our own tile artwork (chosen).** Toolkit buttons, text field, focus and Back
   behaviour; tiles are bespoke outline drawings inside the Toolkit's `InteractableBase`.
2. Fully custom UI. Smaller download, but it opts out of the plugin's default and its focus handling.
3. The plugin's game template (Three.js). Built for real-time games; a turn-based coach is explicitly a
   normal web app there.

## 4. Screens and history depth

```
Setup (1) ─ pinch ─► Table (2) ─► Say tiles (3)
   │                   ├────────► Scan (3)          camera: my tiles / the board
   │                   ├────────► Settings (3) ─► My card (4) ─► Edit hand (5)
   │                   └────────► Review (3)        after a practice hand
   └─────────────► My card (2) ─► Edit hand (3)
```

### Setup / Settings
Rows, one bright outline on the focused row only. Up/down moves, left/right changes, pinch starts
(or returns to the hand in progress). Rows: Rules, Help, My seat, Round wind (not American), Play
(At the table / Practice), then one rule-specific row: Minimum faan (Hong Kong, default 3), Red fives
(Riichi, default on), My card (American; pinch opens the card).
Opened from the table, changes apply at once and the tiles stay. Changing the rule set needs a new hand
and says so first; until the pinch that starts it, the old hand stays.

### Table: four phases, always one obvious pinch
| Phase | Top | Middle | Focus starts on |
|---|---|---|---|
| Deal | "My tiles 5 of 13" + hand row | tile pad | the pad |
| Wait (13 tiles) | distance, helpful tiles with counts, hand row | seat strip (Draw, Right, Across, Left) + tile pad | the pad |
| Turn (14 tiles) | distance, reason, safety warning, hand row with the suggestion lifted | helpful tiles, or winning tiles with count and score | the suggested tile: **pinch discards it** |
| Claim | the thrown tile, "Take it" or "Pass", reason | option buttons | the recommended button |

- After my discard the strip moves on by itself: Right, Across, Left, Draw. A wearer who does not log
  other players goes to Draw once, and the app keeps starting there.
- Moving along the hand in the Turn phase shows that tile's own verdict, so alternatives can be explored.
- Rail buttons: only what is legal now. Undo is always there and goes back step by step.
- Fix: pick a tile in the hand, one of my flowers or a tile somebody threw, then the right one (or Remove).

### Help levels
- **Full**: everything above.
- **Hint**: distance, a nudge that never names the tile, and safety warnings. Nothing is lifted.
- **Check**: only the hand. After the discard: "Good throw" or "Better: 9 dots" with the reason.

### Tile pad
Five rows: characters, bamboo, dots, honors, specials (Hong Kong flowers and seasons; Riichi red fives;
American flower and joker). Left/right wraps around inside a row. Up from the top row and down from the
last row leave the pad. A tile whose copies are all accounted for is dimmed.
My own tile is still accepted then, because what was noted for others may be wrong; a fifth copy in my own hand is not.

## 5. Engine (pure TypeScript, no DOM)

Tile kinds: 0–8 characters, 9–17 bamboo, 18–26 dots, 27–30 E S W N, 31 red, 32 green, 33 white,
34 flower, 35 joker. A `Tile` is a kind, or 36–38 for red fives, or 40–47 for Hong Kong's eight bonus tiles.
Copies: 4 of each kind; Hong Kong bonus tiles 1 each; American flowers 8 and jokers 8.

- `distance.ts`: minimum tiles still missing for 4 sets + pair, by a small dynamic program per suit with
  a **cap per kind** (own copies + unseen copies). With the cap set from what is visible, a set that can no
  longer be completed is never counted: this is what keeps the possible sets up to date.
  Seven pairs and thirteen orphans are separate formulas.
- `hk.ts`, `riichi.ts`, `american.ts`: `score…(hand, win, options) → Score | null`, highest-scoring reading wins.
- `coach.ts`: for each discard and each **route** (any hand, one suit + honors, one suit, all pungs, safe
  simples, seven pairs, orphans; for American, each line of the wearer's card) compute distance, helpful
  tiles left, chance to finish in the turns left, and value (zero below the table's minimum or without a
  yaku). Best discard = highest chance × value minus the expected cost of dealing in.
- `danger.ts`: how likely each opponent is ready (melds, turn number, riichi) × how likely a tile hits
  (already discarded, suji, copies seen, suit they collect) → safe / caution / risky.
- `table.ts`: one reducer for the live game. Every change goes through it; it refuses a fifth copy of any
  tile and any action that is not legal now. Undo restores earlier states.
- `practice.ts`: deals from a real wall and drives the same reducer, so practice and live share all advice.
  Computer players see only their own tiles and the board.
- `review.ts`: ranks my discards by how much each cost and explains the worst three.

## 6. Rules defaults

Hong Kong: Old Style faan table (see `design/rules-hong-kong.md`), minimum 3, cap 13, half-spicy payouts.
Riichi: Tenhou/EMA-like mainstream rules (see `design/rules-riichi.md`), red fives on, open tanyao on.
American: League-style play (see `design/rules-american.md`); lines come from the wearer. Ships with a few
**made-up** practice lines that use number families official cards do not use.

## 7. Camera

`My tiles`: guide band, one still, up to 14 tiles read left to right. `The board`: one still, every face-up
tile. Everything runs on the glasses; no picture is stored or sent. Results are always shown for review:
each tile can be changed or removed before it is used. The board scan adds only what was not already
logged, and never pushes any tile past its number of copies.

## 8. Testing

- Unit tests with known hands from independent sources (separate agents, reference libraries and separate
  solvers in Python wrote the expected values; the engine was written without them).
- Property tests: thousands of random games never exceed the copies of any tile; reasons stay under 8 words.
- Speed: suggestion time in Chromium at 600×600, also with the plugin's 12× CPU slowdown.
- A full hand played in a real browser with only arrow keys and Enter, with screenshots.
- The plugin's own quality gate.

## 9. Known limits (told to the wearer)

- The camera needs verified Developer Mode; without it the app is used with swipes and dictation.
- American practice skips the Charleston (the passing before the hand).
- House rules differ: the minimum faan is a setting; the full tables are in `design/`.
