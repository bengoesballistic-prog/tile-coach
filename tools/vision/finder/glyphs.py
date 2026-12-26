"""Render the few characters found on tiles from openly licensed (SIL OFL) fonts to small masks.

Used only to draw extra training tiles; no font or font image is shipped.
Fonts: npm packages @fontsource/<name>, unpacked under $TC_SCRATCH/ds/fonts/<name>/package.
"""
import glob, io, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont
from tilebank import ROOT, WORK

CHARS = '一二三四五伍六七八九萬万東南西北中發発白春夏秋冬梅蘭菊竹福祿壽貴花'
S = 96


def main():
    names, chars, masks = [], [], []
    for d in sorted(glob.glob(ROOT + '/ds/fonts/*/package/files')):
        fam = d.split('/')[-3]
        for weight in ('400', '700', '800', '500', '600'):
            left = set(CHARS)
            for f in sorted(glob.glob(f'{d}/{fam}-*-{weight}-normal.woff2')):
                if not left:
                    break
                t = TTFont(f)
                have = {c for c in left if ord(c) in t.getBestCmap()}
                if have:
                    b = io.BytesIO()
                    t.flavor = None
                    t.save(b)
                    font = ImageFont.truetype(io.BytesIO(b.getvalue()), 160)
                    for c in have:
                        im = Image.new('L', (260, 260))
                        ImageDraw.Draw(im).text((50, 30), c, 255, font=font)
                        box = im.getbbox()
                        if box:
                            g = im.crop(box)
                            k = S / max(g.size)
                            g = g.resize((max(1, round(g.size[0] * k)), max(1, round(g.size[1] * k))), Image.LANCZOS)
                            o = Image.new('L', (S, S))
                            o.paste(g, ((S - g.size[0]) // 2, (S - g.size[1]) // 2))
                            names.append(f'{fam}-{weight}'); chars.append(c); masks.append(np.asarray(o))
                    left -= have
    np.savez_compressed(WORK + '/glyphs.npz', font=np.array(names), char=np.array(chars), mask=np.stack(masks))
    for n in sorted(set(names)):
        print(n, ''.join(c for m, c in zip(names, chars) if m == n))


if __name__ == '__main__':
    main()
