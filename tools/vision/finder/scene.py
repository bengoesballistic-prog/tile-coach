"""Draw mahjong tables as the wearer of camera glasses sees them, with exact labels.

Tiles, dice, racks and phones are 3-D boxes on a table seen through a pinhole camera; the table, people, hands and
paper are flat shapes. draw() returns an RGB picture and one row per tile whose face can be seen:
  x, y, ax, ay, bx, by, kind, visible, short, standing
(centre, half-width vector, half-height vector in pixels, tile kind, visible share 0..1, short side in pixels, and
1 = the tile stands on its edge, 0 = it lies, -1 = neither). Units on the table are millimetres; the wearer sits at -y.
"""
import glob, math, os
import numpy as np
from bank import TH, TW, WORK                              # also puts OpenCV on the path
import cv2
from pages import page

cv2.setNumThreads(1)
HALF = 850.                                               # the drawn ground covers -HALF..HALF mm
FLOWER, WHITE, NOT = 34, 33, 35
# How many sets have a plain white dragon, how often the drawn tile lies across the wearer's row, how many of the row are white then.
BLANK, ACROSS, WHITES = (float(v) for v in os.environ.get('MORE', '.3 .1 .008').split())
MATS = [(38, 110, 62), (22, 84, 52), (60, 140, 80), (30, 100, 90), (28, 60, 130), (40, 90, 165), (20, 30, 62), (24, 24, 28),
        (48, 50, 56), (120, 24, 32), (92, 40, 60), (110, 70, 44), (150, 110, 70), (180, 160, 130), (215, 210, 200), (70, 100, 140),
        (16, 60, 40), (90, 130, 90), (130, 130, 136), (200, 120, 130), (60, 40, 90)]
BACKS = [(30, 120, 70), (20, 80, 50), (70, 160, 90), (30, 70, 160), (60, 120, 200), (225, 165, 30), (240, 200, 60), (210, 120, 40), (130, 50, 130),
         (200, 90, 130), (24, 24, 28), (120, 120, 126), (150, 30, 36), (170, 120, 70), (90, 190, 190), (190, 160, 110)]
FACES = [(252, 250, 243), (255, 255, 254), (246, 238, 218), (240, 228, 196), (250, 246, 236), (244, 246, 250)]
SKIN = [(236, 196, 170), (222, 172, 140), (196, 140, 104), (150, 100, 72), (104, 68, 48), (244, 210, 190)]


def unit(v):
    return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-9)


def jitter(rng, c, a=14):
    return np.clip(np.array(c, float) + rng.integers(-a, a + 1, 3), 0, 255)


def text(t, words, at, font, size, col, thick):
    """cv2.putText only draws on bytes, so letter a mask and blend it in."""
    m = np.zeros(t.shape[:2], np.uint8)
    cv2.putText(m, words, at, font, size, 255, thick, cv2.LINE_AA)
    ys, xs = np.flatnonzero(m.any(1)), np.flatnonzero(m.any(0))
    if len(ys):
        box = np.s_[ys[0]:ys[-1] + 1, xs[0]:xs[-1] + 1]
        a = m[box][..., None].astype(np.float32) / 255
        t[box] = t[box] * (1 - a) + a * np.array(col, np.float32)


def noise(rng, h, w, cell, c=1):
    z = rng.normal(size=(max(2, int(h / cell) + 2), max(2, int(w / cell) + 2), c)).astype(np.float32)
    z = cv2.resize(z, (w, h), interpolation=cv2.INTER_CUBIC)
    return z.reshape(h, w, c)


GRAIN = np.random.default_rng(0).normal(size=(1500, 1500, 3)).astype(np.float32)      # sensor noise is cut from here


def grain(rng, h, w, c=3):
    y, x = rng.integers(1501 - h), rng.integers(1501 - w)
    g = GRAIN[y:y + h, x:x + w, :c] if c > 1 else GRAIN[y:y + h, x:x + w, int(rng.integers(3))][..., None]
    return g[::rng.choice([-1, 1]), ::rng.choice([-1, 1])]


class Bank:
    def __init__(self, sets):
        b = np.load(WORK + '/bank.npz')
        s, y = b['s'].astype(str), b['y']
        keep = np.isin(s, list(sets))
        self.X, self.y, self.s = b['X'][keep], y[keep], s[keep]
        self.by = {}
        for i, (n, k) in enumerate(zip(self.s, self.y)):
            self.by.setdefault(n, {}).setdefault(int(k), []).append(i)
        self.real = [n for n in self.by if n[0] in 'SU' and len(self.by[n]) >= 27]
        self.part = [n for n in self.by if n[0] in 'SU']
        self.drawn = [n for n in self.by if n[0] == 'D']
        self.rooms = [cv2.imread(p)[..., ::-1] for p in sorted(glob.glob(WORK + '/assets/rooms/*.png'))]
        self.photos = [cv2.imread(p)[..., ::-1] for p in sorted(glob.glob(WORK + '/assets/photos/*.png'))]
        self.photos += [cv2.imread(p)[..., ::-1] for p in sorted(glob.glob(WORK + '/assets/open/*.jpg'))]      # open photos without a tile, see photos.py
        self.mats, self.sheets = [], []

    def sheet(self, rng):
        """A printed page at several sizes, sometimes a new one."""
        if len(self.sheets) < 60 or rng.random() < .12:
            t = page(rng, self.photos); t = [np.dstack([t, np.full(t.shape[:2], 255.)]).astype(np.uint8)]
            for _ in range(3): t.append(cv2.resize(t[-1], (t[-1].shape[1] // 2, t[-1].shape[0] // 2), interpolation=cv2.INTER_AREA))
            if len(self.sheets) < 60: self.sheets.append(t)
            else: self.sheets[int(rng.integers(60))] = t
            return t
        return self.sheets[int(rng.integers(len(self.sheets)))]

    def pick(self, rng, cc0):
        if cc0 or not self.real:
            return 'CC0'
        u = rng.random()
        if u > .9 and 'CC0' in self.by: return 'CC0'
        return self.real[rng.integers(len(self.real))] if u < .62 or not self.drawn else self.drawn[rng.integers(len(self.drawn))]


# --- flat textures -----------------------------------------------------------------------------------------------------
def pattern(rng, bank, n, cc0):
    """A square n x n table-top or floor texture, float RGB."""
    base = jitter(rng, MATS[rng.integers(len(MATS))])
    k = rng.choice(['felt', 'felt', 'wood', 'print', 'stripe', 'photo', 'blobs'])
    if cc0 and k == 'photo':
        k = 'felt'
    if k == 'photo':
        p = bank.photos[rng.integers(len(bank.photos))]
        s = int(rng.uniform(.25, 1) * min(p.shape[:2])); y0, x0 = rng.integers(p.shape[0] - s + 1), rng.integers(p.shape[1] - s + 1)
        t = cv2.resize(p[y0:y0 + s, x0:x0 + s], (n, n), interpolation=cv2.INTER_LINEAR).astype(np.float32)
        if rng.random() < .6:
            t = t.mean(2, keepdims=True) / max(30., t.mean()) * base
        return t
    t = np.ones((n, n, 3), np.float32) * base.astype(np.float32)
    if k == 'wood':
        t = np.ones_like(t) * jitter(rng, [(150, 100, 60), (110, 66, 38), (190, 150, 100), (80, 48, 30), (205, 180, 145)][rng.integers(5)]).astype(np.float32)
        g = cv2.resize(rng.normal(size=(n // int(rng.integers(2, 9)), 6)).astype(np.float32), (n, n), interpolation=cv2.INTER_CUBIC)[..., None]
        g += .5 * np.sin(noise(rng, n, n, n / 3) * 9 + np.arange(n)[:, None, None] * rng.uniform(.05, .3))
        t *= 1 + g * rng.uniform(.04, .16)
        if rng.random() < .5:                                                    # planks
            for y in range(0, n, int(rng.integers(60, 200))):
                t[y:y + 2] *= .5
        if rng.random() < .5:
            t = np.ascontiguousarray(t.transpose(1, 0, 2))
    elif k == 'stripe':
        c2 = jitter(rng, MATS[rng.integers(len(MATS))]) if rng.random() < .5 else base * rng.uniform(.6, 1.5)
        p, q = rng.uniform(8, 90, 2)
        a, b = np.sin(np.arange(n) / p * 6.28), np.sin(np.arange(n) / q * 6.28)
        m = (a[:, None] > .2) if rng.random() < .4 else (a[:, None] * b[None] > 0) if rng.random() < .5 else (a[:, None] + b[None] > .8)
        t[np.broadcast_to(m, (n, n))] = np.clip(c2, 0, 255)
    elif k in ('print', 'blobs'):
        for _ in range(int(rng.integers(3, 14)) if k == 'print' else int(rng.integers(40, 260))):
            c = tuple(float(v) for v in (jitter(rng, MATS[rng.integers(len(MATS))]) if rng.random() < .5 else np.clip(base * rng.uniform(.5, 1.9), 0, 255)))
            p = tuple(int(v) for v in rng.integers(0, n, 2)); q = tuple(int(v) for v in rng.integers(0, n, 2)); w = int(rng.integers(1, 7)) if rng.random() < .8 else -1
            r = int(rng.integers(5, 40 if k == 'blobs' else 200)); u = rng.random()
            if u < .3: cv2.circle(t, p, r, c, w, cv2.LINE_AA)
            elif u < .5: cv2.ellipse(t, p, (r, int(r * rng.uniform(.2, 1))), rng.uniform(0, 180), 0, rng.uniform(90, 360), c, w, cv2.LINE_AA)
            elif u < .65: cv2.rectangle(t, p, (p[0] + r, p[1] + int(r * rng.uniform(.3, 2))), c, w, cv2.LINE_AA)
            elif u < .8: cv2.line(t, p, q, c, max(1, w), cv2.LINE_AA)
            else: text(t, ''.join(chr(rng.integers(48, 90)) for _ in range(rng.integers(1, 8))), p, int(rng.integers(0, 8)), rng.uniform(.6, 5), c, max(1, w))
    return t


def make_mat(rng, bank, cc0, n=900):
    """Ground picture (alpha 255 = table, 120 = floor) and half the table's size in mm."""
    t = pattern(rng, bank, n, cc0)
    t *= 1 + noise(rng, n, n, rng.uniform(60, 300)) * rng.uniform(0, .08) + noise(rng, n, n, 1.6) * rng.uniform(.01, .07)
    half = rng.uniform(370, 560) / HALF * n / 2                                  # half the playing surface, texture pixels
    if rng.random() < .2:
        half = n                                                                 # endless table
    size = min(half * 2 * HALF / n, 700.)
    d = np.abs(np.arange(n) - n / 2 + .5)
    r = np.maximum(d[:, None], d[None])
    edge = rng.uniform(8, 70) if rng.random() < .75 else 0
    if half < n / 2:
        rim = jitter(rng, [(110, 66, 38), (30, 30, 34), (200, 200, 204), (70, 44, 28), (150, 110, 70), (230, 230, 226)][rng.integers(6)]).astype(np.float32)
        m = (r > half) & (r <= half + edge)
        t[m] = rim * (.8 + .4 * ((r[m] - half) / max(edge, 1)))[:, None]
        floor = pattern(rng, bank, n, cc0) * rng.uniform(.3, .9)
        m = r > half + edge
        t[m] = floor[m]
    if rng.random() < .3:                                                        # centre unit of an automatic table
        s = int(rng.uniform(35, 75) / HALF * n / 2); c = n // 2; col = float(rng.uniform(15, 70))
        cv2.rectangle(t, (c - s, c - s), (c + s, c + s), (col, col, col + 4), -1)
        cv2.circle(t, (c, c), int(s * rng.uniform(.3, .6)), (col * 1.8,) * 3, -1, cv2.LINE_AA)
        for i in range(4):
            a = i * math.pi / 2; p = (int(c + math.cos(a) * s * .8), int(c + math.sin(a) * s * .8))
            cv2.circle(t, p, max(2, s // 6), tuple(float(v) for v in rng.choice([40, 230], 3)), -1, cv2.LINE_AA)
    out = np.empty((n, n, 4), np.uint8); out[..., :3] = np.clip(t, 0, 255); out[..., 3] = np.where(r <= half + edge, 255, 120)
    return out, size


# --- the scene ---------------------------------------------------------------------------------------------------------
COUNTS = ([13, 14, 10, 11, 7, 8, 4, 5, 1, 2, 15, 16, 17], [.27, .19, .1, .08, .08, .07, .05, .05, .02, .03, .02, .02, .02])
RACKS = [(110, 66, 38), (150, 104, 62), (74, 44, 28), (20, 80, 50), (28, 28, 32), (232, 230, 222), (40, 60, 140), (150, 30, 36), (196, 206, 214), (210, 180, 130)]


class Scene:
    def __init__(self, rng, bank, w, h, cc0=False):
        self.rng, self.bank, self.cc0, self.w, self.h = rng, bank, cc0, w, h
        lo, hi = [(20, 22.5), (21.5, 26), (25, 32), (30, 37)][rng.choice(4, p=[.3, .3, .29, .11])]      # Japanese, American, Chinese, big ones
        self.W = rng.uniform(lo, hi); self.H = self.W * rng.uniform(1.27, 1.42); self.D = self.W * rng.uniform(.5, .9)
        self.rim, self.round = rng.uniform(.72, 1.), rng.uniform(.02, .07)       # light on the rounded corners, and how round the edges are
        self.set = bank.pick(rng, cc0)
        self.face = jitter(rng, FACES[rng.integers(len(FACES))], 4) / 255
        self.plain = rng.random() < .14                                         # backs as light as the faces
        self.back = np.clip(self.face * 255 * rng.uniform(.9, 1), 0, 255) if self.plain else jitter(rng, BACKS[rng.integers(len(BACKS))])
        self.split = 1. if self.plain or rng.random() < .06 else rng.uniform(.4, .75)   # light share of the thickness
        self.blank = rng.random() < BLANK                                       # white dragon without a frame
        yy, xx = np.mgrid[0:TH, 0:TW] + .5
        r, e = rng.uniform(3, 12), rng.uniform(1, 4)
        dx, dy = np.abs(xx - TW / 2) - (TW / 2 - 1 - r), np.abs(yy - TH / 2) - (TH / 2 - 1 - r)
        d = np.hypot(np.maximum(dx, 0), np.maximum(dy, 0)) + np.minimum(np.maximum(dx, dy), 0) - r
        self.mask = np.clip(.5 - d, 0, 1).astype(np.float32)[..., None]
        self.bevel = (1 + rng.uniform(-.3, .1) * np.exp(np.minimum(d, 0) / e)).astype(np.float32)[..., None]
        self.veil = rng.uniform(.1, .5) if rng.random() < .2 else 0.            # sheen that washes some faces out
        self.tex = {}
        self.used = np.zeros((680, 680), np.uint8)                               # what is taken on the table, 2.5 mm cells
        self.o, self.ex, self.ey, self.ez, self.what = [], [], [], [], []
        self.flats, self.late, self.people = [], [], []
        self.deck = []
        if len(bank.mats) < 48 or rng.random() < .12:
            mat = make_mat(rng, bank, cc0)
            if len(bank.mats) < 48: bank.mats.append(mat)
            else: bank.mats[int(rng.integers(48))] = mat
        else:
            mat = bank.mats[int(rng.integers(len(bank.mats)))]
        self.mat, self.half = mat

    def aim(self, C, down, aside, roll, F, at=None):
        """The camera: place, degrees below level, degrees to the right, degrees tilted, focal length in pixels."""
        e, az, roll = math.radians(down), math.radians(aside), math.radians(roll)
        sa, ca, se, ce = math.sin(az), math.cos(az), math.sin(e), math.cos(e)
        self.f = np.array([sa * ce, ca * ce, -se]); up = np.array([sa * se, ca * se, ce]); right = np.cross(self.f, up)
        self.r = right * math.cos(roll) + up * math.sin(roll); self.u = up * math.cos(roll) - right * math.sin(roll)
        self.C, self.F = np.asarray(C, float), F
        self.cx, self.cy = at or (self.w / 2, self.h / 2)

    def see(self, P):
        p = np.asarray(P, float) - self.C
        z = np.maximum(p @ self.f, 1.)
        return np.stack([self.cx + self.F * (p @ self.r) / z, self.cy - self.F * (p @ self.u) / z], -1)

    def depth(self, P):
        return float((np.asarray(P, float) - self.C) @ self.f)

    # placing things
    def free(self, x, y, yaw, w, h, take=True, grow=0.):
        c, s = math.cos(yaw), math.sin(yaw)
        q = np.array([[-w, -h], [w, -h], [w, h], [-w, h]]) / 2 + np.array([[-1, -1], [1, -1], [1, 1], [-1, 1]]) * grow
        q = q @ np.array([[c, s], [-s, c]]) + [x, y]
        q = np.rint(q / 2.5 + 340).astype(np.int32)
        x0, y0 = q.min(0).tolist(); x1, y1 = (q.max(0) + 1).tolist()
        if x0 < 1 or y0 < 1 or x1 > 679 or y1 > 679:
            return False
        m = np.zeros((y1 - y0, x1 - x0), np.uint8); cv2.fillConvexPoly(m, q - [x0, y0], 1)
        m = cv2.erode(m, KERNEL, borderValue=0)                                  # touching is fine
        if (self.used[y0:y1, x0:x1] & m).any():
            return False
        if take:
            self.used[y0:y1, x0:x1] |= m
        return True

    def box(self, o, ex, ey, ez, **what):
        self.o.append(o); self.ex.append(ex); self.ey.append(ey); self.ez.append(ez); self.what.append(what)

    def put(self, o, right, down, deep, kind, stand, **more):
        """A tile anywhere: o is the middle of its front, the three directions have length 1."""
        self.box(np.asarray(o, float), right * self.W / 2, down * self.H / 2, deep * self.D, kind=kind, stand=stand, **more)

    def deal(self):
        have = self.bank.by[self.set]
        for _ in range(60):
            if not self.deck:
                self.deck = self.rng.permutation([k for k in range(34) for _ in range(4)] + [FLOWER] * 8).tolist()
            k = self.deck.pop()
            if k in have:
                return k
        return next(iter(have))

    def tile(self, x, y, yaw, up=True, z=0., check=True, kind=None):
        """A tile lying on the table, face up or face down."""
        W, H, D = self.W, self.H, self.D
        if check and not self.free(x, y, yaw, W, H):
            return False
        c, s = math.cos(yaw), math.sin(yaw)
        right, down = np.array([c, s, 0.]), np.array([s, -c, 0.])
        if up: self.put([x, y, z + D], right, down, np.array([0, 0, -1.]), self.deal() if kind is None else kind, 0)
        else: self.put([x, y, z], right, -down, np.array([0, 0, 1.]), -1, 0)
        return True

    def standing(self, x, y, yaw, lean, kind=None, z=0., over=False):
        """A tile on its short edge whose face looks along -y turned by yaw; lean tips the top away from its owner."""
        c, s = math.cos(yaw), math.sin(yaw); fwd = np.array([-s, c, 0.])
        down = -np.array([0, 0, 1.]) * math.cos(lean) - fwd * math.sin(lean)
        deep = fwd * math.cos(lean) - np.array([0, 0, 1.]) * math.sin(lean)
        self.free(x, y, yaw, self.W, self.D)
        o = np.array([x, y, z]) - down * self.H / 2 + np.array([0, 0, self.D * math.sin(lean)]); k = -1. if over else 1.
        self.put(o, np.array([c, s, 0.]) * k, down * k, deep, self.deal() if kind is None else kind, 1)

    def row(self, x, y, yaw, n, gap=0., up=True, jx=0., ja=0., side=-1, levels=1, down=0., show=-1, z=0.):
        """n tiles side by side; x, y is the middle of the row, yaw turns the row and the art."""
        rng, c, s = self.rng, math.cos(yaw), math.sin(yaw)
        at = -(n - 1) / 2 * (self.W + gap)
        for i in range(n):
            t = at + i * (self.W + gap); extra = math.pi / 2 if i == side else 0.
            px, py = x + c * t + rng.normal(0, jx), y + s * t + rng.normal(0, jx)
            face = up and rng.random() >= down
            for lv in range(levels):
                if not self.tile(px, py, yaw + extra + rng.normal(0, ja), face or i == show and lv == levels - 1, z + lv * self.D, check=lv == 0 and z == 0):
                    break

    # the wearer's own things
    def own(self):
        """The wearer's row, rack, drawn tile and open sets."""
        rng, W, H, D = self.rng, self.W, self.H, self.D
        d, n = self.edge, int(rng.choice(COUNTS[0], p=COUNTS[1]))
        yaw, x0 = rng.normal(0, .035), rng.normal(0, 45) - max(0, 13 - n) * rng.uniform(0, 14); c, s = math.cos(yaw), math.sin(yaw)
        lean, lift, rough = self.lean, 0., rng.choice([.3, 1., 2.2], p=[.35, .45, .2])           # rough: how carelessly they are lined up
        flips = rng.choice([0, .1, .5], p=[.6, .2, .2])
        gaps = np.abs(rng.normal(0, .3 * rough, n)) + (rng.random(n) < .05) * rng.uniform(2, 30, n)
        at = np.cumsum(W + gaps); at -= at.mean(); reach = max(abs(at[0]), abs(at[-1])) + W
        P = lambda t, q: (x0 + c * t - s * q, -d + s * t + c * q)
        if self.rack == 'rack':
            lift, hb, db = rng.uniform(2, 9), rng.uniform(12, 34), rng.uniform(12, 46); half = max(reach + 10, rng.uniform(190, 255)); q = D / math.cos(lean) + hb * math.tan(lean) + 1
            self.bar(*P(0, q + db / 2), yaw, half, db / 2, hb); self.bar(*P(0, D * .4), yaw, half, D * .75, lift); a = rng.uniform(2, 6)
            self.bar(*P(0, -a - 1), yaw, half, a, lift + rng.uniform(0, 7))
            if db > 18 and rng.random() < .5:                                    # open sets on the ledge
                for k in range(int(rng.integers(1, 4))): self.row(*P(rng.uniform(-half + 50, half - 50), q + db / 2), yaw, int(rng.choice([3, 3, 4])), .3, z=hb, ja=.02)
        elif self.rack == 'bar':
            a = rng.uniform(4, 8); self.bar(*P(rng.normal(0, 20), D + a + rng.uniform(2, 14) if rng.random() < .6 else -a - rng.uniform(4, 16)), yaw, rng.uniform(150, 260), a, rng.uniform(6, 22))
        for t in at:
            u = rng.random()
            self.standing(*P(t, rng.normal(0, .5 * rough)), yaw + rng.normal(0, .008 * rough), lean + rng.normal(0, .012 * rough), -1 if u < .008 else WHITE if self.blank and u < WHITES and WHITE in self.bank.by[self.set] else None,
                          lift + abs(rng.normal(0, .5 * rough)), rng.random() < flips)
        end, top, u = at[-1] + W / 2, lift + H * math.cos(lean), rng.random()
        if u < .2:                                                               # the drawn tile stands apart
            self.standing(*P(end + rng.uniform(6, 45) + W / 2, rng.normal(0, 3)), yaw + rng.normal(0, .06), lean, z=lift, over=rng.random() < flips)
        elif u < .2 + ACROSS:                                                    # lies across the top
            t, ql = rng.uniform(at[0], at[-1]) if rng.random() < .6 else at[-1] - rng.uniform(0, 2) * W, lean + rng.normal(0, .06)
            right, back = np.array([c, s, 0.]), np.array([-s, c, 0.]) * math.cos(ql) - np.array([0, 0, 1.]) * math.sin(ql); up = np.cross(right, back)
            g = rng.choice([1, -1]); a, b = (right * g, -back * g) if rng.random() < .3 else (-back * g, -right * g)       # as the row, or turned sideways
            o = np.array([*P(t, D * .5 + top * math.tan(lean)), top + D * math.sin(lean)]) + up * D
            if rng.random() < .55 - ACROSS: self.put(o, a, b, -up, self.deal(), -1)
            else:                                                                # on its long edge, looking at me
                o = np.array([*P(t, top * math.tan(lean)), top + W / 2 + 1]); self.put(o, np.array([0, 0, -g * 1.]), -right * g, np.array([-s, c, 0.]), self.deal(), 1)
        elif u < .32 + ACROSS:                                                   # held above the row
            self.held(np.array([*P(rng.uniform(at[0], end + 60), rng.uniform(-40, 40)), top + rng.uniform(H * .5, H * .5 + 70)]))
        for k in range(max(0, (14 - n) // 3 + int(rng.integers(-1, 2)))):        # my open sets
            m = int(rng.choice([3, 3, 3, 4])); t = end + rng.uniform(15, 40) + (k % 2 + .5) * (m * W + 8); q = (k // 2) * (H + 5) + rng.uniform(-5, 30)
            self.row(*P(t if rng.random() < .8 else -t, q), yaw + rng.normal(0, .05), m, rng.uniform(0, 1), jx=.5, ja=.02, side=int(rng.integers(-4, m)), down=.35 if m == 4 and rng.random() < .3 else 0)
        if rng.random() < .3:                                                    # flowers in front of the row
            for k in range(int(rng.integers(1, 5))): self.tile(*P(rng.uniform(-60, 60) + k * (W + 3), D + H / 2 + rng.uniform(12, 50) + (30 if self.rack == 'rack' else 0)), yaw + rng.normal(0, .08), kind=FLOWER if FLOWER in self.bank.by[self.set] else None)

    def held(self, o):
        """A tile between two fingers in the air, its face to the wearer."""
        rng = self.rng; v = rng.normal(0, [.35, .3, .25]); R = cv2.Rodrigues(v)[0]; n = unit(o - self.C)
        right = unit(np.cross(n, self.u)); right = right if right @ self.r > 0 else -right; down = np.cross(n, right)
        self.put(o, R @ right, R @ down, R @ n, self.deal(), 1); self.late.append(('pinch', len(self.o) - 1, o))

    def bar(self, x, y, yaw, half, hd, height):
        """A long low bar, in short pieces so that things in front of and behind it are drawn in the right order."""
        n = max(1, int(half / 16)); c, s = math.cos(yaw), math.sin(yaw); self.free(x, y, yaw, 2 * half, 2 * hd)
        for i in range(n):
            t = (i + .5) / n * 2 * half - half; self.block(x + c * t, y + s * t, yaw, half / n + .4, hd, height, self.wood, tone=1.)

    # the other players' things
    def others(self):
        """Their standing tiles from behind, racks and open sets."""
        rng, W, H, D = self.rng, self.W, self.H, self.D
        for side in (1, 2, 3):
            if rng.random() < .18: continue
            a = side * math.pi / 2 + rng.normal(0, .02); c, s = math.cos(a), math.sin(a); d, n, off = self.edge + rng.uniform(-30, 25), int(rng.choice(COUNTS[0], p=COUNTS[1])), rng.normal(0, 40)
            P = lambda t, q: (c * t - s * (q - d), s * t + c * (q - d))
            if self.rack == 'rack':
                hb = rng.uniform(12, 34); self.bar(*P(off, D + 14 + hb * .3), a, max(n * W / 2 + 10, 200), 12, hb)
            flat, gap = rng.random() < .1, rng.uniform(0, .5)
            for j in range(n):
                t = off + (j - (n - 1) / 2) * (W + gap)
                if flat: self.tile(*P(t, 0), a, False)
                elif self.free(*P(t, 0), a, W, D, take=False): self.standing(*P(t, rng.normal(0, .5)), a, self.lean, z=4. if self.rack == 'rack' else 0.)
            for k in range(max(0, (14 - n) // 3 + int(rng.integers(-1, 2)))):
                m = int(rng.choice([3, 3, 3, 4])); t = off + n * W / 2 + 25 + (k % 2 + .5) * (m * W + 8); q = (k // 2) * (H + 5) + rng.uniform(-5, 40)
                self.row(*P(t, q), a + rng.normal(0, .05), m, rng.uniform(0, 1), jx=.5, ja=.02, side=int(rng.integers(-4, m)), down=.35 if m == 4 and rng.random() < .3 else 0)
            if rng.random() < .25:
                for k in range(int(rng.integers(1, 5))): self.tile(*P(rng.uniform(-60, 60) + k * (W + 3), D + H / 2 + rng.uniform(12, 50)), a + rng.normal(0, .08), kind=FLOWER if FLOWER in self.bank.by[self.set] else None)

    # layouts
    def ponds(self):
        rng = self.rng; gap = rng.uniform(0, 2.5); ja = rng.uniform(0, .09); jx = rng.uniform(0, 2.); per = 6 if rng.random() < .85 else int(rng.integers(5, 11))
        d0 = max(per / 2 * (self.W + gap) - rng.uniform(0, 30), 45) + rng.uniform(0, 25); turn = int(rng.integers(0, 24))
        for i in range(4):
            yaw = i * math.pi / 2 + rng.normal(0, .03); c, s = math.cos(yaw), math.sin(yaw)
            n = int(np.clip(turn + rng.integers(-1, 2), 0, 30)); side = int(rng.integers(40))
            for j in range(n):
                r, k = divmod(j, per)
                if r >= 3 and per == 6: r, k = 2, j - 12
                lx, ly = (k - (per - 1) / 2) * (self.W + gap), -(d0 + self.H / 2 + r * (self.H + gap))
                self.tile(c * lx - s * ly + rng.normal(0, jx), s * lx + c * ly + rng.normal(0, jx),
                          yaw + rng.normal(0, ja) + (math.pi / 2 if j == side else 0))

    def heap(self, most=96):
        """Discards thrown anyhow into the middle."""
        rng = self.rng; n = int(rng.random() ** .8 * most); down = rng.choice([0, 0, 0, .1, .4]); loose = rng.random() < .65; full = rng.uniform(.3, .8)
        R = min(math.sqrt(max(n, 3) * self.W * self.H / math.pi / full), 330); cx, cy = rng.normal(0, 35, 2); wide = rng.uniform(.8, 1.3)
        for _ in range(n):
            for _ in range(14):
                a, r = rng.uniform(0, 6.283), R * math.sqrt(rng.random()); x, y = cx + r * math.cos(a) * wide, cy + r * math.sin(a) / wide
                yaw = rng.uniform(0, 6.283) if loose else rng.integers(4) * math.pi / 2 + rng.normal(0, .25)
                if self.free(x, y, yaw, self.W, self.H, take=False, grow=.2):
                    self.tile(x, y, yaw, rng.random() >= down); break

    def melds(self, n=None):
        rng = self.rng
        for _ in range(n or int(rng.integers(1, 9))):
            q = rng.integers(4); a = q * math.pi / 2; c, s = math.cos(a), math.sin(a)
            lx, ly = rng.uniform(-300, 300), -rng.uniform(120, 420)
            m = int(rng.choice([3, 3, 3, 4, 2, 5, 14])); yaw = a + rng.normal(0, .06)
            if rng.random() < .15: yaw += math.pi / 2
            self.row(c * lx - s * ly, s * lx + c * ly, yaw, m, rng.uniform(0, 1.2), jx=rng.uniform(0, .8), ja=rng.uniform(0, .04),
                     side=int(rng.integers(-3, m)), down=.35 if m == 4 and rng.random() < .3 else 0)

    def rows(self):
        rng = self.rng; yaw = rng.uniform(0, 6.283) if rng.random() < .4 else rng.integers(4) * math.pi / 2 + rng.normal(0, .08)
        c, s = math.cos(yaw), math.sin(yaw); m = int(rng.integers(3, 15)); gap = rng.uniform(0, 2); gy = rng.uniform(0, 6)
        x0, y0 = rng.uniform(-60, 60, 2); k0 = int(rng.integers(1, 9))
        for i in range(k0):
            t = (i - k0 / 2) * (self.H + gy); k = max(1, m + int(rng.integers(-3, 4)))
            flip = math.pi if rng.random() < .15 else 0.
            self.row(x0 - s * t, y0 + c * t, yaw + flip, k, gap, jx=rng.uniform(0, 1), ja=rng.uniform(0, .03), down=.5 if rng.random() < .08 else 0)

    def walls(self, d=None):
        rng = self.rng; d = d or rng.uniform(230, 400); two = rng.random() < .88
        for i in range(4):
            if rng.random() < .25: continue
            yaw = i * math.pi / 2 + rng.normal(0, .04); c, s = math.cos(yaw), math.sin(yaw); n = int(rng.integers(2, 20)); off = rng.uniform(-90, 90); q = d + rng.uniform(-20, 20)
            self.row(c * off + s * q, s * off - c * q, yaw, n, rng.uniform(0, .6), up=False, jx=.4, ja=.008, levels=2 if two else 1, show=int(rng.integers(0, 40)))

    def block(self, x, y, yaw, hw, hd, height, col, tex=None, **more):
        c, s = math.cos(yaw), math.sin(yaw)
        self.box(np.array([x, y, height]), np.array([c, s, 0]) * hw, np.array([s, -c, 0]) * hd, np.array([0, 0, -height]), kind=-2, col=col, tex=tex, **more)

    def spread(self):
        """Newspaper or wrapping paper as a table cover."""
        rng = self.rng; t = self.bank.sheet(rng); same = rng.random() < .5; yaw = rng.integers(4) * math.pi / 2 + rng.normal(0, .15); a = rng.uniform(110, 230)
        for _ in range(int(rng.integers(1, 9))):
            t = t if same else self.bank.sheet(rng); b = a * t[0].shape[0] / t[0].shape[1]; g = yaw + rng.normal(0, .1); x, y = rng.uniform(-330, 330, 2)
            self.flats.append(('quad', np.array([[-a, b], [a, b], [a, -b], [-a, -b]]) @ np.array([[math.cos(g), math.sin(g)], [-math.sin(g), math.cos(g)]]) + [x, y], t))

    def clutter(self, n):
        rng = self.rng
        if rng.random() < .07: self.spread()
        for _ in range(n):
            u = rng.random(); x, y = rng.uniform(-420, 420), rng.uniform(-460, 420); yaw = rng.uniform(0, 6.28)
            if u < .25:                                                          # dice
                a = rng.uniform(5, 9); col = np.array([250, 248, 240.]) if rng.random() < .75 else jitter(rng, (200, 30, 40))
                for _ in range(int(rng.integers(1, 5))):
                    x2, y2, w2 = x + rng.normal(0, 25), y + rng.normal(0, 25), rng.uniform(0, 6)
                    if self.free(x2, y2, w2, 2 * a, 2 * a):
                        self.block(x2, y2, w2, a, a, 2 * a, col, [pips(rng, col) for _ in range(3)])
            elif u < .37:                                                        # counting sticks
                for i in range(int(rng.integers(1, 7))):
                    if self.free(x + rng.normal(0, 3), y + i * 9, yaw * .05, 76, 8):
                        self.block(x, y + i * 9, yaw * .05, rng.uniform(30, 44), 3.5, 3, np.array([246, 244, 236.]), [stick(rng)] * 3)
            elif u < .5:                                                         # phone
                a, b = rng.uniform(33, 40), rng.uniform(68, 82)
                if self.free(x, y, yaw, 2 * a, 2 * b):
                    self.block(x, y, yaw, a, b, 8, np.array([26, 26, 30.]), [screen(rng) if rng.random() < .5 else self.bank.sheet(rng), None, None])
            elif u < .68:                                                        # paper or a card
                a, b, t = (rng.uniform(28, 34), rng.uniform(40, 48), paper(rng)) if rng.random() < .35 else (rng.uniform(35, 110), 0, self.bank.sheet(rng)); b = b or a * t[0].shape[0] / t[0].shape[1]
                if self.free(x, y, yaw, 2 * a, 2 * b):
                    self.flats.append(('quad', np.array([[-a, b], [a, b], [a, -b], [-a, -b]]) @ np.array([[math.cos(yaw), math.sin(yaw)], [-math.sin(yaw), math.cos(yaw)]]) + [x, y], t))
            elif u < .8:                                                         # chips and coins
                for _ in range(int(rng.integers(1, 8))):
                    self.flats.append(('disc', (x + rng.normal(0, 40), y + rng.normal(0, 40)), rng.uniform(9, 21), jitter(rng, rng.choice([(200, 30, 40), (30, 60, 160), (230, 230, 226), (190, 160, 80), (40, 120, 70), (160, 160, 165)]))))
            else:                                                                # cup, bowl of snacks or ashtray
                r = rng.uniform(28, 60)
                if self.free(x, y, 0, 2 * r, 2 * r):
                    self.flats.append(('cup', (x, y), r, rng.uniform(20, 110), jitter(rng, rng.choice([(240, 240, 238), (40, 40, 46), (150, 30, 36), (60, 110, 150), (190, 170, 140)])), jitter(rng, rng.choice([(70, 36, 20), (190, 120, 40), (230, 225, 215), (110, 130, 70)])), rng.random() < .35))

    # drawing
    def art(self, k):
        """Front picture of a tile (or its back for k = -1), premultiplied RGBA at three sizes."""
        if k not in self.tex:
            rng = self.rng
            if k == -1:
                t = np.ones((TH, TW, 3), np.float32) * (np.clip(self.back, 0, 255)).astype(np.float32) * (1 + np.linspace(-.05, .05, TH, dtype=np.float32)[:, None, None])
                if rng.random() < .2:                                            # bamboo grain
                    t = t * (1 + cv2.resize(rng.normal(0, rng.uniform(.03, .15), (2, 24)).astype(np.float32), (TW, TH))[..., None])
                t = [t]
            elif k == WHITE and self.blank:
                t = [np.full((TH, TW, 3), 250, np.float32) * self.face.astype(np.float32)]
            else:
                ids = self.bank.by[self.set][k]
                t = [self.bank.X[i].astype(np.float32) * self.face.astype(np.float32) for i in (ids if len(ids) < 4 else rng.choice(ids, 3, False))]
            out = []
            for a in t:
                a = np.concatenate([np.clip(a * self.bevel, 0, 255) * self.mask, 255 * self.mask], 2).astype(np.uint8)
                out.append([a, cv2.resize(a, (TW // 2, TH // 2), interpolation=cv2.INTER_AREA), cv2.resize(a, (TW // 4, TH // 4), interpolation=cv2.INTER_AREA)])
            self.tex[k] = out
        c = self.tex[k]
        return c[self.rng.integers(len(c))]

    def paste(self, quad, mips, gain, veil=0.):
        """Warp a picture onto a quadrilateral given as TL TR BR BL."""
        x0, y0 = np.maximum(np.floor(quad.min(0)).astype(int) - 1, 0).tolist(); x1, y1 = np.minimum(np.ceil(quad.max(0)).astype(int) + 2, [self.w, self.h]).tolist()
        if x1 - x0 < 2 or y1 - y0 < 2:
            return
        want = max(math.hypot(*(quad[1] - quad[0])), math.hypot(*(quad[2] - quad[3])))
        t = mips[0]
        for m in mips[1:]:
            if m.shape[1] >= want * .95: t = m
        h, w = t.shape[:2]
        M = cv2.getPerspectiveTransform(np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32) - .5, (quad - [x0, y0] - .5).astype(np.float32))
        a = cv2.warpPerspective(t, M, (x1 - x0, y1 - y0), flags=cv2.INTER_LINEAR).astype(np.float32)
        roi = self.img[y0:y1, x0:x1]; k = a[..., 3:] * (1 / 255)
        a = a[..., :3] * gain if veil == 0 else a[..., :3] * (gain * (1 - veil)) + k * (235 * veil)
        roi[:] = np.minimum(roi * (1 - k) + a, 255)

    def poly(self, q, col, ident):
        p = np.rint((q - .5) * 16).astype(np.int32)
        cv2.fillConvexPoly(self.img, p, tuple(float(v) for v in col), cv2.LINE_AA, 4)
        cv2.fillConvexPoly(self.ids, np.rint(q - .5).astype(np.int32), int(ident))

    def edges(self, q, walls, col, light, front):
        """The rounded edges between the upper side and the walls: a soft line of in-between brightness."""
        p = np.rint((q - .5) * 16).astype(np.int32); thick = max(1, round(self.round * math.hypot(*(q[1] - q[0])))); p = p if front else p[[1, 0, 3, 2]]
        for s in walls:
            g = (light[0 if front else 5] * .6 + light[s + 1] * .4); c = np.clip(col * g, 0, 255)
            cv2.line(self.img, tuple(p[s].tolist()), tuple(p[(s + 1) % 4].tolist()), tuple(c.tolist()), thick, cv2.LINE_AA, 4)

    def ground(self):
        rng, bank, w, h = self.rng, self.bank, self.w, self.h
        mat = self.mat; n = mat.shape[0]; k = np.rot90(mat, int(rng.integers(4))) if rng.random() < .5 else mat
        H = np.stack([self.F * self.r + self.cx * self.f, -self.F * self.u + self.cy * self.f, self.f])     # rows: x*z, y*z, z
        H = np.column_stack([H[:, 0], H[:, 1], -H @ self.C])
        A = np.array([[2 * HALF / n, 0, HALF / n - HALF], [0, -2 * HALF / n, HALF - HALF / n], [0, 0, 1]])
        S = np.array([[1, 0, -.5], [0, 1, -.5], [0, 0, 1.]])
        g = cv2.warpPerspective(np.ascontiguousarray(k), S @ H @ A, (w, h), flags=cv2.INTER_LINEAR)
        dz = (self.f[2] - (np.arange(h, dtype=np.float32) - self.cy) / self.F * self.u[2])[:, None] + ((np.arange(w, dtype=np.float32) - self.cx) / self.F * self.r[2])[None]
        a = g[..., 3].astype(np.float32) * (dz < -.03); g = g[..., :3].astype(np.float32)
        if a.min() < 250:
            land, table = np.minimum(a / 120, 1)[..., None], np.clip((a - 130) / 120, 0, 1)[..., None]
            x = g
            if land.min() < 1:
                if self.cc0:
                    room = np.ones((h, w, 3), np.float32) * jitter(rng, (90, 84, 78), 40).astype(np.float32) + noise(rng, h, w, 160, 3) * 18
                else:
                    room = bank.rooms[rng.integers(len(bank.rooms))] if rng.random() < .75 else bank.photos[rng.integers(len(bank.photos))]; s = rng.uniform(.3, .9)
                    rw = int(room.shape[1] * s * .5); x0 = rng.integers(room.shape[1] - rw)
                    room = cv2.GaussianBlur(cv2.resize(room[:, x0:x0 + rw], (w // 2, h // 2), interpolation=cv2.INTER_LINEAR), (0, 0), rng.uniform(.4, 4))
                    room = cv2.resize(room, (w, h))
                    if rng.random() < .4: self.posters(room)
                    room = room.astype(np.float32) * np.float32(rng.uniform(.4, 1.1))
                x = x * land + room * (1 - land)
            if self.people:
                self.img, self.ids = np.ascontiguousarray(x), np.zeros((h, w), np.int32)
                for p in self.people: self.person(*p)
                x = np.minimum(self.img, 255)
            g = x * (1 - table) + g * table
        fuzz = cv2.resize(np.ascontiguousarray(grain(rng, h // 2, w // 2, 1)), (w, h)) * np.float32(rng.uniform(0, .07)) + 1
        self.img = np.clip(g * fuzz[..., None] * (1 + rng.normal(0, .06, 3)).astype(np.float32), 0, 255)

    def posters(self, room):
        """Print on the wall: calendars, signs, a screen."""
        rng, w, h = self.rng, self.w, self.h
        for _ in range(int(rng.integers(1, 6))):
            t = self.bank.sheet(rng)[0]; k = math.exp(rng.uniform(math.log(.08), math.log(.6))) * h / t.shape[0]; pw, ph = int(t.shape[1] * k), int(t.shape[0] * k); x, y = int(rng.uniform(-pw * .3, w - pw * .5)), int(rng.uniform(-ph * .4, h * .6))
            q = cv2.resize(t[..., :3], (pw, ph), interpolation=cv2.INTER_AREA); x0, y0, x1, y1 = max(x, 0), max(y, 0), min(x + pw, w), min(y + ph, h)
            if x1 > x0 and y1 > y0:
                room[y0:y1, x0:x1] = q[y0 - y:y1 - y, x0 - x:x1 - x]
                if rng.random() < .4: cv2.rectangle(room, (x, y), (x + pw, y + ph), tuple(int(v) for v in rng.integers(0, 120, 3)), int(rng.integers(2, 12)))

    def person(self, side, gap, lat):
        """A player behind the table: shirt, neck, head and hair, as flat shapes turned to the camera."""
        rng = self.rng; a = side * math.pi / 2
        at = np.array([math.sin(a), -math.cos(a), 0.]) * (self.half + gap) + np.array([math.cos(a), math.sin(a), 0.]) * lat
        if self.depth(at) < 250: return
        e = unit(np.array([self.r[0], self.r[1], 0.])); P = lambda pts: self.see(np.array([at + e * u + np.array([0, 0, v]) for u, v in pts])).astype(np.float32)
        w, top = rng.uniform(170, 250), rng.uniform(190, 330); shirt = jitter(rng, MATS[rng.integers(len(MATS))]); skin = jitter(rng, SKIN[rng.integers(len(SKIN))], 10)
        q = P([(-w, -600), (-w, top - 70), (-w * .85, top - 25), (-w * .35, top), (w * .35, top), (w * .85, top - 25), (w, top - 70), (w, -600)])
        x0, y0 = np.maximum(np.floor(q.min(0)).astype(int), 0).tolist(); x1, y1 = np.minimum(np.ceil(q.max(0)).astype(int) + 1, [self.w, self.h]).tolist()
        if x1 - x0 > 4 and y1 - y0 > 4:
            m = np.zeros((y1 - y0, x1 - x0), np.uint8); cv2.fillConvexPoly(m, np.rint((q - [x0, y0]) * 16).astype(np.int32), 255, cv2.LINE_AA, 4)
            if rng.random() < .4 and len(self.bank.mats) > 3:                    # a printed shirt
                t = self.bank.mats[int(rng.integers(len(self.bank.mats)))][0]; s = int(rng.uniform(90, 400)); a0, b0 = rng.integers(200, 700 - s // 2, 2); t = t[a0:a0 + s, b0:b0 + s, :3]
            elif rng.random() < .25: t = self.bank.sheet(rng)[int(rng.integers(3))][..., :3]
            else:
                t = shirt * (1 + rng.normal(0, .12, (7, 6, 1)))
            t = cv2.resize(np.asarray(t, np.float32), (x1 - x0, y1 - y0), interpolation=cv2.INTER_LINEAR) * np.float32(rng.uniform(.5, 1)); k = m[..., None].astype(np.float32) / 255
            roi = self.img[y0:y1, x0:x1]; roi[:] = roi * (1 - k) + np.clip(t, 0, 255) * k
        ring = [(math.cos(v), math.sin(v)) for v in np.linspace(0, 6.283, 24, False)]
        self.poly(P([(-45, top - 5), (-38, top + 70), (38, top + 70), (45, top - 5)]), skin * .75, 0)
        self.poly(P([(u * 95, top + 165 + v * 125) for u, v in ring]), jitter(rng, [(30, 24, 22), (60, 40, 28), (150, 150, 150), (120, 80, 40)][rng.integers(4)], 10), 0)
        self.poly(P([(u * 76, top + 145 + v * 105) for u, v in ring]), skin * .9, 0)

    def render(self):
        rng, w, h = self.rng, self.w, self.h
        self.ground(); self.ids = np.zeros((h, w), np.int32)
        L = np.array([rng.normal(0, .5), rng.normal(.1, .5), 1.]); L /= np.linalg.norm(L); amb = rng.uniform(.26, .75)      # my own faces look away from the lamp and can be very dark
        for f in self.flats: self.flat(f)
        rows, shiny = [], np.zeros(len(self.o) + 2, np.float32)
        if self.o:
            o, ex, ey, ez = (np.array(v, float) for v in (self.o, self.ex, self.ey, self.ez))
            split = np.array([self.split if k['kind'] > -2 else 1. for k in self.what])[:, None]
            front = np.stack([o - ex - ey, o + ex - ey, o + ex + ey, o - ex + ey], 1)
            mid, back = front + (ez * split)[:, None], front + ez[:, None]
            f2, m2, b2 = self.see(front), self.see(mid), self.see(back); near = ((np.concatenate([front, back], 1) - self.C) @ self.f).min(1)
            low, high = np.minimum(f2.min(1), b2.min(1)), np.maximum(f2.max(1), b2.max(1)); shown_at_all = (near > 30) & (high > -4).all(1) & (low < [w + 4, h + 4]).all(1)
            # shadows
            sm = np.zeros((h // 4, w // 4), np.uint8); ends = np.concatenate([front, back], 1)
            foot = ends - L * (ends[..., 2:] / L[2]); foot[..., 2] = 0; hot = ((foot - self.C) @ self.f).min(1) > 30; q4 = np.rint(self.see(foot) / 4 * 16).astype(np.int32)
            for i in np.flatnonzero(hot):
                if q4[i].max(0).min() < -200 or (q4[i].min(0) > [w * 4 + 400, h * 4 + 400]).any(): continue
                cv2.fillConvexPoly(sm, cv2.convexHull(q4[i]), 255, cv2.LINE_8, 4)
            sm = cv2.resize(cv2.GaussianBlur(sm, (0, 0), rng.uniform(.8, 3)), (w, h)).astype(np.float32); self.img *= (1 - sm * np.float32(rng.uniform(.15, .7) / 255))[..., None]
            # faces of each box: outward normals, brightness, visible or not
            N = unit(np.stack([-ez, -ey, ex, ey, -ex, ez], 1))                    # front, top, right, bottom, left, back
            mids = np.stack([o, o - ey + ez / 2, o + ex + ez / 2, o + ey + ez / 2, o - ex + ez / 2, o + ez], 1)
            vis = ((self.C - mids) * N).sum(-1) > 0
            light = (amb + (1 - amb) * np.clip(N @ L, 0, 1) / max(L[2], .3)).clip(0, 1.05)
            order = np.argsort(-np.linalg.norm(o + ez / 2 - self.C, axis=1))
            for i in order[shown_at_all[order]]:
                k = self.what[i]; bright = k.get('tone') or rng.uniform(.94, 1.03)
                is_tile = k['kind'] > -2
                lightc = np.clip(self.face * 250, 0, 255) if is_tile else k['col']; darkc = self.back if is_tile else k['col']
                for s in range(4):                                               # the four side walls
                    if not vis[i, s + 1]: continue
                    a, b = s, (s + 1) % 4; g = light[i, s + 1] * bright
                    if split[i, 0] < 1: self.poly(np.array([m2[i, a], m2[i, b], b2[i, b], b2[i, a]]), darkc * g, -1)
                    self.poly(np.array([f2[i, a], f2[i, b], m2[i, b], m2[i, a]]), lightc * g, -1)
                    if not is_tile and k['tex'] is not None and k['tex'][1 + s % 2] is not None:
                        self.paste(np.array([f2[i, a], f2[i, b], b2[i, b], b2[i, a]]), k['tex'][1 + s % 2], g)
                s = 0 if vis[i, 0] else 5
                quad = f2[i] if s == 0 else b2[i][[1, 0, 3, 2]]; g = light[i, s] * bright
                if not is_tile:
                    self.poly(quad, k['col'] * g, -1)
                    if s == 0 and k['tex'] is not None and k['tex'][0] is not None: self.paste(quad, k['tex'][0], g)
                    continue
                shown = k['kind'] if s == 0 else -1
                self.poly(quad, np.clip((self.face * 250 if shown >= 0 else self.back) * g * self.rim, 0, 255), i + 1 if shown >= 0 else -1)
                self.paste(quad, self.art(shown), g, self.veil * rng.random() if self.veil else 0.); shiny[i + 2] = rng.random()
                self.edges(quad, [s2 for s2 in range(4) if vis[i, s2 + 1]], (lightc if s == 0 else darkc) * bright, light[i], s == 0)
                if shown >= 0:
                    a, b = (quad[1] + quad[2] - quad[0] - quad[3]) / 4, (quad[2] + quad[3] - quad[0] - quad[1]) / 4
                    x, y = quad[:, 0], quad[:, 1]; area = .5 * abs(float(x @ np.roll(y, -1) - y @ np.roll(x, -1)))
                    rows.append([i + 1, *quad.mean(0), *a, *b, k['kind'], area, 2 * min(np.hypot(*a), np.hypot(*b)), k['stand']])
                elif self.plain and self.blank and s == 5:                       # a light, empty back looks like a white dragon without a frame
                    a, b = (quad[1] + quad[2] - quad[0] - quad[3]) / 4, (quad[2] + quad[3] - quad[0] - quad[1]) / 4
                    rows.append([0, *quad.mean(0), *a, *b, NOT, 1, 2 * min(np.hypot(*a), np.hypot(*b)), -1])
        self.gloss = cv2.GaussianBlur(shiny[self.ids + 1], (0, 0), 1)
        for v in self.late: self.pinch(v[1], v[2]) if v[0] == 'pinch' else self.arm(*v[1:])
        seen = np.bincount(np.maximum(self.ids, 0).ravel(), minlength=len(self.o) + 1)
        lab = [[*r[1:8], min(1, seen[r[0]] / max(r[8], 1)) if r[0] else 0., *r[9:]] for r in rows]
        return np.array(lab, np.float32).reshape(-1, 10)

    def flat(self, f):
        rng = self.rng
        if f[0] == 'quad':
            P = np.column_stack([f[1], np.zeros(4)]); q = self.see(P)
            if ((P - self.C) @ self.f).min() > 30 and (q.max(0) > 0).all() and (q.min(0) < [self.w, self.h]).all(): self.paste(q, f[2], rng.uniform(.8, 1))
            return
        c = np.array([*f[1], 0.])
        if self.depth(c) < 90: return
        if f[0] == 'disc':
            q = self.see(c + RING * f[2])
            self.poly(q + [0, 2], f[3] * .6, 0); self.poly(q, f[3], 0); self.poly(self.see(c + RING * f[2] * .7), np.clip(f[3] * rng.uniform(.8, 1.3), 0, 255), 0)
            return
        _, (x, y), r, height, col, drink, snack = f
        lo, hi = self.see(c + RING * r * .8), self.see(c + RING * r + [0, 0, height])
        if self.depth(c + [0, 0, height]) < 90: return
        sh = self.see(c + RING * r + [r * .5, r * .3, 0]); m = np.zeros((self.h // 4, self.w // 4), np.uint8)
        cv2.fillConvexPoly(m, np.rint(sh / 4).astype(np.int32), 255); self.img *= (1 - .4 / 255 * cv2.resize(cv2.GaussianBlur(m, (0, 0), 1.2), (self.w, self.h)).astype(np.float32))[..., None]
        self.poly(cv2.convexHull(np.concatenate([lo, hi]).astype(np.float32))[:, 0], col * .75, 0)
        self.poly(hi, col, 0); self.poly(self.see(c + RING * r * .88 + [0, 0, height * .97]), drink, 0)
        if snack:
            for _ in range(int(rng.integers(8, 40))):
                a, q = rng.uniform(0, 6.283), r * .75 * math.sqrt(rng.random()); self.poly(self.see(c + [q * math.cos(a), q * math.sin(a), height] + RING * rng.uniform(4, 11)), np.clip(jitter(rng, drink, 40), 0, 255), 0)

    def skin(self, m, k, light, sleeve=None):
        """Colour the mask m like a hand and lay it over the picture."""
        rng, w, h = self.rng, self.w, self.h; ys, xs = np.flatnonzero(m.any(1)), np.flatnonzero(m.any(0))
        if len(ys) == 0: return
        g = int(20 * k) + 4; b = np.s_[max(0, ys[0] - g):ys[-1] + g + 1, max(0, xs[0] - g):xs[-1] + g + 1]; m = np.ascontiguousarray(m[b])
        dist = cv2.distanceTransform(m, cv2.DIST_L2, 3); shade = .6 + .4 * np.minimum(dist / max(4, 17 * k), 1)
        col = np.ones((*m.shape, 3), np.float32) * light.astype(np.float32) * (shade * (1 + noise(rng, *m.shape, max(6, 25 * k))[..., 0] * .06))[..., None]
        if sleeve is not None: col[sleeve[b]] = jitter(rng, MATS[rng.integers(len(MATS))]).astype(np.float32) * .9 * shade[sleeve[b]][:, None]
        sh = cv2.GaussianBlur(np.roll(m, (int(9 * k), int(-7 * k)), (0, 1)), (0, 0), max(1, 7 * k)).astype(np.float32) / 255
        al = cv2.GaussianBlur(m, (0, 0), .8).astype(np.float32)[..., None] / 255
        self.img[b] = self.img[b] * (1 - .45 * sh[..., None]) * (1 - al) + np.minimum(col, 255) * al; self.ids[b][m > 127] = 0; self.gloss[b][m > 127] = 0

    def arm(self, a, to, k):
        """A hand and forearm in the picture, from a to to; k is pixels per millimetre there."""
        rng, w, h = self.rng, self.w, self.h; m = np.zeros((h, w), np.uint8); T = lambda v: tuple(int(q) for q in np.clip(v, -3000, 3000))
        a, p = np.asarray(a, float), np.asarray(to, float); d = unit(p - a); n = np.array([-d[1], d[0]]); reach = np.linalg.norm(p - a)
        wide = rng.uniform(1.25, 2.1); cv2.fillConvexPoly(m, np.array([T(p + n * 26 * k), T(p - n * 26 * k), T(a - n * 26 * k * wide), T(a + n * 26 * k * wide)], np.int32), 255, cv2.LINE_AA)
        cv2.ellipse(m, T(p + d * 28 * k), (int(48 * k), int(38 * k)), math.degrees(math.atan2(d[1], d[0])), 0, 360, 255, -1, cv2.LINE_AA); curl = rng.uniform(.5, 1.05)
        for i in range(4):
            q = p + d * 60 * k + n * (i - 1.5) * 19 * k; ang = (i - 1.5) * rng.uniform(.03, .2) + rng.normal(0, .1); v = d * math.cos(ang) + n * math.sin(ang)
            cv2.line(m, T(q), T(q + v * curl * (62 - 9 * abs(i - 1.6)) * k), 255, int(np.clip(17 * k, 3, 255)), cv2.LINE_AA)
        q = p + n * rng.choice([-1, 1]) * 36 * k; cv2.line(m, T(q), T(q + (d + (q - p) / (36 * k + 1e-6) * .7) * 42 * k), 255, int(np.clip(19 * k, 3, 255)), cv2.LINE_AA)
        along = None
        if rng.random() < .6: along = ((np.arange(w, dtype=np.float32)[None] - a[0]) * d[0] + (np.arange(h, dtype=np.float32)[:, None] - a[1]) * d[1]) < reach * rng.uniform(.3, .93)
        self.skin(m, k, jitter(rng, SKIN[rng.integers(len(SKIN))], 10), along)

    def pinch(self, i, o):
        """Fingers around the held tile number i: some behind it, the thumb over its edge, the palm below."""
        rng, w, h = self.rng, self.w, self.h; k = self.F / max(self.depth(o), 60); m = np.zeros((h, w), np.uint8); T = lambda v: tuple(int(q) for q in np.clip(v, -3000, 3000))
        E = [np.array(v[i], float) for v in (self.o, self.ex, self.ey, self.ez)]; c, r, b = self.see(E[0]), self.see(E[0] + E[1]) - self.see(E[0]), self.see(E[0] + E[2]) - self.see(E[0])
        side = rng.choice([-1, 1], p=[.25, .75]); down = np.array([0, 1.]); out = r * side if (r * side)[0] * side > 0 else -r * side; low = b if b[1] > 0 else -b
        hull = np.concatenate([self.see(E[0] + E[3] * t + E[1] * u + E[2] * v)[None] for t in (0, 1) for u in (-1, 1) for v in (-1, 1)]).astype(np.float32)
        palm = c + low * rng.uniform(1.3, 1.9) + out * rng.uniform(1.6, 2.4)
        for q in range(int(rng.integers(2, 5))):                                 # fingers that end behind the tile or show past it
            tip = c - out * rng.uniform(.2, 1.35) + low * (rng.uniform(-.9, -.2) + q * .55); cv2.line(m, T(palm + down * q * 9 * k), T(tip), 255, int(np.clip(16 * k, 3, 255)), cv2.LINE_AA)
        cv2.fillConvexPoly(m, np.rint(cv2.convexHull(hull)).astype(np.int32), 0)
        cv2.ellipse(m, T(palm + low * .5), (int(46 * k), int(40 * k)), rng.uniform(0, 180), 0, 360, 255, -1, cv2.LINE_AA)
        tip = c + out * rng.uniform(.25, .95) + low * rng.uniform(-.1, .8); cv2.line(m, T(palm), T(tip), 255, int(np.clip(19 * k, 3, 255)), cv2.LINE_AA)       # thumb
        a = palm + low * .5; p = a + unit(np.array([side * rng.uniform(40, 260), 700.])) * 2 * h; d = unit(p - a); n = np.array([-d[1], d[0]]) * k; cv2.fillConvexPoly(m, np.array([T(a + n * 26), T(a - n * 26), T(p - n * 52), T(p + n * 52)], np.int32), 255, cv2.LINE_AA)
        self.skin(m, k, jitter(rng, SKIN[rng.integers(len(SKIN))], 10))


RING = np.stack([np.cos(np.linspace(0, 6.283, 28, False)), np.sin(np.linspace(0, 6.283, 28, False)), np.zeros(28)], 1)
KERNEL = np.ones((3, 3), np.uint8)


def mips(t):
    t = np.dstack([np.clip(t, 0, 255), np.full(t.shape[:2], 255.)]).astype(np.uint8)
    return [t, cv2.resize(t, (t.shape[1] // 2, t.shape[0] // 2), interpolation=cv2.INTER_AREA)]


def pips(rng, col):
    t = np.ones((36, 36, 3), np.float32) * col.astype(np.float32); n = int(rng.integers(1, 7)); ink = (200, 30, 30) if n in (1, 4) and rng.random() < .6 else (25, 25, 30) if col[1] > 120 else (250, 250, 250)
    at = {1: [(1, 1)], 2: [(0, 0), (2, 2)], 3: [(0, 0), (1, 1), (2, 2)], 4: [(0, 0), (0, 2), (2, 0), (2, 2)], 5: [(0, 0), (0, 2), (1, 1), (2, 0), (2, 2)], 6: [(0, 0), (0, 1), (0, 2), (2, 0), (2, 1), (2, 2)]}[n]
    for a, b in at: cv2.circle(t, (9 + 9 * a, 9 + 9 * b), 6 if n == 1 else 4, ink, -1, cv2.LINE_AA)
    return mips(t)


def stick(rng):
    t = np.full((10, 100, 3), 244, np.float32); c = [(200, 30, 40), (30, 30, 34), (30, 60, 160)][rng.integers(3)]
    for i in range(int(rng.integers(1, 9))): cv2.circle(t, (50 + (i // 2 + 1) * (6 if i % 2 else -6), 5), 2, c, -1, cv2.LINE_AA)
    return mips(t)


def screen(rng):
    t = np.full((150, 72, 3), 12, np.float32)
    if rng.random() < .7:
        t[5:145, 3:69] = jitter(rng, [(245, 245, 248), (30, 34, 44), (60, 120, 200)][rng.integers(3)])
        for _ in range(int(rng.integers(3, 18))):
            x, y = rng.integers(4, 50), rng.integers(6, 130); cv2.rectangle(t, (int(x), int(y)), (int(min(68, x + rng.integers(6, 50))), int(y + rng.integers(2, 16))), tuple(float(v) for v in rng.integers(0, 256, 3)), -1)
    return mips(t)


def paper(rng):
    t = np.full((110, 80, 3), rng.uniform(225, 255), np.float32); ink = tuple(float(v) for v in (jitter(rng, (30, 30, 40)) if rng.random() < .6 else jitter(rng, (180, 30, 40))))
    if rng.random() < .12:                                                       # keys of a remote or calculator
        t[:] = rng.uniform(20, 200); k = int(rng.integers(3, 6)); q = 76 // k; lit = float(rng.uniform(200, 250))
        for i in range(k * (106 // q)):
            x, y = 2 + i % k * q, 2 + i // k * q; cv2.rectangle(t, (x + 2, y + 2), (x + q - 3, y + q - 3), (lit,) * 3, -1)
            text(t, chr(rng.integers(48, 90)), (x + q // 4, y + q * 3 // 4), 0, q / 34, ink, 1)
    elif rng.random() < .55:
        for y in range(10, 104, int(rng.integers(6, 13))): cv2.line(t, (8, y), (int(rng.integers(30, 74)), y), ink, 1, cv2.LINE_AA)
        for _ in range(int(rng.integers(0, 4))): text(t, ''.join(chr(rng.integers(48, 90)) for _ in range(4)), (int(rng.integers(4, 40)), int(rng.integers(14, 100))), 0, rng.uniform(.4, .9), ink, 1)
    else:                                                                        # something like a playing card
        text(t, chr(rng.integers(49, 58)), (4, 20), 0, .6, ink, 2)
        for _ in range(int(rng.integers(1, 9))): cv2.circle(t, (int(rng.integers(20, 60)), int(rng.integers(24, 90))), int(rng.integers(4, 9)), ink, -1, cv2.LINE_AA)
    return mips(t)


# --- the camera --------------------------------------------------------------------------------------------------------
def squeeze(rng, x, q):
    """What sending video does: colour at half size and coarse 8 x 8 blocks, sometimes at a smaller size."""
    h, w = x.shape[:2]; small = rng.random() < .35
    if small: k = rng.uniform(.55, .95); x = cv2.resize(x, (int(w * k), int(h * k)), interpolation=cv2.INTER_AREA)
    x = cv2.imdecode(cv2.imencode('.jpg', x, [cv2.IMWRITE_JPEG_QUALITY, int(q)])[1], cv2.IMREAD_COLOR)
    if q < 40 and rng.random() < .6: x = cv2.GaussianBlur(x, (0, 0), rng.uniform(.4, .8))           # the decoder smooths block edges
    return cv2.resize(x, (w, h), interpolation=cv2.INTER_LINEAR) if small else x


def expose(rng, img, gloss, clean=0.):
    """Light, lens, sensor and video. clean = 1 keeps the picture easy to read."""
    h, w = img.shape[:2]; k = 1 - clean; unit_px = max(w, h) / 960
    yy, xx = np.mgrid[0:h:8, 0:w:8].astype(np.float32); yy, xx = yy / h - .5, xx / w - .5
    a = rng.uniform(0, 6.283); light = 1 + (xx * math.cos(a) + yy * math.sin(a)) * rng.uniform(0, .9) * k - (xx ** 2 + yy ** 2) * rng.uniform(0, .7) * k
    for _ in range(int(rng.integers(0, 3))):                                     # soft shadows of people and lamps
        a, off = rng.uniform(0, 6.283), rng.uniform(-.5, .5); light = light * (1 - rng.uniform(.05, .55) * k / (1 + np.exp(-(xx * math.cos(a) + yy * math.sin(a) - off) * rng.uniform(5, 40))))
    evening = rng.random() < .3 * k                                              # warm, dim, noisy
    wb = np.exp(rng.normal(0, .1 * (k + .2), 3)) * (np.array([1.1, 1., rng.uniform(.6, .9)]) if evening else 1); ex = math.exp(rng.uniform(math.log(.7), math.log(1.5)) * (k + .1)) * (rng.uniform(.45, .9) if evening else 1)
    haze = rng.uniform(0, .2) if rng.random() < .3 * k else 0.
    small = cv2.resize(img, (xx.shape[1], xx.shape[0]), interpolation=cv2.INTER_AREA) / 255 * light[..., None] * wb         # the camera sets its own brightness
    ex = ex * float(np.clip((rng.uniform(.3, .56) / max(float(small.mean()), .02)) ** .8, .7, 3.2)) if rng.random() < .85 else ex
    x = img * cv2.resize((light[..., None] * (wb * ex * (1 - haze) / 255)).astype(np.float32), (w, h))
    if haze: x += np.float32(haze * .7)
    if rng.random() < .5 * k + .1:                                               # lamps and windows mirrored in the glossy tiles
        g = np.zeros_like(xx)
        for _ in range(int(rng.integers(1, 4))):
            cx, cy, s, r = rng.uniform(-.5, .5), rng.uniform(-.5, .5), rng.uniform(.02, .16), rng.uniform(.3, 1)
            g = g + rng.uniform(.15, 1.) * np.exp(-((xx - cx) / s) ** 2 - ((yy - cy) / (s * r)) ** 2)
        x += (cv2.resize(g.astype(np.float32), (w, h)) * (gloss + np.float32(rng.uniform(0, .15))))[..., None]
    np.clip(x, 0, 1, out=x)
    b = np.float32(rng.uniform(-.45, .45) * k); x *= 1 + b * (1 - x)             # brighter or darker middle tones
    if rng.random() < .5: m = x.mean(2, keepdims=True); x = m + (x - m) * np.float32(rng.uniform(.5, 1.35))
    s = rng.uniform(.25, 1.25 - .7 * clean); x = cv2.GaussianBlur(x, (0, 0), s * unit_px)
    if rng.random() < (.45 if evening else .22) * k:                             # moving head
        n = int(2 + min(rng.exponential(4.5), 14) * unit_px) | 1; K = np.zeros((n, n), np.float32); a, bend = rng.uniform(0, 3.1416), rng.uniform(-.3, .3); c = (n - 1) / 2
        t = np.linspace(-1, 1, 17); pts = np.stack([c + np.cos(a + bend * t) * c * t, c + np.sin(a + bend * t) * c * t], 1); cv2.polylines(K, [np.rint(pts * 16).astype(np.int32)], False, 1., 1, cv2.LINE_AA, 4); x = cv2.filter2D(x, -1, K / max(K.sum(), 1e-6))
    if rng.random() < .35: x = x + (x - cv2.GaussianBlur(x, (0, 0), 1.1 * unit_px)) * np.float32(rng.uniform(.3, 1.3))
    sg = rng.uniform(.002, .032 - .022 * clean) * (1.5 if evening else 1); x = x + grain(rng, h, w, 1) * np.float32(sg) + grain(rng, h, w) * np.float32(sg * .6)
    if rng.random() < .5 * k: x = x + noise(rng, h // 2, w // 2, 1.6, 3).repeat(2, 0).repeat(2, 1)[:h, :w] * np.float32(sg * .7) if h % 2 == 0 and w % 2 == 0 else x
    x = (np.clip(x, 0, 1) * 255 + .5).astype(np.uint8)
    return squeeze(rng, x, rng.uniform(22, 95) if rng.random() < .5 * k else rng.uniform(60, 96)) if rng.random() < .75 else x


# --- what is in the picture ----------------------------------------------------------------------------------------------
VIEWS = ('seat', 'phone', 'over', 'empty')


def hands(s, chance):
    """Arms over the table: my own from below, the others' from their side."""
    rng = s.rng
    for _ in range(3):
        if rng.random() > chance: continue
        side = int(rng.choice([0, 1, 2, 3], p=[.4, .2, .2, .2])); a = side * math.pi / 2; q = rng.uniform(40, 420); t = rng.uniform(-220, 220)
        to = np.array([math.sin(a) * q + math.cos(a) * t, -math.cos(a) * q + math.sin(a) * t, rng.uniform(15, 60)]); d = s.depth(to)
        if d < 120: continue
        p = s.see(to); b = a + rng.normal(0, .5); frm = to + np.array([math.sin(b), -math.cos(b), .15]) * 500
        if side == 0 or s.depth(frm) < 60: v = unit(np.array([rng.normal(0, .5), 1.])); start = p + v * 2 * s.h
        else: start = s.see(frm)
        s.late.append(('arm', start, p, s.F / d * rng.uniform(.8, 1.15)))


def seat(rng, bank, w, h, cc0):
    """The main case: what the glasses see from the wearer's own chair."""
    s = Scene(rng, bank, w, h, cc0); s.edge = max(min(s.half, 470) - rng.uniform(20, 120), 250); s.lean = math.radians(rng.uniform(0, 25)) if rng.random() < .85 else 0.
    s.rack, s.wood = rng.choice(['none', 'rack', 'bar'], p=[.56, .29, .15]), jitter(rng, RACKS[rng.integers(len(RACKS))])
    wide = math.radians(rng.uniform(75, 95)) if w * 16 == h * 9 else 2 * math.atan(math.tan(math.radians(rng.uniform(45, 65) / 2)) * h / w)
    down = float(np.clip(rng.normal(48, 11), 25, 70)); aside = float(np.clip(rng.normal(0, 11), -30, 30))
    s.aim([rng.normal(0, 55), -s.edge - rng.uniform(150, 500), rng.uniform(380, 620)], down, aside, rng.normal(0, 3.5), h / 2 / math.tan(wide / 2))
    s.people = [(k, rng.uniform(30, 230), rng.normal(0, 70)) for k in (2, 1, 3) if rng.random() < .7]
    if rng.random() < .95: s.own()
    s.others()
    game = rng.choice(['ponds', 'heap', 'bare'], p=[.46, .44, .1])
    if game == 'ponds': s.ponds()
    if rng.random() < .6: s.walls(s.edge * rng.uniform(.5, .82))
    if game == 'heap': s.heap()
    s.clutter(int(rng.integers(0, 6))); hands(s, .13)
    return s


def phone(rng, bank, w, h, cc0):
    """A close-up: a row from the front, or tiles on the table from above, any way round."""
    s = Scene(rng, bank, w, h, cc0); s.edge, s.lean = rng.uniform(260, 420), math.radians(rng.uniform(0, 25)); px = math.exp(rng.uniform(math.log(30), math.log(150)))
    s.rack, s.wood = rng.choice(['none', 'rack', 'bar'], p=[.56, .29, .15]), jitter(rng, RACKS[rng.integers(len(RACKS))])
    row = rng.random() < .45
    if row: at, down, aside = np.array([rng.normal(0, 60), -s.edge, s.H / 2]), rng.uniform(5, 62), rng.normal(0, 16)
    else: at, down, aside = np.array([rng.normal(0, 60), rng.normal(0, 60), 0]), rng.uniform(32, 90), rng.uniform(-180, 180) if rng.random() < .5 else rng.normal(0, 20)
    dist = rng.uniform(180, 700); e, z = math.radians(down), math.radians(aside)
    s.aim(at - np.array([math.sin(z) * math.cos(e), math.cos(z) * math.cos(e), -math.sin(e)]) * dist, down, aside, rng.normal(0, 6), px * dist / s.W)
    if row:
        s.own()
        if rng.random() < .5: s.heap(60) if rng.random() < .5 else s.ponds()
    else:
        k = rng.random()
        if rng.random() < .35: s.melds(int(rng.integers(1, 6)))
        s.rows() if k < .5 else s.heap() if k < .85 else s.ponds()
    if rng.random() < .3: s.walls()
    s.clutter(int(rng.integers(0, 5))); hands(s, .1)
    return s


def over(rng, bank, w, h, cc0, px=None, down=None, layout=None, clutter=None):
    """A table seen by anybody from anywhere above it."""
    s = Scene(rng, bank, w, h, cc0); s.edge, s.lean = max(min(s.half, 470) - rng.uniform(20, 120), 250), math.radians(rng.uniform(0, 25))
    s.rack, s.wood = rng.choice(['none', 'rack', 'bar'], p=[.6, .26, .14]), jitter(rng, RACKS[rng.integers(len(RACKS))])
    px = px or math.exp(rng.uniform(math.log(17), math.log(66))) * max(w, h) / 1280; dist = rng.uniform(420, 1100); down = down or (rng.uniform(28, 72) if rng.random() < .85 else rng.uniform(72, 89))
    aside = rng.normal(0, 9) if rng.random() < .7 else rng.uniform(-180, 180); e, z = math.radians(down), math.radians(aside); at = np.array([rng.normal(0, 90), rng.normal(-40, 110), 0.])
    s.aim(at - np.array([math.sin(z) * math.cos(e), math.cos(z) * math.cos(e), -math.sin(e)]) * dist, down, aside, rng.normal(0, 4), px * dist / s.W)
    if abs(aside) < 40: s.people = [(k, rng.uniform(30, 230), rng.normal(0, 70)) for k in (2, 1, 3) if rng.random() < .5]
    layout = layout or rng.choice(['ponds', 'heap', 'rows', 'melds'], p=[.36, .34, .2, .1])
    if rng.random() < .45:
        if rng.random() < .6: s.own()
        s.others()
    if layout != 'melds' and rng.random() < .3 or layout == 'melds': s.melds()
    if layout == 'ponds': s.ponds()
    if rng.random() < .45: s.walls()
    if layout in ('heap', 'rows'): getattr(s, layout)()
    s.clutter(int(rng.integers(0, 6)) if clutter is None else clutter); hands(s, .13)
    return s


def empty(rng, bank, w, h, cc0):
    """No face to find: walls, backs, things on a table, or just a room."""
    s = Scene(rng, bank, w, h, cc0); s.edge, s.lean, s.rack, s.wood = rng.uniform(280, 430), 0., 'none', jitter(rng, RACKS[rng.integers(len(RACKS))])
    s.aim([rng.normal(0, 55), -s.edge - rng.uniform(100, 500), rng.uniform(280, 620)], rng.uniform(-5, 75), rng.normal(0, 25), rng.normal(0, 5), h / 2 / math.tan(math.radians(rng.uniform(50, 90)) / 2))
    s.people = [(k, rng.uniform(30, 230), rng.normal(0, 70)) for k in (2, 1, 3) if rng.random() < .7]
    if rng.random() < .6: s.walls()
    if rng.random() < .3:
        for _ in range(int(rng.integers(3, 60))): s.tile(rng.normal(0, 150), rng.normal(0, 150), rng.uniform(0, 6.283), False)
    s.clutter(int(rng.integers(2, 14))); hands(s, .2)
    return s


def draw(rng, bank, view=None, cc0=False, clean=0., size=None, **more):
    """One picture as the camera gives it, its labels, and the number of the view."""
    view = view or VIEWS[rng.choice(4, p=[.66, .11, .16, .07])]
    w, h = size or ((720, 1280) if rng.random() < (.86 if view == 'seat' else .5) else (480, 640) if view == 'seat' or rng.random() < .4 else (1280, 720) if rng.random() < .5 else (1280, 960))
    s = globals()[view](rng, bank, w, h, cc0, **more); lab = s.render()
    return np.ascontiguousarray(expose(rng, s.img, s.gloss, clean)), lab, VIEWS.index(view)
