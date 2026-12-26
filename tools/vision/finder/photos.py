"""Real photos, labelled by hand, as training or test pictures.

  python photos.py train <first file> <files> [pictures per file]    open photos and the grid photos, many random cuts each
  python photos.py surroundings                                      open photos without a tile, as backgrounds for scene.py
  python photos.py test dev 20|26|34                                 one split, scaled so that a typical face is that wide
Only the split asked for is read; training takes "open" and nothing else."""
import glob, json, math, os, sys, time
import numpy as np
from bank import HELD_OUT, ROOT, WORK
from gen import pack
from scene import cv2, expose, make_mat, Bank

REAL = ROOT + '/real'


def kind_of(answer):
    """Tile numbers of the labels to those used here: 34 any flower or joker, 35 = a face nobody can name."""
    return 35 if answer is None or answer > 38 else 34 if answer in (34, 35) else (answer - 36) * 9 + 4 if answer >= 36 else answer


def photos(split):
    for f in sorted(glob.glob(REAL + '/labels/*.json')):
        d = json.load(open(f))
        if d.get('split') != split: continue
        x = cv2.imread(f"{REAL}/{d['file']}", cv2.IMREAD_COLOR)
        if x is None: continue
        q = np.array([t['quad'] for t in d['tiles']], np.float64).reshape(-1, 4, 2)
        more = np.array([[kind_of(t.get('answer')), t.get('seen', 1.), t.get('standing', 0)] for t in d['tiles']], np.float64).reshape(-1, 3)
        yield d, x[..., ::-1].copy(), q, more


def grids():
    """The photos of the mahjong-dataset whose tile designs may be trained on: every tile of a grid, seen from above."""
    import tilebank
    fitted = np.load(WORK + '/snap/grids.npz')
    for f, (name, _, names) in tilebank.GRIDS.items():
        if name in HELD_OUT: continue
        x = np.asarray(tilebank.Image.open(tilebank.DATA + '/' + f).convert('RGB')); g = fitted[f.replace('/', '|')]; q, more = [], []
        for r, row in enumerate(names):
            for c, k in enumerate(row.split()): q.append([g[r, c], g[r, c + 1], g[r + 1, c + 1], g[r + 1, c]]); more.append([tilebank.KIND[k], 1., 0.])
        yield {'id': f, 'split': 'grid'}, x, np.array(q, np.float64), np.array(more)


def rows(q, more, w, h):
    """Corners in the picture to label rows. A face cut off by the picture's edge counts as covered by that much."""
    if len(q) == 0: return np.zeros((0, 10), np.float32)
    a, b, m = (q[:, 1] + q[:, 2] - q[:, 0] - q[:, 3]) / 4, (q[:, 2] + q[:, 3] - q[:, 0] - q[:, 1]) / 4, q.mean(1)
    g = np.stack(np.meshgrid((np.arange(8) - 3.5) / 4, (np.arange(8) - 3.5) / 4), -1).reshape(-1, 2); p = m[:, None] + g[None, :, :1] * a[:, None] + g[None, :, 1:] * b[:, None]
    share = ((p > 0) & (p < [w, h])).all(-1).mean(1); short = 2 * np.minimum(np.hypot(*a.T), np.hypot(*b.T))
    return np.column_stack([m, a, b, more[:, 0], more[:, 1] * share, short, more[:, 2]]).astype(np.float32)


def warp(x, q, M, w, h):
    """The photo and its marks after a projection M (pixel edges, not centres), averaged when it shrinks."""
    k = math.sqrt(abs(np.linalg.det((M / M[2, 2])[:2, :2])))
    if k < .6:                                                                    # shrink by averaging first
        s = max(k * 1.25, .02); y = cv2.resize(x, (max(1, round(x.shape[1] * s)), max(1, round(x.shape[0] * s))), interpolation=cv2.INTER_AREA)
        M2 = M @ np.diag([x.shape[1] / y.shape[1], x.shape[0] / y.shape[0], 1.])
    else: y, M2 = x, M
    if k < .95: y = cv2.GaussianBlur(y, (0, 0), .35)
    T = np.float64([[1, 0, -.5], [0, 1, -.5], [0, 0, 1]]); E = T @ M2 @ np.linalg.inv(T)
    a = cv2.warpPerspective(y, E, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT); m = cv2.warpPerspective(np.full(y.shape[:2], 255, np.uint8), E, (w, h))
    p = np.concatenate([q, np.ones((*q.shape[:2], 1))], 2) @ M.T if len(q) else np.zeros((0, 4, 3))
    return a, m, p[..., :2] / p[..., 2:]


def random_cut(rng, x, q, more, bank, others=(), n=600):
    """An n x n cut at a random size, turned and tilted a little, in other light."""
    H, W = x.shape[:2]; named = more[:, 0] != 35 if len(q) else np.zeros(0, bool)
    if named.any():
        wide = np.median(np.hypot(*(q[named][:, 1] + q[named][:, 2] - q[named][:, 0] - q[named][:, 3]).T) / 2)
        k = (math.exp(rng.uniform(math.log(11), math.log(48))) if rng.random() < .85 else rng.uniform(48, 115)) / wide; k = min(k, 1.35)
        at = q[named][rng.integers(named.sum())].mean(0) if rng.random() < .85 else rng.uniform(0, 1, 2) * [W, H]
    else:
        k = min(1.3, math.exp(rng.uniform(math.log(.45), math.log(1.5))) * 960 / max(H, W)); at = rng.uniform(0, 1, 2) * [W, H]
    k = max(k, .7 * n / max(H, W)); standing = len(q) and (more[:, 2] == 1).mean() > .2
    a = rng.normal(0, .1) if standing or rng.random() < .7 else rng.uniform(-math.pi, math.pi); c, s = math.cos(a), math.sin(a); flip = -1. if rng.random() < .5 else 1.
    ends = np.array([[n - (W - at[0]) * k, at[0] * k] if flip > 0 else [n - at[0] * k, (W - at[0]) * k], [n - (H - at[1]) * k, at[1] * k]]); to = np.clip(rng.uniform(ends.min(1), ends.max(1)), .04 * n, .96 * n)      # stay inside the photo if it is large enough
    M = np.array([[1, 0, to[0]], [0, 1, to[1]], [0, 0, 1]]) @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]]) @ np.array([[flip * k * math.exp(rng.normal(0, .06)), rng.normal(0, .04) * k, 0], [0, k * math.exp(rng.normal(0, .06)), 0], [*(rng.normal(0, .00018, 2) * k), 1]]) @ np.array([[1, 0, -at[0]], [0, 1, -at[1]], [0, 0, 1]])
    y, m, p = warp(x, q, M, n, n)
    if flip < 0 and len(p): p = p[:, [1, 0, 3, 2]]                                 # keep the corners clockwise
    if m.min() < 250:                                                             # beyond the photo's edge: some other surface
        if len(others) and rng.random() < .6:
            t = others[rng.integers(len(others))]; u = int(min(t.shape[:2]) * rng.uniform(.4, 1)); y0, x0 = rng.integers(t.shape[0] - u + 1), rng.integers(t.shape[1] - u + 1); t = t[y0:y0 + u, x0:x0 + u]
        else:
            if len(bank.mats) < 24: bank.mats.append(make_mat(rng, bank, False)[0])
            t = bank.mats[rng.integers(len(bank.mats))][150:750, 150:750, :3]
        t = cv2.resize(t, (n, n), interpolation=cv2.INTER_AREA if t.shape[0] > n else cv2.INTER_LINEAR); e = m[..., None].astype(np.float32) / 255; y = np.rint(y * e + t * (1 - e)).astype(np.uint8)
    z = expose(rng, y.astype(np.float32), np.zeros((n, n), np.float32), rng.uniform(.35, .95)) if rng.random() < .8 else y
    return np.ascontiguousarray(z), rows(p, more, n, n), 4


def balanced(rng, all_, count):
    """Photos with many tiles come oftener, the grids seldom, and photos without any tile make up two fifths."""
    some = [i for i, a in enumerate(all_) if (a[3][:, 0] != 35).any()]; none = [i for i in range(len(all_)) if i not in set(some)]
    p = np.array([min(math.sqrt((all_[i][3][:, 0] != 35).sum()), 6) * (.3 if all_[i][0]['split'] == 'grid' else 1) for i in some]); p /= max(p.sum(), 1e-9)
    for _ in range(count): yield int(rng.choice(some, p=p)) if some and (rng.random() < .6 or not none) else int(rng.choice(none))


if __name__ == '__main__':
    if sys.argv[1] == 'surroundings':
        out = WORK + '/assets/open'; os.makedirs(out, exist_ok=True); n = 0
        for d, x, q, more in photos('open'):
            if len(q) or d.get('view') != 'none': continue
            k = min(1, 1100 / max(x.shape[:2])); cv2.imwrite(f"{out}/{d['id']}.jpg", cv2.resize(x, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)[..., ::-1]); n += 1
        print(n, 'photos')
    elif sys.argv[1] == 'train':
        out = WORK + ('/photos-all' if not HELD_OUT else '/photos'); os.makedirs(out, exist_ok=True); all_ = list(photos('open')) + list(grids()); bank = Bank(['CC0']); bank.mats = []; others = [cv2.resize(a[1], None, fx=k, fy=k, interpolation=cv2.INTER_AREA) for a in all_ if len(a[2]) == 0 for k in [min(1, 1000 / max(a[1].shape[:2]))]]
        print(len(all_), 'open photos,', sum(len(a[2]) for a in all_), 'tiles', flush=True); n = int(sys.argv[4]) if len(sys.argv) > 4 else 300
        for k in range(int(sys.argv[2]), int(sys.argv[2]) + int(sys.argv[3])):
            rng, t = np.random.default_rng([21, k]), time.time()
            print(f'file {k}:', pack(f'{out}/{k:04d}', (random_cut(rng, *all_[i][1:], bank, others) for i in balanced(rng, all_, n))), f'tiles, {(time.time() - t) / n * 1000:.0f} ms a picture', flush=True)
    else:
        split, width = sys.argv[2], float(sys.argv[3]); out = f'{WORK}/test/{split}{sys.argv[3]}'; os.makedirs(out, exist_ok=True); made = []
        for d, x, q, more in photos(split):
            named = more[:, 0] != 35 if len(q) else np.zeros(0, bool); H, W = x.shape[:2]
            k = width / float(np.median(np.hypot(*(q[named][:, 1] + q[named][:, 2] - q[named][:, 0] - q[named][:, 3]).T) / 2)) if named.any() else 960 / max(H, W)
            k = min(k, 1.5, 1600 / max(H, W)); w, h = round(W * k), round(H * k); y, _, p = warp(x, q, np.diag([w / W, h / H, 1.]), w, h); made.append((np.ascontiguousarray(y), rows(p, more, w, h), 5))
        print(out, len(made), 'pictures', pack(out + '/0000', made), 'tiles')
