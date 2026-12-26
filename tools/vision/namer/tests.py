"""Test cut-outs of the real sets, each at five sizes, and what they are measured for: names, refusals and looks."""
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from answers import ANSWERS, BIRD, EITHER, FLOWER, JOKER, NAMES, NOTHING, RED_FIVE, SIDEWAYS, TURNABLE, WHITE, WORK
from folds import FOLDS, base

WIDTHS = (16, 20, 24, 32, 48)
FILE = WORK + '/tests.npz'


def build():
    """Every real tile once at every size, photographed with others of its set, and boxes that hold no readable tile."""
    from photo import Stock, cut_fast, scene
    from pool import Bank, boxes
    bank, st, r = Bank(), Stock(99), np.random.default_rng(77)
    X, face, width, y = [], [], [], []
    for w in WIDTHS:
        for c, name in enumerate(bank.sets):
            if '+' in str(name) or str(name)[0] == 'D':
                continue
            todo = list(r.permutation(bank.members[c]))
            while todo:
                used = []

                def pick():
                    f = int(todo.pop()) if todo else int(r.choice(bank.members[c]))
                    used.append(f)
                    return np.asarray(bank.X[f]), f
                p, tiles, sunk = scene(r, st, pick, w)
                done = set()
                for box, k, f, mode in boxes(r, tiles, lambda f: int(bank.y[f]), np.array([p.shape[1], p.shape[0]]), sunk):
                    X.append(cut_fast(p, *box)); face.append(f); width.append(w); y.append(k)
                    if mode in (0, 6):
                        done.add(f)
                todo += [f for f in used if f not in done]   # tiles that were turned or half covered come again
    np.savez(FILE, x=np.stack(X), face=np.array(face), width=np.array(width), y=np.array(y, np.uint8))
    print(len(X), 'test cut-outs')


def predict(m, x, bs=1024):
    import torch
    import torch.nn.functional as F
    from cut import normalise
    a, l = [], []
    m.eval()
    with torch.no_grad(), torch.autocast('cpu', dtype=torch.bfloat16):
        for i in range(0, len(x), bs):
            p, q = m(normalise(torch.from_numpy(np.asarray(x[i:i + bs])).permute(0, 3, 1, 2).float() / 255).contiguous(memory_format=torch.channels_last))
            a.append(p.float()); l.append(F.normalize(q.float(), dim=1))
    return torch.cat(a).numpy(), torch.cat(l).numpy()


def held_out(fold):
    """The tests of one design family: pictures, answers, widths, set names, face numbers."""
    z, b = np.load(FILE), np.load(WORK + '/faces.npz')
    s = np.array([base(v) for v in b['s']])[z['face']]
    q = np.isin(s, FOLDS[fold][1])
    return z['x'][q], z['y'][q].astype(int), z['width'][q], s[q], b['one'][z['face'][q]]


def corrections(top, look, y, s, one, r, limits=np.arange(.3, .99, .02), rounds=5):
    """In every set, remember the look of one picture of each wrongly read kind. How many other mistakes does that
    mend, and how many right answers does it spoil? Returns rows of (limit, mistakes left before, mended, right before, spoilt)."""
    out = np.zeros((len(limits), 4))
    for _ in range(rounds):
        for c in np.unique(s):
            q = np.where(s == c)[0]
            wrong = q[top[q] != y[q]]
            keep = [wrong[y[wrong] == k][r.integers((y[wrong] == k).sum())] for k in np.unique(y[wrong])]
            if not keep:
                continue
            rest = np.setdiff1d(q, keep)
            sim = look[rest] @ look[keep].T
            best, val = np.argmax(sim, 1), sim.max(1)
            was = top[rest] == y[rest]
            fixed = y[keep][best] == y[rest]
            for i, t in enumerate(limits):
                use = val >= t
                out[i] += ((~was).sum(), (use & ~was & fixed).sum(), was.sum(), (use & was & ~fixed).sum())
    return np.concatenate([limits[:, None], out / rounds], 1)


def report(m, fold, log=print):
    x, y, w, s, one = held_out(fold)
    a, look = predict(m, x)
    return judge(a, look, y, w, s, one, fold, log)


def judge(a, look, y, w, s, one, title, log=print):
    top, good = a.argmax(1), y != NOTHING
    plain = good & (y < FLOWER) & (y != BIRD)
    groups = {'all': good, 'plain': plain, 'bird': y == BIRD, 'flower': y == FLOWER, 'joker': y == JOKER, 'red five': (y >= RED_FIVE) & good, 'refused': ~good}
    log(f'{title}: ' + ' '.join(f'{v:>6}' for v in ('px', *WIDTHS, 'mean')))
    res = {}
    for n, q in groups.items():
        if q.any():
            v = [100 * (top == y)[q & (w == k)].mean() for k in WIDTHS]
            res[n] = v
            log(f'  {n:>9} ' + ' '.join(f'{u:6.1f}' for u in v) + f' {np.mean(v):6.1f}  n={q.sum() // len(WIDTHS)}')
    log(f'  good ones refused: {100 * (top[good] == NOTHING).mean():.2f} %')
    t = corrections(top[good], look[good], y[good], s[good], one[good], np.random.default_rng(1))
    gain = t[:, 2] - 3 * t[:, 4]
    for i in sorted({int(np.argmax(gain)), 10, 20, 25, 30}):
        log(f'  looks at {t[i, 0]:.2f}: mends {t[i, 2]:.0f} of {t[i, 1]:.0f} mistakes, spoils {t[i, 4]:.1f} of {t[i, 3]:.0f}' + (' <- best' if i == np.argmax(gain) else ''))
    res['looks'] = t
    return res


def temperature(a, y, at=.9, near=.03):
    """What the answers must be divided by so that a stated 0.9 is right 9 times in 10."""
    def gap(t):
        e = np.exp((a - a.max(1, keepdims=True)) / t)
        p = 1 / e.sum(1)
        w = np.exp(-((p - at) / near) ** 2)
        return (w * ((a.argmax(1) == y) - p)).sum() / w.sum()
    lo, hi = .05, 5.
    for _ in range(40):                                      # a higher temperature states less, so more of it is right
        mid = math.sqrt(lo * hi)
        lo, hi = (mid, hi) if gap(mid) < 0 else (lo, mid)
    return math.sqrt(lo * hi)


def confused(a, y, n=14):
    """The most frequent mistakes."""
    import collections
    top = a.argmax(1)
    c = collections.Counter((NAMES[i], NAMES[j]) for i, j in zip(y[top != y], top[top != y]))
    return '  '.join(f'{i}>{j} {k}' for (i, j), k in c.most_common(n))


if __name__ == '__main__':
    build()
