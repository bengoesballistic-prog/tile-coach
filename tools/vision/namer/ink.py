"""Take a tile face apart into ink and white, and print the ink again: other colours, other size, other face."""
import numpy as np
from photo import cv2
from answers import TH, TW

# how strongly an ink takes away red, green and blue light
RED, GREEN, BLUE, BLACK = ((.12, 1., .93), (1., .42, .66), (1., .62, .2), (1., .94, .86))
OLD = np.array([RED, GREEN, BLUE, BLACK], np.float32)
NEW = [np.array(v, np.float32) for v in (
    [RED, (.1, .8, .95), (.2, 1., .85), (.35, 1., .9), (.05, .75, 1.), (.3, .95, .75)],
    [GREEN, (1., .3, .8), (1., .55, .62), (1., .7, .8), (1., .35, .5), (.8, .25, .7)],
    [BLUE, (1., .75, .35), (1., .5, .25), BLACK, (1., .55, .1), (.9, .8, .2)],
    [BLACK, BLUE, (1., .85, .5), (1., .6, .75), BLACK, BLACK])]
FACES = [(248, 247, 243), (250, 250, 250), (243, 238, 224), (238, 228, 205), (228, 208, 160), (236, 240, 246), (222, 184, 112), (214, 226, 214), (244, 224, 220)]
_yy, _xx = np.mgrid[0:TH, 0:TW].astype(np.float32) + .5
_rim = np.minimum(np.minimum(_xx, TW - _xx) / TW, np.minimum(_yy, TH - _yy) / TW)
RIM = np.clip((_rim - .025) / .035, 0, 1)                    # 0 at the tile's edge, where photos show gaps and bevels


def ink_of(face):
    """How much light the ink takes away at every place, per colour; 0 on white."""
    x = face.astype(np.float32) / 255
    inner = x[6:-6, 5:-5].reshape(-1, 3)
    lum = inner.sum(1)
    white = inner[lum >= np.quantile(lum, .7)].mean(0).clip(.05)
    return -np.log((x / white).clip(.02, 1)) * RIM[..., None]


def print_on(d, colour, r=None):
    """Ink d on a face of this colour, with bevelled round corners when r is given."""
    x = np.asarray(colour, np.float32) * np.exp(-d)
    if r is not None:
        rad, e = r.uniform(3, 10), r.uniform(1, 4)
        dx, dy = np.abs(_xx - TW / 2) - (TW / 2 - rad), np.abs(_yy - TH / 2) - (TH / 2 - rad)
        k = np.hypot(np.maximum(dx, 0), np.maximum(dy, 0)) + np.minimum(np.maximum(dx, dy), 0) - rad
        rim = np.clip(1 - r.uniform(.03, .4) * np.exp(k / e), 0, 1) * np.clip(.5 - k, 0, 1) + r.uniform(.1, .6) * np.clip(.5 + k, 0, 1)
        x = x * rim[..., None]
    return (x.clip(0, 255) + .5).astype(np.uint8)


def all_red(d, r):
    """A red five: the same art with every ink turned red, sometimes marked with an extra dot."""
    red = np.array([[.1, 1., .95], [.12, .9, .85], [.2, 1., .9], [.05, .8, .95]][r.integers(4)], np.float32) * r.uniform(.85, 1.15)
    m = d.max(2)
    if r.random() < .35:
        x, y = [(r.uniform(.2, .8), r.uniform(.86, .93)), (r.uniform(.1, .2), r.uniform(.4, .6)), (r.uniform(.8, .9), r.uniform(.4, .6)), (.5, .5)][r.integers(4)]
        q = r.uniform(.035, .07) * TW
        m = np.maximum(m, 1.6 * np.clip(q + .5 - np.hypot(_xx - x * TW, _yy - y * TH), 0, 1))
    return m[..., None] * red


def inks(r):
    """A new colour for each of the four inks."""
    out = np.stack([v[r.integers(len(v))] if r.random() < .75 else v[0] for v in NEW])
    return out * (1 + .1 * r.standard_normal((4, 3)).astype(np.float32)) * r.uniform(.7, 1.3, (4, 1)).astype(np.float32)


def recolour(d, new):
    m = d.max(2, keepdims=True).clip(1e-3)
    near = np.exp(-(((d / m)[:, :, None] - OLD) ** 2).sum(3) / .06)
    near /= near.sum(2, keepdims=True) + 1e-9
    return m * (near @ new)


def move(d, sx=1., sy=1., dx=0., dy=0., turn=0.):
    """Scale the art about the middle of the tile, then shift it (in shares of the tile)."""
    m = cv2.getRotationMatrix2D((TW / 2 - .5, TH / 2 - .5), turn, 1)
    m = np.array([[sx, 0, (1 - sx) * (TW / 2 - .5)], [0, sy, (1 - sy) * (TH / 2 - .5)]]) @ np.vstack([m, [0, 0, 1]])
    m[:, 2] += (dx * TW, dy * TH)
    return cv2.warpAffine(d, m, (TW, TH), flags=cv2.INTER_LINEAR if min(sx, sy) > .8 else cv2.INTER_AREA)


def bend(d, r, much=1.):
    """A smooth random bend, for pictures that every maker draws differently."""
    k = r.normal(0, 3.2 * much, (2, 5, 4)).astype(np.float32)
    k[:, 0] = k[:, -1] = 0
    k[:, :, 0] = k[:, :, -1] = 0
    f = [cv2.resize(v, (TW, TH), interpolation=cv2.INTER_CUBIC) for v in k]
    return cv2.remap(d, _xx - .5 + f[0], _yy - .5 + f[1], cv2.INTER_LINEAR)


def weight(d, k):
    """Bolder (k > 0) or finer (k < 0) strokes."""
    if abs(k) < .15:
        return d
    e = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    f = cv2.dilate(d, e) if k > 0 else cv2.erode(d, e)
    return d + (f - d) * abs(k)
