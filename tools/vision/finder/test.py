"""Score a finder: python test.py <weights.pt or .tcn> <plan or -> <folder of test pictures> [folder ...]"""
import sys
import numpy as np
from data import LONG, SAME_UPSIDE_DOWN, Frames, shrink
import torch
import tcn
from decode import decode, match, rows_of, turn_error
from net import PLANS, Net

LEVELS = (.2, .3, .4, .5, .6)
WIDTHS = ((0, 13), (13, 17), (17, 22), (22, 30), (30, 45), (45, 400))


def runner(weights, plan='-'):
    """A function from an RGB picture to the network's output, and the scale used."""
    if weights.endswith('.tcn'):
        layers = tcn.load(weights)[1]; net = lambda a: tcn.run(layers, a)
    else:
        m = Net(PLANS[plan]); m.load_state_dict(torch.load(weights)); m = m.eval().to(memory_format=torch.channels_last)
        def net(a):
            with torch.no_grad(): return m(torch.from_numpy(a)[None].to(memory_format=torch.channels_last))[0].numpy()
    def run(x, long=LONG):
        h, w = x.shape[:2]; k = min(1, long / max(h, w)); nw, nh = max(1, round(w * k)), max(1, round(h * k))
        a = shrink(x, nw, nh, -(-nw // 16) * 16, -(-nh // 16) * 16)
        return net(a.transpose(2, 0, 1).astype(np.float32) * (4 / 255) - 2), nw / w, nh / h
    return run


def scale(lab, sx, sy):
    q = lab.copy()
    if len(q): q[:, [0, 2, 4]] *= sx; q[:, [1, 3, 5]] *= sy; q[:, 8] = 2 * np.minimum(np.hypot(q[:, 2], q[:, 3]), np.hypot(q[:, 4], q[:, 5]))
    return q


def collect(run, frames, start=.1, least=8.):
    """All true tiles that count (width, standing, score found with or 0, errors) and all false alarms (picture, score)."""
    tiles, alarms, views = [], [], []
    for j in range(len(frames)):
        x, lab = frames[j]; o, sx, sy = run(x); lab = scale(lab, sx, sy); f = decode(o, start); f = f[(f[:, 0] < x.shape[1] * sx) & (f[:, 1] < x.shape[0] * sy)]
        got, counts = match(f, lab, least); k, i = frames.at[j]; view = int(frames.z[k]['view'][i]); views.append(view)
        t = rows_of(lab) if len(lab) else np.zeros((0, 6)); back = {g: n for n, g in enumerate(got) if g >= 0}
        for n in np.flatnonzero(counts):
            row = [j, view, t[n, 2], lab[n, 9], int(lab[n, 6]) not in SAME_UPSIDE_DOWN, 0, 0, 0, 0, 0, 0, 0, 0, 0]
            if n in back:
                q = f[back[n]]; c, s = np.cos(t[n, 4]), np.sin(t[n, 4]); dx, dy = q[0] - t[n, 0], q[1] - t[n, 1]
                row[5:] = [q[6], abs(dx * c + dy * s) / t[n, 2], abs(dy * c - dx * s) / t[n, 3], abs(q[2] / t[n, 2] - 1), abs(q[3] / t[n, 3] - 1), turn_error(q[4], t[n, 4]), np.cos(q[4] - t[n, 4]) < 0, q[7], abs(q[5] - t[n, 5])]
            tiles.append(row)
        alarms += [(j, view, f[n, 6], f[n, 2], f[n, 0] / sx, f[n, 1] / sy) for n in np.flatnonzero(got == -1)]
    return np.array(tiles, float).reshape(-1, 14), np.array(alarms, float).reshape(-1, 6), np.array(views)


def report(tiles, alarms, views, title='', log=print):
    n = len(views); log(f'--- {title}: {n} pictures, {len(tiles)} tiles')
    log('  score at least        ' + ''.join(f'{v:8.1f}' for v in LEVELS))
    log('  false alarms a picture' + ''.join(f'{(alarms[:, 2] >= v).sum() / max(n, 1):8.2f}' for v in LEVELS))
    for name, pick in (('all', np.ones(len(tiles), bool)), ('standing', tiles[:, 3] == 1), ('lying', tiles[:, 3] != 1)):
        t = tiles[pick]
        if len(t) == 0: continue
        log(f'  found % {name:9} {len(t):5}' + ''.join(f'{100 * (t[:, 5] >= v).mean():8.1f}' for v in LEVELS))
        for lo, hi in WIDTHS if name != 'all' else ():
            q = t[(t[:, 2] >= lo) & (t[:, 2] < hi)]
            if len(q) >= 15: log(f'     width {lo:3}-{hi if hi < 400 else "":3}  {len(q):5}' + ''.join(f'{100 * (q[:, 5] >= v).mean():8.1f}' for v in LEVELS))
    g = tiles[tiles[:, 5] >= .4]
    if len(g):
        e = lambda c, p=50, k=100: f'{np.percentile(g[:, c], p) * k:.1f}'; up = g[(g[:, 4] == 1)]; known = g[g[:, 3] >= 0]
        log(f'  of those at 0.4, half / nine tenths are within: across {e(6)} / {e(6, 90)} %, along {e(7)} / {e(7, 90)} %, width {e(8)} / {e(8, 90)} %, height {e(9)} / {e(9, 90)} %, turn {e(10, 50, 57.3)} / {e(10, 90, 57.3)} deg, skew {e(13, 50, 57.3)} / {e(13, 90, 57.3)} deg')
        log(f'  upside down {100 * up[:, 11].mean() if len(up) else 0:.1f} %; standing right {100 * ((known[:, 12] > .5) == (known[:, 3] == 1)).mean():.1f} %' + ''.join(f' ({w} {100 * ((q[:, 12] > .5) == v).mean():.1f} % of {len(q)})' for w, v, q in (('row', True, known[known[:, 3] == 1]), ('table', False, known[known[:, 3] == 0])) if len(q)))


if __name__ == '__main__':
    torch.set_num_threads(2); run = runner(sys.argv[1], sys.argv[2])
    for folder in sys.argv[3:]:
        f = Frames(folder); t, a, v = collect(run, f); names = ('seat', 'phone', 'over', 'empty')
        if len(set(v)) > 1:
            for k in sorted(set(v)): report(t[t[:, 1] == k], a[a[:, 1] == k], v[v == k], f'{folder.split("/")[-1]} {names[k]}')
        else: report(t, a, v, folder.split('/')[-1])
