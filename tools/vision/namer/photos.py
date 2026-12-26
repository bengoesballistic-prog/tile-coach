"""Cut-outs of labelled real photos. 'open' ones join the training pool, 'dev' ones are only measured on.
The third split, the exam, is never read here.

  python photos.py pool 40              # 40 thousand training cut-outs of the open photos
  python photos.py measure dev net-A.pt # how many tiles of the dev photos a network names right
"""
import glob, json, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from photo import ASPECT, Stock, box_of, camera, cut_fast, cv2, wrong
from cut import pack
from answers import EITHER, FLOWER, IH, IW, JOKER, NAMES, NOTHING, ROOT, SIDEWAYS, TURNABLE, WORK

REAL = ROOT + '/real'
CLEAR, HIDDEN = .65, .4                                      # visible share above which a tile counts as readable, below which it does not


def labelled(split):
    """Photos of one split with their tiles as (centre, top edge, left edge, answer, visible share, standing)."""
    assert split in ('open', 'dev')
    out = []
    for f in sorted(glob.glob(REAL + '/labels/*.json')):
        j = json.load(open(f))
        if j['split'] != split or not j['tiles']:
            continue
        tiles = []
        for t in j['tiles']:
            q = np.array(t['quad'], float)
            tiles.append((q.mean(0), (q[1] - q[0] + q[2] - q[3]) / 2, (q[3] - q[0] + q[2] - q[1]) / 2, t['answer'], t.get('seen', 1), t.get('standing', 0)))
        out.append(dict(id=j['id'], file=f"{REAL}/{j['file']}", set=j['set'], view=j.get('view', ''), complete=j.get('complete', False), tiles=tiles))
    return out


def read(photo):
    return cv2.cvtColor(cv2.imread(photo['file'], cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION), cv2.COLOR_BGR2RGB)


def across(t):
    """Width of a tile across the line of sight: the slant only shortens one direction."""
    return max(np.linalg.norm(t[1]), np.linalg.norm(t[2]) / ASPECT)


def piece(r, st, im, x, y, w, h, angle, skew, strong):
    """Cut a box out of the photo after sending its surroundings through the camera once more."""
    k = skew / 2
    a, b = np.array([math.cos(angle - k), math.sin(angle - k)]) * w, np.array([-math.sin(angle + k), math.cos(angle + k)]) * h
    half = (np.abs(a) + np.abs(b)) / 2 + 5
    x0, y0, x1, y1 = int(x - half[0]), int(y - half[1]), int(x + half[0]) + 1, int(y + half[1]) + 1
    H, W = im.shape[:2]
    u0, v0, u1, v1 = max(0, x0), max(0, y0), min(W, x1), min(H, y1)
    if u1 - u0 < 6 or v1 - v0 < 6:
        return None
    p = im[v0:v1, u0:u1]
    if strong is not None:
        p = camera(r, st, p, w, not strong)
    return cut_fast(p, x - u0, y - v0, w, h, angle, skew)


def pool(thousands, part='90'):
    from pool import save
    r, st = np.random.default_rng(90), Stock(90)
    photos = labelled('open')
    sets = sorted({p['set'] for p in photos})
    n = int(thousands * 1000)
    X = np.lib.format.open_memmap(f'{WORK}/pool/x{part}.npy', 'w+', np.uint8, (n, IH, IW, 3))
    y, at, one, mode = np.zeros(n, np.uint8), np.full(n, -1), np.zeros(n, np.uint8), np.zeros(n, np.uint8)
    much = np.sqrt([sum(t[3] is not None and t[4] >= CLEAR for t in p['tiles']) + 1 for p in photos])
    i = 0
    while i < n:
        c = r.choice(len(photos), p=much / much.sum())
        p = photos[c]
        im = read(p)
        mid = np.median([across(t) for t in p['tiles']])
        for _ in range(4):                                   # each time from another distance
            aim = float(np.exp(r.normal(math.log(26), .36))) if r.random() < .8 else float(np.exp(r.uniform(math.log(12), math.log(60))))
            s = min(1., aim / mid)
            small = im if s > .97 else cv2.resize(im, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
            for j in r.permutation(len(p['tiles']))[:24]:
                m, a, b, k, seen, _ = p['tiles'][j]
                m, a, b = m * s, a * s, b * s
                w, h, angle, skew = box_of(a, b)
                if w < 9 or h < 9 or i >= n:
                    continue
                strong = r.random() < .45
                u = r.random()
                if u < .8 or k is None:
                    if k is None or HIDDEN < seen < CLEAR:
                        continue
                    d, e, t, q = wrong(r, a, b)
                    box, kind, what = (*(m + d[0] * a + d[1] * b), w * (1 + e[0]), h * (1 + e[1]), angle + t, skew + q), k if seen >= CLEAR else NOTHING, 0
                elif u < .87:                                # upside down or on its side
                    d, e, t, q = wrong(r, a, b)
                    x, z = m + d[0] * a + d[1] * b
                    if r.random() < .7:
                        box, kind, what = (x, z, w * (1 + e[0]), h * (1 + e[1]), angle + t + math.pi, skew + q), k if k in TURNABLE or k in EITHER else NOTHING, 1
                    else:
                        box, kind, what = (x, z, h * (1 + e[0]), w * (1 + e[1]), angle + t + math.pi / 2, -skew + q), k if k in SIDEWAYS else NOTHING, 2
                    if seen < CLEAR:
                        kind = NOTHING
                else:                                        # beside a tile, or anywhere at all
                    if u < .94 or not p['complete']:
                        t = r.uniform(0, 6.283)
                        g = r.uniform(.45, .8)
                        o = m + g * (math.cos(t) * a * r.uniform(.9, 1.6) + math.sin(t) * b)
                        turn = angle
                    else:
                        o = np.array([r.uniform(0, small.shape[1]), r.uniform(0, small.shape[0])])
                        turn = r.uniform(-math.pi, math.pi)
                    rel = [np.linalg.solve(np.stack([q[1] * s, q[2] * s], 1), o - q[0] * s) for q in p['tiles']]
                    if any(abs(v[0]) < .36 and abs(v[1]) < .38 for v in rel):
                        continue
                    box, kind, what = (*o, w * r.uniform(.8, 1.2), h * r.uniform(.8, 1.2), turn + r.normal(0, .05), skew), NOTHING, 3
                cut = piece(r, st, small, *box, strong)
                if cut is None:
                    continue
                X[i], y[i], mode[i] = pack(cut), kind, what
                if kind != NOTHING:
                    at[i], one[i] = sets.index(p['set']), (c * 31 + j) % 256 if kind in (FLOWER, JOKER) else 0
                i += 1
    save(part, X, y, at, np.array([f'photo {s}' for s in sets]), one, np.full(n, 'open'), mode)
    print(f'{n} cut-outs of {len(photos)} open photos, {len(sets)} sets')


def measure(split='dev', widths=(48, 32, 24, 20, 16), rounds=3):
    """Cut-outs of every readable tile, as large as the photo has it (at most 48 px) and shrunk to smaller sizes."""
    r, X, rows = np.random.default_rng(5), [], []
    for c, p in enumerate(labelled(split)):
        im = read(p)
        for limit in widths:
            for j, (m, a, b, k, seen, stands) in enumerate(p['tiles']):
                full = across((m, a, b))
                if k is None or seen < CLEAR or (full < limit * .92 and limit != widths[0]):
                    continue
                s = min(1., limit / full)
                if s < .97:
                    pad = (np.abs(a) + np.abs(b)) * .8 + 8 / s
                    x0, y0 = np.maximum(0, (m - pad)).astype(int)
                    x1, y1 = np.minimum([im.shape[1], im.shape[0]], m + pad).astype(int)
                    part = im[y0:y1, x0:x1]
                    small = cv2.resize(part, (max(1, round((x1 - x0) * s)), max(1, round((y1 - y0) * s))), interpolation=cv2.INTER_AREA)
                    f = np.array([small.shape[1] / (x1 - x0), small.shape[0] / (y1 - y0)])
                    m2, a2, b2 = (m - [x0, y0]) * f, a * f, b * f
                else:
                    small, m2, a2, b2 = im, m, a, b
                w, h, angle, skew = box_of(a2, b2)
                for n in range(rounds):
                    d, e, t, q = wrong(r, a2, b2) if n else (np.zeros(2), np.zeros(2), 0., 0.)
                    cut = piece(r, None, small, *(m2 + d[0] * a2 + d[1] * b2), w * (1 + e[0]), h * (1 + e[1]), angle + t, skew + q, None)
                    if cut is not None:
                        X.append(cut); rows.append((c, j, k, limit, w, h, n, stands))
    return np.stack(X), np.array(rows)


def show(split, name, log=print):
    import torch
    from ship import load
    from tests import predict
    torch.set_num_threads(1)
    x, q = measure(split)
    a, look = predict(load(name), x)
    top, photos, k = a.argmax(1), labelled(split), q[:, 2].astype(int)
    ok, exact, big = top == k, q[:, 6] == 0, q[:, 3] == 48
    log(f'{name} on {split}: {len(set(map(tuple, q[:, :2])))} readable tiles in {len(set(q[:, 0]))} photos')
    for lo, hi in ((0, 12), (12, 16), (16, 22), (22, 30), (30, 99)):
        v = big & (q[:, 4] >= lo) & (q[:, 4] < hi)           # as large as the photo has them
        if v.any():
            log(f'  face {lo}-{hi} px wide: exact box {100 * ok[v & exact].mean():5.1f} %, box as the finder has it {100 * ok[v & ~exact].mean():5.1f} % of {(v & exact).sum()} tiles; called nothing {100 * (top[v] == NOTHING).mean():.1f} %')
    for limit in (32, 24, 20, 16):
        v = q[:, 3] == limit
        if v.any():
            log(f'  shrunk to {limit} px: {100 * ok[v].mean():.1f} % of {(v & exact).sum()} tiles')
    for c, p in enumerate(photos):
        v = big & (q[:, 0] == c)
        if v.any():
            log(f"  {p['id'][:18]:18} {p['set'][:14]:14} {p['view']:5} {np.median(q[v, 4]):3.0f} px {100 * ok[v].mean():5.1f} % of {len(set(q[v, 1])):2d}  " + ' '.join(sorted({f'{NAMES[i]}>{NAMES[j]}' for i, j in zip(k[v & ~ok], top[v & ~ok])})[:16]))
    return x, q, a, look


if __name__ == '__main__':
    if sys.argv[1] == 'pool':
        pool(float(sys.argv[2]))
    else:
        show(sys.argv[2], sys.argv[3])
