"""The network, and how it becomes a .tcn file."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(1, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
import tcn
from answers import ANSWERS, IH, IW, LOOK
from cut import NORM

# (op, outputs, stride): 'conv' looks at 3 x 3 pixels, 'pw' at one
C, P = (lambda n, s=1: ('conv', n, s)), (lambda n: ('pw', n, 1))
PLANS = {
    'plain': [C(24, 2), C(32), C(48, 2), C(64), C(64, 2)],
    'deep': [C(24, 2), C(28), C(48, 2), C(56), C(56, 2), C(64)],
    'fine': [C(12), C(32, 2), C(48, 2), C(64), C(64, 2)],
    'fine3': [C(8), C(24, 2), C(24), C(48, 2), C(56), C(64, 2), C(64)],
    'pw2': [C(24, 2), C(28), C(48, 2), C(56), C(56, 2), C(56), P(112)],
}
PLAN = PLANS['plain']


class Net(nn.Module):
    def __init__(self, plan=PLAN, drop=.1):
        super().__init__()
        self.plan = plan
        c, h, w, blocks = 3, IH, IW, []
        for op, out, s in plan:
            blocks += [nn.Conv2d(c, out, 3 if op == 'conv' else 1, s, 1 if op == 'conv' else 0, bias=False), nn.BatchNorm2d(out), nn.ReLU()]
            c, h, w = out, -(-h // s), -(-w // s)
        self.body = nn.Sequential(*blocks)
        self.pool = nn.Sequential(nn.Conv2d(c, c, (h, w), groups=c, bias=False), nn.BatchNorm2d(c))
        self.drop = nn.Dropout(drop)
        self.answers, self.look = nn.Linear(c, ANSWERS), nn.Linear(c, LOOK)

    def forward(self, x):
        f = self.pool(self.body(x)).flatten(1)
        return self.answers(self.drop(f)), self.look(f)


def layers(m):
    """The network as layers of tcn.py, batch norm folded into the weights."""
    out, c = [], 3

    def fold(conv, bn):
        k = bn.weight / (bn.running_var + bn.eps).sqrt()
        return (conv.weight * k[:, None, None, None]).detach().numpy(), (bn.bias - bn.running_mean * k).detach().numpy()
    for i, (op, n, s) in enumerate(m.plan):
        w, b = fold(m.body[3 * i], m.body[3 * i + 1])
        out.append({'op': op, 'in': c, 'out': n, 'k': 3, 'stride': s, 'weight': w, 'bias': b} if op == 'conv' else {'op': op, 'in': c, 'out': n, 'weight': w, 'bias': b})
        c = n
    w, b = fold(*m.pool)
    out.append({'op': 'pool', 'in': c, 'out': c, 'weight': w, 'bias': b})
    for name, l in (('answers', m.answers), ('look', m.look)):
        out.append({'op': 'dense', 'name': name, 'in': c, 'out': l.out_features, 'weight': l.weight.detach().numpy(), 'bias': l.bias.detach().numpy()})
    return out


def save(m, path, temperature, same, **more):
    m = m.cpu().float().eval()
    l = layers(m)
    size = tcn.save(path, l, name='namer', width=IW, height=IH, **NORM, temperature=round(float(temperature), 4), same=round(float(same), 4), **more)
    return size, tcn.cost(l, IH, IW)


def agree(m, path, x):
    """Largest difference between PyTorch and the saved file, over normalised pictures x, for the answers and the scaled look."""
    head, l = tcn.load(path)
    m = m.eval()
    with torch.no_grad():
        a, b = m(x)
    a, b, worst, same = a / head['temperature'], F.normalize(b, dim=1), [0., 0.], 0
    for i in range(len(x)):
        got = tcn.run(l, x[i].numpy())
        p, q = got['answers'].ravel() / head['temperature'], got['look'].ravel()
        q = q / np.linalg.norm(q)
        worst = [max(worst[0], np.abs(torch.softmax(torch.tensor(p), 0).numpy() - a[i].softmax(0).numpy()).max()), max(worst[1], 1 - float(q @ b[i].numpy()))]
        same += int(p.argmax() == int(a[i].argmax()))
    return worst, same / len(x)
