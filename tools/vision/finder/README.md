# The finder

`public/reader/finder.tcn` marks every readable tile face in one picture. It is a small plain-convolution network,
trained on drawn tables and on freely licensed photos. This file says how a picture goes in and how tiles come out.

## Picture in

1. `k = min(1, long / max(width, height))`, `nw = round(width * k)`, `nh = round(height * k)`. A picture whose long side is
   at most `long` stays as it is. (Training never enlarges; `src/camera/reader.ts` does, by up to 1.5, because it finds 5 % more.)
2. Shrink to `nw` x `nh` by exact area averaging, red, green, blue in 0..255.
3. Repeat the last column and the last line until both sides are multiples of 16. The picture stays at the top left.
4. Every number becomes `value * 4 / 255 - 2`.
5. The network wants three planes in the order red, green, blue: 3 x height x width.

This is `planes` of the earlier `board.ts`, unchanged.

## Numbers out

Per cell of `stride` = 8 pixels, eleven numbers. Cell `(cx, cy)` covers the pixels from `8 cx` to `8 cx + 8`.

| | number | meaning |
|---|---|---|
| 0 | score | before the logistic function; `1 / (1 + exp(-v))` = how sure a face has its centre near here |
| 1, 2 | offset | the face's centre is at `(cx + 0.5 + v1) * 8`, `(cy + 0.5 + v2) * 8` |
| 3, 4 | size | width = `tileWidth * exp(v3)`, height = `tileHeight * exp(v4)` (24 and 32) |
| 5, 6 | cos, sin of twice the angle | direction of the face; the same for a tile and that tile upside down |
| 7 | skew | radians, how far the corners are from square |
| 8, 9 | cos, sin of the angle | only used to choose between the two ends |
| 10 | standing | like the score: `1 / (1 + exp(-v))` = the face stands on its edge towards the viewer |

## Tiles from numbers

As `gather` in `board.ts`, with three differences:

- **The threshold is in the file** (`find` in the header), no longer a constant 0.4.
- **Eleven planes instead of ten.** `standing` is averaged like the others, as the raw number and with the same weights, and
  goes through the logistic function once, after the averaging. It is not a reason to drop or join cells.
- **The layers come from the file** in the format of `../tcn.py`; there is no fixed list. Only `conv`, `dw`, `pw`, `keep`,
  `up` and `head` occur, strides are 1 or 2, filters 3 x 3 or 5 x 5.

In full: take the cells whose score is above `find / 2`, best first. A cell joins the first tile already found whose centre is
nearer than `0.32 * width + 2` pixels along the tile's own width and `0.32 * height + 2` along its height (centre, size and
direction of that tile's best cell). If its score is above half of that tile's, all its numbers are added, weighted by the
score; if not, it is dropped. A cell that joins nothing starts a new tile if its score is at least `find`. A tile's numbers
are the weighted averages, its score is that of its best cell.

- `angle = atan2(v6, v5) / 2`; `up = cos(angle) * v8 + sin(angle) * v9`; when `up < 0` turn the angle by half a turn.
  `abs(up)` near 0 means that the ends cannot be told apart (four dots look the same both ways): try both when naming.
- Drop tiles whose centre lies in the repeated edge. Multiply x and width by `width / nw`, y and height by `height / nh`.
- Corners: with `a = angle - skew / 2` and `b = angle + skew / 2`, half the width runs along `(cos a, sin a)` and half the
  height along `(-sin b, cos b)`. `cropSpot` in `board.ts` cuts exactly this parallelogram and needs no change.

`decode.py` is the reference; `test.py` scores with it.

## How good it is

Real photos of 36 photographers that no training ever saw (split `dev`, 439 readable faces, typical face 26 px wide), score at
least 0.4: 94 % of the faces found, 88 % of those standing in somebody's row (83 faces), 2.4 marks per picture that are no
readable face. `reader.ts` drops most of those marks, because the namer finds nothing on them.

It is weak on faces seen from a very low angle, on tiles out of focus, and on white dragons without a frame that lie on the table.

## Rebuilding it

Pictures stay out of this repository. The scripts need Python 3 with numpy, Pillow, fontTools, PyTorch and
opencv-python-headless, a C compiler, and `TC_SCRATCH`, a folder outside the project that holds `ds/mahjong-dataset` (MIT
license), `ds/riichi-mahjong-tiles` (public domain), fonts under `ds/fonts` (SIL OFL) and labelled photos under `real`.
`board-work/snap/grids.npz`, the corners of every tile in the dataset's grid photos, was fitted once and is not made by these scripts.

| Script | Job |
|---|---|
| `tilebank.py`, `drawn.py`, `glyphs.py`, `bank.py` | all tile faces: real sets, public-domain art, invented designs |
| `scene.py`, `pages.py`, `gen.py` | tables in 3-D as the wearer sees them, with exact labels |
| `photos.py` | cuts of labelled real photos: `open` for training, `dev` for measuring, never the exam |
| `data.py`, `fast.c` | what the network should say about a cut |
| `net.py`, `train.py` | the network and its training on two processor cores |
| `decode.py`, `test.py` | the reference for `reader.ts`; how much is found |
| `export.py` | writes `finder.tcn` and checks it against PyTorch |

The shipped file came out of three rounds, each going on from the one before:

1. 95 minutes on drawn tables and open photos, nine real sets kept away for testing.
2. 35 minutes with far more white dragons without a frame and drawn tiles lying across the wearer's row (`MORE='.55 .24 .12'`).
3. 35 minutes on every set (`ALL_SETS=1`, `MORE='.5 .2 .1'`):
   `train.py last hybrid 35 --start more.pt --lr 1.4e-3 --mix drawn:.16:3 drawn2:.1:3 drawn-all:.34:3 photos:.12:1 photos-all:.28:1`
