"""Write finder.tcn and prove that it says the same as the trained network: python export.py <weights.pt> <plan> <out.tcn> [find]"""
import os, sys
import numpy as np
import torch
from bank import WORK
import tcn
from data import Frames, shrink
from decode import decode
from net import PLANS, Net, cost, save


def check(net, path, pictures):
    """Largest and typical difference of the eleven outputs, and of the tiles read from them. Weights are rounded to 8 bits in the file."""
    head, layers = tcn.load(path); worst, tiles = [], []
    for x in pictures:
        h, w = x.shape[:2]; k = min(1, head['long'] / max(h, w)); nw, nh = round(w * k), round(h * k)
        a = shrink(x, nw, nh, -(-nw // 16) * 16, -(-nh // 16) * 16).transpose(2, 0, 1).astype(np.float32) * (4 / 255) - 2
        with torch.no_grad(): p = net(torch.from_numpy(a)[None])[0].numpy()
        q = tcn.run(layers, a); worst.append(np.abs(p - q).reshape(len(p), -1)); f, g = decode(p, .4), decode(q, .4)
        for t in f:
            if len(g): d = g[np.argmin(np.hypot(g[:, 0] - t[0], g[:, 1] - t[1]))]; tiles.append([np.hypot(d[0] - t[0], d[1] - t[1]), abs(d[2] - t[2]), abs(d[6] - t[6])])
        print(f'{w} x {h}: {len(f)} tiles from the network, {len(g)} from the file')
    worst = np.concatenate(worst, 1); print('outputs differ by at most', worst.max(1).round(3), 'typically', np.median(worst, 1).round(4))
    if tiles: print('tiles differ typically by (pixels across the picture, pixels of width, score)', np.median(tiles, 0).round(3), 'at most', np.max(tiles, 0).round(3))


if __name__ == '__main__':
    net = Net(PLANS[sys.argv[2]]); net.load_state_dict(torch.load(sys.argv[1])); net.eval(); find = float(sys.argv[4]) if len(sys.argv) > 4 else .4
    size = save(net, sys.argv[3] + '.part', find); os.replace(sys.argv[3] + '.part', sys.argv[3]); m, k = cost(PLANS[sys.argv[2]])
    print(sys.argv[3], size, 'bytes;', round(m), 'million multiply-adds for 544 x 960')
    f = Frames(WORK + '/test/drawn'); check(net, sys.argv[3], [f[i][0] for i in (0, 5, 70)])
