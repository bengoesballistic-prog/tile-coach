"""Write a trained network to public/reader/namer.tcn and check that the file answers like PyTorch.

  python ship.py net-ship.pt <temperature> <same>
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import torch
from answers import WORK
from cut import normalise
from net import Net, agree, save

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../public/reader/namer.tcn')


def load(name):
    z = torch.load(name if os.path.exists(name) else f'{WORK}/{name}', weights_only=False)
    m = Net(z['plan'])
    m.load_state_dict(z['state'])
    m.left_out = z.get('out', '')
    return m.eval()


if __name__ == '__main__':
    torch.set_num_threads(1)
    m = load(sys.argv[1])
    out = os.path.normpath(sys.argv[4] if len(sys.argv) > 4 else OUT)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    size, cost = save(m, out + '.new', float(sys.argv[2]), float(sys.argv[3]))
    os.replace(out + '.new', out)                            # others may be reading it
    x = np.load(WORK + '/tests.npz')['x']
    x = x[np.random.default_rng(1).choice(len(x), 100, replace=False)]
    worst, same = agree(m, out, normalise(torch.from_numpy(x).permute(0, 3, 1, 2).float() / 255))
    print(f'{out}: {size / 1000:.1f} KB, {cost / 1e6:.2f} million multiply-adds')
    print(f'against PyTorch on 100 cut-outs: probabilities differ by at most {worst[0]:.4f}, looks by {worst[1]:.5f} (1 - product), same answer {100 * same:.1f} %')
