"""Put the tests of several networks together, each on the design families it was not trained on:

  python crossval.py net-A.pt net-B.pt ...

Prints accuracy by size, how far stated probabilities can be trusted, and what remembered looks mend; fits the
temperature and the threshold for looks that go into the shipped file.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import torch
from answers import NOTHING
from ship import load
from tests import WIDTHS, confused, corrections, held_out, judge, predict, temperature


def main(names):
    torch.set_num_threads(1)
    parts = []
    for n in names:
        m = load(n)
        for f in m.left_out:
            x, y, w, s, one = held_out(f)
            a, look = predict(m, x)
            judge(a, look, y, w, s, one, f)
            parts.append((a, look, y, w, s, one))
    a, look, y, w, s, one = (np.concatenate(v) for v in zip(*parts))
    judge(a, look, y, w, s, one, 'together')
    print('most frequent mistakes:', confused(a, y))
    t = temperature(a, y)
    e = np.exp((a - a.max(1, keepdims=True)) / t)
    p, ok = 1 / e.sum(1), a.argmax(1) == y
    print(f'temperature {t:.3f}')
    for lo, hi in ((0, .5), (.5, .7), (.7, .8), (.8, .87), (.87, .93), (.93, .97), (.97, .99), (.99, 1.01)):
        q = (p >= lo) & (p < hi)
        if q.any():
            print(f'  stated {lo:.2f}-{min(hi, 1):.2f}: {100 * q.mean():5.1f} % of cut-outs, mean {p[q].mean():.3f}, right {ok[q].mean():.3f}')
    good = y != NOTHING
    for least in (16, 24):
        q = good & (w >= least)
        c = corrections(a[q].argmax(1), look[q], y[q], s[q], one[q], np.random.default_rng(2), rounds=20)
        i = int(np.argmax(c[:, 2] - 3 * c[:, 4]))
        print(f'looks, from {least} px up: at {c[i, 0]:.2f} they mend {c[i, 2]:.0f} of {c[i, 1]:.0f} mistakes and spoil {c[i, 4]:.1f} of {c[i, 3]:.0f} right ones')


if __name__ == '__main__':
    main(sys.argv[1:])
