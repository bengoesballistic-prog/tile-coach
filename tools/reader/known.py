"""Writes tests/known/reader.json: tiny networks with the answers Python gives, so that the tests need neither Python nor photos.

  python tools/reader/known.py            # needs numpy and torch

`layers` has every kind of layer. `finder` marks bright red spots and says the same size and turn for each, so that the way
from a picture to named tiles can be followed exactly, with a picture that is shrunk for the finder and one that is enlarged; `namer` has the shape of the real one with few channels.
"""
import base64, json, math, os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE + '/../vision', HERE + '/../vision/namer']
import tcn
import torch
from cut import NORM, cut, normalise

r = np.random.default_rng(7)
TO = HERE + '/../../tests/known/reader.json'
LONG, FIND, W0, H0, TEMPERATURE = 128, .4, 24., 32., .7
MOST_ENLARGED, CLEAR_NAME, LEAN, WORTH = 1.5, .9, .2, .45                                         # as in src/camera/reader.ts
NOTHING = 24


def layer(op, i, o, k=1, places=1, **more):
    per = {'conv': i * k * k, 'dw': k * k, 'pool': places}.get(op, i)
    row = {'op': op, 'in': i, 'out': o, **({'k': k} if op in ('conv', 'dw') else {}), **more}
    return row if op == 'keep' else {**row, 'weight': r.normal(0, 1.5 / math.sqrt(per), (o, per)).astype(np.float32), 'bias': r.normal(.1, .1, o).astype(np.float32)}


def packed(layers, **header):
    tcn.save('/tmp/known.tcn', layers, **header)
    raw = open('/tmp/known.tcn', 'rb').read()
    os.remove('/tmp/known.tcn')
    return raw, tcn


text = lambda a: base64.b64encode(a if isinstance(a, bytes) else np.asarray(a, '<f4').tobytes()).decode()


def read_back(raw):
    with open('/tmp/known.tcn', 'wb') as f:
        f.write(raw)
    layers = tcn.load('/tmp/known.tcn')[1]
    os.remove('/tmp/known.tcn')
    return layers


def every_kind():
    l = [layer('conv', 3, 8, 3, stride=2), layer('conv', 8, 12, 3, stride=1), layer('dw', 12, 12, 3, stride=1), layer('pw', 12, 12, add=True),
         layer('conv', 12, 8, 5, stride=1), layer('keep', 8, 8), layer('dw', 8, 8, 5, stride=2), layer('pw', 8, 20), layer('conv', 20, 24, 3, stride=1),
         layer('up', 24, 8), layer('conv', 8, 16, 1, stride=1), layer('head', 16, 11)]
    raw = packed(l, name='layers')[0]
    x = r.integers(0, 256, (3, 28, 36)).astype(np.uint8)
    return {'file': text(raw), 'height': 28, 'width': 36, 'input': text(x.tobytes()), 'output': text(tcn.run(read_back(raw), x / 64 - 2).ravel())}


def through(op, i, o, k=3, **more):
    """A random layer whose first three channels only hand on what is in the middle."""
    l = layer(op, i, o, k, **more)
    l['weight'][:3] = 0; l['bias'][:3] = 0
    l['weight'][3:] *= .3
    for c in range(3):
        l['weight'][c, c * k * k + k * k // 2] = 1
    return l


def marks_finder(angle, skew):
    first = through('conv', 3, 8, stride=2); first['bias'][:3] = 2                                  # so that nothing is cut off
    l = [first, through('conv', 8, 8, stride=2), through('conv', 8, 8, stride=2), through('conv', 8, 8, stride=1), layer('keep', 8, 8),
         layer('conv', 8, 8, 3, stride=2), layer('conv', 8, 8, 3, stride=1), layer('up', 8, 8), layer('head', 8, 11)]
    l[-2]['weight'] *= .2; l[-2]['weight'][:3] = 0; l[-2]['bias'][:3] = 0
    h = l[-1]; h['weight'] *= .004; h['bias'][:] = [-24, .1, -.2, math.log(26 / W0), math.log(37 / H0), .9 * math.cos(2 * angle), .9 * math.sin(2 * angle), skew, 0, 0, -12]
    h['weight'][0, 0] = 8                                                                           # red: a tile is here
    h['weight'][10, 1] = 6                                                                          # green: it stands
    h['weight'][8:10, 2] = .5 * math.cos(angle), .5 * math.sin(angle); h['bias'][8:10] = -math.cos(angle), -math.sin(angle)   # blue: which end is up
    return packed(l, name='finder', long=LONG, stride=8, tileWidth=W0, tileHeight=H0, find=FIND)[0]


def small_namer():
    l, c = [], 3
    for o, s in ((8, 2), (8, 1), (8, 2), (12, 1), (12, 2)):
        l.append(layer('conv', c, o, 3, stride=s)); c = o
    l += [layer('pool', c, c, places=24), layer('dense', c, 40, name='answers'), layer('dense', c, 48, name='look')]
    l[-2]['weight'] *= 6; l[-2]['bias'][39] = NOTHING                                               # clear answers, some of them "nothing"
    return packed(l, name='namer', width=32, height=44, **NORM, temperature=TEMPERATURE, same=.8)[0]


def picture(w, h, spots):
    """Whole numbers only, so that JavaScript draws the same one."""
    y, x = np.mgrid[:h, :w]
    p = np.stack([40 + ((x * 7 + y * 13 + c * 29) ^ (x * y >> 4)) % 90 for c in range(3)], -1)
    for sx, sy, size, red, green, blue in spots:
        p[sy:sy + size, sx:sx + size] = red, green, blue
    return p.astype(np.uint8)


def resize(a, nw, nh):
    """Averages when the side gets shorter and blends neighbours when it gets longer."""
    def parts(n, t):
        k, s = np.arange(n), n / t; middle = (np.arange(t)[:, None] + .5) * s; half = max(s, 1) / 2
        low, high = np.maximum(middle - half, 0), np.minimum(middle + half, n)
        return np.maximum(np.minimum(k + 1, high) - np.maximum(k, low), 0) / (high - low)
    return np.einsum('yj,xi,jic->yxc', parts(a.shape[0], nh), parts(a.shape[1], nw), a.astype(np.float64))


def decode(o):
    """As in the reader: cells that mark the same tile are averaged, the surer ones counting more."""
    p = 1 / (1 + np.exp(-o[0].astype(np.float64))); ys, xs = np.nonzero(p > FIND / 2); homes = []
    for i in np.argsort(-o[0, ys, xs], kind='stable'):
        q = o[:, ys[i], xs[i]].astype(np.float64); s = p[ys[i], xs[i]]; x, y = (xs[i] + .5 + q[1]) * 8, (ys[i] + .5 + q[2]) * 8
        home = next((t for t in homes if abs((x - t[0]) * t[2] + (y - t[1]) * t[3]) < t[4] and abs((y - t[1]) * t[2] - (x - t[0]) * t[3]) < t[5]), None)
        if home is None:
            if s < FIND: continue
            a = math.atan2(q[6], q[5]) / 2
            home = [x, y, math.cos(a), math.sin(a), .32 * W0 * math.exp(q[3]) + 2, .32 * H0 * math.exp(q[4]) + 2, s, []]; homes.append(home)
        elif s <= .5 * home[6]: continue
        home[7].append((s, np.array([x, y, *q[3:]])))
    found = []
    for t in homes:
        v = sum(s * q for s, q in t[7]) / sum(s for s, _ in t[7]); a = math.atan2(v[5], v[4]) / 2; up = math.cos(a) * v[7] + math.sin(a) * v[8]
        if up < 0: a += -math.pi if a > 0 else math.pi
        found.append([v[0], v[1], W0 * math.exp(v[2]), H0 * math.exp(v[3]), a, v[6], t[6], 1 / (1 + math.exp(-v[9])), min(1, abs(up))])
    return found


def whole_way(finder, namer, w, h, spots):
    p, layers = picture(w, h, spots), read_back(namer)
    k = min(MOST_ENLARGED, LONG / max(w, h)); nw, nh = round(w * k), round(h * k)
    x = np.pad(resize(p, nw, nh), ((0, -nh % 16), (0, -nw % 16), (0, 0)), mode='edge') * 4 / 255 - 2
    tiles, refused = [], 0
    for fx, fy, fw, fh, angle, skew, score, standing, up in decode(tcn.run(read_back(finder), x.transpose(2, 0, 1))):
        box = [fx * w / nw, fy * h / nh, fw * w / nw, fh * h / nh]; ways = []
        for a in (angle, angle - math.pi if angle > 0 else angle + math.pi):
            y = tcn.run(layers, normalise(torch.from_numpy(cut(p, *box, a, skew)).permute(2, 0, 1)[None])[0].numpy())
            odds = torch.softmax(torch.from_numpy(y['answers'].ravel()).double() / TEMPERATURE, 0).numpy(); look = y['look'].ravel()
            ways.append(([*box, a, skew, score, standing, *odds, *(look / np.linalg.norm(look))], max(odds[:39]), odds[39]))
        best = ways[int(ways[0][1] < CLEAR_NAME and ways[1][1] * (1 - LEAN * up) > ways[0][1] * (1 + LEAN * up))]
        if score * math.sqrt(1 - best[2]) >= WORTH: tiles.append(best[0])
        else: refused += 1
    print(len(tiles), 'tiles:', [[round(float(v), 2) for v in q[:8]] + [int(np.argmax(q[8:48]))] for q in tiles], refused, 'refused')
    return {'width': w, 'height': h, 'spots': spots, 'tiles': [text(q) for q in tiles]}


layers, finder, namer = every_kind(), marks_finder(.35, .12), small_namer()
# x, y, size, red, green, blue: two plain marks, one that stands, one the wrong way up, a faint one, one that is none
large = [(12, 14, 20, 255, 0, 255), (62, 12, 20, 250, 0, 255), (24, 74, 20, 255, 255, 255), (76, 70, 12, 255, 40, 0), (14, 124, 14, 206, 0, 180), (70, 120, 16, 160, 0, 255)]
small = [(12, 10, 10, 255, 0, 255), (46, 34, 10, 255, 255, 0), (14, 56, 10, 255, 0, 200)]
data = json.dumps({'layers': layers, 'finder': text(finder), 'namer': text(namer),
                   'pictures': [whole_way(finder, namer, 112, 160, large), whole_way(finder, namer, 72, 80, small)]}, separators=(',', ':'))
os.makedirs(os.path.dirname(TO), exist_ok=True)
open(TO, 'w').write(data + '\n')
print(len(data) / 1000, 'KB')
