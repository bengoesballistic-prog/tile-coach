"""Collect the tile faces used to draw training tables: 72 x 96 pictures, a kind and a set name for each.

Sources: the MIT-licensed mahjong-dataset (training only, never redistributed), the public-domain
riichi-mahjong-tiles artwork, and the made-up designs of drawn.py.
Whole sets are held out for testing, because every crop of a set comes from the photos tested on.
"""
import os, sys
import numpy as np

ROOT = os.environ.get('TC_SCRATCH') or sys.exit('Set TC_SCRATCH to a folder outside the project')
WORK = ROOT + '/board-work'
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))      # tcn.py, the network file format
TW, TH = 72, 96
HELD_OUT = ('S1', 'S9', 'S12', 'S11', 'U5',             # two whole design families (E and F in ../namer/folds.py)
            'U3', 'U4', 'U6', 'U7')                     # and photos whose design family is partly trained on
if os.environ.get('ALL_SETS'):                            # the network that is shipped learns from every set
    HELD_OUT = ()
DRAWN, DRAWN_TEST = range(2000, 2070), range(5000, 5012)


def build():
    import tilebank
    tilebank.BW, tilebank.BH = TW, TH
    from PIL import Image
    from drawn import draw_set
    X, y, s = [], [], []

    def add(im, kind, name):
        X.append(np.asarray(im.convert('RGB').resize((TW, TH), Image.LANCZOS))); y.append(kind); s.append(name)

    fitted = np.load(WORK + '/snap/grids.npz')
    for f, (name, _, rows) in tilebank.GRIDS.items():
        im, g = Image.open(tilebank.DATA + '/' + f).convert('RGB'), fitted[f.replace('/', '|')]
        for r, row in enumerate(rows):
            for c, k in enumerate(row.split()):
                add(tilebank.warp(im, (g[r, c], g[r, c + 1], g[r + 1, c + 1], g[r + 1, c]), TW, TH), tilebank.KIND[k], name)
    for _, name, kind, im in tilebank.official():
        if name == 'S1':
            add(im, kind, name)
    for n, f in list(tilebank.CC0_FILES.items()) + [('5m', 'Man5-Dora'), ('5s', 'Sou5-Dora'), ('5p', 'Pin5-Dora')]:
        for m in (.94, .82):
            t = Image.new('RGBA', (600, 800), (250, 250, 250, 255))
            art = tilebank.cc0(f).resize((round(600 * m), round(800 * m)), Image.LANCZOS)
            t.alpha_composite(art, ((600 - art.size[0]) // 2, (800 - art.size[1]) // 2))
            add(t, tilebank.KIND[n], 'CC0')
    for i in list(DRAWN) + list(DRAWN_TEST):
        for kind, im in draw_set(i):
            add(im, kind, f'D{i}')
    X = np.stack(X).astype(np.float32)
    white = np.quantile(X[:, 8:-8, 6:-6].reshape(len(X), -1, 3), .8, axis=1)[:, None, None]
    X = np.clip(X / np.maximum(white, 40) * 250, 0, 255).astype(np.uint8)      # every face on the same white
    np.savez(WORK + '/bank.npz', X=X, y=np.array(y), s=np.array(s))
    print(len(X), 'faces in', len(set(s)), 'sets')


if __name__ == '__main__':
    build()
