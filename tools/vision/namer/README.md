# Namer

A small network that says which tile a cut-out face is (`public/reader/namer.tcn`, file format in `../tcn.py`).
Two answers come out of it: `answers`, 40 numbers in the order of `src/camera/types.ts`, and `look`, 48 numbers.

## Preparing the input

The reader must do exactly this; `cut.py` is the reference (`cut`, `normalise`). All constants are in the file's header.

1. **Cut.** The box is `x, y` (centre), `w, h`, `angle` (0 = upright, clockwise), `skew`, in pixels of the full picture.
   - Top edge `a = (cos(angle - skew/2), sin(angle - skew/2)) * w`, left edge `b = (-sin(angle + skew/2), cos(angle + skew/2)) * h`.
   - `n = min(6, max(1, ceil(max(w / 32, h / 44) - 0.15)))`. Take `32 n` x `44 n` points: point `i, j` lies at
     `x + u * a.x + v * b.x`, `y + u * a.y + v * b.y` with `u = (i + 0.5) / (32 n) - 0.5`, `v = (j + 0.5) / (44 n) - 0.5`.
   - Colour of a point: bilinear between the four pixels around it. Pixel `k` has its centre at `k + 0.5`, so subtract 0.5
     first; then clamp to `0 .. width - 1` and `0 .. height - 1`.
   - Average every `n` x `n` points: 32 wide, 44 high. Divide by 255. Do not round.
2. **White.** Of the 1408 pixels take the `bright` (282) with the largest `r + g + b`; their mean colour is `white`.
   Then raise each channel to at least `max(floor, tint * max(white.r, white.g, white.b))`: that way a green tile back stays
   green and a dark table stays dark, while exposure and the colour of the lamp disappear.
3. **Scale.** `value = (min(clip, colour / white) - mid) / scale`, stored as channel, row, column (3 x 44 x 32).
4. **After the network.** Probabilities: softmax of `answers / temperature`. Look: divide by its length.
   Two looks belong to the same tile of the same set when their product (sum of `p[i] * q[i]`) is at least `same`.

For the tile turned upside down use `angle + pi`.

## What the answers mean

- 39 (nothing readable) covers backs, sides, half a tile, a box across two tiles, fingers, dice, the table, and a tile that is
  upside down or on its side, unless it looks the same that way: 2 4 5 6 8 9 bamboo, 1 2 3 4 5 8 9 dots, the white
  dragon, red fives of bamboo and dots. The red dragon is nearly the same upside down and is answered either way round.
- Red fives, flowers and jokers were trained as if they were as common as other tiles. Where the rules have none, their
  probability belongs elsewhere: a red five to the plain five, a joker to a flower.

## Rebuilding it

Pictures stay out of this repository: the scripts read `$TC_SCRATCH/ds/mahjong-dataset` (MIT license), the public-domain
`$TC_SCRATCH/ds/riichi-mahjong-tiles`, lettering and small pictographs from openly licensed (SIL OFL) fonts, and labelled
photos under `$TC_SCRATCH/real`; everything they make goes to `$TC_SCRATCH/camera-work`.

| Script | Job |
|---|---|
| `answers.py`, `folds.py` | the 40 answers; which design families are held out together |
| `sets.py` | cuts every tile out of the dataset's grid photos |
| `letters.py`, `draw.py`, `ink.py` | lettering, invented designs, taking a face apart into ink and white |
| `bank.py` | all faces: real sets, reprints of them in other inks, red fives, invented sets |
| `photo.py`, `pool.py` | photographs small scenes of those faces and cuts them out as the reader does |
| `photos.py` | the same from labelled real photos: `open` for training, `dev` for measuring, never the exam |
| `net.py`, `train.py` | the network; training with names and looks |
| `tests.py`, `crossval.py` | how good it is on designs it never saw; fits `temperature` and `same` |
| `ship.py` | writes `namer.tcn` and checks it against PyTorch |

The shipped file: `train.py none 8000 --threads 2 --name ship1`, then `ship.py net-ship1.pt 0.8 0.88`. A longer training with
more invented sets was no better on real photos.

## How good it is

Real photos that no training ever saw (split `dev`, 460 readable tiles in 23 photos): 94 % right when the box is exact, 89-95 %
with the finder's boxes, for faces from 12 to 60 px wide. When it is at least 85 % sure, which is five times in six, it is wrong
in 0.8 % of the cases. Weak: old Bakelite sets, characters below 14 px (two or three strokes look the same), half covered tiles.
