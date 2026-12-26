"""All the tile faces to photograph: real sets, the same sets reprinted in other inks, and invented designs.

Every face gets an answer, the set it belongs to, a number of its own within the set, and the real set its art comes
from ('' when invented), so that whoever tests can leave a real set out completely.
"""
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from answers import BIRD, FLOWER, JOKER, KIND, NAMES, NOTHING, RED_FIVE, TH, TW, WHITE, WORK
from draw import LATIN, draw_set
from ink import FACES, all_red, bend, ink_of, inks, move, print_on, recolour, weight
from photo import cv2
from sets import cc0_faces, grid_tiles, official

REPRINTS, DRAWN = 14, 320
FIVES = {KIND['5m']: RED_FIVE, KIND['5s']: RED_FIVE + 1, KIND['5p']: RED_FIVE + 2}
INDEXED = {'S4', 'S5', 'S6', 'S7', 'S9', 'U1', 'U5'}         # real sets that have digits in a corner


def real_sets():
    """{set: [(answer, face)]}; the same tile of a set comes as often as there are photos of it."""
    out = {}
    for _, _, _, s, k, im in grid_tiles():
        out.setdefault(s, []).append((k, np.asarray(im)))
    for _, s, k, im in official():
        if s == 'S1':                                        # the raw photos of set 1 are not grids
            out.setdefault(s, []).append((k, np.asarray(im.resize((TW, TH), Image.LANCZOS))))
    out['CC0'] = [(k, np.asarray(im)) for k, im in cc0_faces()]
    return out


def digit(k, font, size, ink, right):
    """The digit or letter some makers put in a corner, as ink."""
    im = Image.new('L', (TW * 4, TH * 4))
    ImageDraw.Draw(im).text((TW * (3.76 if right else .24), TH * .15), NAMES[k][0], font=ImageFont.truetype(font, round(TW * 4 * size)), fill=255, anchor='rt' if right else 'lt')
    return (np.asarray(im.resize((TW, TH), Image.BOX), np.float32) / 255)[..., None] * ink


def reprint(r, faces, indexed):
    """One set printed again: one picture per tile, everywhere the same inks, face, size and boldness."""
    by = {}
    for k, im in faces:
        by.setdefault(k, []).append(im)
    new, face = inks(r) if r.random() < .75 else None, np.array(FACES[r.integers(len(FACES))]) + r.integers(-5, 6, 3)
    sx, sy = r.uniform(.78, 1.12), r.uniform(.82, 1.1)
    dx, dy, bold = r.normal(0, .015), r.normal(0, .015), r.uniform(-.6, .8)
    mark = None
    if not indexed and r.random() < .4:
        mark = LATIN[r.integers(len(LATIN))], r.uniform(.16, .27), np.array(inks(r)[r.integers(4)]) * 1.6, r.random() < .4
        sx, sy, dy = sx * .92, sy * .92, dy + .03
    dark = r.random() < .05                                  # light ink on a black tile
    out = []

    def add(k, im, twist):
        d = ink_of(im)
        if new is not None:
            d = recolour(d, new)
        if twist:                                            # makers never agree on birds, flowers and jokers
            if r.random() < .4 and k == BIRD:
                d = d[:, ::-1]
            if r.random() < .4:
                d = d[:, :, r.permutation(3)]
            d = bend(d, r, r.uniform(.2, 1.5))
        d = move(weight(np.ascontiguousarray(d), bold), sx, sy, dx, dy, r.normal(0, .6))
        if mark and k < 31:
            d = np.maximum(d, digit(k, *mark))
        five = all_red(d, r) if k in FIVES else None
        for kind, ink in ((k, d), (FIVES.get(k), five)):
            if ink is None:
                continue
            if dark:
                m = np.clip(ink.max(2, keepdims=True), 0, 1)
                x = np.exp(-ink * .9)
                x = np.array([26, 28, 30]) * (1 - m) + m * 255 * (.35 + .65 * x / x.max(2, keepdims=True))
                out.append((kind, x.clip(0, 255).astype(np.uint8)))
            else:
                out.append((kind, print_on(ink, face, r)))
    for k, pics in by.items():
        if k == NOTHING or k in FIVES.values():
            continue
        if k in (FLOWER, JOKER):
            for i in r.permutation(len(pics))[:8 if k == FLOWER else 3]:
                add(k, pics[i], True)
        else:
            add(k, pics[r.integers(len(pics))], k == BIRD)
    return out


def build(reprints=REPRINTS, drawn=DRAWN):
    X, y, s, one, src = [], [], [], [], []

    def add(name, faces, origin):
        """faces: (answer, picture) or (answer, picture, real set it was borrowed from)."""
        seen = {}
        for k, im, *lent in faces:
            n = seen[k] = seen.get(k, -1) + 1
            X.append(im); y.append(k); s.append(name); src.append(lent[0] if lent else origin)
            one.append(n if k in (FLOWER, JOKER) or name[0] == 'D' else 0)
    r = np.random.default_rng(3)
    real = real_sets()
    names = [n for n in real if n != 'CC0']
    for name, faces in real.items():
        reds = [(FIVES[k], print_on(all_red(ink_of(im), r), FACES[r.integers(4)], r)) for k, im in faces if k in FIVES] if name != 'CC0' else []
        add(name, faces + reds, name)
    for name, faces in real.items():
        for i in range(reprints):
            add(f'{name}+{i}', reprint(r, faces, name in INDEXED), name)
    for i in range(drawn):
        faces = [(k, np.asarray(im)) for k, im in draw_set(1000 + i)]
        white = np.array(faces[0][1][44, 1], np.float32)
        out = [(k, print_on(-np.log((im / np.maximum(white, 1)).clip(.02, 1)), white, r)) for k, im in faces]
        for k, n in ((BIRD, 1), (FLOWER, 3)):                # real birds and flowers in strange company, bent and in other inks
            for _ in range(n if r.random() < .6 else 0):
                lent = names[r.integers(len(names))]
                pics = [im for q, im in real[lent] if q == k]
                if pics:
                    d = recolour(ink_of(pics[r.integers(len(pics))]), inks(r))
                    d = np.ascontiguousarray(d[:, ::-1] if k == BIRD and r.random() < .5 else d)
                    d = move(bend(weight(d, r.uniform(-.6, .8)), r, r.uniform(.4, 2.)), r.uniform(.75, 1.15), r.uniform(.78, 1.12), r.normal(0, .02), r.normal(0, .02), r.normal(0, 4 if k == BIRD else 1))
                    out.append((k, print_on(d, white, r), lent))
        add(f'D{i:03d}', out, '')
    np.save(WORK + '/faces.npy', np.stack(X))
    np.savez(WORK + '/faces.npz', y=np.array(y, np.uint8), s=np.array(s), one=np.array(one, np.uint8), src=np.array(src))
    print(len(X), 'faces in', len(set(s)), 'sets')


if __name__ == '__main__':
    build(*map(int, sys.argv[1:]))
