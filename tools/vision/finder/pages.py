"""Invented print: newspapers, hand cards, score sheets, signs, money, calendars, screens. Small black shapes in rows on a
light ground are what a finder of tiles is most easily fooled by, so tables, walls, shirts and phones carry a lot of it."""
import glob
import numpy as np
from PIL import Image, ImageDraw, ImageFont

LATIN = [f for p in ('dejavu/DejaVu*.ttf', 'liberation/Liberation*.ttf', 'freefont/Free*.ttf') for f in sorted(glob.glob('/usr/share/fonts/truetype/' + p))]
HAN = [f for p in ('wqy/*.ttc', 'fonts-japanese-gothic.ttf') for f in sorted(glob.glob('/usr/share/fonts/truetype/' + p))] or LATIN
COMMON = '的一是不了在人有我他中来上大为和国地到以说时要就出会可也你对生能而子得于着下自之年过发后作里用道行所然家种事成方多经去法学如都同现当没动面起看定天分还进好小部其主样理心本前开但因只从想实日者意无力它与长把机十民第公此已工使情明性知全三又关点正业外将两高间由问很最重并物手应向头文体美相见被利什二等产或新己制身果加西月话合回特代内信表化老给世位次度门任常先海通教原东声提立及比员解水名真论处走义各入几口认条平系气题活更别打女变四神何电数安少报才结反受目太量再感建务做接必场件计管期市直资命山金指许统区保至形社便空决展马科司五基眼书非听白界光放强即像难思王象完设式色路记南品住告类求据程北边交规万取望术领共确传师观清今切院让识候带导争运'
WORDS = 'the of and to in is for on that with as was his they at be this from have or by one had not but what all were when we there can an your which their said if do will each about how up out them then she many some so these would other into has more her two like him see time could no make than first been its who now people my made over did down only way find use may water long little very after called just where most know get through back much go good new write our me man too any day same right look think also around another came come work three must because does part even place well such here take why help put different away again off went old number great tell men say small every found still between name should home big give air line set own under read last never us left end along while might next sound below saw something thought both few those always show large often together asked house world going want school important until form food keep children feet land side without boy once animals life enough took sometimes four head above kind began almost live page got'.split()
_fonts = {}


def font(path, size):
    k = (path, int(size))
    if k not in _fonts:
        if len(_fonts) > 400: _fonts.clear()
        _fonts[k] = ImageFont.truetype(path, int(size))
    return _fonts[k]


def ink(rng, dark=True):
    c = rng.choice([(20, 20, 24), (20, 20, 24), (30, 40, 120), (170, 25, 30), (20, 110, 60), (90, 40, 110), (200, 90, 20)]) + rng.integers(-15, 16, 3)
    return tuple(int(v) for v in np.clip(c if dark else 255 - np.array(c) // 3, 0, 255))


def line(rng, han, n):
    if han: return ''.join(COMMON[i] for i in rng.integers(0, len(COMMON), n))
    s = ''
    while len(s) < n: s += (WORDS[rng.integers(len(WORDS))] if rng.random() < .85 else str(rng.integers(0, 5000))) + ' '
    return s[:n]


def news(rng, d, w, h, photo):
    han = rng.random() < .5; f = (HAN if han else LATIN)[rng.integers(len(HAN if han else LATIN))]; c = ink(rng) if rng.random() < .2 else (30, 30, 32); y = 8
    if rng.random() < .8: s = int(rng.integers(28, 80)); d.text((10, 6), line(rng, han, 4 + int(w / s * (1 if han else 1.8))), fill=ink(rng), font=font(f, s)); y = s + 18
    n, s = int(rng.integers(1, 5)), int(rng.integers(7, 16)); cw = (w - 12) / n
    for k in range(n):
        v = y
        while v < h - s:
            u = rng.random()
            if u < .02: q = int(rng.integers(18, 34)); d.text((8 + k * cw, v), line(rng, han, int(cw / q * (1 if han else 1.6))), fill=ink(rng), font=font(f, q)); v += q + 6; continue
            if u < .03 and photo is not None: q = int(cw * rng.uniform(.5, .9)); d._image.paste(photo.resize((int(cw - 10), q)), (int(8 + k * cw), int(v))); v += q + 5; continue
            d.text((8 + k * cw, v), line(rng, han, int(cw / s * (.95 if han else 1.75))), fill=c, font=font(f, s)); v += s * rng.uniform(1.15, 1.3) if rng.random() < .97 else s * 2.4


def hands(rng, d, w, h, photo):
    """Like the yearly card of American mahjong: groups of equal digits and letters in three colours."""
    f = LATIN[rng.integers(len(LATIN))]; s = int(rng.integers(11, 26)); v = 8; tones = [ink(rng), ink(rng), (25, 25, 28)]
    while v < h - s:
        if rng.random() < .1: d.text((w * .3, v), line(rng, False, 14).upper(), fill=(25, 25, 28), font=font(f, s)); v += s * 1.5; continue
        x = 8 + rng.uniform(0, 14)
        while x < w - s * 2:
            word = str(rng.choice(list('123456789FDNEWS'))) * int(rng.integers(1, 6)); d.text((x, v), word, fill=tones[rng.integers(3)], font=font(f, s)); x += d.textlength(word + ' ', font=font(f, s))
        d.text((8, v + s * 1.05), line(rng, False, int(w / s * 2.6)), fill=(90, 90, 95), font=font(f, max(6, s * .6))); v += s * rng.uniform(1.7, 2.2)


def grid(rng, d, w, h, photo):
    """A score sheet, a calendar or a keyboard: cells with something in each."""
    n, m = int(rng.integers(3, 12)), int(rng.integers(4, 16)); cw, ch = (w - 16) / n, (h - 16) / m; f = LATIN[rng.integers(len(LATIN))]; keys = rng.random() < .35; c = ink(rng); s = min(cw, ch) * rng.uniform(.35, .7); k = 0
    for j in range(m):
        for i in range(n):
            q = [8 + i * cw, 8 + j * ch, 8 + (i + 1) * cw, 8 + (j + 1) * ch]; k += 1
            if keys: d.rounded_rectangle([q[0] + 2, q[1] + 2, q[2] - 2, q[3] - 2], 4, fill=(245, 245, 242) if rng.random() < .97 else ink(rng), outline=(140, 140, 140))
            else: d.rectangle(q, outline=(120, 120, 125))
            if rng.random() < .85: d.text((q[0] + cw * .2, q[1] + ch * .15), str(k) if rng.random() < .5 else str(rng.integers(0, 99)) if not keys else chr(rng.integers(65, 91)), fill=c if rng.random() < .8 else ink(rng), font=font(f, max(6, s)))


def sign(rng, d, w, h, photo):
    han = rng.random() < .7; F = HAN if han else LATIN; f = F[rng.integers(len(F))]; v = rng.uniform(4, 40)
    while v < h - 20:
        s = int(rng.uniform(.08, .5) * w); t = line(rng, han, max(1, int(w / s * (1 if han else 1.7)))); d.text((rng.uniform(4, 30), v), t, fill=ink(rng, rng.random() < .6), font=font(f, s)); v += s * rng.uniform(1.1, 1.7)


def money(rng, d, w, h, photo):
    c = ink(rng)
    for _ in range(60): x, y, r = rng.uniform(0, w), rng.uniform(0, h), rng.uniform(5, 120); d.ellipse([x - r, y - r, x + r, y + r], outline=tuple(int(v * .5 + 110) for v in c))
    f = LATIN[rng.integers(len(LATIN))]; t = str(rng.choice([1, 5, 10, 20, 50, 100, 500, 1000]))
    for x, y in ((8, 6), (w * .72, h * .8), (w * .7, 6)): d.text((x, y), t, fill=c, font=font(f, int(min(w, h) * rng.uniform(.12, .22))))
    x, y, r = w * rng.uniform(.3, .7), h * .5, min(w, h) * .28; d.ellipse([x - r * .8, y - r, x + r * .8, y + r], fill=tuple(int(v * .6 + 80) for v in c), outline=c)


def page(rng, photos=()):
    """One printed sheet, RGB float."""
    kind = rng.choice([news, hands, grid, sign, money], p=[.36, .2, .2, .16, .08]); w, h = int(rng.integers(300, 560)), int(rng.integers(360, 720))
    if kind is money or rng.random() < .15: w, h = max(w, h), min(w, h)
    back = np.array([250, 248, 242]) if kind in (news, hands, grid) and rng.random() < .75 else rng.integers(60, 256, 3); photo = None
    im = Image.new('RGB', (w, h), tuple(int(v) for v in back)); d = ImageDraw.Draw(im); d._image = im
    if len(photos): photo = Image.fromarray(photos[rng.integers(len(photos))])
    if photo is not None and kind is sign and rng.random() < .4: im.paste(photo.resize((w, h))); 
    kind(rng, d, w, h, photo)
    t = np.asarray(im, np.float32)
    return 255 - t if rng.random() < .08 else t
