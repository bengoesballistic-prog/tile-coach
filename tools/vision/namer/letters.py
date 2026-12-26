"""Render the characters and small pictures needed to invent tiles, from openly licensed (SIL OFL) fonts, to masks.

Only used to draw training tiles; no font and no picture of one is shipped. The fonts are npm packages
@fontsource/<name>, unpacked under $TC_SCRATCH/ds/fonts/<name>/package and $TC_SCRATCH/camera-work/fonts/<name>/package.
"""
import glob, io, json, os
import numpy as np
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont
from answers import ROOT, WORK

CHARS = ('一二三四五伍六七八九萬万東东南西北中發発发白春夏秋冬梅蘭兰菊竹福祿壽喜富貴榮華花百搭財神聽用飛大王鬼龍鳳漁樵耕讀琴棋書畫日月風雪')
BIRDS = '🐦🦅🦆🦉🦚🦜🦢🦩🦤🕊🐓🦃🐧🪿🐔🐤'
PLANTS = '🌸🌺🌻🌼🌷🌹🥀💐🌱🌿🍀🎋🎍🪴🌾🍁🍂🪷🪻🌳🌲🌴🍃🍄🍑🍒🍇🍊🍍🍈'
SCENES = '👲👸🧙🧝🤴🧘🎎⛵🚣🏯⛩🏠🏮🏺🦋🐟🐠🐈🐀🐛🐇🐒🐘🐢🎐🍵🛶🏞🗻🌊🌙☀⛄🌅🎏🐎🦌🐉'
JOKERS = '🤡🃏🎭⭐🌟🐉🐲👑🎩🎪❤♠♣♦🔔👹👺💰🌈🎃🦄🦋🌞🌝🔥🎲🏆🎈🎀💎🦁🐯🐬🌀☯⚡'
S = 96


def ranges(text):
    out = set()
    for part in text.replace('U+', '').split(','):
        a, _, b = part.partition('-')
        out.update(range(int(a, 16), int(b or a, 16) + 1))
    return out


def mask(font, c, size=160):
    im = Image.new('L', (size * 2, size * 2))
    ImageDraw.Draw(im).text((size // 2, size // 3), c, 255, font=font)
    box = im.getbbox()
    if not box:
        return None
    g = im.crop(box)
    k = S / max(g.size)
    g = g.resize((max(1, round(g.size[0] * k)), max(1, round(g.size[1] * k))), Image.LANCZOS)
    o = Image.new('L', (S, S))
    o.paste(g, ((S - g.size[0]) // 2, (S - g.size[1]) // 2))
    return np.asarray(o)


def package(folder, wanted):
    """{(family-weight, character): mask} for one font package."""
    fam, out = os.path.basename(folder), {}
    subsets = {k.strip('[]'): ranges(v) for k, v in json.load(open(folder + '/package/unicode.json')).items()}
    weights = {f.rsplit('-', 2)[1] for f in glob.glob(f'{folder}/package/files/*-normal.woff2')}
    for weight in sorted(weights & {'400', '700', '900'} or weights):
        for name, have in subsets.items():
            need = [c for c in wanted if ord(c) in have]
            f = f'{folder}/package/files/{fam}-{name}-{weight}-normal.woff2'
            if not need or not os.path.exists(f):
                continue
            t, b = TTFont(f), io.BytesIO()
            cmap = t.getBestCmap()
            t.flavor = None
            t.save(b)
            font = ImageFont.truetype(io.BytesIO(b.getvalue()), 160)
            for c in need:
                if ord(c) in cmap and (m := mask(font, c)) is not None:
                    out[f'{fam}-{weight}', c] = m
    return out


def pictures():
    """Small colour pictures, already apart from their background: {character: S x S x 4}."""
    font = ImageFont.truetype('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 109)
    out = {}
    for c in dict.fromkeys(BIRDS + PLANTS + SCENES + JOKERS):
        im = Image.new('RGBA', (160, 160), (0, 0, 0, 0))
        ImageDraw.Draw(im).text((10, 10), c, font=font, embedded_color=True)
        box = im.getbbox()
        if box:
            out[c] = np.asarray(im.crop(box).resize((S, S), Image.LANCZOS))
    return out


def main():
    all_, marks = {}, {}
    for d in sorted(glob.glob(ROOT + '/ds/fonts/*') + glob.glob(WORK + '/fonts/*')):
        if not os.path.exists(d + '/package/unicode.json'):
            continue
        if d.endswith('noto-emoji'):
            marks = {(f, c): m for (f, c), m in package(d, BIRDS + PLANTS + SCENES + JOKERS).items()}
            continue
        got = package(d, CHARS)
        all_.update(got)
        print(os.path.basename(d), len({f for f, _ in got}), 'weights, lacks', ''.join(c for c in CHARS if not any(k[1] == c for k in got)), flush=True)
    pics = pictures()
    np.savez_compressed(WORK + '/letters.npz', font=np.array([k[0] for k in all_]), char=np.array([k[1] for k in all_]), mask=np.stack(list(all_.values())),
                        mfont=np.array([k[0] for k in marks]), mchar=np.array([k[1] for k in marks]), mmask=np.stack(list(marks.values())),
                        pchar=np.array(list(pics)), pic=np.stack(list(pics.values())))
    print(len(all_), 'characters,', len(marks), 'line pictures,', len(pics), 'colour pictures')


if __name__ == '__main__':
    main()
