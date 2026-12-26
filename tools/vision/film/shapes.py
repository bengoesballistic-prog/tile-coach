"""Meshes for the test films: tiles, hands, people and the things that stand on a table. Millimetres.

A mesh is (corners n x 8: place, normal, texture place; triangles m x 4: three corners and a material slot).
Triangles run anticlockwise seen from outside.
"""
import math
import numpy as np


def join(*meshes):
    """Several meshes as one. A mesh may come as (mesh, slot) to move it to another material slot."""
    corners, faces, at = [], [], 0
    for m in meshes:
        slot = None
        if isinstance(m[1], int):
            m, slot = m
        v, f = m
        f = f.copy()
        f[:, :3] += at
        if slot is not None:
            f[:, 3] = slot
        corners.append(v); faces.append(f); at += len(v)
    return np.concatenate(corners).astype(np.float32), np.concatenate(faces).astype(np.int32)


def placed(mesh, R=None, t=(0, 0, 0), scale=1.):
    v = mesh[0].copy()
    v[:, :3] *= scale
    if R is not None:
        v[:, :3] = v[:, :3] @ np.asarray(R).T; v[:, 3:6] = v[:, 3:6] @ np.asarray(R).T
    v[:, :3] += np.asarray(t, float)
    return v, mesh[1]


def turn(axis, a):
    c, s = math.cos(a), math.sin(a)
    return np.array({'x': [[1, 0, 0], [0, c, -s], [0, s, c]], 'y': [[c, 0, s], [0, 1, 0], [-s, 0, c]], 'z': [[c, -s, 0], [s, c, 0], [0, 0, 1]]}[axis], float)


def outline(w, h, r, n=3):
    """Rounded rectangle, anticlockwise: the middle of each corner's arc and the direction to the edge."""
    mid, way = [], []
    for k, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        for i in range(n + 1):
            a = (k + i / n) * math.pi / 2
            mid.append((sx * (w / 2 - r), sy * (h / 2 - r))); way.append((math.cos(a), math.sin(a)))
    return np.array(mid), np.array(way)


def prism(w, h, r, profile, n=3, art=True):
    """A rounded bar along z. profile: (inset, z, tilt, slot of the band below) from the front to the back."""
    mid, way = outline(w, h, r, n)
    m, v, f = len(mid), [], []
    uv = lambda p: np.column_stack([p[:, 0] / w + .5, .5 - p[:, 1] / h])
    for inset, z, tilt, _ in profile:
        p = mid + way * (r - inset)
        v.append(np.column_stack([p, np.full(m, z), way * math.cos(tilt), np.full(m, math.sin(tilt)), uv(p)]))
    for i, (*_, slot) in enumerate(profile[:-1]):
        if slot is None:
            continue                                                             # a seam: same place, other colour
        a, b = i * m, (i + 1) * m
        for j in range(m):
            k = (j + 1) % m
            f += [(a + j, b + j, b + k, slot), (a + j, b + k, a + k, slot)]
    at = len(profile) * m
    for z, side, ring, slot in ((profile[0][1], 1, 0, profile[0][3]), (profile[-1][1], -1, (len(profile) - 1) * m, profile[-2][3])):
        v.append(np.array([[0, 0, z, 0, 0, side, .5, .5]]))
        rim = v[ring // m].copy(); rim[:, 3:6] = (0, 0, side); v.append(rim)      # the flat part keeps a flat normal
        for j in range(m):
            k = (j + 1) % m
            f.append((at, at + 1 + j, at + 1 + k, slot) if side > 0 else (at, at + 1 + k, at + 1 + j, slot))
        at += m + 1
    return np.concatenate(v).astype(np.float32), np.array(f, np.int32)


def tile(w, h, d, r, bevel, light):
    """Art in slot 0, the light half in slot 1, the coloured half in slot 2. `light` is the light share of the depth."""
    q, b = math.pi / 4, bevel
    seam = d / 2 - d * light if light < 1 else -d / 2 + b * 1.01
    return prism(w, h, r, [(b, d / 2, math.pi / 2 * .75, 0), (b * .29, d / 2 - b * .29, q, 0), (0, d / 2 - b, 0, 1), (0, seam, 0, None),
                           (0, seam, 0, 2), (0, -d / 2 + b, 0, 2), (b * .29, -d / 2 + b * .29, -q, 2), (b, -d / 2, -math.pi / 2 * .75, 2)])


def bar(w, h, d, r=1.5, bevel=1.):
    """A block with soft edges, all in slot 0; its top looks along z."""
    q, b = math.pi / 4, bevel
    return prism(w, h, r, [(b, d / 2, math.pi / 2 * .75, 0), (b * .29, d / 2 - b * .29, q, 0), (0, d / 2 - b, 0, 0), (0, -d / 2 + b, 0, 0),
                           (b * .29, -d / 2 + b * .29, -q, 0), (b, -d / 2, -math.pi / 2 * .75, 0)])


BOX = np.array([(0, 2, 1), (1, 2, 3), (4, 5, 6), (5, 7, 6), (0, 1, 4), (1, 5, 4), (2, 6, 3), (3, 6, 7), (0, 4, 2), (2, 4, 6), (1, 3, 5), (3, 7, 5)])


def box(w, h, d):
    """Twelve triangles, for shadows."""
    v = np.array([[x, y, z] for z in (-.5, .5) for y in (-.5, .5) for x in (-.5, .5)]) * [w, h, d]
    return np.column_stack([v, v / np.linalg.norm(v, axis=1, keepdims=True), np.zeros((8, 2))]).astype(np.float32), np.column_stack([BOX, np.zeros(12, int)]).astype(np.int32)


def sheet(w, h, n, m, size=1000.):
    """A flat n x m grid facing up; the texture repeats every `size` millimetres."""
    x, y = np.meshgrid(np.linspace(-w / 2, w / 2, n + 1), np.linspace(-h / 2, h / 2, m + 1))
    x, y = x.ravel(), y.ravel()
    v = np.column_stack([x, y, np.zeros((len(x), 3)), np.ones(len(x)), x / size + .5, .5 - y / size])
    i = (np.arange(m)[:, None] * (n + 1) + np.arange(n)).ravel()
    s = np.zeros(len(i), int)
    return v.astype(np.float32), np.concatenate([np.column_stack([i, i + 1, i + n + 2, s]), np.column_stack([i, i + n + 2, i + n + 1, s])]).astype(np.int32)


def spun(profile, n=28, slots=None):
    """A surface of revolution about z. profile: (radius, z) from the outside bottom over the rim to the inside."""
    p = np.array(profile, float)
    d = np.gradient(p, axis=0); d /= np.linalg.norm(d, axis=1, keepdims=True) + 1e-9
    a = np.arange(n) / n * 2 * math.pi
    v = np.concatenate([np.column_stack([r * np.cos(a), r * np.sin(a), np.full(n, z), dy * np.cos(a), dy * np.sin(a), np.full(n, -dx), a / 6.283, np.full(n, i / len(p))])
                        for i, ((r, z), (dx, dy)) in enumerate(zip(p, d))])
    f = []
    for i in range(len(p) - 1):
        for j in range(n):
            k = (j + 1) % n; A, B = i * n, (i + 1) * n; s = slots[i] if slots else 0
            f += [(A + j, A + k, B + k, s), (A + j, B + k, B + j, s)]
    return v.astype(np.float32), np.array(f, np.int32)


# --- soft bodies: a distance field turned into a mesh ------------------------------------------------------------------
def smooth(a, b, k):
    h = np.clip(.5 + .5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def bone(p, a, b, ra, rb):
    """Distance to a limb from a to b that changes its thickness."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = b - a; t = np.clip(((p - a) @ d) / max(d @ d, 1e-9), 0, 1)
    return np.linalg.norm(p - a - t[..., None] * d, axis=-1) - (ra + (rb - ra) * t)


def ball(p, c, r):
    """An ellipsoid, near enough."""
    q = (p - np.asarray(c, float)) / np.asarray(r, float)
    n = np.linalg.norm(q, axis=-1)
    return (n - 1) * np.min(r) * (.5 + .5 * np.minimum(n, 1.5))


def skin(field, lo, hi, cell, slot=None):
    """Surface nets: one corner per cell that the surface crosses, joined over the grid's edges."""
    lo, hi = np.array(lo, float), np.array(hi, float)
    n = np.ceil((hi - lo) / cell).astype(int) + 1
    g = np.stack(np.meshgrid(*[lo[i] + np.arange(n[i]) * cell for i in range(3)], indexing='ij'), -1)
    f = field(g)
    inside = f < 0
    corner = [(i, j, k) for i in (0, 1) for j in (0, 1) for k in (0, 1)]
    cut = lambda c: inside[c[0]:n[0] - 1 + c[0], c[1]:n[1] - 1 + c[1], c[2]:n[2] - 1 + c[2]]
    many = sum(cut(c).astype(np.int8) for c in corner)
    cells = np.argwhere((many > 0) & (many < 8))
    total, hits = np.zeros((len(cells), 3)), np.zeros(len(cells))
    for a in corner:
        for axis in range(3):
            if a[axis]:
                continue
            b = list(a); b[axis] = 1
            i, j = cells + a, cells + b
            fi, fj = f[tuple(i.T)], f[tuple(j.T)]
            on = (fi < 0) != (fj < 0)
            t = np.where(on, fi / np.where(on, fi - fj, 1), 0)
            p = i + 0.; p[:, axis] += t
            total += p * on[:, None]; hits += on
    v = lo + total / hits[:, None] * cell
    number = np.full(n, -1); number[tuple(cells.T)] = np.arange(len(cells))
    faces = []
    for axis in range(3):
        u, w = (axis + 1) % 3, (axis + 2) % 3
        s0 = [slice(None)] * 3; s1 = [slice(None)] * 3; s0[axis] = slice(0, -1); s1[axis] = slice(1, None)
        a, b = inside[tuple(s0)], inside[tuple(s1)]
        for flip, on in ((False, a & ~b), (True, ~a & b)):
            e = np.argwhere(on); e = e[(e[:, u] > 0) & (e[:, w] > 0)]
            q = []
            for du, dw in ((-1, -1), (0, -1), (0, 0), (-1, 0)):
                c = e.copy(); c[:, u] += du; c[:, w] += dw; q.append(number[tuple(c.T)])
            q = np.stack(q, 1); q = q[(q >= 0).all(1)]
            if flip: q = q[:, ::-1]
            faces += [q[:, [0, 1, 2]], q[:, [0, 2, 3]]]
    faces = np.concatenate(faces)
    e = cell * .4
    nrm = np.stack([field(v + np.eye(3)[i] * e) - field(v - np.eye(3)[i] * e) for i in range(3)], 1)
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-9
    s = np.zeros(len(faces), int) if slot is None else slot(v[faces].mean(1))
    uv = np.column_stack([v[:, 0] + v[:, 2] * .7, v[:, 1] - v[:, 2] * .3]) / 100
    return np.column_stack([v, nrm, uv]).astype(np.float32), np.column_stack([faces, s]).astype(np.int32)


# --- hands. Wrist at the origin, fingers along +y, back of the hand up (+z), thumb at -x: a right hand, palm down.
KNUCKLES = np.array([[-27, 90, 2], [-8, 95, 4], [11, 91, 2], [28, 82, -2]], float)
BONES = [(43, 25, 21), (47, 29, 22), (43, 27, 22), (34, 20, 19)]
GRIPS = {
    # bend of the three joints of index, middle, ring and little finger, their spread, then the thumb
    'rest': ([(28, 34, 18), (32, 38, 20), (36, 42, 22), (38, 44, 24)], (7, 1, -5, -12), (34, 24, 16, 22)),
    'open': ([(16, 20, 10), (18, 22, 12), (22, 26, 14), (24, 28, 16)], (9, 2, -6, -14), (30, 34, 6, 10)),
    'pinch': ([(52, 40, 14), (54, 44, 16), (58, 52, 26), (62, 56, 30)], (5, 1, -4, -9), (62, 16, 20, 18)),
    'press': ([(38, 24, 8), (40, 28, 10), (44, 38, 18), (46, 42, 22)], (4, 1, -3, -7), (44, 18, 14, 12)),
}


def hand(grip, girth=1., left=False, cell=3.8):
    """One hand in one grip. Skin in slot 0, nails in slot 1. Also gives the point between the fingertips."""
    bends, spreads, thumb = GRIPS[grip]
    limbs, tips = [], []
    for k in range(4):
        way, p, side, chain, down = turn('z', math.radians(spreads[k])), KNUCKLES[k].copy(), [], [], 0
        for bend, length in zip(bends[k], BONES[k]):
            down += math.radians(bend)
            q = p + way @ np.array([0, math.cos(down), -math.sin(down)]) * length
            chain.append((p.copy(), q)); p = q
        r = np.array([9.6, 8.6, 7.8, 6.6]) * girth * (1 if k < 3 else .87)
        limbs.append([(a, b, r[i], r[i + 1]) for i, (a, b) in enumerate(chain)])
        tips.append((chain[-1], down, way, r[3]))
    out, fold, bend1, bend2 = (math.radians(a) for a in thumb)
    way = turn('z', out) @ turn('y', -fold)
    p, down, chain = np.array([-24., 24, -6]), .25, []
    for length, bend in ((46, 0), (32, bend1), (26, bend2)):
        down += bend * .5
        q = p + turn('z', -bend * .8 if length < 46 else 0) @ way @ np.array([0, math.cos(down), -math.sin(down)]) * length
        chain.append((p.copy(), q)); p = q
    r = np.array([13, 11, 10, 8]) * girth
    limbs.append([(a, b, r[i], r[i + 1]) for i, (a, b) in enumerate(chain)])

    def field(p):
        palm = smooth(bone(p, (-17, 26, -2), (-20, 84, 0), 14 * girth, 12 * girth), bone(p, (14, 24, -4), (17, 80, -2), 14 * girth, 11.5 * girth), 14)
        palm = smooth(palm, bone(p, (0, 20, -2), (-3, 88, 2), 14 * girth, 11 * girth), 12)
        palm = smooth(palm, bone(p, (0, 0, 0), (0, 24, -1), 21.5 * girth, 19 * girth), 22)
        d = palm
        for limb in limbs:
            f = None
            for a, b, ra, rb in limb:
                g = bone(p, a, b, ra, rb); f = g if f is None else smooth(f, g, 3)
            d = np.minimum(d, smooth(palm, f, 10))
        return d

    ends = np.array([q for limb in limbs for a, b, *_ in limb for q in (a, b)] + [(-34, -14, -22), (34, 30, 22)])
    mesh = skin(field, ends.min(0) - 16, ends.max(0) + 16, cell)
    nails = []
    for (a, b), down, way, r in tips + [(chain[-1], down, way, r[3])]:
        y = (b - a) / np.linalg.norm(b - a); z = way @ np.array([0, math.sin(down), math.cos(down)]); z -= y * (z @ y); z /= np.linalg.norm(z); x = np.cross(y, z)
        disc = spun([(0.01, 1.5), (r * .45, 1.35), (r * .72, .7), (r * .8, -.4)][::-1], 10)
        nails.append((placed((disc[0] * np.array([1, 1.25, 1, 1, 1, 1, 1, 1], np.float32), disc[1]), np.column_stack([x, y, z]), b - y * r * .1 + z * (r * .93)), 1))
    mesh = join(mesh, *nails)
    tips = np.array([b for (_, b), *_ in tips] + [chain[-1][1]])
    meet = (tips[4] + (tips[0] + tips[1]) / 2) / 2                                # where thumb and fingers close on a tile
    return (mirrored(mesh) if left else mesh), meet


def mirrored(mesh):
    v, f = mesh[0].copy(), mesh[1].copy()
    v[:, 0] *= -1; v[:, 3] *= -1
    return v, f[:, [0, 2, 1, 3]]


def limb(length, ra, rb, rng, folds=0., n=18, rings=14):
    """A sleeve or a bare forearm from the origin along +y."""
    a = np.arange(n) / n * 2 * math.pi
    t = np.linspace(0, 1, rings)
    bumps = sum(np.sin(a[None] * k + t[:, None] * rng.uniform(4, 22) + rng.uniform(0, 6.3)) * rng.uniform(.3, 1) for k in (0, 1, 1, 2, 3)) * folds
    r = (ra + (rb - ra) * t)[:, None] * (1 + bumps)
    x, z, y = r * np.cos(a), r * np.sin(a), np.repeat(t[:, None] * length, n, 1)
    p = np.stack([x, y, z], -1)
    du = np.roll(p, -1, 1) - np.roll(p, 1, 1); dv = np.gradient(p, axis=0)
    nrm = np.cross(dv, du); nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True) + 1e-9
    nrm *= np.sign((nrm * np.stack([np.cos(a), np.zeros(n), np.sin(a)], -1)).sum(-1, keepdims=True))
    v = np.concatenate([p, nrm, np.stack([np.repeat(a[None] / 6.283 * 2 * math.pi * max(ra, rb) / 100, rings, 0), y / 100], -1)], -1).reshape(-1, 8)
    f = []
    for i in range(rings - 1):
        for j in range(n):
            k = (j + 1) % n; A, B = i * n, (i + 1) * n
            f += [(A + j, B + k, A + k, 0), (A + j, B + j, B + k, 0)]
    at = len(v); caps = []
    for ring, side in ((0, -1), (rings - 1, 1)):
        c = np.array([[0, t[ring] * length, 0, 0, side, 0, 0, 0]]); rim = v[ring * n:(ring + 1) * n].copy(); rim[:, 3:6] = (0, side, 0)
        caps += [c, rim]
        for j in range(n):
            k = (j + 1) % n; f.append((at, at + 1 + j, at + 1 + k, 0) if side < 0 else (at, at + 1 + k, at + 1 + j, 0))
        at += n + 1
    return np.concatenate([v] + caps).astype(np.float32), np.array(f, np.int32)


def person(rng, cell=14., head_too=True):
    """Trunk, neck and head of somebody at the table, looking along +y, shoulders at the origin's height.
    Clothes in slot 0, skin in slot 1, hair in slot 2, eyes and brows in slot 3. Also says how wide the shoulders are."""
    wide, deep = rng.uniform(165, 205), rng.uniform(95, 135)
    nod = math.radians(rng.uniform(8, 32)); long = rng.random() < .5
    base = np.array([0, 35, 85.]); R = turn('x', -nod)
    face = lambda p: (p - base) @ R                                              # into the head's own frame

    def trunk(p):
        d = bone(p, (-wide * .8, 0, -20), (wide * .8, 0, -20), 58, 58)
        d = smooth(d, ball(p, (0, 10, -190), (wide * .95, deep, 260)), 70)
        return smooth(d, bone(p, (0, 5, -10), (0, 25, 60), 56, 50), 30)

    def head(p):
        q = face(p)
        d = smooth(ball(q, (0, 10, 95), (76, 92, 100)), ball(q, (0, 28, 45), (56, 66, 62)), 40)
        d = smooth(d, bone(q, (0, -15, -60), (0, 0, 40), 50, 48), 25)
        d = smooth(d, bone(q, (0, 98, 82), (0, 114, 56), 8, 13), 14)                 # nose
        return smooth(d, np.minimum(ball(q, (-78, -2, 78), (10, 20, 32)), ball(q, (78, -2, 78), (10, 20, 32))), 6)

    def hair(p):
        q = face(p)
        d = ball(q, (0, -4, 104), (85, 101, 101))
        if long: d = smooth(d, bone(q, (0, -46, 90), (0, -52, -40), 76, 62), 40)
        return np.maximum(d, -ball(q, (0, 104, 52), (66, 78, 88)))                    # the face stays free

    if not head_too:
        return join((skin(lambda p: smooth(bone(p, (-wide * .8, 0, -20), (wide * .8, 0, -20), 58, 58), ball(p, (0, 10, -190), (wide * .95, deep, 260)), 70),
                          (-wide - 70, -160, -330), (wide + 70, 170, 60), cell * 1.5), 0)), wide
    parts = [(skin(trunk, (-wide - 70, -160, -330), (wide + 70, 170, 60), cell * 1.5), 0),
             (skin(head, (-110, -110, -10), (110, 210, 330), cell * .7), 1), (skin(hair, (-120, -170, -30), (120, 200, 340), cell * .9), 2)]
    for sx in (-1, 1):
        at = base + R @ np.array([sx * 31, 93., 96])
        eye = skin(lambda p: ball(p, (0, 0, 0), (12, 6, 5)), (-16, -10, -10), (16, 10, 10), 2.5)
        brow = skin(lambda p: bone(p, (-14 * sx, 0, 0), (13 * sx, 0, 4), 3.4, 2.4), (-22, -8, -8), (22, 8, 12), 2.5)
        parts += [(placed(eye, R, at), 3), (placed(brow, R, at + R @ np.array([0, 3., 17])), 3)]
    mouth = skin(lambda p: ball(p, (0, 0, 0), (22, 5, 4.5)), (-26, -9, -9), (26, 9, 9), 3)
    parts.append((placed(mouth, R, base + R @ np.array([0, 91., 30])), 3))
    return join(*parts), wide


def cup(r, height, wall=2.5, fill=.8):
    """Slot 0 the cup, slot 1 the drink."""
    c = spun([(0.01, 0), (r * .7, 0), (r * .74, 1), (r * .93, height * .5), (r, height - 1), (r - wall * .4, height), (r - wall, height - 1), (r * .93 - wall, height * .5)])
    d = spun([(r * .97 - wall, height * fill), (0.01, height * fill)], slots=[1])
    d[0][:, 3:6] = (0, 0, 1)
    return join(c, d)


def drawn_out(profile, length):
    """A cross-section (y, z), anticlockwise seen from +x, drawn out along x. The last point must see all others."""
    p = np.array(profile, float); n = len(p); v, f = [], []
    for i in range(n):
        a, b = p[i], p[(i + 1) % n]; d = b - a; m = np.array([0, d[1], -d[0]]) / (np.linalg.norm(d) + 1e-9)
        at = len(v)
        for x, q, u in ((-length / 2, a, 0), (length / 2, a, 1), (length / 2, b, 1), (-length / 2, b, 0)):
            v.append([x, *q, *m, u * length / 300, q.sum() / 300])
        f += [(at, at + 2, at + 1, 0), (at, at + 3, at + 2, 0)]
    for x, side in ((-length / 2, -1), (length / 2, 1)):
        at = len(v); v += [[x, *q, side, 0, 0, q[0] / 300, q[1] / 300] for q in p]
        f += [(at + n - 1, at + i, at + i + 1, 0) if side > 0 else (at + n - 1, at + i + 1, at + i, 0) for i in range(n - 2)]
    return np.array(v, np.float32), np.array(f, np.int32)
