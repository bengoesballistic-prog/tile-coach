"""Photograph the bank of faces over and over: python pool.py <part> <thousands> writes one part of the training pool."""
import math, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from photo import CLOTH, Stock, _fill, back_face, box_of, camera, cut_fast, cv2, finger, line, scene, wrong
from cut import pack
from answers import ANSWERS, BIRD, EITHER, FLOWER, IH, IW, JOKER, NOTHING, RED_FIVE, SIDEWAYS, TH, TURNABLE, TW, WHITE, WORK

MODES = ('good', 'flip', 'side', 'beside', 'big', 'small', 'covered', 'back', 'else')
HARMLESS, HALF = .2, .5                                      # a tile covered less than this is still read, more than that is not


class Bank:
    def __init__(self):
        z = np.load(WORK + '/faces.npz')
        self.X = np.load(WORK + '/faces.npy', mmap_mode='r')
        self.y, self.s, self.one, self.src = z['y'], z['s'], z['one'], z['src']
        self.sets, self.at = np.unique(self.s, return_inverse=True)
        self.members = [np.where((self.at == i) & (self.y != NOTHING))[0] for i in range(len(self.sets))]
        self.by = {}
        for i, (c, k) in enumerate(zip(self.at, self.y)):
            self.by.setdefault((int(c), int(k)), []).append(i)
        kind = np.array(['drawn' if v[0] == 'D' else 'reprint' if '+' in v else 'real' for v in self.sets])
        self.groups = {k: np.where(kind == k)[0] for k in ('real', 'reprint', 'drawn')}


def something_else(r, st):
    """A cut-out of the table, fingers, dice, sticks, cups or paper."""
    w = r.uniform(12, 50)
    W, H, ss = int(w * 1.7) + 8, int(w * 2.1) + 8, 2
    cv = st.surface(r, H * ss, W * ss)
    c, u = np.array([W, H]) * ss / 2, w * ss
    for _ in range(int(r.integers(0, 5))):
        k, p = r.integers(5), c + r.uniform(-.8, .8, 2) * u
        col = np.array(CLOTH[r.integers(len(CLOTH))] if r.random() < .5 else r.integers(0, 256, 3), np.float32)
        t = r.uniform(0, 3.1416)
        a, b = np.array([np.cos(t), np.sin(t)]) * u, np.array([-np.sin(t), np.cos(t)]) * u
        if k == 0:
            for q in finger(r, p, a, b * 1.3, r.uniform(.1, .9)):
                line(cv, *q)
        elif k == 1:                                         # a die
            a, b = a * .45, b * .45
            _fill(cv, np.array([p - a - b, p + a - b, p + a + b, p - a + b]), np.array([245, 243, 236]) * r.uniform(.7, 1))
            for _ in range(int(r.integers(1, 7))):
                q = p + a * r.uniform(-.7, .7) + b * r.uniform(-.7, .7)
                cv2.circle(cv, (int(q[0]), int(q[1])), max(1, int(u * .07)), (190, 30, 30) if r.random() < .3 else (25, 25, 30), -1, cv2.LINE_AA)
        elif k == 2:                                         # a stick, an edge, a card
            a, b = a * r.uniform(.5, 3), b * r.uniform(.05, 1.2)
            _fill(cv, np.array([p - a - b, p + a - b, p + a + b, p - a + b]), col)
        elif k == 3:                                         # a cup, a coin
            q = int(u * r.uniform(.2, 1.1))
            cv2.circle(cv, (int(p[0]), int(p[1])), q, [float(v) for v in col], int(r.choice([-1, -1, 2, 6])), cv2.LINE_AA)
        else:                                                # print
            for i in range(int(r.integers(2, 8))):
                q = p + b * .22 * (i - 3)
                cv2.line(cv, tuple(int(v) for v in q - a * r.uniform(.1, .6)), tuple(int(v) for v in q + a * r.uniform(.1, .6)), [float(v) for v in col], int(r.integers(1, 5)), cv2.LINE_AA)
    p = camera(r, st, cv2.resize(cv, (W, H), interpolation=cv2.INTER_AREA), w, False)
    return cut_fast(p, W / 2, H / 2, w, w * r.uniform(.7, 1.4), r.uniform(-.4, .4), r.normal(0, .05))


def save(part, X, y, sets, names, one, src, mode):
    """One part of the pool. sets: for every cut-out the number of its set in names, or -1; src: the real set its art comes from."""
    X.flush()
    np.savez(f'{WORK}/pool/y{part}.npz', y=y, set=sets, names=names, one=one, src=src, mode=mode)


def boxes(r, tiles, answer, size, sunk=0.):
    """Which boxes to cut from a scene: every tile once, some of them turned, and some places that are no tile at all.
    Yields (box, answer, tile number or -1, mode)."""
    def free(o):                                             # not on a tile, whichever way round
        for _, c, a, b, _ in tiles:
            u = np.linalg.solve(np.stack([a, b], 1), o - c)
            if abs(u[0]) < .36 and abs(u[1]) < .38:
                return False
        return 0 < o[0] < size[0] and 0 < o[1] < size[1]
    for n, c, a, b, hidden in tiles:
        k = NOTHING if n < 0 else answer(n)
        if sunk > .06 and r.random() < .5:                   # the finder may take the part above the rack for the whole tile
            c, b = c - b * sunk / 2, b * (1 - sunk)
        w, h, angle, skew = box_of(a, b)
        d, s, t, q = wrong(r, a, b)
        c2, w2, h2, turn, lean = c + d[0] * a + d[1] * b, w * (1 + s[0]), h * (1 + s[1]), angle + t, skew + q
        u = r.random()
        if u < .062 and n >= 0:
            yield (*c2, w2, h2, turn + math.pi, lean), k if (k in TURNABLE or k in EITHER) and hidden < HARMLESS else NOTHING, n, 1
        elif u < .085 and n >= 0:
            yield (*c2, h2, w2, turn + (math.pi / 2 if r.random() < .5 else -math.pi / 2), -lean), k if k in SIDEWAYS and hidden < HARMLESS else NOTHING, n, 2
        elif hidden <= HARMLESS:
            yield (*c2, w2, h2, turn, lean), k, n, 0 if n >= 0 else 7
        elif hidden >= HALF:
            yield (*c2, w2, h2, turn, lean), NOTHING, n, 6
        u = r.random()
        if u < .055:                                         # across two tiles, or half on the table
            v = np.array([r.choice([-1, 1]) * r.uniform(.4, .6), r.normal(0, .06)]) if r.random() < .6 else np.array([r.uniform(-.5, .5), r.choice([-1, 1]) * r.uniform(.42, .7)])
            if free(c + v[0] * a + v[1] * b):
                yield (*(c + v[0] * a + v[1] * b), w2, h2, turn, lean), NOTHING, n, 3
        elif u < .07:
            f = r.uniform(1.5, 2.2)
            v = r.uniform(-.5, .5, 2)
            yield (*(c + v[0] * a + v[1] * b), w * f, h * (f if r.random() < .5 else 1), turn, lean), NOTHING, n, 4
        elif u < .083:
            f = r.uniform(.3, .55)
            v = r.uniform(-.2, .2, 2)
            yield (*(c + v[0] * a + v[1] * b), w * f, h * (f if r.random() < .6 else 1), turn, lean), NOTHING, n, 5
        elif u < .1:                                         # anywhere else in the picture
            o = r.uniform(0, 1, 2) * size
            if free(o):
                yield (*o, w * r.uniform(.8, 1.2), h * r.uniform(.8, 1.2), r.uniform(-math.pi, math.pi), skew), NOTHING, n, 8


def make(part, n, log=print):
    r, st, bank = np.random.default_rng(1000 + part), Stock(part), Bank()
    weight = np.ones(ANSWERS)
    weight[BIRD], weight[FLOWER], weight[JOKER], weight[WHITE], weight[RED_FIVE:RED_FIVE + 3], weight[NOTHING] = 1.8, 3.2, 1.6, 1.3, .8, 0
    X = np.lib.format.open_memmap(f'{WORK}/pool/x{part}.npy', 'w+', np.uint8, (n, IH, IW, 3))      # normalised already
    y, face, mode = np.zeros(n, np.uint8), np.full(n, -1), np.zeros(n, np.uint8)
    t, i, told = time.time(), 0, 0
    while i < n:
        if r.random() < .07:
            X[i], y[i], mode[i] = pack(something_else(r, st)), NOTHING, 8
            i += 1
            continue
        u = r.random()
        group = bank.groups['real' if u < .33 else 'reprint' if u < .68 else 'drawn']
        c = int(group[r.integers(len(group))])
        have = [k for k in range(ANSWERS) if (c, k) in bank.by and weight[k]]
        sums = np.cumsum(weight[have])

        def pick():
            if r.random() < .035:
                return back_face(r), -1
            f = bank.by[c, int(have[np.searchsorted(sums, r.random() * sums[-1])])]
            f = f[r.integers(len(f))]
            return np.asarray(bank.X[f]), f
        p, tiles, sunk = scene(r, st, pick)
        for box, k, f, m in boxes(r, tiles, lambda f: int(bank.y[f]), np.array([p.shape[1], p.shape[0]]), sunk):
            if i < n:
                X[i], y[i], face[i], mode[i] = pack(cut_fast(p, *box)), k, f, m
                i += 1
        if i // 20000 > told:
            told = i // 20000
            log(f'part {part}: {i} of {n}, {i / (time.time() - t):.0f} a second')
    none = face < 0
    save(part, X, y, np.where(none, -1, bank.at[face]), bank.sets, bank.one[face], np.where(none, '', bank.src[face]), mode)
    log(f'part {part} done: {n} in {time.time() - t:.0f} s')


if __name__ == '__main__':
    os.makedirs(WORK + '/pool', exist_ok=True)
    make(int(sys.argv[1]), int(float(sys.argv[2]) * 1000), lambda *v: print(*v, flush=True))
