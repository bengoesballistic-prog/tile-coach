"""Invent tile designs. Each call to draw_set() makes one design up (inks, dot and bamboo style, lettering, corner digits
or none) and draws all 34 kinds, red fives, flowers, and jokers. What every maker draws differently - the bird, the
flowers, the jokers, the picture dragons - is varied most, because a new set will differ there most."""
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from answers import BIRD, FLOWER, JOKER, KIND, RED_FIVE, TH, TW, WORK
from ink import NEW, bend, recolour
from letters import BIRDS, JOKERS, PLANTS, SCENES
from photo import cv2

K = 4                                                        # draw at 4x, then average down
W, H = TW * K, TH * K
LATIN = [f for f in ('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf',
                     '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
                     '/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
                     '/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf', '/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf')
         if os.path.exists(f)]
SIMPLE = dict(zip('萬東發蘭', '万东发兰'))
_art = {}


def art():
    """Letters by font, line pictures and colour pictures, read once."""
    if not _art:
        z = np.load(WORK + '/letters.npz')
        fonts, marks = {}, {}
        for f, c, m in zip(z['font'], z['char'], z['mask']):
            fonts.setdefault(str(f), {})[str(c)] = m
        for c, m in zip(z['mchar'], z['mmask']):
            marks.setdefault(str(c), []).append(m)
        _art.update(fonts=fonts, marks=marks, pics={str(c): p for c, p in zip(z['pchar'], z['pic'])})
    return _art


def letter(font, ch):
    """Some brush fonts only know the short forms, which some makers use as well."""
    for c in (ch, SIMPLE.get(ch, ch)):
        if c in font:
            return font[c]
    return art()['fonts']['noto-serif-tc-700'].get(ch, font['中'])


def jit(r, c, a=18):
    return tuple(int(np.clip(v + r.integers(-a, a + 1), 0, 255)) for v in c)


class Style:
    def __init__(self, r):
        self.r = r
        fonts = art()['fonts']
        names = sorted(fonts)
        self.face = jit(r, [(248, 247, 243), (243, 238, 224), (250, 250, 250), (238, 228, 205)][r.integers(4)], 6)
        self.black = jit(r, (28, 32, 38), 14)
        self.blue = jit(r, [(25, 60, 170), (30, 40, 120), (45, 95, 175)][r.integers(3)])
        self.red = jit(r, [(200, 30, 35), (150, 25, 35), (225, 60, 45)][r.integers(3)])
        self.green = jit(r, [(20, 95, 50), (25, 70, 50), (30, 150, 85)][r.integers(3)])
        self.cool = self.blue if r.random() < .5 else self.black
        self.word = self.cool if r.random() < .8 else (self.black if r.random() < .6 else self.green)
        self.dot = r.choice(['rings', 'rings', 'plus', 'flower', 'ringdot', 'solid', 'petals'])
        self.stick = r.choice(['nodes', 'nodes', 'nodes', 'chain', 'chain', 'bone', 'bone', 'smooth', 'waist', 'waist', 'leaf'])
        self.eight = r.random() < .1                         # sticks fanning out instead of an M and a W
        self.stick_w = r.uniform(.085, .21)
        self.long = r.uniform(.36, .47)                      # length of a stick
        self.near = r.uniform(.66, 1.05), r.uniform(.84, 1.04)   # how closely sticks and dots stand together
        self.core = r.random() < .7
        self.dot_r = r.uniform(.85, 1.4)
        self.m = r.uniform(.06, .19)                         # margin around the art
        self.font = fonts[names[r.integers(len(names))]]
        self.wfont = self.font if r.random() < .6 else fonts[names[r.integers(len(names))]]
        self.five = '五' if r.random() < .35 else '伍'
        self.wan = '万' if r.random() < .06 else '萬'
        self.num = r.uniform(.42, .7), r.uniform(.28, .4)
        self.wans = r.uniform(.55, .85), r.uniform(.42, .56)
        self.windsize = r.uniform(.55, .95)
        self.place = r.choice(['', '', '', '', 'left', 'left', 'left', 'right', 'both'])
        self.ink_index = [self.red, self.red, self.blue, self.black, self.green][r.integers(5)]
        self.latin = LATIN[r.integers(len(LATIN))]
        self.isize = r.uniform(.16, .28)
        self.picture_dragons = r.random() < (.5 if self.place else .08)
        self.frame = r.choice(['blank', 'single', 'double', 'double', 'ornate', 'letter', 'word'])
        self.marks = r.choice(['two', 'two', 'two', 'swap', 'stack', 'number', 'letter', 'season', 'none', 'mixed'])
        self.mark_size = r.uniform(.2, .34)
        self.scenes = r.random() < .5                        # picture seasons instead of plants
        self.dots = self.sticks = self.green, self.cool, self.red
        if r.random() < .16:
            self.vintage()

    def vintage(self):
        """Old Bakelite: honey to brown, engraved with few inks, nearly always with a digit in the corner."""
        r = self.r
        self.face = jit(r, [(224, 162, 74), (202, 132, 60), (238, 192, 112), (184, 112, 52), (228, 178, 98), (240, 206, 142), (214, 150, 90)][r.integers(7)], 12)
        dark = jit(r, (58, 38, 26), 14)
        if r.random() < .7:
            self.black = self.blue = self.cool = dark
        if r.random() < .8:
            self.place = r.choice(['left', 'left', 'right', 'both'])
        self.word = self.cool if r.random() < .6 else self.red
        self.dots = (self.cool,) * 3 if r.random() < .5 else (self.green, self.cool, self.red)
        self.sticks = (self.green,) * 3 if r.random() < .5 else (self.green, self.cool, self.red)

    def inks(self):
        return [self.red, self.green, self.cool, self.blue, self.black]


class Canvas:
    def __init__(self, st):
        self.st, self.r = st, st.r
        self.im = Image.new('RGB', (W, H), st.face)
        self.d = ImageDraw.Draw(self.im)
        m = st.m
        top = m + (.05 if st.place else 0)
        self.box = (m * W, top * H * .9, (1 - m) * W, (1 - m * .9) * H)

    def p(self, x, y):
        a, b, c, d = self.box
        return a + (c - a) * x, b + (d - b) * y

    def u(self, s):                                          # length as a share of the art width
        return s * (self.box[2] - self.box[0])

    def circle(self, x, y, r, fill=None, outline=None, width=1):
        self.d.ellipse((x - r, y - r, x + r, y + r), fill=fill, outline=outline, width=max(1, round(width)))

    def dot(self, x, y, r, ink, style=None):
        s, f = style or self.st.dot, self.st.face
        if s == 'rings':
            n = 3 if r > 26 else 2
            for i in range(n):
                q = r * (1 - i / n)
                self.circle(x, y, q, ink)
                self.circle(x, y, q - r * .17, f)
            self.circle(x, y, r * .2, ink)
        elif s == 'ringdot':
            self.circle(x, y, r, ink); self.circle(x, y, r * .62, f); self.circle(x, y, r * .38, ink)
        elif s == 'solid':
            self.circle(x, y, r, ink); self.circle(x, y, r * .3, f)
        elif s == 'plus':
            self.circle(x, y, r, ink)
            for k in range(4):
                a = math.pi / 4 + k * math.pi / 2
                self.circle(x + math.cos(a) * r * .5, y + math.sin(a) * r * .5, r * .2, f)
        elif s == 'petals':
            for k in range(8):
                a = k * math.pi / 4
                self.circle(x + math.cos(a) * r * .72, y + math.sin(a) * r * .72, r * .28, ink)
            self.circle(x, y, r * .5, f); self.circle(x, y, r * .3, ink)
        else:
            self.circle(x, y, r, ink); self.circle(x, y, r * .82, f)
            for k in range(8):
                a = k * math.pi / 4
                self.circle(x + math.cos(a) * r * .5, y + math.sin(a) * r * .5, r * .17, ink)
            self.circle(x, y, r * .22, ink)

    def stick(self, p0, p1, ink, w=None):
        w = self.u(w or self.st.stick_w)
        (x0, y0), (x1, y1) = p0, p1
        L = math.hypot(x1 - x0, y1 - y0)
        ux, uy = (x1 - x0) / L, (y1 - y0) / L
        at = lambda t: (x0 + ux * L * t, y0 + uy * L * t)
        s = self.st.stick
        if s == 'chain':
            n = max(3, round(L / (w * 1.05)))
            for i in range(n):
                x, y = at((i + .5) / n)
                self.circle(x, y, L / n * .56, ink)
                self.circle(x, y, L / n * .26, self.st.face)
            return
        if s == 'leaf':
            self.d.polygon([at(.02), (x0 + ux * L * .4 - uy * w * .62, y0 + uy * L * .4 + ux * w * .62), at(.98), (x0 + ux * L * .4 + uy * w * .62, y0 + uy * L * .4 - ux * w * .62)], fill=ink)
            return
        if s == 'waist':                                     # pieces with flared ends
            n = 2 if L < w * 5 else 3
            for i in range(n):
                side = [(t, k) for t, k in ((.03, .56), (.2, .42), (.5, .27), (.8, .42), (.97, .56))]
                q = [(*at((i + t) / n), k * w) for t, k in side]
                self.d.polygon([(x - uy * k, y + ux * k) for x, y, k in q] + [(x + uy * k, y - ux * k) for x, y, k in q[::-1]], fill=ink)
                if self.st.core:
                    self.d.line([at((i + .2) / n), at((i + .8) / n)], fill=self.st.face, width=max(2, round(w * .14)))
            return
        self.d.line([at(.06), at(.94)], fill=ink, width=round(w * .72))
        if s == 'smooth':
            self.circle(*at(.1), w * .42, ink); self.circle(*at(.9), w * .42, ink)
        elif s == 'bone':
            for t in (.07, .5, .93):
                x, y = at(t)
                self.d.line([(x - uy * w * .62, y + ux * w * .62), (x + uy * w * .62, y - ux * w * .62)], fill=ink, width=round(w * .4))
        else:
            for t in (.1, .37, .63, .9):
                self.circle(*at(t), w * .52, ink)
        if self.st.core:
            self.d.line([at(.14), at(.86)], fill=self.st.face, width=max(2, round(w * .16)))

    def glyph(self, font, ch, x, y, w, h, ink):
        m = Image.fromarray(letter(font, ch))
        m = m.crop(m.getbbox()).resize((max(1, round(w)), max(1, round(h))), Image.LANCZOS)
        self.im.paste(tuple(ink), (round(x - w / 2), round(y - h / 2)), m)

    def text(self, s, x, y, size, ink, anchor='mm', font=None):
        self.d.text((x, y), s, font=ImageFont.truetype(font or self.st.latin, max(8, round(size))), fill=tuple(ink), anchor=anchor)

    def index(self, s):
        st = self.st
        if st.place:
            left = st.place != 'right'
            self.text(s, W * (.06 if left else .94), H * .035, W * st.isize, st.ink_index, 'lt' if left else 'rt')
            if st.place == 'both':                           # like playing cards, also upside down at the other end
                t = Image.new('L', (W // 2, W // 2))
                ImageDraw.Draw(t).text((4, 4), s, font=ImageFont.truetype(st.latin, round(W * st.isize)), fill=255)
                t = t.crop(t.getbbox()).rotate(180)
                self.im.paste(tuple(st.ink_index), (round(W * .94 - t.size[0]), round(H * .965 - t.size[1])), t)

    def curve(self, pts, ink, width):
        self.d.line([tuple(p) for p in pts], fill=tuple(ink), width=max(2, round(width)), joint='curve')

    def print(self, d, x, y):
        """Print ink d (rows x columns x 3) with its middle at x, y."""
        a, (h, w) = np.asarray(self.im).astype(np.float32), d.shape[:2]
        x0, y0 = round(x - w / 2), round(y - h / 2)
        u0, v0, u1, v1 = max(0, x0), max(0, y0), min(W, x0 + w), min(H, y0 + h)
        if u1 > u0 and v1 > v0:
            a[v0:v1, u0:u1] *= np.exp(-d[v0 - y0:v1 - y0, u0 - x0:u1 - x0])
            self.im = Image.fromarray((a + .5).clip(0, 255).astype(np.uint8))
            self.d = ImageDraw.Draw(self.im)

    def twist(self, much=1.):
        """Bend the whole picture a little."""
        a = np.asarray(self.im)
        small = cv2.resize(a, (TW, TH), interpolation=cv2.INTER_AREA).astype(np.float32)
        self.small = bend(small, self.r, much).clip(0, 255).astype(np.uint8)

    def done(self):
        return Image.fromarray(self.small) if hasattr(self, 'small') else self.im.resize((TW, TH), Image.BOX)


def picture(c, char, x, y, w, h, inks=None, turn=12):
    """A bird, plant or thing from the picture fonts, printed the way tiles are: in a few inks, as lines or as areas."""
    r, a = c.r, art()
    inks = inks or c.st.inks()
    w, h = max(8, round(w)), max(8, round(h))
    if char in a['marks'] and (char not in a['pics'] or r.random() < .5):
        m = a['marks'][char][r.integers(len(a['marks'][char]))].astype(np.float32) / 255
        n = int(r.integers(1, 4))
        f = np.stack([cv2.resize(r.random((3, 3)).astype(np.float32), (96, 96), interpolation=cv2.INTER_CUBIC) for _ in range(n)])
        use = np.array([inks[r.integers(len(inks))] for _ in range(n)], np.float32)
        d = -np.log((use[f.argmax(0)] / 250).clip(.03, 1)) * m[..., None]
    else:
        p = a['pics'][char].astype(np.float32)
        d = -np.log((p[..., :3] / 255).clip(.03, 1)) * (p[..., 3:] / 255)
        if r.random() < .65:                                 # only the inks a maker has, darker than a screen shows them
            new = np.stack([-np.log((np.array(q, np.float32) / 250).clip(.03, 1)) for q in (c.st.red, c.st.green, c.st.cool, c.st.black)])
            new /= new.max(1, keepdims=True).clip(.2)
            d = recolour(d * r.uniform(1., 2.2), new.astype(np.float32))
        else:
            d = d * r.uniform(1., 1.8)
    if r.random() < .5:
        d = d[:, ::-1]
    m = cv2.getRotationMatrix2D((47.5, 47.5), r.uniform(-turn, turn), 1)
    d = cv2.warpAffine(np.ascontiguousarray(d), m, (96, 96))
    c.print(cv2.resize(d, (w, h), interpolation=cv2.INTER_AREA if w < 96 else cv2.INTER_LINEAR), x, y)


def dots(c, n):
    st, r = c.st, c.r
    A, B, R = st.dots
    if r.random() < .3:
        A, B = B, A
    if r.random() < .15:
        A = B
    u = .165 * st.dot_r
    P = {2: [(.5, .22), (.5, .78)], 3: [(.18, .15), (.5, .5), (.82, .85)], 4: [(.25, .2), (.75, .2), (.25, .8), (.75, .8)],
         5: [(.22, .17), (.78, .17), (.5, .5), (.22, .83), (.78, .83)],
         6: [(.3, .13), (.7, .13), (.3, .58), (.7, .58), (.3, .86), (.7, .86)],
         7: [(.17, .09), (.46, .2), (.75, .31), (.32, .62), (.68, .62), (.32, .88), (.68, .88)],
         8: [(x, y) for y in (.12, .37, .63, .88) for x in (.31, .69)], 9: [(x, y) for y in (.14, .5, .86) for x in (.17, .5, .83)]}
    C = {2: [A, B], 3: [A, R, B], 4: [A, B, B, A], 5: [A, B, R, B, A], 6: [A] * 2 + [R] * 4, 7: [A] * 3 + [R] * 4,
         8: [B] * 8, 9: [A] * 3 + [R] * 3 + [B] * 3}
    if r.random() < .12:                                     # some makers print the upper dots red and the lower ones dark
        C[6], C[7] = [R] * 2 + [A] * 4, [R] * 3 + [A] * 4
    if n == 1:
        x, y = c.p(.5, .5)
        q = c.u(r.uniform(.36, .52))
        k = r.integers(5)
        A = [st.green, st.cool, st.green][r.integers(3)]
        c.circle(x, y, q, A)
        if k == 0:
            c.circle(x, y, q * .84, st.face); c.circle(x, y, q * .66, st.green); c.circle(x, y, q * .45, st.face)
            c.circle(x, y, q * .4, R); c.circle(x, y, q * .28, st.face)
        elif k == 4:                                         # rays
            c.circle(x, y, q * .9, st.face)
            m = int(r.integers(10, 22))
            for i in range(m):
                a = 2 * math.pi * i / m
                c.curve([(x + math.cos(a) * q * .5, y + math.sin(a) * q * .5), (x + math.cos(a) * q * .92, y + math.sin(a) * q * .92)], A, q * r.uniform(.08, .16))
            c.circle(x, y, q * .48, [R, A][r.integers(2)]); c.circle(x, y, q * .34, st.face); c.dot(x, y, q * .26, R)
        else:
            m = int(r.integers(10, 20))
            c.circle(x, y, q * .9, st.face if k == 1 else A)
            for i in range(m):
                a = 2 * math.pi * i / m
                c.circle(x + math.cos(a) * q * .7, y + math.sin(a) * q * .7, q * .13, A if k == 1 else st.face)
            c.circle(x, y, q * .46, R if r.random() < .8 else st.face)
            c.circle(x, y, q * .32, st.face); c.dot(x, y, q * .24, R, 'plus')
    else:
        s = {2: r.uniform(1.15, 1.7), 3: 1.05, 4: 1.1, 5: 1.0, 6: 1.02, 7: .98, 8: 1.02, 9: 1.0}[n]
        at = [c.p(.5 + (x - .5) * (st.near[0] if n not in (3, 7) else max(.85, st.near[0])), .5 + (y - .5) * st.near[1]) for x, y in P[n]]
        room = min(math.dist(p, q) for i, p in enumerate(at) for q in at[:i])
        for (x, y), ink in zip(at, C[n]):
            c.dot(x, y, min(c.u(u * s), room * .53), ink)
    c.index(str(n))


def bird(c):
    """Six hand-made birds, or one from the picture fonts, sometimes with a branch or the ground."""
    st, r = c.st, c.r
    inks = [st.green, st.red, st.cool]
    r.shuffle(inks)
    a, b, e = inks
    f = 1 if r.random() < .7 else -1
    X = lambda x: .5 + f * (x - .5)
    P = lambda x, y: c.p(X(x), y)
    k = r.integers(12)
    w = c.u(.05)
    oval = lambda x0, y0, x1, y1, ink: c.d.ellipse((*map(min, P(x0, y0), P(x1, y0)), *map(max, P(x0, y1), P(x1, y1))), fill=ink)
    if k >= 6:
        what = [ch for ch in BIRDS if ch in art()['marks'] or ch in art()['pics']]
        s = r.uniform(.85, 1.2)
        x, y = c.p(.5, r.uniform(.42, .56))
        if r.random() < .5:                                  # long tail feathers first, so the body lies over them
            for i in range(int(r.integers(2, 7))):
                c.curve([(x, y), c.p(r.uniform(.2, .8), .8), c.p(r.uniform(.05, .95), r.uniform(.85, 1.02))], inks[i % 3], w * r.uniform(.6, 1.6))
        picture(c, what[r.integers(len(what))], x, y, c.u(s), c.u(s * r.uniform(.9, 1.45)), turn=30)
        if r.random() < .3:
            c.curve([c.p(.05, .97), c.p(.5, .93), c.p(.95, .98)], st.green, w)
    elif k == 0:                                             # perched bird with a long tail
        hx, hy = P(.42, .2)
        c.circle(hx, hy, c.u(.13), a); c.circle(hx, hy, c.u(.07), st.face); c.circle(hx, hy, c.u(.035), b)
        c.d.polygon([P(.3, .18), P(.16, .24), P(.3, .26)], fill=b)
        oval(.32, .27, .68, .58, a); oval(.42, .33, .6, .5, e)
        for i in range(int(r.integers(2, 5))):
            c.curve([P(.52, .5), P(.6 + .04 * i, .75), P(.62 + .09 * i, .98)], [a, b, e][i % 3], w)
        c.curve([P(.3, .42), P(.08, .5), P(.05, .42)], a, w); c.curve([P(.66, .42), P(.9, .36), P(.95, .44)], a, w)
    elif k == 1:                                             # peacock
        for i in range(9):
            t = math.pi * (.95 + .13 * i * .9)
            c.curve([P(.45, .6), P(.45 + .42 * math.cos(t), .5 + .42 * math.sin(t))], a, w)
            c.dot(*P(.45 + .4 * math.cos(t), .5 + .4 * math.sin(t)), c.u(.06), e, 'solid')
        oval(.3, .5, .7, .76, b)
        c.curve([P(.62, .6), P(.74, .4), P(.72, .3)], b, w * 1.6); c.circle(*P(.72, .28), c.u(.06), b)
        c.curve([P(.45, .75), P(.42, .96)], e, w * .8); c.curve([P(.55, .75), P(.57, .96)], e, w * .8)
    elif k == 3:                                             # slim bird seen from the side, tail hanging down
        dx = r.uniform(-.05, .05)
        n = int(r.integers(3, 8))
        for i in range(n):
            t = i / max(1, n - 1)
            c.curve([P(.42 + dx, .5), P(.62 + .1 * t, .58 + .1 * t), P(.95 - .3 * t, .62 + .3 * t)], [a, e][i % 2], w * r.uniform(.8, 1.6))
        oval(.28 + dx, .36, .62 + dx, .64, b)
        if r.random() < .6:
            oval(.5, .56, .82, .84, e)
            for i in range(4):
                c.curve([P(.52 + .08 * i, .6), P(.55 + .07 * i, .8)], st.face, w * .4)
        c.curve([P(.4 + dx, .45), P(.3 + dx, .3), P(.36 + dx, .16)], b, w * r.uniform(1.4, 2.4))
        c.circle(*P(.36 + dx, .13), c.u(.065), b)
        c.curve([P(.33 + dx, .13), P(.22 + dx, .17)], st.red, w * .8)
        for i in range(3):
            c.curve([P(.37 + dx, .1), P(.33 + .06 * i + dx, .02)], st.red, w * .5)
        for x in (.42, .52):
            c.curve([P(x + dx, .6), P(x + dx - .02, .93)], e, w * .7)
        if r.random() < .7:
            c.curve([P(.15, .95), P(.4, .92), P(.7, .96), P(.9, .93)], st.green, w)
    elif k == 4:                                             # round bird on a branch
        oval(.22, .06, .68, .4, a); oval(.27, .1, .63, .36, st.face)
        for x in (.38, .54):
            c.circle(*P(x, .2), c.u(.07), a); c.circle(*P(x, .2), c.u(.03), st.face)
        oval(.26, .32, .7, .74, a); oval(.32, .38, .64, .68, st.face)
        for i in range(4):
            for j in range(3):
                c.circle(*P(.38 + .1 * j, .43 + .07 * i), c.u(.03), a)
        c.curve([P(.62, .66), P(.55, .85), P(.42, .99)], e, w * 1.4)
        c.curve([P(.1, .8), P(.45, .72), P(.92, .6)], e, w * 1.2)
        for i in range(3):
            c.curve([P(.6 + .1 * i, .68), P(.66 + .1 * i, .78)], e, w * .8)
    elif k == 5:                                             # bird in flight
        c.d.polygon([P(.45, .4), P(.05, r.uniform(.05, .3)), P(.12, .5), P(.4, .58)], fill=a)
        c.d.polygon([P(.5, .4), P(.95, r.uniform(.02, .25)), P(.9, .45), P(.55, .58)], fill=[a, e][r.integers(2)])
        for i in range(3):
            c.curve([P(.42, .45), P(.1 + .05 * i, .25 + .1 * i)], st.face, w * .5); c.curve([P(.55, .45), P(.9 - .05 * i, .2 + .1 * i)], st.face, w * .5)
        oval(.36, .3, .62, .68, b); c.circle(*P(.46, .24), c.u(.1), b); c.circle(*P(.44, .23), c.u(.03), st.face)
        c.d.polygon([P(.36, .22), P(.24, .27), P(.37, .29)], fill=st.red)
        for i in range(int(r.integers(2, 5))):
            c.curve([P(.5, .64), P(.42 + .1 * i, .97)], [e, a, st.red][i % 3], w)
    else:                                                    # crane made of strokes
        for i in range(7):
            c.curve([P(.72, .2 + .05 * i), P(.45, .25 + .06 * i), P(.2, .5 + .05 * i)], a if i % 2 else b, w * .8)
        c.curve([P(.7, .18), P(.8, .3), P(.6, .62), P(.3, .8)], e, w)
        c.circle(*P(.74, .17), c.u(.08), a); c.circle(*P(.74, .17), c.u(.035), st.face)
        c.curve([P(.45, .65), P(.4, .95)], b, w * .8); c.curve([P(.55, .6), P(.62, .93)], b, w * .8)


def bamboo(c, n):
    st, r = c.st, c.r
    G, B, R = st.sticks
    v = lambda x, y, l, ink: c.stick(c.p(x, y - l / 2), c.p(x, y + l / 2), ink)
    if n == 1:
        bird(c)
        c.twist(r.uniform(.1, 1.1))
        if st.place:                                         # the digit is printed after the bending, it stays straight
            big = Canvas(st)
            big.im = Image.fromarray(c.small).resize((W, H), Image.BICUBIC)
            big.d = ImageDraw.Draw(big.im)
            big.index('1')
            c.small = np.asarray(big.im.resize((TW, TH), Image.BOX))
        return
    l, k = st.long, st.near[0]
    X = lambda x: .5 + (x - .5) * k
    up, low = .5 - (l / 2 + .02), .5 + (l / 2 + .02)
    if n == 2:
        v(.5, up, l, G); v(.5, low, l, G)
    elif n == 3:
        v(.5, up, l, R if r.random() < .25 else G); v(X(.2), low, l, G); v(X(.8), low, l, G)
    elif n in (4, 5):
        x = X(.27 if n == 4 else .16)
        for y in (up, low):
            v(x, y, l, G); v(1 - x, y, l, G)
        if n == 5:
            v(.5, .5, l, R)
    elif n == 6:
        other = B if r.random() < .1 else G
        for y in (up, low):
            for x in (.17, .5, .83):
                v(X(x), y, l, G if y < .5 else other)
    elif n == 7:
        mid = B if r.random() < .5 else G
        t = l * .66
        v(.5, .5 - 1.03 * t, t, R)
        for y in (.5 + .02 * t, .5 + 1.07 * t):
            v(X(.17), y, t, G); v(.5, y, t, mid); v(X(.83), y, t, G)
    elif n == 8 and st.eight:
        for x0, x1 in ((.04, .4), (.36, .47), (.64, .53), (.96, .6)):
            c.stick(c.p(x0, .02), c.p(x1, .47), G); c.stick(c.p(x0, .98), c.p(x1, .53), G)
    elif n == 8:
        d, e, t = r.uniform(0, .04), r.uniform(.02, .08), r.uniform(.0, .06)
        for y0, y1, a, b in ((.5 - e / 2 - l, .5 - e / 2, .5 - e / 2 - l * .1, .5 - e / 2 - l * .85), (.5 + e / 2, .5 + e / 2 + l, .5 + e / 2 + l * .1, .5 + e / 2 + l * .85)):
            c.stick(c.p(X(.1), y0), c.p(X(.1), y1), G); c.stick(c.p(X(.9), y0), c.p(X(.9), y1), G)
            c.stick(c.p(X(.16 + t), a), c.p(.5 - d, b), G); c.stick(c.p(X(.84 - t), a), c.p(.5 + d, b), G)
    else:
        rows, t = r.random() < .12, l * .68
        for i, y in enumerate((.5 - 1.05 * t, .5, .5 + 1.05 * t)):
            ink = [G, R, B][i]
            v(X(.17), y, t, ink if rows else G); v(.5, y, t, ink if rows else R); v(X(.83), y, t, ink if rows else B if r.random() < .1 else G)
    c.index(str(n))


def character(c, n):
    st = c.st
    ch = '一二三四X六七八九'[n - 1]
    ch = st.five if ch == 'X' else ch
    nw, nh = st.num
    flat = {1: .22, 2: .6, 3: .85}.get(n, 1)
    bw, bh = c.box[2] - c.box[0], c.box[3] - c.box[1]
    wide = 1.15 if n < 4 else 1
    c.glyph(st.font, ch, *c.p(.5, nh / 2 + .01), bw * nw * wide, bh * nh * flat, st.word)
    ww, wh = st.wans
    c.glyph(st.font, st.wan, *c.p(.5, 1 - wh / 2), bw * ww, bh * wh, st.red)
    c.index(str(n))


def dragon(c, ink):
    r = c.r
    if r.random() < .3:
        x, y = c.p(.5, .5)
        picture(c, '🐉🐲'[r.integers(2)], x, y, c.u(1), c.u(r.uniform(1.1, 1.5)), [ink])
        a = np.asarray(c.im).astype(np.float32)              # one ink only
        d = -np.log((a / np.array(c.st.face, np.float32)).clip(.03, 1)).max(2, keepdims=True)
        d *= r.uniform(1.2, 2.2) / max(.2, float(np.quantile(d[d > .1], .7)) if (d > .1).any() else 1)
        one = -np.log((np.array(ink, np.float32) / 250).clip(.03, 1))
        c.im = Image.fromarray((np.array(c.st.face, np.float32) * np.exp(-d * one / one.max())).clip(0, 255).astype(np.uint8))
        c.d = ImageDraw.Draw(c.im)
        return
    f = 1 if r.random() < .5 else -1
    ph, amp = r.uniform(0, 6.28), r.uniform(.1, .2)
    q = [(.5 + f * amp * math.sin(ph + t * r.uniform(5.5, 6)), .1 + .82 * t) for t in np.linspace(0, 1, 26)]
    for i, (x, y) in enumerate(q):
        c.circle(*c.p(x, y), c.u(.1 * (1.1 - i / 34)), ink)
    for i in range(2, 24, 2):
        c.circle(*c.p(*q[i]), c.u(.035), c.st.face)
    c.d.polygon([c.p(q[0][0] - .16, .0), c.p(q[0][0] + .2, .06), c.p(q[0][0] - .05, .16)], fill=ink)
    for i in (6, 9, 14, 18, 21):
        s = 1 if i % 2 else -1
        x, y = q[i]
        c.curve([c.p(x, y), c.p(x + s * .2, y - .02), c.p(x + s * .3, y + .06)], ink, c.u(.05))
        c.curve([c.p(x + s * .2, y - .02), c.p(x + s * .3, y - .06)], ink, c.u(.035))


def honour(c, k):
    st, r = c.st, c.r
    bw, bh = c.box[2] - c.box[0], c.box[3] - c.box[1]
    s = st.windsize
    if k in 'ESWN':
        ch = dict(zip('ESWN', '東南西北'))[k]
        c.glyph(st.wfont, ch, *c.p(.5, .52), bw * s * 1.1, bh * s * .85, st.word)
        c.index(k)
    elif k == 'R':
        if st.picture_dragons:
            dragon(c, st.red)
        else:
            c.glyph(st.wfont, '中', *c.p(.5, .5), bw * s * r.uniform(.75, 1), bh * s * r.uniform(.9, 1.1), st.red)
        c.index('C')
    elif k == 'G':
        if st.picture_dragons:
            dragon(c, st.green)
        else:
            c.glyph(st.wfont, '発' if r.random() < .08 else '發', *c.p(.5, .5), bw * s * 1.1, bh * s * .85, st.green)
        c.index('F')
    elif st.frame != 'blank':
        ink = st.cool if r.random() < .85 else st.green
        if st.frame == 'word' and r.random() < .5:           # only the character for white
            return c.glyph(st.wfont, '白', *c.p(.5, .5), bw * s * .8, bh * s * .8, ink)
        a, b, e, g = c.p(.02, .02) + c.p(.98, .98)
        w = c.u(r.uniform(.03, .07))
        c.d.rounded_rectangle((a, b, e, g), radius=c.u(.06), outline=ink, width=round(w))
        if st.frame != 'single':
            q = w * 1.8
            c.d.rounded_rectangle((a + q, b + q, e - q, g - q), radius=c.u(.03), outline=ink, width=round(w * .8))
            if st.frame == 'ornate':
                for i in range(13):
                    for y in (b + w * 1.4, g - w * 1.4):
                        c.circle(a + (e - a) * i / 12, y, w * .8, ink)
                for i in range(17):
                    for x in (a + w * 1.4, e - w * 1.4):
                        c.circle(x, b + (g - b) * i / 16, w * .8, ink)
            else:
                for x, y in ((a, b), (e, b), (a, g), (e, g)):
                    sx, sy = (1 if x == a else -1), (1 if y == b else -1)
                    c.d.line([(x + sx * q, y + sy * q * 2.6), (x + sx * q * 2.6, y + sy * q)], fill=ink, width=round(w * .7))
        if st.frame == 'letter':
            c.text(r.choice(['P', 'B', 'W']), *c.p(.5, .5), c.u(.3), st.red)
        elif st.frame == 'word':
            c.glyph(st.wfont, '白', *c.p(.5, .5), bw * .45, bh * .4, [ink, st.red][r.integers(2)])


def scene(c):
    """Seasons on many sets are pictures: people, pots, boats, houses, animals."""
    st, r = c.st, c.r
    ink = lambda: [st.red, st.green, st.cool, st.blue, jit(r, (235, 140, 50))][r.integers(5)]
    k = r.integers(8)
    if k >= 4:
        what = [ch for ch in SCENES if ch in art()['marks'] or ch in art()['pics']]
        s = r.uniform(.6, 1.05)
        x, y = c.p(r.uniform(.4, .6), r.uniform(.52, .66))
        picture(c, what[r.integers(len(what))], x, y, c.u(s), c.u(s * r.uniform(.9, 1.4)))
        if r.random() < .5:
            n = [ch for ch in PLANTS + SCENES if ch in art()['marks'] or ch in art()['pics']]
            x, y = c.p(r.uniform(.15, .85), r.uniform(.3, .95))
            s = r.uniform(.25, .5)
            picture(c, n[r.integers(len(n))], x, y, c.u(s), c.u(s))
    elif k == 0:                                             # person with a robe, hat and staff
        a, b = ink(), ink()
        c.d.polygon([c.p(.5, .28), c.p(r.uniform(.62, .8), .9), c.p(r.uniform(.2, .38), .9)], fill=a)
        c.d.polygon([c.p(.42, .5), c.p(.58, .5), c.p(.6, .9), c.p(.45, .9)], fill=b)
        c.circle(*c.p(.5, .22), c.u(.11), jit(r, (235, 190, 150))); c.d.polygon([c.p(.3, .17), c.p(.5, .04), c.p(.7, .17)], fill=ink())
        c.curve([c.p(.78, .15), c.p(.75, .92)], ink(), c.u(.04))
        c.curve([c.p(.5, .4), c.p(.78, .5)], a, c.u(.08))
    elif k == 1:                                             # pot or basket with plants
        a = ink()
        c.d.polygon([c.p(.22, .55), c.p(.78, .55), c.p(.66, .86), c.p(.34, .86)], fill=a)
        c.d.line([c.p(.3, .68), c.p(.7, .68)], fill=st.face, width=round(c.u(.04)))
        for x in (.36, .64):
            c.curve([c.p(x, .86), c.p(x + (.06 if x > .5 else -.06), .96)], ink(), c.u(.05))
        for _ in range(int(r.integers(4, 9))):
            x, y = r.uniform(.15, .85), r.uniform(.12, .5)
            c.curve([c.p(.5, .56), c.p(x, y)], st.green, c.u(.04)); c.circle(*c.p(x, y), c.u(r.uniform(.04, .1)), ink())
    elif k == 2:                                             # boat, hills, house
        a = ink()
        c.d.polygon([c.p(.1, .72), c.p(.9, .72), c.p(.75, .86), c.p(.25, .86)], fill=a)
        c.d.polygon([c.p(.5, .3), c.p(.5, .68), c.p(r.uniform(.75, .95), .6)], fill=ink())
        for i in range(3):
            c.curve([c.p(.05 + .3 * i, .95), c.p(.15 + .3 * i, .91), c.p(.25 + .3 * i, .95)], ink(), c.u(.04))
        c.curve([c.p(.05, .4), c.p(.2, .25), c.p(.35, .4), c.p(.5, .2), c.p(.65, .4)], ink(), c.u(.05))
    else:                                                    # fish or animal
        a, b = ink(), ink()
        x0, y0 = c.p(.2, .4); x1, y1 = c.p(.72, .68)
        c.d.ellipse((x0, y0, x1, y1), fill=a)
        c.d.polygon([c.p(.68, .54), c.p(.95, .35), c.p(.95, .72)], fill=b)
        c.circle(*c.p(.32, .5), c.u(.035), st.face); c.curve([c.p(.4, .4), c.p(.55, .28), c.p(.62, .42)], b, c.u(.06))


def plant(c):
    """Stems, leaves and blossoms, drawn or from the picture fonts."""
    st, r = c.st, c.r
    k = r.random()
    if k < .35:
        what = [ch for ch in PLANTS if ch in art()['marks'] or ch in art()['pics']]
        for i in range(1 if r.random() < .6 else int(r.integers(2, 5))):
            s = r.uniform(.65, 1.05) if i == 0 else r.uniform(.25, .5)
            x, y = c.p(r.uniform(.4, .6), r.uniform(.55, .66)) if i == 0 else c.p(r.uniform(.1, .9), r.uniform(.3, .95))
            picture(c, what[r.integers(len(what))], x, y, c.u(s), c.u(s * r.uniform(.9, 1.35)), turn=25)
        if r.random() < .6:
            return
    leaves = r.uniform(.4, 1)
    for _ in range(int(r.integers(2, 7))):
        x0, x1, x2 = r.uniform(.3, .7), r.uniform(.15, .85), r.uniform(.05, .95)
        y2 = r.uniform(.22, .7)
        pts = [((1 - t) ** 2 * x0 + 2 * t * (1 - t) * x1 + t * t * x2, (1 - t) ** 2 * .97 + 2 * t * (1 - t) * .75 + t * t * y2)
               for t in np.linspace(0, 1, 9)]
        stem = st.green if r.random() < .8 else st.black
        c.curve([c.p(*q) for q in pts], stem, c.u(r.uniform(.025, .06)))
        for q in pts[2::2]:
            if r.random() < leaves:
                s, l = r.choice([-1, 1]), r.uniform(.7, 1.6)
                c.d.polygon([c.p(*q), c.p(q[0] + s * .1 * l, q[1] - .07), c.p(q[0] + s * .22 * l, q[1] - .03), c.p(q[0] + s * .1 * l, q[1] + .02)],
                            fill=stem if r.random() < .8 else None, outline=stem)
        if r.random() < .75:
            b = [st.red, st.red, jit(r, (235, 140, 50)), st.cool][r.integers(4)]
            x, y = c.p(*pts[-1])
            q = c.u(r.uniform(.05, .17))
            n = int(r.integers(4, 9))
            for k in range(n):
                a = 2 * math.pi * k / n
                c.circle(x + math.cos(a) * q, y + math.sin(a) * q, q * .75, b)
                if r.random() < .6:
                    c.circle(x + math.cos(a) * q, y + math.sin(a) * q, q * .45, st.face)
            c.circle(x, y, q * .4, b)
    if r.random() < .3:                                      # a pot or basket
        c.d.polygon([c.p(.3, .72), c.p(.7, .72), c.p(.62, .97), c.p(.38, .97)], fill=st.cool, outline=st.red)


NAMES4 = ('春夏秋冬', '梅蘭菊竹', '福祿壽喜', '琴棋書畫', '漁樵耕讀', '富貴榮華', '一二三四')


def corner_marks(c, i, style, names):
    """Number and character in the upper corners, as nearly all flowers have and birds never do."""
    st, r = c.st, c.r
    if style == 'mixed':
        style = ['two', 'swap', 'stack', 'number', 'letter', 'season'][r.integers(6)]
    if style == 'none':
        return
    q = c.u(st.mark_size)
    ink = [st.red, st.cool, st.green, st.blue]
    a, b = ink[r.integers(4) if r.random() < .3 else 0], ink[r.integers(4) if r.random() < .3 else 1]
    if r.random() < .5:
        a, b = b, a
    n, ch = str(i % 4 + 1), names[i % 4]
    left, right, top = W * (st.m + .02) + q * .45, W * (1 - st.m - .02) - q * .45, H * (.05 + st.m * .4) + q * .5
    if style in ('two', 'swap', 'season'):
        if style == 'swap':
            left, right = right, left
        if r.random() < .12:
            c.glyph(st.wfont, '一二三四'[i % 4], left, top, q, q * (.3 if i % 4 == 0 else .9), a)
        else:
            c.text(n, left, top, q * 1.15, a)
        if style == 'season':
            word = (['SPR', 'SUM', 'AUT', 'WIN'] if r.random() < .8 else ['SPRING', 'SUMMER', 'AUTUMN', 'WINTER'])[i % 4]
            c.text(word, (left + right) / 2 + (right - left) * .18, top, q * (.85 if len(word) < 4 else .6), b)
        else:
            c.glyph(st.wfont, ch, right, top, q, q, b)
    elif style == 'stack':
        x = left if r.random() < .5 else right
        c.text(n, x, top, q * 1.1, a)
        c.glyph(st.wfont, ch, x, top + q * 1.15, q, q, b)
    elif style == 'number':
        c.text(n, left if r.random() < .5 else right, top, q * 1.2, a)
    else:
        c.glyph(st.wfont, ch, left if r.random() < .5 else right, top, q * 1.1, q * 1.1, a)


def flower(c, i, names):
    st, r = c.st, c.r
    if st.marks != 'none':                                   # leave room for the marks
        a, b, e, g = c.box
        c.box = (a, b + (g - b) * r.uniform(0, .18), e, g)
    (scene if st.scenes and i >= 4 else plant)(c)
    if r.random() < .6:
        c.twist(r.uniform(.1, .9))
        c.im = Image.fromarray(c.small).resize((W, H), Image.BICUBIC)
        c.d = ImageDraw.Draw(c.im)
        del c.small
    corner_marks(c, i, st.marks, names)


def joker(c):
    """The word or the character for joker, with any picture at all: other marks do not tell it from a flower."""
    st, r = c.st, c.r
    inks = [st.red, st.red, st.blue, st.green, st.black, jit(r, (200, 120, 20))]
    ink = inks[r.integers(6)]
    k = r.random()
    if k < .3:                                               # roundel full of small strokes
        x, y = c.p(.5, r.uniform(.5, .62))
        q = r.uniform(.3, .42)
        c.circle(x, y, c.u(q), None, inks[r.integers(6)], c.u(r.uniform(.02, .07)))
        for _ in range(int(r.integers(8, 30))):
            a, s = r.uniform(0, 6.28), r.uniform(0, q * .85)
            px, py = x + math.cos(a) * c.u(s), y + math.sin(a) * c.u(s)
            c.curve([(px, py), (px + c.u(r.uniform(-.12, .12)), py + c.u(r.uniform(-.12, .12)))], inks[r.integers(6)], c.u(.04))
    elif k < .8:
        what = [ch for ch in JOKERS + ('🤡🃏🎭👑' * 3 if r.random() < .5 else BIRDS + PLANTS + SCENES) if ch in art()['marks'] or ch in art()['pics']]
        s = r.uniform(.55, 1)
        x, y = c.p(r.uniform(.42, .58), r.uniform(.45, .6))
        picture(c, what[r.integers(len(what))], x, y, c.u(s), c.u(s * r.uniform(.9, 1.35)))
    elif k < .9:                                             # a jester's cap with bells
        a, b = inks[r.integers(6)], inks[r.integers(6)]
        c.circle(*c.p(.5, .6), c.u(.18), jit(r, (238, 200, 160)))
        for p, q in (((.32, .5), (.1, .3)), ((.42, .45), (.5, .16)), ((.6, .48), (.9, .3))):
            c.d.polygon([c.p(*p), c.p(p[0] + .22, p[1] + .03), c.p(*q)], fill=[a, b][r.integers(2)])
            c.circle(*c.p(*q), c.u(.05), inks[r.integers(6)])
        c.d.polygon([c.p(.25, .95), c.p(.5, .72), c.p(.75, .95)], fill=b)
        c.curve([c.p(.42, .64), c.p(.5, .69), c.p(.58, .64)], st.red, c.u(.03))
    if r.random() < .4:
        c.twist(r.uniform(.1, .8))
        c.im = Image.fromarray(c.small).resize((W, H), Image.BICUBIC)
        c.d = ImageDraw.Draw(c.im)
        del c.small
    if r.random() < .78:
        word = ['JOKER', 'JOKER', 'JOKER', 'JOKER', 'Joker', 'BIG JOKER', 'WILD'][r.integers(7)]
        how, s = r.integers(8), c.u(r.uniform(.22, .3) if len(word) < 6 else .16)
        if how < 4:
            c.text(word, *c.p(.5, .05), s, ink)
        elif how == 4:
            c.text(word, *c.p(.5, .95), s, ink)
        elif how == 5:
            c.text(word, *c.p(.5, .05), s * .9, ink); c.text(word, *c.p(.5, .95), s * .9, ink)
        else:
            x = .1 if how == 6 else .9
            for i, ch in enumerate(word.replace(' ', '')):
                c.text(ch, *c.p(x, .08 + .84 * i / max(1, len(word) - 1)), c.u(.24 if len(word) < 6 else .17), ink)
    else:
        two = ['百搭', '百搭', '百搭', '聽用', '財神', '大王', '飛', '王'][r.integers(8)]
        big = r.random() < .5
        if len(two) == 1:
            c.glyph(st.wfont, two, *c.p(.5, .5 if big else .14), c.u(.7 if big else .3), c.u(.8 if big else .3), ink)
        elif r.random() < .6:                                # one above the other
            s = .55 if big else .28
            x = .5 if big else [.14, .86][r.integers(2)]
            y = .5 if big else .22
            for i, ch in enumerate(two):
                c.glyph(st.wfont, ch, *c.p(x, y + (i - .5) * s * .78), c.u(s), c.u(s), ink)
        else:
            s = .45 if big else .3
            for i, ch in enumerate(two):
                c.glyph(st.wfont, ch, *c.p(.5 + (i - .5) * s * 1.05, .5 if big else .1), c.u(s), c.u(s), ink)


def draw_set(seed):
    """[(answer, image)] for one invented design."""
    r = np.random.default_rng(seed)
    st = Style(r)
    out = []

    def add(kind, f, *a):
        c = Canvas(st)
        f(c, *a)
        out.append((kind, c.done()))
    for n in range(1, 10):
        add(KIND[f'{n}m'], character, n); add(KIND[f'{n}s'], bamboo, n); add(KIND[f'{n}p'], dots, n)
    if r.random() < .5:                                      # a second bird: they matter more than anything else
        add(BIRD, bamboo, 1)
    keep = st.cool, st.green, st.word, st.black, st.blue, st.dots, st.sticks
    st.cool = st.green = st.word = st.black = st.blue = st.red
    st.dots = st.sticks = (st.red,) * 3
    add(RED_FIVE, character, 5); add(RED_FIVE + 1, bamboo, 5); add(RED_FIVE + 2, dots, 5)
    st.cool, st.green, st.word, st.black, st.blue, st.dots, st.sticks = keep
    for k in 'ESWNRGB':
        add(KIND[k], honour, k)
    names = [NAMES4[0], NAMES4[1]] if r.random() < .75 else [NAMES4[i] for i in r.permutation(len(NAMES4))[:2]]
    for i in range(8):
        add(FLOWER, flower, i, names[i // 4])
    for _ in range(2):
        add(JOKER, joker)
    return out


if __name__ == '__main__':
    rows = [draw_set(s) for s in range(int(sys.argv[2]) if len(sys.argv) > 2 else 14)]
    S = Image.new('RGB', (max(map(len, rows)) * 46, len(rows) * 62), (40, 40, 70))
    for y, row in enumerate(rows):
        for x, (_, im) in enumerate(sorted(row, key=lambda t: t[0])):
            S.paste(im.resize((44, 60), Image.LANCZOS), (x * 46, y * 62))
    S.save(sys.argv[1], quality=90)
    print(S.size)
