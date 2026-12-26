"""Cut every tile out of the dataset's grid photos and give it a label.

The dataset ships 628 labelled crops of 13 photo sets. Its raw photos also show the other
copies of each tile, and the untagged photos show further designs, all laid out as regular
grids that can be read by eye. GRIDS below is that reading: for each photo its set id, the
corners of the grid (fractions of the picture) and the tiles row by row.

Kinds: 0-8 characters, 9-17 bamboo, 18-26 dots, 27-30 E S W N, 31 red, 32 green, 33 white,
34 flower or season, 35 not a tile / unsure (jokers and tile backs are trained as unsure).
"""
import csv, os, sys
import numpy as np
from PIL import Image

ROOT = os.environ.get('TC_SCRATCH') or sys.exit('Set TC_SCRATCH to a folder outside the project')
DATA = ROOT + '/ds/mahjong-dataset'
CC0 = ROOT + '/ds/riichi-mahjong-tiles/Export/Regular'
WORK = ROOT + '/camera-work'
BW, BH = 56, 76                      # size of a tile in the bank
UNSURE = 35
NAMES = [f'{n}{s}' for s in 'msp' for n in range(1, 10)] + ['E', 'S', 'W', 'N', 'R', 'G', 'B', 'f', '?']
KIND = {n: i for i, n in enumerate(NAMES)}
KIND.update({'j': UNSURE, 'x': UNSURE, 'blank': 33})


def seq(s, a=1, b=9):
    return ' '.join(f'{n}{s}' for n in range(a, b + 1))


def x4(*names):
    return ' '.join(' '.join([n] * 4) for n in names)


HK = [seq('p') + ' R G B'] * 4 + [seq('s') + ' E S f'] * 4 + [seq('m') + ' W N f'] * 4
HK12 = list(HK)
HK12[7] = '1s 3s 2s 4s 5s 6s 7s 8s 9s E S f'      # two swapped pairs in photo 12
HK12[8] = seq('m') + ' N W f'

# photo: (set, corners TL TR BR BL as fractions, rows)
FULL = ((0, 0), (1, 0), (1, 1), (0, 1))
GRIDS = {
    'raw-images/2-1.jpg': ('S2', FULL, [seq('s')]),
    'raw-images/2-2.jpg': ('S2', FULL, ['E S W N R G B']),
    'raw-images/2-3.jpg': ('S2', FULL, [' '.join('f' * 8)]),
    'raw-images/2-4.jpg': ('S2', FULL, [seq('p')]),
    'raw-images/2-5.jpg': ('S2', FULL, [seq('m')]),
    'raw-images/3.png': ('S3', FULL, [
        x4('1m') + ' 5m ' + x4('6m', 'E') + ' R ' + x4('G'),
        x4('2m') + ' 5m ' + x4('7m', 'S') + ' R ' + x4('B'),
        x4('3m') + ' 5m ' + x4('8m', 'W') + ' R ' + x4('f'),
        x4('4m') + ' 5m ' + x4('9m', 'N') + ' R ' + x4('f'),
        x4('1s') + ' 5s ' + x4('6s', '1p') + ' 5p ' + x4('6p'),
        x4('2s') + ' 5s ' + x4('7s', '2p') + ' 5p ' + x4('7p'),
        x4('3s') + ' 5s ' + x4('8s', '3p') + ' 5p ' + x4('8p'),
        x4('4s') + ' 5s ' + x4('9s', '4p') + ' 5p ' + x4('9p')]),
    'raw-images/4.jpg': ('S4', FULL, [
        x4('1s', 'B', 'j'), x4('N', '3s', '5s'), x4('W', 'E', 'S'), x4('f', '4s', '2s'),
        x4('9s', '7s', '6s'), x4('f', 'f', '8s'), x4('9p', '8p', 'f'), x4('7p', '6p', '5p'),
        x4('4p', '3p', '2p'), x4('1p', 'R', 'G'), x4('9m', '8m', '7m'), x4('6m', '5m', '4m'),
        x4('3m', '2m', '1m')]),
    'raw-images/5.jpg': ('S5', ((0, 0), (1, 0), (1, .985), (0, .985)), [seq('p') + ' E W S N'] * 4 + [seq('s') + ' f f f f'] * 4 +
                         [seq('m') + ' R G B j'] * 4),
    'raw-images/6-1.png': ('S6', ((.016, .025), (1, .02), (.99, .985), (0, .995)), [seq('s')] * 4),
    'raw-images/6-2.png': ('S6', ((.01, 0), (.995, 0), (.985, .99), (.005, .995)), ['E S W N R G B f f'] * 4),
    'raw-images/6-3.png': ('S6', ((.012, .015), (.995, .015), (.985, .985), (.003, .985)), [seq('m')] * 4),
    'raw-images/6-4.png': ('S6', ((.01, .01), (.995, .005), (.985, .98), (0, .985)), [seq('p')] * 4),
    'raw-images/7.jpg': ('S7', FULL, [seq('p') + ' E S W N'] * 4 + [seq('s') + ' f f f f'] * 4 +
                         [seq('m') + ' R G B j'] * 4),
    'raw-images/8.jpg': ('S8', FULL, HK),
    'raw-images/9.jpg': ('S9', FULL, [
        x4('5s') + ' 1s ' + x4('9s', '5p') + ' 1p ' + x4('9p'),
        x4('4s') + ' 1s ' + x4('8s', '4p') + ' 1p ' + x4('8p'),
        x4('3s') + ' 1s ' + x4('7s', '3p') + ' 1p ' + x4('7p'),
        x4('2s') + ' 1s ' + x4('6s', '2p') + ' 1p ' + x4('6p'),
        x4('5m') + ' 1m ' + x4('9m', 'f') + ' B ' + x4('f'),
        x4('4m') + ' 1m ' + x4('8m', 'W') + ' B ' + x4('N'),
        x4('3m') + ' 1m ' + x4('7m', 'S') + ' B ' + x4('G'),
        x4('2m') + ' 1m ' + x4('6m', 'E') + ' B ' + x4('R')]),
    'raw-images/10.jpg': ('S10', FULL, HK),
    'raw-images/11.jpg': ('S11', FULL, HK),
    'raw-images/12.jpg': ('S12', FULL, HK12),
    'raw-images/13.jpg': ('S13', FULL, HK),
    'untagged-images-raw/Artrageous-Faces.jpg': ('U1', ((.012, .015), (.985, .015), (.985, .985), (.012, .985)), [
        'E S W N B f f f f j', 'E S W B N f f f f j', seq('m') + ' R', seq('m') + ' R',
        seq('s') + ' G', seq('s') + ' G', seq('p') + ' j', seq('p') + ' j']),
    'untagged-images-raw/TB268V6BKuSBuNjSsziXXbq8pXa___425369108.png': ('U2', FULL, [
        x4('1m', '1p', '1s', 'E'), x4('2m', '2p', '2s', 'S'), x4('3m', '3p', '3s', 'W'),
        x4('4m', '4p', '4s', 'N'), x4('5m', '5p', '5s', 'R'), x4('6m', '6p', '6s', 'G'),
        x4('7m', '7p', '7s', 'B'), x4('8m', '8p', '8s', 'f'), x4('9m', '9p', '9s', 'f')]),
    'untagged-images-raw/TB268V6BKuSBuNjSsziXXbq8pXa___4253691089.png': ('U2', FULL, [
        x4('1m', 'E', '1s', '1p'), x4('2m', 'S', '2s', '2p'), x4('3m', 'W', '3s', '3p'),
        x4('4m', 'N', '4s', '4p'), x4('5m', 'R', '5s', '5p'), x4('6m', 'G', '6s', '6p'),
        x4('7m', 'B', '7s', '7p'), x4('8m', 'f', '8s', '8p'), x4('9m', 'f', '9s', '9p')]),
    'untagged-images-raw/TB2btNbXZIa61Bjy0FbXXbWXpXa_!!2647131904.jpg': ('U3', ((.005, .012), (.995, .012), (.995, .99), (.003, .995)), [
        x4('1m') + ' 5m ' + x4('6m', 'E') + ' R ' + x4('B'),
        x4('2m') + ' 5m ' + x4('7m', 'S') + ' R ' + x4('G'),
        x4('3m') + ' 5m ' + x4('8m', 'W') + ' R ' + x4('f'),
        x4('4m') + ' 5m ' + x4('9m', 'N') + ' R ' + x4('f'),
        x4('1s') + ' 5s ' + x4('6s', '1p') + ' 5p ' + x4('6p'),
        x4('2s') + ' 5s ' + x4('7s', '2p') + ' 5p 6p 7p 7p 7p',
        x4('3s') + ' 5s ' + x4('8s', '3p') + ' 5p ' + x4('8p'),
        x4('4s') + ' 5s ' + x4('9s', '4p') + ' 5p ' + x4('9p')]),
    'untagged-images-raw/TB2g6OMnr5YBuNjSspoXXbeNFXa_!!413452239.png': ('U4', FULL, [
        x4('8m', 'N', '8s', '8p') + ' 9p', x4('7m', 'W', '7s', '7p') + ' 9p',
        x4('6m', 'S', '6s', '6p') + ' 9p', x4('5m', 'E', '5s', '5p') + ' 9p',
        x4('4m', 'G', '4s', '4p') + ' 9s', x4('3m', 'B', '3s', '3p') + ' 9s',
        x4('2m', 'R', '2s', '2p') + ' x', x4('1m', '9m', '1s', '1p') + ' 9s']),
    'untagged-images-raw/bams2.jpg': ('U5', ((.012, .02), (.985, .02), (.98, .975), (.01, .98)), [seq('s')] * 4),
    'untagged-images-raw/craks2.jpg': ('U5', ((.012, .012), (.985, .015), (.985, .965), (.01, .97)), [seq('m')] * 4),
    'untagged-images-raw/dots2.jpg': ('U5', ((.01, .01), (.985, .02), (.985, .97), (.008, .985)), [seq('p')] * 4),
    'untagged-images-raw/winddragflow.jpg': ('U5', ((.012, .015), (.985, .015), (.985, .98), (.01, .97)), ['E S W N B G R f f'] * 4),
    'untagged-images-raw/standard-chinese-mahjong-set-with-tiles-accessories-and-case-elvis-gold-tile-size-'
    '13-x-1-x-07-inches-33mm-x-25mm-x-18mm-yellow-mountain-imports-7_large.jpg': ('U6', ((.132, .027), (.852, .027), (.852, .981), (.132, .981)), HK),
    'untagged-images-raw/ymi-chinese-mahjong-white-tile-mini-travel-set-mini-yellow-mountain-imports-6.jpg':
        ('U7', ((.152, .025), (.81, .025), (.813, .977), (.151, .977)), HK),
}


def grid_points(quad, R, C, w, h):
    """(R+1) x (C+1) x 2 pixel positions of the grid nodes, bilinear inside the quad."""
    q = np.array(quad, float) * [w, h]
    v, u = np.meshgrid(np.linspace(0, 1, R + 1), np.linspace(0, 1, C + 1), indexing='ij')
    u, v = u[..., None], v[..., None]
    return q[0] * (1 - u) * (1 - v) + q[1] * u * (1 - v) + q[2] * u * v + q[3] * (1 - u) * v


def _blur(a, k):
    for ax in (0, 1):
        p = np.pad(a, [(k, k) if i == ax else (0, 0) for i in (0, 1)], mode='edge')
        c = np.cumsum(np.insert(p, 0, 0, axis=ax), axis=ax)
        n = 2 * k + 1
        a = (np.take(c, range(n, c.shape[ax]), axis=ax) - np.take(c, range(0, c.shape[ax] - n), axis=ax)) / n
    return a


def fit_grid(im, quad, R, C):
    """Grid nodes in pixels: move the corners, then each line, into the ink-free gaps between tiles."""
    w, h = im.size
    k = 1000 / max(w, h)
    a = np.asarray(im.resize((round(w * k), round(h * k)), Image.BILINEAR), float) / 255
    H, W = a.shape[:2]
    white = np.percentile(a.reshape(-1, 3), 85, axis=0)
    b = np.clip(a / white, 0, 1)
    ink = np.clip((b.max(2) - b.min(2)) * 1.5 + np.clip(.55 - b.max(2), 0, 1) * 2, 0, 1)
    tw, th = W / C, H / R
    soft = _blur(ink, max(1, round(tw * .04)))
    L = b.mean(2)
    d = max(2, round(tw * .05))
    vx = np.minimum(np.roll(L, d, 1), np.roll(L, -d, 1)) - L      # thin dark vertical line
    vy = np.minimum(np.roll(L, d, 0), np.roll(L, -d, 0)) - L
    ex = np.minimum(_blur(np.clip(vx, 0, .3), 1), .15) * 4 - soft
    ey = np.minimum(_blur(np.clip(vy, 0, .3), 1), .15) * 4 - soft
    T = np.linspace(.03, .97, 20 * max(R, C))

    def along(e, p0, p1):
        p = p0 + (p1 - p0) * T[:, None]
        return e[np.clip(np.rint(p[:, 1]).astype(int), 0, H - 1), np.clip(np.rint(p[:, 0]).astype(int), 0, W - 1)].mean()

    def ends(q):
        g = grid_points(q, R, C, W - 1, H - 1)
        return g[0], g[-1], g[:, 0], g[:, -1]                      # tops, bottoms, lefts, rights

    def score(q):
        t, b_, l, r = ends(q)
        return (np.mean([along(ex, t[c], b_[c]) for c in range(1, C)] or [0]) +
                np.mean([along(ey, l[i], r[i]) for i in range(1, R)] or [0]) +
                (along(ex, t[0], b_[0]) + along(ex, t[-1], b_[-1])) / C + (along(ey, l[0], r[0]) + along(ey, l[-1], r[-1])) / R -
                4 * np.mean(((q - start) * [C, R]) ** 2))

    q = start = np.array(quad, float)
    best = score(q)
    for step in (.12, .06, .03, .015):
        moved = True
        while moved:
            moved = False
            for idx in ((0, 1, 2, 3), (0, 3), (1, 2), (0, 1), (2, 3), (0,), (1,), (2,), (3,)):
                for dx, dy in ((step / C, 0), (-step / C, 0), (0, step / R), (0, -step / R)):
                    n = q.copy()
                    for i in idx:
                        n[i] += (dx, dy)
                    n = np.clip(n, -.005, 1.005)
                    v = score(n)
                    if v > best + 1e-9:
                        q, best, moved = n, v, True
    t, b_, l, r = (np.array(v) for v in ends(q))
    for e, p0, p1, n, ax, size in ((ex, t, b_, C, 0, tw), (ey, l, r, R, 1, th)):
        home0, home1 = p0.copy(), p1.copy()
        for i in range(1, n):                                     # inner lines only; the rim stays put
            def val(o0, o1):
                a0, a1 = home0[i].copy(), home1[i].copy()
                a0[ax] += o0 * size
                a1[ax] += o1 * size
                return along(e, a0, a1) - 3 * (o0 * o0 + o1 * o1) - 6 * (o0 - o1) ** 2, a0, a1
            cand = [val(o0, o1) for o0 in np.linspace(-.1, .1, 21) for o1 in np.linspace(-.1, .1, 21)]
            _, p0[i], p1[i] = max(cand, key=lambda z: z[0])
    g = np.zeros((R + 1, C + 1, 2))
    for i in range(R + 1):
        for c in range(C + 1):
            u, v = r[i] - l[i], b_[c] - t[c]
            m = np.array([[u[0], -v[0]], [u[1], -v[1]]])
            g[i, c] = l[i] + u * np.linalg.solve(m, t[c] - l[i])[0]
    return g / [W - 1, H - 1] * [w, h]


def warp(im, quad_px, w, h):
    """Cut a quadrilateral (TL TR BR BL, pixels) out of a PIL image as a w x h picture."""
    q = [float(v) for i in (0, 3, 2, 1) for v in quad_px[i]]
    big = max(abs(quad_px[1][0] - quad_px[0][0]) / w, abs(quad_px[3][1] - quad_px[0][1]) / h)
    if big > 1.5:                                             # average down instead of skipping pixels
        k = int(np.ceil(big))
        return im.transform((w * k, h * k), Image.QUAD, q, Image.BILINEAR).resize((w, h), Image.BOX)
    return im.transform((w, h), Image.QUAD, q, Image.BICUBIC)


def official():
    """The dataset's own labelled crops: [(number, set, kind, upright PIL image)]."""
    lab = {}
    names = {'dots': 'p', 'bamboo': 's', 'characters': 'm'}
    hon = dict(east='E', south='S', west='W', north='N', red='R', green='G', white='B')
    with open(DATA + '/tiles-data/data.csv', encoding='utf-8-sig') as f:
        for r in csv.DictReader(f):
            a, b = r['label-name'].split('-')
            lab[int(r['image-name'][:-4])] = b + names[a] if a in names else hon[b] if a == 'honors' else 'f'
    lab[133] = '8p'                      # the dataset says characters-8; the tile shows eight dots
    lab[350] = '9p'                      # the dataset says dots-8; the tile shows nine dots and a printed 9
    ends = [(140, 'S1'), (182, 'S2'), (224, 'S3'), (260, 'S4'), (296, 'S5'), (338, 'S6'), (374, 'S7'),
            (416, 'S10'), (461, 'S9'), (503, 'S8'), (541, 'S11'), (586, 'S12'), (628, 'S13')]
    out = []
    for i in range(1, 629):
        im = Image.open(f'{DATA}/raw-tiles/{i}.jpg').convert('RGB')
        if i <= 60:                      # crops 1-60 of set 1 were photographed upside down
            im = im.transpose(Image.ROTATE_180)
        out.append((i, next(s for e, s in ends if i <= e), KIND[lab[i]], im))
    return out


def cc0(name):
    return Image.open(f'{CC0}/{name}.png').convert('RGBA')


CC0_FILES = {f'{n}{s}': f'{w}{n}' for s, w in (('m', 'Man'), ('s', 'Sou'), ('p', 'Pin')) for n in range(1, 10)}
CC0_FILES.update(E='Ton', S='Nan', W='Shaa', N='Pei', R='Chun', G='Hatsu', B='Haku')


def cc0_faces():
    """Public-domain faces on a plain light tile, a little margin as on real tiles: [(kind, image)]."""
    out = []
    for n, f in list(CC0_FILES.items()) + [('5m', 'Man5-Dora'), ('5s', 'Sou5-Dora'), ('5p', 'Pin5-Dora')]:
        t = Image.new('RGBA', (600, 800), (246, 244, 238, 255))
        art = cc0(f)
        m = .84
        art = art.resize((round(600 * m), round(800 * m)), Image.LANCZOS)
        t.alpha_composite(art, ((600 - art.size[0]) // 2, (800 - art.size[1]) // 2))
        out.append((KIND[n], t.convert('RGB').resize((BW, BH), Image.LANCZOS)))
    return out


def grid_tiles():
    """Every tile of every grid photo: [(photo, row, col, set, kind, image)] plus the fitted grids."""
    out, fitted = [], {}
    for f, (s, quad, rows) in GRIDS.items():
        im = Image.open(DATA + '/' + f).convert('RGB')
        rows = [r.split() for r in rows]
        R, C = len(rows), len(rows[0])
        g = fit_grid(im, quad, R, C)
        fitted[f] = g
        for r in range(R):
            for c in range(C):
                k = KIND[rows[r][c]]
                out.append((f, r, c, s, k, warp(im, (g[r, c], g[r, c + 1], g[r + 1, c + 1], g[r + 1, c]), BW, BH)))
    return out, fitted


def build():
    os.makedirs(WORK, exist_ok=True)
    X, y, s, src = [], [], [], []
    tiles, fitted = grid_tiles()
    for f, r, c, st, k, im in tiles:
        X.append(np.asarray(im)); y.append(k); s.append(st); src.append(f'{f}#{r},{c}')
    for i, st, k, im in official():
        if st == 'S1':                   # set 1's raw photos are not in the grids above
            X.append(np.asarray(im.resize((BW, BH), Image.LANCZOS))); y.append(k); s.append(st); src.append(f'raw-tiles/{i}')
    for k, im in cc0_faces():
        X.append(np.asarray(im)); y.append(k); s.append('CC0'); src.append('cc0')
    np.savez(WORK + '/bank.npz', X=np.stack(X), y=np.array(y), s=np.array(s), src=np.array(src))
    np.savez(WORK + '/grids.npz', **{f.replace('/', '|'): g for f, g in fitted.items()})
    print('bank', len(X), 'tiles in', len(set(s)), 'sets')


if __name__ == '__main__':
    build()
