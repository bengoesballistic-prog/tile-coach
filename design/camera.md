# Camera: the main way tiles get in

The wearer does not want to enter tiles by hand. The camera reads **my hand** and **everything face up on the
table**, and the coach follows the game by itself. Swipes, pinches and dictation stay as a way to correct it and
as a complete way to play without it.

## 1. What the wearer does

1. **Setup** has a row *Tiles*: `Camera` (default) or `By hand`. Under it: "Pinch to start the camera. Pictures
   stay on your glasses." That pinch is the explicit start; nothing is captured before it.
2. **Deal.** "Look at your tiles." They appear in the hand row as they are read. Once a full hand (13, or 14 for
   East) has been read steadily, play begins. Nothing to press.
3. **Play.** The app follows along:
   - my hand gains a tile: I drew; the best discard is lifted at once
   - my hand loses a tile: I threw it
   - a new tile lies on the table: the next player threw it; if I can use it: "Take it" or "Pass"
   - my hand loses two or three tiles that fit the last discard: I took it
   - everything face up counts as seen, so the numbers left are right
4. **Fix.** Any tile can still be changed with a pinch. The camera must not undo a correction, and it learns the
   look of that tile, so the same mistake does not come back.
5. **Stop camera** is always one button away, and a mark shows while it is on.

If the camera is refused or missing, the app says so in one line and goes on by hand.

## 2. Facts that bind

- Picture: ask for 720 x 1280 upright with `ideal`; it must also work with 480 x 640 and with phone cameras.
- The lens is wide (about 55 x 85 degrees). From a seat, one picture holds my rack at the bottom and most of the
  table above it. Expected face widths: my hand 30-45 px, the middle of the table 18-30 px, far side 14-22 px.
- Tiles on the table lie in rows (Riichi) or anyhow (Hong Kong, American), turned any way, with walls of face-down
  tiles, racks, dice, cups, hands and arms around. My own tiles stand on edge, leaning back, close together, and
  are seen from above at a slant, tops showing.
- No server. Pictures never leave the device and are never stored.
- Link about 500 kbit/s: the reader (WebAssembly and both networks) is at most **330 KB** in total, loaded only
  when the camera starts, never on the first screen.
- Processor: 12x slower than the build machine is the planning figure. One full reading (finder and up to 60
  names) in at most **150 ms** in Chromium on the build machine, so under 2 s at 12x. Reading runs in a worker.
- What the arithmetic costs, measured with the finished kernels (milliseconds per 100 million multiply-adds on the build
  machine, relaxed SIMD / plain SIMD): 3x3 stride 1 about 2 / 4, 3x3 stride 2 about 6 / 12, 1x1 about 7 / 7, 5x5 about 14 / 13,
  depthwise about 25 / 14. So plain 3x3 layers with stride 1 are by far the cheapest. **New budget for the finder:** up to
  900 million multiply-adds for 544 x 960 when most of them are 3x3 with stride 1, and up to 165 KB as a file (the namer up to
  115 KB). Spend it where it helps most: small faces, 14-24 px wide. Filters 1, 3 or 5 wide, stride 1 or 2, at most 256 channels.
- No shared memory and no threads: GitHub Pages cannot send the headers they need.
- Reading must rest when nothing changes: battery and heat.

## 3. Parts

| Part | File | Job |
|---|---|---|
| Networks | `public/reader/finder.tcn`, `public/reader/namer.tcn` | trained weights, format in `tools/vision/tcn.py` |
| Kernels | `public/reader/reader.wasm`, source `tools/reader/` | the arithmetic, WebAssembly with SIMD |
| Reader | `src/camera/reader.ts` | picture in, `Glance` out |
| Worker | `src/camera/worker.ts`, `src/camera/eye.ts` | owns the reader; decides which pictures are worth reading |
| Capture | `src/camera/capture.ts` | getUserMedia with every refusal handled |
| Rows | `src/camera/rows.ts` | which sightings are my hand, which lie on the table |
| Table map | `src/camera/tableMap.ts` | the same tile seen in many pictures is one tile |
| Watch | `src/camera/watch.ts` | evidence over time in, engine actions out |
| Looks | `src/camera/looks.ts` | what I corrected, remembered per tile set |
| Screens | `src/ui/*` | camera state, reading progress, corrections |

Shared types: `src/camera/types.ts`. All of `src/camera` except capture, worker and eye is pure: no DOM, no clock,
no randomness; time comes in with the glance. TypeScript is strict with erasable syntax only, imports end in `.ts`,
everything also runs in plain Node 22.

### Reader

```ts
interface ReaderFiles { wasm: ArrayBuffer; finder: ArrayBuffer; namer: ArrayBuffer }
function createReader(files: ReaderFiles): Promise<Reader>
interface Reader { read(rgba: Uint8ClampedArray, width: number, height: number, at: number): Glance }
```

1. The finder looks at the picture once, shrunk so that its long side is `header.long` (960); smaller pictures are enlarged by
   up to 1.5. When the faces come out wider than 70 pixels it looks again at 0.4 of the size, because it marks parts of the
   pattern in very large faces.
   Per 8 x 8 cell it gives 11 numbers: score, centre offset x y, log width, log height, cos and sin of twice the
   angle, skew, cos and sin of the angle, **standing** (a score like the first).
2. Every face found is cut from the full picture, turned upright, straightened, and named. Which end is up is not
   always clear, so the tile is named upside down as well when the first name is less than 90 % sure.
   A mark counts as a tile when `score * sqrt(1 - odds[39])` is at least 0.45.
3. The namer gives 40 answers (order in `types.ts`) and the look: a second dense layer beside the answers, 48 numbers,
   scaled to length 1. Its picture is 32 wide and 44 high; `header.temperature` divides the answers before softmax.

`sharp`: 1 = as good as standing still, 0.45 = about 5 pixels of movement, below it do not trust the picture. `light`: average
brightness; below 0.1 a third of the names is lost, below 0.07 half of them, so that is when to ask for more light.

### Rows

```ts
function sortSightings(glance: Glance): { mine: Sighting[]; table: Sighting[] }
```
`mine` is my standing row from left to right. A drawn tile may stand a little apart, lie across the top of the
row, or be held just above it.

### Watch

```ts
interface Watch { /* plain data, structured-clone safe */ }
function newWatch(): Watch
function look(watch: Watch, glance: Glance, table: TableState, looks: Looks): { watch: Watch; actions: Action[]; view: CameraView }
interface CameraView {
  /** My row as read now, left to right; tile is null while unsure. */
  row: { tile: Tile | null; sure: number }[];
  /** How many of the tiles needed now are read, for the progress line. */
  ready: number;
  /** Face-up tiles on the table that are placed and named. */
  onTable: number;
  /** One thing the wearer can do to help, or null. */
  hint: 'look-at-hand' | 'closer' | 'hold-still' | 'light' | null;
}
```

The caller applies `actions` in order through the engine's `act`; a refused action is dropped and the watch must
cope, because the engine's state it is given next is the truth. The wearer may also act by hand at any moment.

- **My hand.** Never trust one picture. With a known hand, a reading of one tile more or fewer is judged against
  it: which single tile best explains what is seen. Tiles are often re-sorted, so order means nothing.
- **The table.** Tiles are tracked in table coordinates across pictures (each tile's own place, size and turn is
  enough to line up two pictures), so each one gathers many looks. A tile that appears where the table was in view
  and empty before was just thrown. One that appears where nobody had looked yet was there already: it counts as
  seen, but it is not a throw.
- **Who threw it:** turn order first, place on the table second.
- **Never overcount.** A wrong extra tile misleads the coach more than a missing one. Four copies is the limit.
- A steady difference between the known hand and the camera is corrected in the camera's favour, except where the
  wearer has corrected the camera.

**Filmed hands to test the watch with** (ready): `node tools/vision/film/judge.ts <scratch>/film-work/films [--perfect]
[--detail] [--seeds n] [film ...]`, formats in `film-work/HOW-TO-USE.txt`. `--perfect` feeds readings without mistakes. First
result, 07:16, perfect readings: four of six films followed completely; `hk-heap-dim` goes wrong at picture 39 (the player on
the left takes a tile for a chow, not logged) and `riichi-rows-day` at picture 47 (a pung by the left player, not logged; after
that my own claims are lost too). One missed call by another player must never make the watch lose the rest of the hand.

**First result of the whole chain on film** (hk-first, networks of 07:14): my own row, faces 35-43 px, 100 % found and 99.9 %
named; tiles on the table, faces 15-22 px, 75 % found and only 37 % of those named, boxes loose and slanted, and about seven
false faces per picture named with confidence (blossoms printed on the tablecloth). So the hard and decisive case is **faces
14-24 px wide on the table**: the finder's boxes must be tight there (that costs the names), the namer must be trained mostly at
those sizes with those box errors, and both need many printed cloths, flowers and ornaments as "not a tile". An honest "not
sure" is far better than a wrong name.

### What the screens call (final, `src/ui/camera.ts` is written against this)

```ts
// eye.ts
function openEye(options: { base: string; onGlance(glance: Glance): void; onProblem(problem: 'loading' | 'unable' | 'crashed'): void }): Eye
interface Eye { see(video: HTMLVideoElement): void; close(): void }
// watch.ts
function newWatch(last?: readonly Tile[]): Watch
function look(watch, glance, table, looks): { watch: Watch; actions: Action[]; view: CameraView; looks: Looks }
// looks.ts
function emptyLooks(): Looks   // plain JSON data, kept in localStorage; look() returns the same object when nothing was learned
```

- `base` is the absolute address of the folder with the three reader files and ends in a slash. `see` is called for every
  video frame and must cost next to nothing when the picture is not wanted. After `close` nothing may call back.
  `onProblem` says what is wrong: files that do not load yet, a browser that cannot read, or a reader that stopped; the screens have the words. `at` is the page's `performance.now()` when the picture was taken.
- `last` is my concealed hand of the round that just ended. Its tiles may still stand in my rack, or lie open on the table,
  until everything is shuffled: they are not the new hand.
- The page skips glances while the wearer swipes or chooses something, and the camera may be off for minutes in the middle
  of a hand. Then it goes on with the same `Watch`.
- Undo: the next engine state can be an earlier one. What the wearer has just undone or fixed must not come back at once
  unless the evidence really changes.
- "By hand" during the deal: the page adds the tiles `view.row` shows as read, the wearer adds the rest. So phase `deal` can
  come with a partly filled hand; add only what is missing.
- All actions of one glance are one Undo step.

## 4. How good is good enough

Measured on tile designs and real photos that training never saw, at the sizes in section 2:

| | target |
|---|---|
| My hand, one picture, face width 30+ px | 97 % of tiles right |
| My hand after the watch settles | 13 of 13 right in 95 % of hands |
| Table tile, one picture, 22+ px | found 90 %, named 90 % |
| Table count after the watch settles | wrong extra tiles under 1 in 100, missing under 1 in 10 |
| A whole filmed hand without touching anything | every one of my draws and discards followed |

Real photos used for testing are never shipped and never used for training unless their license is CC BY or CC0.
Report honest numbers, including where a target is missed.
