"""Pictures for training: cuts of 448 x 448 at the size the finder works on, with what it should say about them."""
import ctypes, glob, multiprocessing, os, subprocess
import numpy as np
from bank import WORK                                     # also puts OpenCV on the path
import cv2

N, GRID, LONG = 448, 56, 960
HERE = os.path.dirname(os.path.abspath(__file__))
SAME_UPSIDE_DOWN = (10, 12, 13, 14, 16, 17, 18, 19, 21, 22, 25, 26, 33, 34, 35)   # 2 4 5 6 8 9 bamboo, 1 2 4 5 8 9 dots, white dragon; flowers vary
LEAST = 7.                                                # a face with a shorter side than this (pixels) is neither asked for nor punished


def fast():
    so = HERE + '/fast.so'
    if not os.path.exists(so) or os.path.getmtime(so) < os.path.getmtime(HERE + '/fast.c'):
        subprocess.run(['gcc', '-O3', '-march=native', '-shared', '-fPIC', '-o', so, HERE + '/fast.c', '-lm'], check=True)
    lib, p, i = ctypes.CDLL(so), ctypes.c_void_p, ctypes.c_int
    lib.targets.argtypes, lib.targets.restype = [p, i, i, ctypes.c_float, p, p, p, p, p, p], None
    lib.shrink.argtypes, lib.shrink.restype = [p, ctypes.c_long, i, i, i, i, i, p, p], None
    return lib


LIB = fast()
EITHER = np.zeros(64, np.uint8); EITHER[list(SAME_UPSIDE_DOWN)] = 1


def targets(lab, n=GRID, least=LEAST):
    lab = np.ascontiguousarray(lab, np.float32); out = [np.empty(s, np.float32) for s in ((n, n), (9, n, n), (n, n), (n, n), (3, n, n))]
    LIB.targets(lab.ctypes.data, len(lab), n, least, EITHER.ctypes.data, *(a.ctypes.data for a in out))
    return out


def shrink(x, tw, th, pw, ph):
    """x averaged down to tw x th in a picture of pw x ph with repeated edges, exactly as the reader does it."""
    h, w = x.shape[:2]; n = max(pw, ph); out, tmp = np.empty((n, n, 3), np.uint8), np.empty(3 * w + 8, np.float32); x = x if x.flags.c_contiguous or x.strides[1:] == (3, 1) else np.ascontiguousarray(x)
    LIB.shrink(x.ctypes.data, x.strides[0], w, h, tw, th, n, tmp.ctypes.data, out.ctypes.data)
    return out[:ph, :pw]


class Frames:
    """Pictures on disk as gen.py writes them. refresh() picks up new files and forgets those that were taken away."""
    def __init__(self, folder):
        self.folder, self.have, self.names, self.z, self.at = folder, set(), [], [], []
        self.refresh()

    def refresh(self):
        now = [f for f in sorted(glob.glob(self.folder + '/*.npz')) if not f.endswith('.part.npz')]
        if self.have != set(now):
            old = dict(zip(self.names, self.z)); self.names, self.z, self.at, self.have = [], [], [], set(now)
            for f in now:
                z = old.get(f)
                if z is None: z = dict(np.load(f)); z['jpg'] = np.memmap(f[:-4] + '.jpgs', np.uint8, 'r')
                self.names.append(f); self.z.append(z); self.at += [(len(self.z) - 1, i) for i in range(len(z['at']) - 1)]
        return self

    def __len__(self):
        return len(self.at)

    def __getitem__(self, j):
        k, i = self.at[j]; z = self.z[k]
        return cv2.imdecode(np.array(z['jpg'][z['at'][i]:z['at'][i + 1]]), cv2.IMREAD_COLOR_RGB), z['lab'][z['lat'][i]:z['lat'][i + 1]]


def cut(x, lab, rng, zoom=(.8, 1.22), n=N):
    """One n x n cut at about the size the finder sees, mirrored half of the time."""
    h, w = x.shape[:2]; s = min(1, LONG / max(w, h)) * float(np.exp(rng.uniform(*np.log(zoom)))); side = n / s
    good = np.flatnonzero((lab[:, 7] >= .75) & (lab[:, 6] != 35)) if len(lab) else []
    if len(good) and rng.random() < .8:                                          # most cuts hold a tile somewhere
        g = lab[good]; rare = (g[:, 6] == 33) | ((g[:, 9] == 1) & (np.hypot(g[:, 4], g[:, 5]) > 1.5 * np.hypot(g[:, 2], g[:, 3]))); p = 1 + 7. * rare       # white dragons, and tiles that stand on their long edge
        q = lab[good[rng.choice(len(good), p=p / p.sum())]]; x0, y0 = q[0] - rng.uniform(.05, .95) * side, q[1] - rng.uniform(.05, .95) * side
    else:
        x0, y0 = rng.uniform(0, max(1, w - side)), rng.uniform(0, max(1, h - side))
    x0, y0 = int(max(0, min(x0, w - side))), int(max(0, min(y0, h - side))); x1, y1 = min(w, round(x0 + side)), min(h, round(y0 + side))
    tw, th = min(n, round((x1 - x0) * s)), min(n, round((y1 - y0) * s)); sx, sy = tw / (x1 - x0), th / (y1 - y0)
    a = shrink(x[y0:y1, x0:x1], tw, th, n, n) if s <= 1 or tw < n or th < n else cv2.resize(x[y0:y1, x0:x1], (tw, th), interpolation=cv2.INTER_LINEAR)
    q = lab.copy()
    if len(q):
        q[:, 0] = (q[:, 0] - x0) * sx; q[:, 1] = (q[:, 1] - y0) * sy; q[:, [2, 4]] *= sx; q[:, [3, 5]] *= sy; q[:, 8] = 2 * np.minimum(np.hypot(q[:, 2], q[:, 3]), np.hypot(q[:, 4], q[:, 5]))
        q = q[(q[:, 0] > -80) & (q[:, 1] > -80) & (q[:, 0] < n + 80) & (q[:, 1] < n + 80)]
    if rng.random() < .04: a = np.repeat(a.mean(2, keepdims=True).astype(np.uint8), 3, 2)       # some cameras and some light show no colour
    if rng.random() < .5: a = cv2.flip(a, 1); q[:, 0] = n - q[:, 0]; q[:, [3, 4]] *= -1
    return a, q


class Feed:
    """Mixes cuts of many pictures in a process of its own. sources: [(Frames, share, cuts per picture)]."""
    SHAPES = ((N, N, 3), (GRID, GRID), (9, GRID, GRID), (GRID, GRID), (GRID, GRID), (3, GRID, GRID))

    def __init__(self, sources, batch, seed=0, hold=600, slots=4):
        c = multiprocessing.get_context('fork'); self.sources, self.batch, self.rng, self.hold = sources, batch, np.random.default_rng(seed), hold
        self.slots = [[np.frombuffer(c.RawArray('b', batch * int(np.prod(s)) * (1 if i == 0 else 4)), np.uint8 if i == 0 else np.float32).reshape(batch, *s) for i, s in enumerate(self.SHAPES)] for _ in range(slots)]
        self.free, self.full, self.last = c.SimpleQueue(), c.SimpleQueue(), None
        for i in range(slots): self.free.put(i)
        self.job = c.Process(target=self.work, daemon=True); self.job.start()

    def more(self):
        share = np.array([s[1] for s in self.sources]); src, _, per = self.sources[self.rng.choice(len(share), p=share / share.sum())]
        x, lab = src[int(self.rng.integers(len(src)))]
        return [(a.copy(), *targets(q)) for a, q in (cut(x, lab, self.rng) for _ in range(per))]

    def work(self):
        cv2.setNumThreads(1); pool, k = [], 0
        while True:
            while len(pool) < min(self.hold, 150 + 2 * k * self.batch): pool += self.more()           # grows while training runs
            slot = self.free.get()
            for b in range(self.batch):
                i = int(self.rng.integers(len(pool))); pool[i], pool[-1] = pool[-1], pool[i]
                for a, v in zip(self.slots[slot], pool.pop()): a[b] = v
            self.full.put(slot); k += 1
            if k % 200 == 0:
                for s in self.sources: s[0].refresh()

    def next(self):
        """The next batch; the arrays stay valid until the following call."""
        if self.last is not None: self.free.put(self.last)
        self.last = self.full.get()
        return self.slots[self.last]

    def close(self):
        self.job.kill()
