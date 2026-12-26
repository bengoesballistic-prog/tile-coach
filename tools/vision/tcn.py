"""The file format of Tile Coach's networks, shared by training (Python) and the reader (TypeScript + WebAssembly).

A file is: b'TCN1', the length of the header (uint32, little endian), the header (JSON, padded with spaces so that
the body starts on a multiple of 8), then the body.

Header: {"name", "layers": [...], ...anything the reader needs}. Offsets count bytes from the start of the body.
Every layer has "op", "in", "out". Layers with weights also have:
  "w": offset of int8 weights, one block per output channel (or per channel for dw and pool)
  "s": offset of float32 scales, one per output channel: weight = scale * int8
  "b": offset of float32 biases, one per output channel

  op     weights per output   what it does (pictures are channels x height x width)
  conv   in * k * k           k x k over all channels, padding k // 2, "stride" 1 or 2, then relu
  dw     k * k                k x k on each channel by itself, padding k // 2, "stride" 1 or 2, then relu
  pw     in                   1 x 1; with "add" the input of the dw just before is added; then relu
  keep   -                    remembers this layer's picture
  up     in                   1 x 1, doubled in size (nearest), the kept picture added, then relu
  head   in                   1 x 1 without relu
  pool   height * width       one weight per place and channel, summed: channels x 1 x 1, no relu
  dense  in                   the final sums, no relu

A layer may have a "name": its output is an answer of the network. Dense layers read the nearest pool above them, so
the namer ends with pool, dense "answers" and dense "look". A network without names answers with its last layer.
"""
import json
import struct
import numpy as np

WEIGHTS = ('conv', 'dw', 'pw', 'up', 'head', 'pool', 'dense')


def save(path, layers, **header):
    """layers: dicts with op, in, out, k, stride, add and float arrays 'weight' (out x per) and 'bias' (out)."""
    floats, ints, rows, at = [], [], [], 0
    for layer in layers:
        row = {k: v for k, v in layer.items() if k not in ('weight', 'bias')}
        if layer['op'] in WEIGHTS:
            w = np.asarray(layer['weight'], np.float32).reshape(layer['out'], -1)
            b = np.asarray(layer['bias'], np.float32).reshape(layer['out'])
            s = np.maximum(np.abs(w).max(1), 1e-8) / 127
            row['s'], row['b'] = at, at + 4 * len(s)
            at += 8 * len(s)
            floats += [s.astype('<f4'), b.astype('<f4')]
            ints.append((row, np.rint(w / s[:, None]).astype(np.int8)))
        rows.append(row)
    for row, q in ints:
        row['w'] = at
        at += q.size
    text = json.dumps({**header, 'layers': rows}, separators=(',', ':')).encode()
    text += b' ' * (-(8 + len(text)) % 8)
    with open(path, 'wb') as f:
        f.write(b'TCN1' + struct.pack('<I', len(text)) + text)
        for a in floats:
            f.write(a.tobytes())
        for _, q in ints:
            f.write(q.tobytes())
    return 8 + len(text) + at


def load(path):
    raw = open(path, 'rb').read()
    assert raw[:4] == b'TCN1', 'not a Tile Coach network'
    n = struct.unpack('<I', raw[4:8])[0]
    head, body, layers = json.loads(raw[8:8 + n]), raw[8 + n:], []
    for i, row in enumerate(head['layers']):
        layer = dict(row)
        if row['op'] in WEIGHTS:
            out = row['out']
            s = np.frombuffer(body, '<f4', out, row['s'])
            layer['bias'] = np.frombuffer(body, '<f4', out, row['b'])
            ends = [r['w'] for r in head['layers'] if 'w' in r and r['w'] > row['w']]
            size = (min(ends) if ends else len(body)) - row['w']
            layer['weight'] = np.frombuffer(body, np.int8, size, row['w']).reshape(out, -1) * s[:, None]
        layers.append(layer)
    return head, layers


def run(layers, x):
    """Reference answer with PyTorch. x: channels x height x width float32. The reader must agree with this.
    Returns the last layer's output, or a dictionary when layers have names."""
    import torch
    import torch.nn.functional as F
    x, kept, entry, pooled, named = torch.from_numpy(np.asarray(x, np.float32))[None], None, None, None, {}
    for l in layers:
        op = l['op']
        if op == 'keep':
            kept = x
            continue
        w, b, k, st = torch.from_numpy(l['weight'].copy()), torch.from_numpy(l['bias'].copy()), l.get('k', 1), l.get('stride', 1)
        if op == 'conv':
            x = F.relu(F.conv2d(x, w.view(l['out'], l['in'], k, k), b, st, k // 2))
        elif op == 'dw':
            entry = x
            x = F.relu(F.conv2d(x, w.view(l['out'], 1, k, k), b, st, k // 2, groups=l['out']))
        elif op == 'pw':
            y = F.conv2d(x, w.view(l['out'], l['in'], 1, 1), b)
            x = F.relu(y + entry if l.get('add') else y)
        elif op == 'up':
            x = F.relu(F.interpolate(F.conv2d(x, w.view(l['out'], l['in'], 1, 1), b), scale_factor=2, mode='nearest') + kept)
        elif op == 'head':
            x = F.conv2d(x, w.view(l['out'], l['in'], 1, 1), b)
        elif op == 'pool':
            x = pooled = ((x * w.view(1, l['out'], x.shape[2], x.shape[3])).sum((2, 3)) + b)[..., None, None]
        elif op == 'dense':
            x = ((x if pooled is None else pooled).flatten(1) @ w.T + b)[..., None, None]
        else:
            raise ValueError(op)
        if 'name' in l:
            named[l['name']] = x[0].numpy()
    return named or x[0].numpy()


def cost(layers, height, width):
    """Multiply-adds for a picture of this size."""
    total, h, w = 0, height, width
    for l in layers:
        op, k, st = l['op'], l.get('k', 1), l.get('stride', 1)
        h, w = -(-h // st), -(-w // st)
        per = {'conv': l['in'] * k * k, 'dw': k * k, 'pw': l['in'], 'up': l['in'], 'head': l['in'], 'pool': 1, 'dense': l['in']}.get(op, 0)
        if op == 'pool':
            total += l['out'] * h * w
            h = w = 1
        else:
            total += per * l['out'] * h * w
        if op == 'up':
            h, w = 2 * h, 2 * w
    return total
