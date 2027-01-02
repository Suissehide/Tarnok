#!/usr/bin/env python3
"""Ce que les boss lancent : gourdin, marteau, rocher, poses dans forge.webp.

    python3 tools/gen_boss_fx.py

Range les images SOUS la planche d'origine (`BASE_H`) : relancer l'outil refait
donc le meme fichier (puis `npx biome check --write` pour le json). Dessines par
code, rien n'est tire du pack. Arme couchee, tete vers la droite, ancre au centre
de rotation.
"""
import json
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

FX = Path(__file__).resolve().parent.parent / 'front/src/assets/fx'
BASE_H = 1467
INK = (27, 26, 46, 255)


def rgb(c):
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4)) + (255,)


def outlined(im):
    """Le contour : un pixel d'encre autour de la silhouette, puis deux texels par pixel."""
    a = im.getchannel('A')
    ring = ImageChops.subtract(a.filter(ImageFilter.MaxFilter(3)), a)
    im.paste(INK, (0, 0), ring)
    return im.resize((im.width * 2, im.height * 2), Image.NEAREST)


def clipped(im, draw):
    """Dessine par-dessus, sans sortir de ce qui est deja peint."""
    top = Image.new('RGBA', im.size)
    draw(ImageDraw.Draw(top))
    im.paste(top, (0, 0), ImageChops.multiply(top.getchannel('A'), im.getchannel('A')))


def gourdin():
    dark, mid, lit, pale, cut = map(rgb, ('5a3632', '855344', 'a8704f', 'c99565', 'dcb67e'))
    im = Image.new('RGBA', (104, 44))
    d = ImageDraw.Draw(im)
    # Le manche s'evase vers la tete.
    top = [(6, 18), (34, 16), (52, 11), (70, 5), (88, 4), (96, 9)]
    bot = [(98, 33), (90, 39), (72, 38), (54, 32), (34, 27), (6, 25)]
    d.polygon(top + bot, fill=mid)
    clipped(im, lambda g: g.polygon([(x, y + 15 if x > 50 else y + 6) for x, y in top]
                                    + [(99, 44), (0, 44)], fill=dark))
    clipped(im, lambda g: g.polygon([(6, 20), (34, 19), (52, 16), (70, 12), (90, 12), (90, 21),
                                     (70, 21), (52, 21), (34, 22), (6, 22)], fill=lit))
    clipped(im, lambda g: g.line([(36, 18), (54, 13), (70, 8), (86, 7)], fill=pale, width=2))
    # Les veines, puis les noeuds.
    for pts in ([(40, 24), (56, 26), (70, 29), (84, 29)], [(58, 20), (66, 18), (78, 18)],
                [(62, 34), (74, 34)], [(44, 20), (50, 19)]):
        clipped(im, lambda g, p=pts: g.line(p, fill=INK if len(p) == 2 else dark, width=1))
    for x, y in ((66, 24), (80, 14)):
        d.ellipse([x - 4, y - 3, x + 4, y + 3], fill=dark)
        d.ellipse([x - 2, y - 1, x + 2, y + 1], fill=INK)
    # La coupe, et ses cernes.
    d.ellipse([87, 5, 101, 38], fill=cut, outline=dark)
    d.ellipse([90, 11, 99, 32], outline=lit)
    d.ellipse([92, 17, 97, 26], outline=mid)
    # La poignee de cuir.
    for x in range(8, 30, 5):
        d.line([(x, 17), (x + 3, 26)], fill=rgb('e0b04e'), width=2)
    return outlined(im), (52, 22)


def marteau():
    dark, mid, lit, pale = map(rgb, ('5b7486', '8eabb5', 'b9d3d3', 'e6f4ee'))
    wood, shade, rope = map(rgb, ('9a6a48', '6b4438', '3f6f92'))
    im = Image.new('RGBA', (96, 68))
    d = ImageDraw.Draw(im)
    d.rectangle([4, 30, 62, 37], fill=wood)
    d.rectangle([4, 35, 62, 37], fill=shade)
    for x in range(8, 30, 5):
        d.line([(x, 30), (x + 3, 37)], fill=rope, width=2)
    d.rectangle([2, 28, 6, 39], fill=rope)
    # La tete : un bloc ebreche, eclaire d'en haut.
    d.polygon([(52, 8), (58, 4), (84, 3), (92, 9), (93, 30), (90, 36), (93, 58), (86, 64),
               (60, 65), (52, 60), (54, 42), (51, 30)], fill=mid)
    clipped(im, lambda g: g.polygon([(50, 2), (94, 2), (94, 11), (80, 15), (50, 14)], fill=pale))
    clipped(im, lambda g: g.polygon([(50, 14), (80, 15), (80, 30), (66, 46), (50, 42)], fill=lit))
    clipped(im, lambda g: g.polygon([(80, 15), (95, 11), (95, 66), (50, 66), (50, 56), (78, 54)],
                                    fill=dark))
    for pts in ([(62, 22), (68, 30), (65, 38), (72, 46)], [(84, 24), (88, 32)],
                [(58, 50), (64, 53)], [(68, 30), (74, 28)]):
        d.line(pts, fill=INK, width=1)
    for x, y in ((57, 18), (72, 20), (60, 32), (74, 9)):
        d.line([(x, y), (x + 4, y)], fill=rgb('ffffff'), width=1)
    d.rectangle([54, 27, 60, 40], fill=rope)
    d.line([(54, 29), (60, 29)], fill=rgb('7ab6d4'), width=2)
    return outlined(im), (60, 34)


def rocher():
    ink, dark, mid, lit, pale = map(rgb, ('3b3a50', '5f6174', '8a8d9c', 'b3b5bd', 'dcdad3'))
    im = Image.new('RGBA', (84, 80))
    d = ImageDraw.Draw(im)
    edge = [(10, 26), (22, 9), (43, 3), (62, 9), (76, 24), (80, 44), (72, 63), (54, 75), (32, 76),
            (13, 65), (4, 46)]
    d.polygon(edge, fill=mid)
    # Les facettes : lumiere en haut a gauche, ombre en bas a droite.
    d.polygon([edge[0], edge[1], edge[2], (40, 20), (22, 32)], fill=pale)
    d.polygon([edge[2], edge[3], (56, 26), (40, 20)], fill=lit)
    d.polygon([edge[0], (22, 32), (20, 52), edge[10]], fill=lit)
    d.polygon([(22, 32), (40, 20), (56, 26), (50, 46), (32, 50)], fill=lit)
    d.polygon([edge[4], edge[5], edge[6], (60, 54), (62, 36)], fill=dark)
    d.polygon([edge[6], edge[7], edge[8], (40, 62), (60, 54)], fill=dark)
    d.polygon([edge[8], edge[9], (20, 52), (40, 62)], fill=ink)
    for pts in ([(40, 20), (44, 31), (39, 38), (46, 47)], [(44, 31), (52, 34)],
                [(20, 52), (28, 56)], [(64, 44), (70, 50)], [(56, 26), (62, 36), (60, 54)]):
        d.line(pts, fill=ink, width=1)
    for x, y in ((26, 18), (34, 11), (28, 38), (13, 36), (50, 14)):
        d.line([(x, y), (x + 4, y - 1)], fill=rgb('ffffff'), width=1)
    # La mousse, et la terre arrachee avec lui.
    for x, y, r in ((62, 15, 5), (68, 20, 4), (55, 11, 3)):
        clipped(im, lambda g, x=x, y=y, r=r: g.ellipse([x - r, y - r, x + r, y + r], fill=rgb('5f9450')))
        clipped(im, lambda g, x=x, y=y, r=r: g.ellipse([x - r, y - r, x + r - 3, y], fill=rgb('8dbd5f')))
    return outlined(im), (42, 40)


def main():
    sheet = Image.open(FX / 'forge.webp').convert('RGBA')
    meta = json.loads((FX / 'forge.json').read_text())
    arts = {'gourdin': gourdin(), 'marteau': marteau(), 'rocher': rocher()}
    out = Image.new('RGBA', (sheet.width, BASE_H + max(im.height for im, _ in arts.values())))
    out.paste(sheet.crop((0, 0, sheet.width, BASE_H)), (0, 0))
    x = 0
    for name, (im, (ax, ay)) in arts.items():
        out.paste(im, (x, BASE_H))
        meta[name] = [x, BASE_H, im.width, im.height, 1, ax * 2, ay * 2]
        x += im.width + 1
    out.save(FX / 'forge.webp', lossless=True, exact=True)
    (FX / 'forge.json').write_text(json.dumps(meta, indent=2) + '\n')


if __name__ == '__main__':
    main()
