"""From a photo and a box to the network's input. The reader (TypeScript) does exactly the same, see README.md."""
import math
import numpy as np
import torch
from answers import IH, IW

CLIP, MID, SCALE = 1.25, .8, .3                              # input = (min(colour / white, CLIP) - MID) / SCALE
BRIGHT = 282                                                 # white = mean colour of the brightest 20 % of the pixels
FLOOR, TINT = .2, .6                                         # white is never darker than this, nor more coloured
NORM = dict(clip=CLIP, mid=MID, scale=SCALE, bright=BRIGHT, floor=FLOOR, tint=TINT)


def edges(w, h, angle, skew):
    """The face's top edge (left to right) and left edge (top to bottom) as vectors in photo pixels."""
    k = skew / 2
    return (np.array([math.cos(angle - k), math.sin(angle - k)]) * w,
            np.array([-math.sin(angle + k), math.cos(angle + k)]) * h)


def fineness(w, h):
    """How many points per side are averaged for one pixel of the cut-out."""
    return min(6, max(1, math.ceil(max(w / IW, h / IH) - .15)))


def cut(photo, x, y, w, h, angle, skew):
    """Reference version in plain numpy. photo: height x width x 3, 0..255. Returns 44 x 32 x 3 floats, 0..1."""
    H, W = photo.shape[:2]
    a, b = edges(w, h, angle, skew)
    n = fineness(w, h)
    u = (np.arange(IW * n) + .5) / (IW * n) - .5
    v = (np.arange(IH * n) + .5) / (IH * n) - .5
    px = np.clip(x + u[None] * a[0] + v[:, None] * b[0] - .5, 0, W - 1)
    py = np.clip(y + u[None] * a[1] + v[:, None] * b[1] - .5, 0, H - 1)
    x0, y0 = np.minimum(W - 2, np.floor(px)).astype(int), np.minimum(H - 2, np.floor(py)).astype(int)
    fx, fy = (px - x0)[..., None], (py - y0)[..., None]
    p = photo.astype(np.float64)
    out = (p[y0, x0] * (1 - fx) + p[y0, x0 + 1] * fx) * (1 - fy) + (p[y0 + 1, x0] * (1 - fx) + p[y0 + 1, x0 + 1] * fx) * fy
    return (out.reshape(IH, n, IW, n, 3).mean((1, 3)) / 255).astype(np.float32)


def normalise(x):
    """x: n x 3 x 44 x 32 in 0..1. Divides by the tile's own white, which removes exposure and colour cast."""
    n = x.shape[0]
    f = x.reshape(n, 3, -1)
    best = f.sum(1).topk(BRIGHT, dim=1, sorted=False).indices
    white = f.gather(2, best[:, None].expand(n, 3, BRIGHT)).mean(2)
    white = torch.maximum(white, (white.amax(1, keepdim=True) * TINT).clamp(min=FLOOR))
    return ((x / white[:, :, None, None]).clamp(max=CLIP) - MID) / SCALE


def pack(x):
    """The same as bytes, so that training does not repeat the work. x: 44 x 32 x 3 bytes."""
    p = x.reshape(-1, 3).astype(np.float32) / 255
    white = p[np.argpartition(p.sum(1), -BRIGHT)[-BRIGHT:]].mean(0)
    white = np.maximum(white, max(FLOOR, TINT * white.max()))
    return ((x.astype(np.float32) / 255 / white).clip(0, CLIP) * (255 / CLIP) + .5).astype(np.uint8)


def unpack(x):
    """Packed cut-outs, n x 44 x 32 x 3 bytes, as the network's input."""
    return (x.permute(0, 3, 1, 2).float() * (CLIP / 255) - MID) / SCALE
