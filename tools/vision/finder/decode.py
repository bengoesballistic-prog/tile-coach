"""Turn the network's output into tiles and compare them with the truth. src/camera/reader.ts decodes the same way."""
import math
import numpy as np
from net import H0, STRIDE, W0

COLUMNS = 'x y w h angle skew score standing sure up'.split()


def decode(o, start=.1):
    """o: 11 x h x w. One row per tile: centre, size, angle (radians, 0 = upright, clockwise), skew, score, standing, how
    clear the direction of the long side is, and how clear which end is the top (all 0..1)."""
    p = 1 / (1 + np.exp(-np.clip(o[0], -30, 30))); ys, xs = np.nonzero(p > start / 2)
    order = np.argsort(-p[ys, xs], kind='stable'); ys, xs = ys[order], xs[order]
    q, s = o[:, ys, xs].astype(np.float64), p[ys, xs].astype(np.float64)
    q[1] = (xs + .5 + q[1]) * STRIDE; q[2] = (ys + .5 + q[2]) * STRIDE
    n, homes, sums, weight = 0, np.empty((len(xs), 7)), np.empty((len(xs), 10)), np.empty(len(xs))          # homes: x y cos sin reach-u reach-v score
    for i in range(len(xs)):
        dx, dy = q[1, i] - homes[:n, 0], q[2, i] - homes[:n, 1]; c, d = homes[:n, 2], homes[:n, 3]
        near = np.flatnonzero((np.abs(dx * c + dy * d) < homes[:n, 4]) & (np.abs(dy * c - dx * d) < homes[:n, 5]))
        if len(near):
            k = near[0]
            if s[i] > .5 * homes[k, 6]: sums[k] += q[1:, i] * s[i]; weight[k] += s[i]
        elif s[i] >= start:
            a = math.atan2(q[6, i], q[5, i]) / 2
            homes[n] = q[1, i], q[2, i], math.cos(a), math.sin(a), .32 * W0 * math.exp(q[3, i]) + 2, .32 * H0 * math.exp(q[4, i]) + 2, s[i]
            sums[n] = q[1:, i] * s[i]; weight[n] = s[i]; n += 1
    v = sums[:n] / weight[:n, None]; a = np.arctan2(v[:, 5], v[:, 4]) / 2; up = np.cos(a) * v[:, 7] + np.sin(a) * v[:, 8]
    a = np.where(up >= 0, a, np.where(a > 0, a - math.pi, a + math.pi))
    return np.stack([v[:, 0], v[:, 1], W0 * np.exp(v[:, 2]), H0 * np.exp(v[:, 3]), a, v[:, 6], homes[:n, 6], 1 / (1 + np.exp(-v[:, 9])), np.minimum(1, np.hypot(v[:, 4], v[:, 5])), np.minimum(1, np.abs(up))], 1)


def rows_of(lab):
    """Truth x y ax ay bx by .. as x, y, w, h, angle, skew."""
    x, y, ax, ay, bx, by = lab[:, :6].T
    ta = np.arctan2(ay, ax); k = (np.arctan2(by, bx) - math.pi / 2 - ta + math.pi) % (2 * math.pi) - math.pi
    return np.stack([x, y, 2 * np.hypot(ax, ay), 2 * np.hypot(bx, by), ta + k / 2, k], 1)


def corners(r):
    x, y, w, h, a, k = r[:6]
    A = np.array([math.cos(a - k / 2), math.sin(a - k / 2)]) * w / 2; B = np.array([-math.sin(a + k / 2), math.cos(a + k / 2)]) * h / 2
    return np.array([[x, y] - A - B, [x, y] + A - B, [x, y] + A + B, [x, y] - A + B])


def match(found, lab, least=8., reach=.35):
    """Pair found tiles with true ones, best score first. Returns for each found tile: number of its true tile, -1 = false
    alarm, -2 = lands on a tile that does not count (covered, cut off, tiny, not nameable); and which true tiles count."""
    if len(lab) == 0: return np.full(len(found), -1), np.zeros(0, bool)
    t = rows_of(lab); thick = t[:, 2] * t[:, 3] * np.cos(t[:, 5]) / np.maximum(t[:, 2], t[:, 3])
    counts = (lab[:, 7] >= .75) & (lab[:, 6] != 35) & (lab[:, 8] >= least) & (thick >= .7 * least); got = np.full(len(found), -1)
    if len(found) == 0: return got, counts
    c, s = np.cos(t[:, 4]), np.sin(t[:, 4]); dx, dy = found[:, None, 0] - t[None, :, 0], found[:, None, 1] - t[None, :, 1]
    d = np.maximum(np.abs(dx * c + dy * s) / t[:, 2], np.abs(dy * c - dx * s) / t[:, 3]); size = (found[:, 2] * found[:, 3])[:, None] / (t[:, 2] * t[:, 3])
    fits = np.where(counts & (d < reach) & (size > .5) & (size < 2), d, 9.)
    for i in np.argsort(-found[:, 6], kind='stable'):
        j = int(np.argmin(fits[i]))
        if fits[i, j] < 9: got[i] = j; fits[:, j] = 9.
        elif (d[i, ~counts] < .6).any(): got[i] = -2
    return got, counts


def turn_error(a, b):
    """Difference of two directions modulo half a turn, radians."""
    return np.abs((a - b + math.pi / 2) % math.pi - math.pi / 2)
