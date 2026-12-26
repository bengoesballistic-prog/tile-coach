"""The finder: a small fully convolutional network that looks at the picture once.

Every 8 x 8 pixel cell gives 11 numbers: tile-centre score, centre offset x y (cells), log width and height
(against 24 x 32 px), cos and sin of twice the tile's angle, skew, cos and sin of the angle itself, and standing, a
score like the first. Twice the angle makes a tile and the same tile upside down one answer, so it is always well
defined; the angle itself is a guess at which way is up, learned only from tiles where that shows (not from four
dots). Skew is how far the corners are from square: a flat tile seen at a slant is a parallelogram.
"""
import bank                                               # knows where tcn.py is
import torch
import torch.nn as nn
import torch.nn.functional as F

import tcn

STRIDE, OUT, W0, H0 = 8, 11, 24., 32.
C, S, P, U, K = (lambda c, k=3, s=1: ('conv', c, k, s)), (lambda c, k=5, s=1: ('sep', c, k, s)), (lambda c: ('pw', c)), (lambda c: ('up', c)), ('keep',)
# conv: k x k over all channels; sep: k x k per channel, then 1 x 1, added to its input when the shapes match;
# keep remembers a layer; up: 1 x 1, double the size, add the remembered layer
PLANS = {
    'plain': [C(8, 3, 2), C(20, 3, 2), C(32, 3, 2), K, C(64, 3, 2), C(64), C(64), U(32), C(32)],
    'hybrid': [C(8, 3, 2), C(20, 3, 2), C(40, 3, 2), K, C(64, 3, 2), C(64), S(64), S(64), S(64), U(40), C(40)],
    'wide': [C(8, 3, 2), C(20, 3, 2), C(40, 3, 2), K, C(88, 3, 2), S(88), S(88), S(88), S(88), U(40), C(40)],
    'patch-old': [C(24, 5, 4), C(36, 3, 2), K, C(64, 3, 2), C(64), C(64), U(36), C(36)],                     # the reader refuses a stride of 4
    'hybrid-old': [C(24, 5, 4), C(40, 3, 2), K, C(64, 3, 2), C(64), S(64), S(64), S(64), U(40), C(40)],
}


def cb(a, b, k, s=1, g=1):
    return nn.Sequential(nn.Conv2d(a, b, k, s, k // 2, groups=g, bias=False), nn.BatchNorm2d(b))


class Net(nn.Module):
    def __init__(self, plan):
        super().__init__()
        self.plan, self.m, c = plan, nn.ModuleList(), 3
        for i, p in enumerate(plan):
            if i == 0: self.m.append(nn.Sequential(nn.Conv2d(3, p[1], p[2], p[3], p[2] // 2))); c = p[1]      # normalising here would cost a quarter of the time
            elif p[0] == 'conv': self.m.append(cb(c, p[1], p[2], p[3])); c = p[1]
            elif p[0] == 'sep': self.m.append(nn.ModuleList([cb(c, c, p[2], p[3], c), cb(c, p[1], 1)])); c = p[1]
            elif p[0] == 'keep': self.m.append(nn.Identity())
            else: self.m.append(cb(c, p[1], 1)); c = p[1]
        self.head = nn.Conv2d(c, OUT, 1)
        nn.init.zeros_(self.head.weight); nn.init.zeros_(self.head.bias); self.head.bias.data[0] = -4.

    def forward(self, x):
        kept = None
        for p, m in zip(self.plan, self.m):
            if p[0] == 'keep': kept = x
            elif p[0] == 'up': x = F.relu(F.interpolate(m(x), scale_factor=2, mode='nearest') + kept)
            elif p[0] == 'sep':
                with torch.autocast('cpu', enabled=False): y = F.relu(m[0](x.float()))             # much quicker in 32 bits
                y = m[1](y)
                x = F.relu(x + y if y.shape == x.shape else y)
            else: x = F.relu(m(x))
        return self.head(x)


def layers(net):
    """The network as ../tcn.py wants it, with batch normalisation folded into the weights."""
    def fold(s, op, inputs, **more):
        if len(s) == 1: return {'op': op, 'in': inputs, 'out': s[0].weight.shape[0], **more, 'weight': s[0].weight.detach().float().numpy(), 'bias': s[0].bias.detach().float().numpy()}
        c, b = s[0], s[1]; k = (b.weight / (b.running_var + b.eps).sqrt()).detach()
        return {'op': op, 'in': inputs, 'out': c.weight.shape[0], **more, 'weight': (c.weight.detach() * k[:, None, None, None]).float().numpy(), 'bias': (b.bias - b.running_mean * k).detach().float().numpy()}
    out, c = [], 3
    for p, m in zip(net.plan, net.m):
        if p[0] == 'conv': out.append(fold(m, 'conv', c, k=p[2], stride=p[3]))
        elif p[0] == 'sep':
            out.append(fold(m[0], 'dw', c, k=p[2], stride=p[3]))
            out.append(fold(m[1], 'pw', c, **({'add': True} if p[3] == 1 and c == p[1] else {})))
        elif p[0] == 'keep': out.append({'op': 'keep', 'in': c, 'out': c}); continue
        else: out.append(fold(m, p[0], c))
        c = p[1]
    return out + [{'op': 'head', 'in': c, 'out': OUT, 'weight': net.head.weight.detach().float().numpy(), 'bias': net.head.bias.detach().float().numpy()}]


def save(net, path, find=.4, long=960):
    return tcn.save(path, layers(net.eval()), name='finder', long=long, stride=STRIDE, tileWidth=W0, tileHeight=H0, find=find)


def cost(plan, h=960, w=544):
    """Million multiply-adds for one picture, and kilobytes of weights."""
    l = layers(Net(plan).eval())
    return tcn.cost(l, h, w) / 1e6, sum(q['weight'].size + 8 * q['out'] for q in l if 'weight' in q) / 1000


if __name__ == '__main__':
    for n, p in PLANS.items(): print(n, *(round(v) for v in cost(p)), 'million multiply-adds, KB')
