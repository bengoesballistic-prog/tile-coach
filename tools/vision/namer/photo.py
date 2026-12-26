"""Photograph a tile: put it among others on a table or a rack, look at it from a seat, and cut it out the way
the reader does. Everything a camera does to a tile happens in the pixels of the picture, not of the cut-out."""
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from answers import ROOT
import cv2
import numpy as np
from answers import IH, IW, TH, TW

cv2.setNumThreads(1)
ASPECT = TH / TW
CLOTH = [(26, 84, 52), (20, 60, 40), (30, 62, 112), (24, 40, 70), (112, 24, 34), (60, 60, 66), (150, 146, 140), (196, 190, 180), (92, 60, 110),
         (120, 76, 42), (84, 50, 30), (172, 128, 84), (210, 176, 130), (18, 18, 20), (226, 224, 220), (70, 110, 120), (150, 60, 50)]
BACK = [(30, 120, 70), (20, 90, 50), (40, 90, 170), (30, 60, 130), (228, 168, 40), (240, 196, 90), (60, 60, 66), (24, 24, 28), (190, 60, 50), (150, 20, 30),
        (200, 170, 120), (120, 200, 190), (230, 150, 170), (240, 236, 226), (110, 70, 150)]
SKIN = [(236, 196, 168), (222, 172, 138), (196, 142, 106), (150, 100, 70), (98, 64, 46)]


class Stock:
    """Things every picture needs, made once: noise and surfaces."""

    def __init__(self, seed=1):
        r = np.random.default_rng(seed)
        n = self.size = 900
        self.noise = r.standard_normal((1200, 1200, 3)).astype(np.float32)
        soft = cv2.GaussianBlur(r.standard_normal((1200, 1200, 3)).astype(np.float32), (0, 0), 1.1)
        self.soft = soft / soft.std()
        self.surfaces = []
        yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
        for k in range(16):
            a = np.ones((n, n), np.float32)
            for cell, much in ((90, .10), (30, .05)):
                a += much * cv2.resize(r.standard_normal((n // cell + 2, n // cell + 2)).astype(np.float32), (n, n), interpolation=cv2.INTER_CUBIC)
            kind = k % 4
            if kind == 0:                                    # felt
                a *= 1 + .07 * cv2.GaussianBlur(r.standard_normal((n, n)).astype(np.float32), (0, 0), 1)
            elif kind == 1:                                  # wood
                a *= 1 + .16 * cv2.resize(r.standard_normal((n // 5, 5)).astype(np.float32), (n, n), interpolation=cv2.INTER_CUBIC)
            elif kind == 2:                                  # woven cloth
                p, q = r.uniform(4, 14, 2)
                a *= 1 + .1 * np.sin(yy * 6.28 / p) * np.sin(xx * 6.28 / q)
            else:                                            # printed cloth, tiles, paper
                p = r.uniform(30, 90)
                a *= 1 + r.uniform(.1, .5) * ((np.sin(yy * 6.28 / p) + np.sin(xx * 6.28 / p)) > r.uniform(0, 1.6))
            for _ in range(3):
                c = np.array(CLOTH[r.integers(len(CLOTH))], np.float32) * r.uniform(.7, 1.1) + r.uniform(-12, 12, 3).astype(np.float32)
                self.surfaces.append((a.clip(.3, 1.9)[..., None] * c).clip(0, 255).astype(np.uint8))

    def surface(self, r, h, w):
        """A piece of table, h x w x 3."""
        a = self.surfaces[r.integers(len(self.surfaces))]
        y, x = r.integers(0, self.size - h), r.integers(0, self.size - w)
        return cv2.convertScaleAbs(a[y:y + h, x:x + w], alpha=r.uniform(.6, 1.3), beta=r.uniform(0, 12))

    def grain(self, r, h, w, soft):
        a = self.soft if soft else self.noise
        y, x = r.integers(0, 1200 - h), r.integers(0, 1200 - w)
        return a[y:y + h, x:x + w]


def view(r):
    """How a tile lies in the picture: its top edge and left edge in pixels, which way its body goes, and the kind of place."""
    w = float(np.exp(r.normal(math.log(26), .36))) if r.random() < .8 else float(np.exp(r.uniform(math.log(12), math.log(60))))
    w = min(62., max(12., w))
    roll = r.normal(0, .07)
    if r.random() < .4:                                      # my own row: standing, leaning back, seen from above
        squash = r.uniform(.5, 1.) if r.random() < .75 else 1.
        turn, place = r.normal(0, .05), 'rack'
        lean = np.array([[1, r.normal(0, .06)], [0, squash]])
        body = np.array([r.normal(0, .05), -r.uniform(.15, .75) * math.sqrt(max(0., 1 - squash * squash)) - .02])
    else:                                                    # lying on the table, turned any way
        squash = r.uniform(.5, 1.)
        k = r.random()
        turn = r.normal(0, .12) if k < .35 else r.integers(4) * math.pi / 2 + r.normal(0, .1) if k < .7 else r.uniform(-math.pi, math.pi)
        place = 'table'
        lean = np.array([[1, r.normal(0, .08)], [0, squash]])
        body = np.array([r.normal(0, .04), r.uniform(.55, .85) * math.sqrt(max(0., 1 - squash * squash)) + .02])
    c, s = math.cos(turn), math.sin(turn)
    m = lean @ np.array([[c, -s], [s, c]])
    c, s = math.cos(roll), math.sin(roll)
    m = np.array([[c, -s], [s, c]]) @ m
    long = max(np.linalg.norm(m[:, 0]), np.linalg.norm(m[:, 1]))
    m = m * w / long                                         # w is the width a tile has across the line of sight
    tall = r.normal(1.36, .03)
    return m[:, 0], m[:, 1] * tall, np.array([[math.cos(roll), -math.sin(roll)], [math.sin(roll), math.cos(roll)]]) @ body * w, place


def box_of(a, b):
    """The finder's numbers for a face with these edges: w, h, angle, skew."""
    ta, tb = math.atan2(a[1], a[0]), math.atan2(-b[0], b[1])
    skew = (tb - ta + math.pi) % (2 * math.pi) - math.pi
    return math.hypot(*a), math.hypot(*b), ta + skew / 2, skew


def _quad(c, a, b):
    return np.array([c - a / 2 - b / 2, c + a / 2 - b / 2, c + a / 2 + b / 2, c - a / 2 + b / 2])


def _fill(cv, pts, colour):
    cv2.fillConvexPoly(cv, cv2.convexHull(np.rint((pts - .5) * 16).astype(np.int32)), [float(v) for v in colour], cv2.LINE_AA, 4)


def _face(cv, tex, c, a, b):
    """Lay a face picture onto the canvas, touching only the part it covers."""
    h, w = tex.shape[:2]
    reach = (np.abs(a) + np.abs(b)) / 2 + 2
    x0, y0 = max(0, int(c[0] - reach[0])), max(0, int(c[1] - reach[1]))
    x1, y1 = min(cv.shape[1], int(c[0] + reach[0]) + 1), min(cv.shape[0], int(c[1] + reach[1]) + 1)
    if x1 <= x0 or y1 <= y0:
        return
    o = c - a / 2 - b / 2 - (x0, y0)
    m = np.array([[a[0] / w, b[0] / h, o[0] + (a[0] / w + b[0] / h) / 2 - .5], [a[1] / w, b[1] / h, o[1] + (a[1] / w + b[1] / h) / 2 - .5]])
    part = np.ascontiguousarray(cv[y0:y1, x0:x1])
    cv[y0:y1, x0:x1] = cv2.warpAffine(tex, m, (x1 - x0, y1 - y0), dst=part, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_TRANSPARENT)


def tile(cv, r, tex, c, a, b, body, back, ivory, place, shade):
    """One tile: the visible part of its body, then its face, then the rounded corners."""
    q = _quad(c, a, b)
    split = r.uniform(.45, .75)
    if abs(body[1]) > .5:
        _fill(cv, np.concatenate([q, q + body]), back * shade * (.75 if place == 'table' else 1.05))
        _fill(cv, np.concatenate([q, q + body * split]), ivory * shade * (.8 if place == 'table' else 1.08))
    if shade != 1:
        tex = cv2.convertScaleAbs(tex, alpha=shade)
    _face(cv, tex, c, a, b)
    k = r.uniform(.03, .1)
    if k > .045:
        dark = ivory * r.uniform(.3, .9)
        for p, u, v in ((q[0], a, b), (q[1], -a, b), (q[2], -a, -b), (q[3], a, -b)):
            _fill(cv, np.array([p, p + u * k, p + v * k * .73]), dark)
    if r.random() < .5:
        e = r.uniform(.35, .95)
        cv2.polylines(cv, [np.rint((q - .5) * 16).astype(np.int32)], True, [float(v) for v in ivory * e], 1, cv2.LINE_AA, 4)


def finger(r, c, a, b, deep):
    """A finger, a chip or another thing lying over an edge of the tile, as a list of lines to draw: (from, to, colour, width)."""
    side = r.integers(4)
    out, span = (-b, a) if side == 0 else (b, a) if side == 1 else (-a, b) if side == 2 else (a, b)
    n = out / (np.linalg.norm(out) + 1e-6)
    t = span / (np.linalg.norm(span) + 1e-6)
    tip = c + out * (.5 - deep) + span * r.uniform(-.3, .3)
    way = n + t * r.normal(0, .5)
    way /= np.linalg.norm(way)
    col = np.array(SKIN[r.integers(len(SKIN))] if r.random() < .7 else CLOTH[r.integers(len(CLOTH))], np.float32) * r.uniform(.6, 1.1)
    rad = max(2., np.linalg.norm(span) * r.uniform(.35, 1.1) / 2)
    p0, p1 = tip + way * rad, tip + way * (rad + 3 * np.linalg.norm(out))
    return [(p0, p1, col * .7, rad * 2), (p0, p1, col, rad * 1.7)]


def line(cv, p0, p1, colour, wide):
    cv2.line(cv, tuple(int(v) for v in np.rint(p0 * 8)), tuple(int(v) for v in np.rint(p1 * 8)), [float(v) for v in np.atleast_1d(colour)], max(1, int(wide)), cv2.LINE_AA, 3)


def camera(r, st, p, w, clean):
    """Light and lens. p: the picture, uint8 at the camera's own size; w: the width of the tile in it."""
    h, wd = p.shape[:2]
    x = p.astype(np.float32) / 255
    if not clean:
        yy, xx = np.linspace(-.5, .5, h, dtype=np.float32)[:, None], np.linspace(-.5, .5, wd, dtype=np.float32)[None]
        light = 1 + r.uniform(-.35, .35) * xx + r.uniform(-.35, .35) * yy
        if r.random() < .22:                                 # the edge of a shadow
            t, off = r.uniform(0, 6.283), r.uniform(-.35, .35)
            light *= 1 - r.uniform(.15, .55) / (1 + np.exp(-(xx * math.cos(t) + yy * math.sin(t) - off) * r.uniform(8, 60)))
        x *= light[..., None]
        if r.random() < .2:                                  # a lamp mirrored in the tile
            gx, gy, sx, sy = r.uniform(-.4, .4), r.uniform(-.4, .4), r.uniform(.04, .3), r.uniform(.04, .3)
            x += (r.uniform(.1, .8) * np.exp(-((xx - gx) / sx) ** 2 - ((yy - gy) / sy) ** 2))[..., None].astype(np.float32)
        if r.random() < .25:
            z = r.uniform(0, .2)
            x = x * (1 - z) + z * r.uniform(.4, .9)
        x *= (1 + r.normal(0, .085, 3).clip(-.24, .24)).astype(np.float32)
        warm = r.normal(0, .07) if r.random() < .85 else r.uniform(.1, .45)
        x *= np.array([1 + warm * .5, 1 + r.normal(0, .03) + (r.uniform(0, .3) if r.random() < .04 else 0), 1 - warm], np.float32)
        if r.random() < .015:
            x[:] = x.mean(2, keepdims=True)
    s = r.uniform(.25, .5) if clean else .3 + abs(r.normal(0, .4)) + max(0., w - 30) * r.uniform(0, .015)
    s = min(s, 1.6, w * .035 + .3)
    x = cv2.GaussianBlur(x, (0, 0), s)
    if not clean and r.random() < .3:                        # head or hand moving
        n = min(r.exponential(1.6) + .6, w * .16)
        t = r.uniform(0, math.pi)
        d = np.array([math.cos(t), math.sin(t)]) * n
        k = np.zeros((9, 9), np.float32)
        for q in np.linspace(-.5, .5, 13):
            u, v = 4 + d[0] * q, 4 + d[1] * q
            i, j = int(u), int(v)
            if 0 <= i < 8 and 0 <= j < 8:
                k[j, i] += (1 - u + i) * (1 - v + j); k[j, i + 1] += (u - i) * (1 - v + j)
                k[j + 1, i] += (1 - u + i) * (v - j); k[j + 1, i + 1] += (u - i) * (v - j)
        x = cv2.filter2D(x, -1, k / k.sum(), borderType=cv2.BORDER_REPLICATE)
    if clean:
        x = x * r.uniform(.85, 1.03)
        noise = .003
    else:
        x = x * math.exp(min(.25, r.normal(-.25, .3)) if r.random() < .85 else r.uniform(math.log(.2), math.log(1.35)))
        x = np.clip(x, 1e-4, 1) ** math.exp(r.uniform(-.3, .3))
        noise = abs(r.normal(0, .012)) + .002
    x += noise * st.grain(r, h, wd, False) + noise * r.uniform(0, 1.4) * st.grain(r, h, wd, True)
    if r.random() < .3:                                      # sharpening done by the camera
        x += r.uniform(.2, 1.1) * (x - cv2.GaussianBlur(x, (0, 0), r.uniform(.6, 1.2)))
    out = (x.clip(0, 1) * 255 + .5).astype(np.uint8)
    if r.random() < (.3 if clean else .75):                  # video and photo compression
        q = int(r.uniform(60, 96) if r.random() < .6 else r.uniform(22, 70))
        out = cv2.imdecode(cv2.imencode('.jpg', out, [cv2.IMWRITE_JPEG_QUALITY, q])[1], 1)
    return out


def cut_fast(photo, x, y, w, h, angle, skew):
    """The same as cut.cut but for rounding: OpenCV places its points on a grid of 1/32 pixel."""
    k = skew / 2
    a = np.array([math.cos(angle - k), math.sin(angle - k)]) * w
    b = np.array([-math.sin(angle + k), math.cos(angle + k)]) * h
    n = min(6, max(1, math.ceil(max(w / IW, h / IH) - .15)))
    u, v = a / (IW * n), b / (IH * n)
    o = np.array([x, y]) - a / 2 - b / 2 + (u + v) / 2 - .5
    big = cv2.warpAffine(photo, np.array([[u[0], v[0], o[0]], [u[1], v[1], o[1]]]), (IW * n, IH * n),
                         flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
    return big if n == 1 else cv2.resize(big, (IW, IH), interpolation=cv2.INTER_AREA)


def wrong(r, a, b, size=1.):
    """How far off the finder's box is: place as shares of the tile, size, turn, skew."""
    if r.random() < .3:
        d, s, t, k = r.uniform(-.08, .08, 2), r.uniform(-.1, .1, 2), r.uniform(-.11, .11), r.uniform(-.11, .11)
    else:
        d, s, t, k = r.normal(0, .032, 2).clip(-.08, .08), r.normal(0, .04, 2).clip(-.1, .1), r.normal(0, .04), r.normal(0, .035)
    return d * size, s * size, t * size, k * size


def back_face(r):
    """The coloured back of a tile, plain or with a print."""
    c = np.array(BACK[r.integers(len(BACK) - 2)], np.float32) * r.uniform(.6, 1.1)
    t = np.ones((TH, TW, 3), np.float32) * c
    if r.random() < .3:
        yy, xx = np.mgrid[0:TH, 0:TW]
        p, q = r.uniform(5, 40), r.uniform(0, 3.1416)
        t *= 1 + r.uniform(.05, .35) * np.sign(np.sin((xx * np.cos(q) + yy * np.sin(q)) * 6.28 / p))[..., None].astype(np.float32)
    if r.random() < .25:
        cv2.circle(t, (int(r.uniform(20, 44)), int(r.uniform(28, 60))), int(r.uniform(8, 26)), [float(v) for v in np.minimum(c * r.uniform(.5, 1.7), 255)], int(r.choice([-1, 2, 4])), cv2.LINE_AA)
    return t.clip(0, 255).astype(np.uint8)


def lay_out(r, place, a, b):
    """Where the tiles of a small scene lie, in tile widths and heights, and how each is turned: [(u, v, turn)]."""
    gap = r.choice([0, 0, 0, .01, .02, .03, .05, .1])
    if place == 'rack':
        u, out = 0., []
        for _ in range(int(r.integers(3, 8))):
            out.append((u, r.normal(0, .012), 0.))
            u += 1 + gap + (r.uniform(.1, .7) if r.random() < .1 else 0)
        return out
    if r.random() < .62:                                     # rows of discards or of a set laid down
        gy = r.choice([0, .01, .03, .08, .2])
        return [(i * (1 + gap) + r.normal(0, .012), j * (1 + gy) + r.normal(0, .012), r.normal(0, .025))
                for j in range(int(r.integers(1, 4))) for i in range(int(r.integers(2, 5))) if i + j == 0 or r.random() < .9]
    out = []                                                 # thrown down anyhow
    for _ in range(24):
        p = r.uniform(-1.9, 1.9, 2)
        if all(math.hypot(p[0] - q[0], (p[1] - q[1]) * ASPECT) > 1.32 for q in out):
            out.append((p[0], p[1], r.uniform(-math.pi, math.pi)))
    return out[:6]


def scene(r, st, pick, width=None, clean=False):
    """Photograph a few tiles of one set together. pick() gives (face, its number); number -1 is a tile lying face down.
    Returns the picture, its tiles [(number, centre, top edge, left edge, share covered or outside)], and how much of
    all tiles a rack hides from below."""
    a, b, body, place = view(r)
    if width:
        k = width / math.hypot(*a)
        a, b, body = a * k, b * k, body * k
    spots, limit = [], 190 if max(math.hypot(*a), math.hypot(*b)) < 60 else 260
    for u, v, turn in lay_out(r, place, a, b):
        a2, b2 = a, b
        if turn:                                             # turned in the plane of the table
            m = np.stack([a, b / ASPECT], 1) @ np.array([[math.cos(turn), -math.sin(turn)], [math.sin(turn), math.cos(turn)]])
            a2, b2 = m[:, 0], m[:, 1] * ASPECT
        spots.append((a * u + b * v, a2, b2, (np.abs(a2) + np.abs(b2)) / 2))
    lo, hi, kept = None, None, []
    for s in spots:                                          # as many as fit into a small picture
        l, h = s[0] - s[3], s[0] + s[3]
        l, h = (l, h) if lo is None else (np.minimum(lo, l), np.maximum(hi, h))
        if kept and max(h - l) > limit:
            continue
        lo, hi = l, h
        kept.append(s)
    m = 8 + .12 * np.linalg.norm(a)
    W, H = (int(v) + 1 for v in hi - lo + 2 * m)
    ss = min(5, max(1, math.ceil(46 / max(8., min(math.hypot(*a), math.hypot(*b) / ASPECT)))))
    ss = max(1, min(ss, 640 // max(W, H)))
    cv = st.surface(r, H * ss, W * ss)
    back = np.array(BACK[r.integers(len(BACK))], np.float32) * r.uniform(.7, 1.1)
    ivory = np.array([244, 241, 232], np.float32) if r.random() < .7 else np.array([232, 218, 190], np.float32)
    tiles = [(*pick(), (c - lo + m) * ss, a2 * ss, b2 * ss) for c, a2, b2, _ in kept]
    for tex, _, c, a2, b2 in sorted(tiles, key=lambda t: t[2][1]):
        tile(cv, r, tex, c, a2, b2, body * ss, back, ivory, place, 1. if clean else float(np.clip(1 + r.normal(0, .04), .85, 1.12)))
    sunk = 0.
    if place == 'rack' and r.random() < .5:                  # the rack or the table in front hides the feet or shows as a stripe
        high = r.uniform(.42, .56) if r.random() < .65 else r.uniform(.16, .42)
        sunk = max(0., .5 - high)
        o, far, lip = tiles[0][2], 12 * tiles[0][3], high * tiles[0][4]
        _fill(cv, np.array([o - far + lip, o + far + lip, o + far + 8 * lip / high, o - far + 8 * lip / high]), np.array(CLOTH[r.integers(len(CLOTH))], np.float32) * r.uniform(.5, 1.2))
    over = np.zeros((H * ss, W * ss), np.uint8)
    if not clean and r.random() < .16:
        for _ in range(int(r.integers(1, 3))):
            t = tiles[r.integers(len(tiles))]
            for p0, p1, col, wide in finger(r, *t[2:], r.uniform(.02, .2) if r.random() < .6 else r.uniform(.5, .9)):
                line(cv, p0, p1, col, wide)
                line(over, p0, p1, 255, wide)
    p = cv if ss == 1 else cv2.resize(cv, (W, H), interpolation=cv2.INTER_AREA)
    out = []
    for _, n, c, a2, b2 in tiles:
        hidden = cut_fast(over, *c, *box_of(a2, b2)).mean() / 255 if over.any() else 0.
        out.append((n, c / ss, a2 / ss, b2 / ss, hidden))
    p = camera(r, st, p, math.hypot(*a), clean)
    if not clean and r.random() < .1:                        # tiles that lie half outside the picture
        side, k = r.integers(4), out[r.integers(len(out))]
        at = k[1] + r.uniform(-.5, .5) * k[2] + r.uniform(-.5, .5) * k[3]
        x0, y0, x1, y1 = 0, 0, W, H
        if side < 2:
            x0, x1 = (int(at[0]), W) if side == 0 else (0, int(at[0]))
        else:
            y0, y1 = (int(at[1]), H) if side == 2 else (0, int(at[1]))
        if x1 - x0 > 12 and y1 - y0 > 12:
            p, moved = np.ascontiguousarray(p[y0:y1, x0:x1]), []
            g = (np.arange(6) + .5) / 6 - .5
            for n, c, a2, b2, hidden in out:
                q = c - (x0, y0) + g[:, None, None] * a2 + g[None, :, None] * b2
                seen = ((q[..., 0] > 0) & (q[..., 0] < x1 - x0) & (q[..., 1] > 0) & (q[..., 1] < y1 - y0)).mean()
                if seen > .1:
                    moved.append((n, c - (x0, y0), a2, b2, 1 - (1 - hidden) * seen))
            out = moved
    return p, out, sunk
