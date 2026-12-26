"""Draw made-up tile designs. Each call to draw_set() invents one design (ink colours, dot and
bamboo style, lettering, corner index digits or none) and draws all 34 kinds, 8 flowers and a joker."""
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from tilebank import BH, BW, KIND, UNSURE, WORK

K = 4                                       # draw at 4x, then average down
W, H = BW * K, BH * K
LATIN = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf',
         '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
         '/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf']
LATIN = [f for f in LATIN if os.path.exists(f)]
_g = None


def glyphs():
    global _g
    if _g is None:
        z = np.load(WORK + '/glyphs.npz')
        _g = {}
        for f, c, m in zip(z['font'], z['char'], z['mask']):
            _g.setdefault(str(f), {})[str(c)] = m
    return _g


def jit(r, c, a=18):
    return tuple(int(np.clip(v + r.integers(-a, a + 1), 0, 255)) for v in c)


class Style:
    def __init__(self, r):
        self.r = r
        self.face = jit(r, [(248, 247, 243), (243, 238, 224), (250, 250, 250), (238, 228, 205)][r.integers(4)], 6)
        self.black = jit(r, (28, 32, 38), 14)
        self.blue = jit(r, [(25, 60, 170), (30, 40, 120), (45, 95, 175)][r.integers(3)])
        self.red = jit(r, [(200, 30, 35), (150, 25, 35), (225, 60, 45)][r.integers(3)])
        self.green = jit(r, [(20, 95, 50), (25, 70, 50), (30, 150, 85)][r.integers(3)])
        self.cool = self.blue if r.random() < .5 else self.black
        self.word = self.cool if r.random() < .8 else (self.black if r.random() < .6 else self.green)
        self.dot = r.choice(['rings', 'rings', 'plus', 'flower', 'ringdot', 'solid'])
        self.stick = r.choice(['nodes', 'nodes', 'chain', 'bone', 'smooth'])
        self.stick_w = r.uniform(.085, .15)
        self.core = r.random() < .7
        self.dot_r = r.uniform(.85, 1.1)
        self.m = r.uniform(.07, .17)                    # margin around the art
        self.font = glyphs()[r.choice(sorted(glyphs()))]
        self.wfont = self.font if r.random() < .7 else glyphs()[r.choice(sorted(glyphs()))]
        self.five = '五' if r.random() < .35 else '伍'
        self.wan = '万' if r.random() < .06 else '萬'
        self.num = r.uniform(.42, .62), r.uniform(.28, .4)
        self.wans = r.uniform(.55, .78), r.uniform(.42, .55)
        self.windsize = r.uniform(.55, .85)
        self.index = r.choice(['', '', '', 'left', 'left', 'right'])
        self.ink_index = [self.red, self.red, self.blue, self.black, self.green][r.integers(5)]
        self.latin = r.choice(LATIN)
        self.isize = r.uniform(.17, .26)
        self.picture_dragons = bool(self.index) and r.random() < .5
        self.frame = r.choice(['blank', 'single', 'double', 'double', 'ornate', 'letter'])
        self.scenes = r.random() < .5                   # picture seasons instead of plants


class Canvas:
    def __init__(self, st):
        self.st, self.r = st, st.r
        self.im = Image.new('RGB', (W, H), st.face)
        self.d = ImageDraw.Draw(self.im)
        m = st.m
        top = m + (.05 if st.index else 0)
        self.box = (m * W, top * H * .9, (1 - m) * W, (1 - m * .9) * H)

    def p(self, x, y):
        a, b, c, d = self.box
        return a + (c - a) * x, b + (d - b) * y

    def u(self, s):                                     # length as a share of the art width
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
        m = Image.fromarray(font[ch])
        b = m.getbbox()
        m = m.crop(b).resize((max(1, round(w)), max(1, round(h))), Image.LANCZOS)
        self.im.paste(ink, (round(x - w / 2), round(y - h / 2)), m)

    def text(self, s, x, y, size, ink, anchor='mm', font=None):
        self.d.text((x, y), s, font=ImageFont.truetype(font or self.st.latin, max(8, round(size))), fill=ink, anchor=anchor)

    def index(self, s):
        st = self.st
        if st.index:
            left = st.index == 'left'
            self.text(s, W * (.06 if left else .94), H * .035, W * st.isize, st.ink_index, 'lt' if left else 'rt')

    def curve(self, pts, ink, width):
        self.d.line([tuple(p) for p in pts], fill=ink, width=max(2, round(width)), joint='curve')

    def done(self):
        return self.im.resize((BW, BH), Image.BOX)


def dots(c, n):
    st, r = c.st, c.r
    A, B, R = st.green, st.cool, st.red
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
    if n == 1:
        x, y = c.p(.5, .5)
        q = c.u(r.uniform(.38, .5))
        k = r.integers(4)
        A = [st.green, st.cool, st.green][r.integers(3)]
        c.circle(x, y, q, A)
        if k == 0:
            c.circle(x, y, q * .84, st.face); c.circle(x, y, q * .66, st.green); c.circle(x, y, q * .45, st.face)
            c.circle(x, y, q * .4, R); c.circle(x, y, q * .28, st.face)
        else:
            m = int(r.integers(10, 20))
            c.circle(x, y, q * .9, st.face if k == 1 else A)
            for i in range(m):
                a = 2 * math.pi * i / m
                px, py = x + math.cos(a) * q * .7, y + math.sin(a) * q * .7
                c.circle(px, py, q * .13, A if k == 1 else st.face)
            c.circle(x, y, q * .46, R if r.random() < .8 else st.face)
            c.circle(x, y, q * .32, st.face); c.dot(x, y, q * .24, R, 'plus')
    else:
        s = {2: 1.3, 3: 1.05, 4: 1.1, 5: 1.0, 6: 1.02, 7: .98, 8: 1.02, 9: 1.0}[n]
        for (x, y), ink in zip(P[n], C[n]):
            c.dot(*c.p(x, y), c.u(u * s), ink)
    c.index(str(n))


def bird(c):
    st, r = c.st, c.r
    inks = [st.green, st.red, st.cool]
    r.shuffle(inks)
    a, b, e = inks
    f = 1 if r.random() < .7 else -1
    X = lambda x: .5 + f * (x - .5)
    P = lambda x, y: c.p(X(x), y)
    k = r.integers(6)
    w = c.u(.05)
    oval = lambda x0, y0, x1, y1, ink: c.d.ellipse((*map(min, P(x0, y0), P(x1, y0)), *map(max, P(x0, y1), P(x1, y1))), fill=ink)
    if k == 0:                                          # perched bird with a long tail
        hx, hy = P(.42, .2)
        c.circle(hx, hy, c.u(.13), a); c.circle(hx, hy, c.u(.07), st.face); c.circle(hx, hy, c.u(.035), b)
        c.d.polygon([P(.3, .18), P(.16, .24), P(.3, .26)], fill=b)
        c.d.ellipse((*map(min, P(.32, .27), P(.68, .27)), *map(max, P(.32, .58), P(.68, .58))), fill=a)
        c.d.ellipse((*map(min, P(.42, .33), P(.6, .33)), *map(max, P(.42, .5), P(.6, .5))), fill=e)
        for i in range(int(r.integers(2, 5))):
            c.curve([P(.52, .5), P(.6 + .04 * i, .75), P(.62 + .09 * i, .98)], [a, b, e][i % 3], w)
        c.curve([P(.3, .42), P(.08, .5), P(.05, .42)], a, w); c.curve([P(.66, .42), P(.9, .36), P(.95, .44)], a, w)
    elif k == 1:                                        # peacock
        for i in range(9):
            t = math.pi * (.95 + .13 * i * .9)
            c.curve([P(.45, .6), P(.45 + .42 * math.cos(t), .5 + .42 * math.sin(t))], a, w)
            c.dot(*P(.45 + .4 * math.cos(t), .5 + .4 * math.sin(t)), c.u(.06), e, 'solid')
        c.d.ellipse((*map(min, P(.3, .5), P(.7, .5)), *map(max, P(.3, .76), P(.7, .76))), fill=b)
        c.curve([P(.62, .6), P(.74, .4), P(.72, .3)], b, w * 1.6); c.circle(*P(.72, .28), c.u(.06), b)
        c.curve([P(.45, .75), P(.42, .96)], e, w * .8); c.curve([P(.55, .75), P(.57, .96)], e, w * .8)
    elif k == 3:                                        # slim bird seen from the side, tail hanging down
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
    elif k == 4:                                        # round bird on a branch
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
    elif k == 5:                                        # bird in flight
        c.d.polygon([P(.45, .4), P(.05, r.uniform(.05, .3)), P(.12, .5), P(.4, .58)], fill=a)
        c.d.polygon([P(.5, .4), P(.95, r.uniform(.02, .25)), P(.9, .45), P(.55, .58)], fill=[a, e][r.integers(2)])
        for i in range(3):
            c.curve([P(.42, .45), P(.1 + .05 * i, .25 + .1 * i)], st.face, w * .5); c.curve([P(.55, .45), P(.9 - .05 * i, .2 + .1 * i)], st.face, w * .5)
        oval(.36, .3, .62, .68, b); c.circle(*P(.46, .24), c.u(.1), b); c.circle(*P(.44, .23), c.u(.03), st.face)
        c.d.polygon([P(.36, .22), P(.24, .27), P(.37, .29)], fill=st.red)
        for i in range(int(r.integers(2, 5))):
            c.curve([P(.5, .64), P(.42 + .1 * i, .97)], [e, a, st.red][i % 3], w)
    else:                                               # crane made of strokes
        for i in range(7):
            c.curve([P(.72, .2 + .05 * i), P(.45, .25 + .06 * i), P(.2, .5 + .05 * i)], a if i % 2 else b, w * .8)
        c.curve([P(.7, .18), P(.8, .3), P(.6, .62), P(.3, .8)], e, w)
        c.circle(*P(.74, .17), c.u(.08), a); c.circle(*P(.74, .17), c.u(.035), st.face)
        c.curve([P(.45, .65), P(.4, .95)], b, w * .8); c.curve([P(.55, .6), P(.62, .93)], b, w * .8)


def bamboo(c, n):
    st, r = c.st, c.r
    G, R, B = st.green, st.red, st.cool
    v = lambda x, y, l, ink: c.stick(c.p(x, y - l / 2), c.p(x, y + l / 2), ink)
    if n == 1:
        bird(c)
    elif n == 2:
        v(.5, .24, .46, G); v(.5, .76, .46, G)
    elif n == 3:
        v(.5, .24, .46, R if r.random() < .25 else G); v(.2, .76, .46, G); v(.8, .76, .46, G)
    elif n in (4, 5):
        x = .27 if n == 4 else .16
        for y in (.24, .76):
            v(x, y, .46, G); v(1 - x, y, .46, G)
        if n == 5:
            v(.5, .5, .46, R)
    elif n == 6:
        for y in (.24, .76):
            for x in (.17, .5, .83):
                v(x, y, .46, G)
    elif n == 7:
        mid = B if r.random() < .5 else G
        v(.5, .15, .28, R)
        for y in (.51, .84):
            v(.17, y, .3, G); v(.5, y, .3, mid); v(.83, y, .3, G)
    elif n == 8:
        d = .02
        for y0, y1, a, b in ((.02, .46, .4, .1), (.54, .98, .6, .9)):
            c.stick(c.p(.1, y0), c.p(.1, y1), G); c.stick(c.p(.9, y0), c.p(.9, y1), G)
            c.stick(c.p(.17, a), c.p(.5 - d, b), G); c.stick(c.p(.83, a), c.p(.5 + d, b), G)
    else:
        for y in (.15, .5, .85):
            v(.17, y, .31, G); v(.5, y, .31, R); v(.83, y, .31, B if r.random() < .1 else G)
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
            c.glyph(st.wfont, '中', *c.p(.5, .5), bw * s * r.uniform(.8, 1), bh * s * r.uniform(.9, 1.1), st.red)
            c.index('C')
    elif k == 'G':
        if st.picture_dragons:
            dragon(c, st.green)
        else:
            c.glyph(st.wfont, '発' if r.random() < .08 else '發', *c.p(.5, .5), bw * s * 1.1, bh * s * .85, st.green)
            c.index('F')
    elif st.frame != 'blank':
        ink = st.cool if r.random() < .85 else st.green
        a, b, e, g = c.p(.02, .02) + c.p(.98, .98)
        w = c.u(.05)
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


def scene(c):
    """Seasons on many sets are pictures: people, pots, boats, houses, animals."""
    st, r = c.st, c.r
    ink = lambda: [st.red, st.green, st.cool, st.blue, jit(r, (235, 140, 50))][r.integers(5)]
    k = r.integers(4)
    if k == 0:                                          # person with a robe, hat and staff
        a, b = ink(), ink()
        c.d.polygon([c.p(.5, .28), c.p(r.uniform(.62, .8), .9), c.p(r.uniform(.2, .38), .9)], fill=a)
        c.d.polygon([c.p(.42, .5), c.p(.58, .5), c.p(.6, .9), c.p(.45, .9)], fill=b)
        c.circle(*c.p(.5, .22), c.u(.11), jit(r, (235, 190, 150))); c.d.polygon([c.p(.3, .17), c.p(.5, .04), c.p(.7, .17)], fill=ink())
        c.curve([c.p(.78, .15), c.p(.75, .92)], ink(), c.u(.04))
        c.curve([c.p(.5, .4), c.p(.78, .5)], a, c.u(.08))
    elif k == 1:                                        # pot or basket with plants
        a = ink()
        c.d.polygon([c.p(.22, .55), c.p(.78, .55), c.p(.66, .86), c.p(.34, .86)], fill=a)
        c.d.line([c.p(.3, .68), c.p(.7, .68)], fill=st.face, width=round(c.u(.04)))
        for x in (.36, .64):
            c.curve([c.p(x, .86), c.p(x + (.06 if x > .5 else -.06), .96)], ink(), c.u(.05))
        for _ in range(int(r.integers(4, 9))):
            x, y = r.uniform(.15, .85), r.uniform(.12, .5)
            c.curve([c.p(.5, .56), c.p(x, y)], st.green, c.u(.04)); c.circle(*c.p(x, y), c.u(r.uniform(.04, .1)), ink())
    elif k == 2:                                        # boat, hills, house
        a = ink()
        c.d.polygon([c.p(.1, .72), c.p(.9, .72), c.p(.75, .86), c.p(.25, .86)], fill=a)
        c.d.polygon([c.p(.5, .3), c.p(.5, .68), c.p(r.uniform(.75, .95), .6)], fill=ink())
        for i in range(3):
            c.curve([c.p(.05 + .3 * i, .95), c.p(.15 + .3 * i, .91), c.p(.25 + .3 * i, .95)], ink(), c.u(.04))
        c.curve([c.p(.05, .4), c.p(.2, .25), c.p(.35, .4), c.p(.5, .2), c.p(.65, .4)], ink(), c.u(.05))
    else:                                               # fish or animal
        a, b = ink(), ink()
        x0, y0 = c.p(.2, .4); x1, y1 = c.p(.72, .68)
        c.d.ellipse((x0, y0, x1, y1), fill=a)
        c.d.polygon([c.p(.68, .54), c.p(.95, .35), c.p(.95, .72)], fill=b)
        c.circle(*c.p(.32, .5), c.u(.035), st.face); c.curve([c.p(.4, .4), c.p(.55, .28), c.p(.62, .42)], b, c.u(.06))
    if r.random() < .6:
        c.text(str(r.integers(1, 5)), *c.p([.1, .9][r.integers(2)], .06), c.u(.28), [st.red, st.cool][r.integers(2)])


def flower(c, i):
    st, r = c.st, c.r
    if st.scenes and i >= 4:
        return scene(c)
    for _ in range(int(r.integers(2, 6))):
        x0, x1, x2 = r.uniform(.3, .7), r.uniform(.15, .85), r.uniform(.05, .95)
        y2 = r.uniform(.25, .7)
        pts = [((1 - t) ** 2 * x0 + 2 * t * (1 - t) * x1 + t * t * x2, (1 - t) ** 2 * .97 + 2 * t * (1 - t) * .75 + t * t * y2)
               for t in np.linspace(0, 1, 9)]
        c.curve([c.p(*q) for q in pts], st.green, c.u(r.uniform(.03, .06)))
        for q in pts[2::2]:
            if r.random() < .7:
                s = r.choice([-1, 1])
                c.d.polygon([c.p(*q), c.p(q[0] + s * .1, q[1] - .07), c.p(q[0] + s * .22, q[1] - .03), c.p(q[0] + s * .1, q[1] + .02)],
                            fill=st.green if r.random() < .8 else None, outline=st.green)
        if r.random() < .75:
            b = [st.red, st.red, jit(r, (235, 140, 50)), st.cool][r.integers(4)]
            x, y = c.p(*pts[-1])
            q = c.u(r.uniform(.07, .15))
            for k in range(5):
                a = 2 * math.pi * k / 5
                c.circle(x + math.cos(a) * q, y + math.sin(a) * q, q * .75, b)
                if r.random() < .6:
                    c.circle(x + math.cos(a) * q, y + math.sin(a) * q, q * .45, st.face)
            c.circle(x, y, q * .4, b)
    if r.random() < .3:                                 # a pot or basket
        c.d.polygon([c.p(.3, .72), c.p(.7, .72), c.p(.62, .97), c.p(.38, .97)], fill=st.cool, outline=st.red)
    a, b = (.1, .9) if r.random() < .5 else (.9, .1)
    if r.random() < .85:
        c.text(str(i % 4 + 1), *c.p(a, .08), c.u(.3), [st.red, st.cool][r.integers(2)])
    if r.random() < .8:
        c.glyph(st.wfont, '春夏秋冬梅蘭菊竹'[i], *c.p(b, .1), c.u(.3), c.u(.3), [st.red, st.cool][r.integers(2)])


def joker(c):
    st, r = c.st, c.r
    ink = [st.red, st.blue, st.green, st.black][r.integers(4)]
    if r.random() < .75:
        c.text('JOKER', *c.p(.5, .06), c.u(.27), ink)
    else:
        for i, ch in enumerate('JOKER'):
            c.text(ch, *c.p(.12, .1 + .2 * i), c.u(.24), ink)
    x, y = c.p(.55, .6)
    c.circle(x, y, c.u(.38), None, [st.blue, st.black, st.red][r.integers(3)], c.u(.04))
    for _ in range(int(r.integers(8, 22))):
        a, q = r.uniform(0, 6.28), r.uniform(0, .3)
        px, py = x + math.cos(a) * c.u(q), y + math.sin(a) * c.u(q)
        c.curve([(px, py), (px + c.u(r.uniform(-.12, .12)), py + c.u(r.uniform(-.12, .12)))], [st.green, st.red, st.cool][r.integers(3)], c.u(.04))


def draw_set(seed):
    """[(kind, image)] for one invented design."""
    r = np.random.default_rng(seed)
    st = Style(r)
    out = []

    def add(kind, f, *a):
        c = Canvas(st)
        f(c, *a)
        out.append((kind, c.done()))
    for n in range(1, 10):
        add(KIND[f'{n}m'], character, n); add(KIND[f'{n}s'], bamboo, n); add(KIND[f'{n}p'], dots, n)
    if not st.index or r.random() < .3:                 # riichi red fives: the same tile all in red
        cool, green, word, black, blue = st.cool, st.green, st.word, st.black, st.blue
        st.cool = st.green = st.word = st.black = st.blue = st.red
        add(KIND['5m'], character, 5); add(KIND['5s'], bamboo, 5); add(KIND['5p'], dots, 5)
        st.cool, st.green, st.word, st.black, st.blue = cool, green, word, black, blue
    for k in 'ESWNRGB':
        add(KIND[k], honour, k)
    for i in range(8):
        add(KIND['f'], flower, i)
    add(UNSURE, joker)
    return out


if __name__ == '__main__':
    rows = [draw_set(s) for s in range(int(sys.argv[2]) if len(sys.argv) > 2 else 14)]
    S = Image.new('RGB', (max(map(len, rows)) * 46, len(rows) * 62), (40, 40, 70))
    for y, row in enumerate(rows):
        for x, (_, im) in enumerate(sorted(row, key=lambda t: t[0])):
            S.paste(im.resize((44, 60), Image.LANCZOS), (x * 46, y * 62))
    S.save(sys.argv[1], quality=90)
    print(S.size)
