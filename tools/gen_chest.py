#!/usr/bin/env python3
"""Les coffres : celui de l'extraction, en `FRAMES` images d'eclats, et le petit
(ferme, ouvert) que porte le porteur. Dessines par code.

    python3 tools/gen_chest.py

Un texel par pixel du canevas de 1920, comme les planches qui l'entourent :
aplats francs, contour nuit de trois texels. Rien n'est tire du pack.
"""
import math
import random
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parent.parent / 'front/src/assets/fx/coffre.png'
W, H, FRAMES = 300, 250, 8
CX = W / 2
YY, XX = np.mgrid[0:H, 0:W].astype(float)
XX += 0.5
YY += 0.5


def rgb(c):
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))


NIGHT = rgb('1b1a2e')
GOLD = [rgb(c) for c in ('fff6c4', 'ffdf6b', 'f2b63c', 'c47f28', '7f4a20')]
WOOD = [rgb(c) for c in ('b98553', '9a6640', '7a4c33', '5b3629', '412621')]
DARK = [rgb(c) for c in ('6b4230', '523027', '3b2222', '2a1a20')]
GEMS = {
    'rubis': [rgb(c) for c in ('ffc9c0', 'f4604f', 'c4313f', '7c1f3a')],
    'saphir': [rgb(c) for c in ('dff8ff', '6cc6ee', '3a86cf', '27508f')],
    'emeraude': [rgb(c) for c in ('e4ffc4', '79d069', '3a9a5c', '216350')],
    'amethyste': [rgb(c) for c in ('f0d9ff', 'b98ae0', '8450b8', '4f2f80')],
}


def dilate(m, n):
    for k in range(n):
        p = np.pad(m, 1)
        out = p[1:-1, 1:-1] | p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]
        if k % 2:  # un tour sur deux en carre : le contour s'arrondit
            out |= p[:-2, :-2] | p[2:, 2:] | p[:-2, 2:] | p[2:, :-2]
        m = out
    return m


class Img:
    def __init__(self):
        self.px = np.zeros((H, W, 4), np.uint8)

    def fill(self, m, c):
        self.px[m] = (*c, 255)

    def part(self, m, c, line=2):
        """Une piece : son contour nuit d'abord, puis son aplat."""
        self.fill(dilate(m, line), NIGHT)
        self.fill(m, c)


def box(x0, y0, x1, y1):
    return (XX >= x0) & (XX < x1) & (YY >= y0) & (YY < y1)


def grain(g, m, seed, ramp, dark=False):
    """Le fil du bois : des veines longues et quelques noeuds."""
    n = np.sin(XX * .045 + seed * 2.1 + np.sin(YY * .33 + seed) * 1.7) + np.sin(YY * 1.05 + seed * 5 + np.sin(XX * .06 + seed) * 2)
    g.fill(m & (n > 1.25), ramp[0 if not dark else 1])
    g.fill(m & (n < -1.3), ramp[3])


def rivet(g, x, y, r=3.2):
    d = np.hypot(XX - x, YY - y)
    g.fill(d < r + 1.4, GOLD[4])
    g.fill(d < r, GOLD[2])
    g.fill(np.hypot(XX - x + 1, YY - y + 1) < r * .5, GOLD[0])


def band(g, m, axis, lo, hi):
    """Une ferrure doree, eclairee d'en haut a gauche."""
    g.part(m, GOLD[2])
    t = ((XX if axis == 'x' else YY) - lo) / (hi - lo)
    g.fill(m & (t < .3), GOLD[1])
    g.fill(m & (t < .14), GOLD[0])
    g.fill(m & (t > .72), GOLD[3])


def coin(g, x, y, rx, ry, ang=0., line=1):
    c, s = math.cos(ang), math.sin(ang)
    u = (XX - x) * c + (YY - y) * s
    v = -(XX - x) * s + (YY - y) * c
    edge = np.hypot(u / rx, (v - 3) / ry) < 1
    top = np.hypot(u / rx, v / ry) < 1
    g.fill(dilate(edge | top, line), GOLD[4] if line == 1 else NIGHT)
    g.fill(edge, GOLD[3])
    g.fill(top, GOLD[1])
    inner = np.hypot(u / (rx * .66), v / (ry * .66))
    g.fill(top & (inner < 1), GOLD[2])
    g.fill(top & (inner < 1) & (inner > .62) & (u + v > 0), GOLD[1])
    g.fill(top & (np.hypot(u / rx, v / ry) > .74) & (u + v * 1.5 < -rx * .35), GOLD[0])


def gem(g, x, y, r, kind):
    ramp = GEMS[kind]
    u, v = XX - x, YY - y
    m = (np.abs(u) + np.abs(v) * .55 < r) & (v > -r * .62) & (np.abs(u) * .85 + v < r * 1.02)
    g.part(m, ramp[1])
    g.fill(m & (u > r * .25), ramp[2])
    g.fill(m & (v > r * .1) & (u > -r * .2), ramp[2])
    g.fill(m & (v > r * .1) & (u > r * .32), ramp[3])
    g.fill(m & (v < -r * .24) & (np.abs(u) < r * .5), ramp[0])
    g.fill(m & (u < -r * .42) & (v < r * .1), ramp[0])


def pave(x0, y0, x1, y1, lean=0., r=0.):
    """Un pave aux coins du haut arrondis ; `lean` : ce que chaque cote rentre en haut."""
    k = np.clip((y1 - YY) / (y1 - y0), 0, 1) * lean
    m = (XX >= x0 + k) & (XX < x1 - k) & (YY >= y0) & (YY < y1)
    if r:
        dx = np.maximum(0, np.abs(XX - (x0 + x1) / 2) - ((x1 - x0) / 2 - k - r))
        dy = np.maximum(0, y0 + r - YY)
        m &= np.hypot(dx, dy) < r
    return m


def lid(g):
    """Le couvercle rabattu en arriere, vu d'un peu haut : le dos bombe qui
    depasse derriere, le cadre dore du bord, et le creux du tonneau dedans."""
    # Le dos : du bois cercle, dans le prolongement des ferrures de la facade.
    back = pave(CX - 100, 24, CX + 100, 70, 5, 17)
    g.part(back, WOOD[2], 3)
    for y0, y1, k in ((24, 30, 0), (30, 40, 1), (40, 70, 2)):
        plank = back & (YY >= y0) & (YY < y1)
        g.fill(plank, WOOD[k])
        grain(g, plank, y0 * .3, WOOD[k:] + WOOD[-1:] * k)
    for y in (31, 41):
        g.fill(back & (YY >= y) & (YY < y + 2), WOOD[4])
    for x in (-90, -54, 54, 90):
        b = back & (np.abs(XX - CX - x * .97) < 8)
        band(g, b, 'x', CX + x * .97 - 8, CX + x * .97 + 8)
        g.fill(b & (YY < 28), GOLD[0])
    # Le cadre : le bord du couvercle, face a nous.
    rim = pave(CX - 107, 48, CX + 107, 152, 5, 8)
    hole = pave(CX - 93, 62, CX + 93, 152, 4, 3)
    g.part(rim, GOLD[2], 3)
    g.fill(rim & (YY < 52), GOLD[0])
    g.fill(rim & (YY >= 52) & (YY < 55), GOLD[1])
    g.fill(rim & (YY >= 58) & (YY < 62), GOLD[3])
    side = rim & ~hole & (YY >= 62)
    g.fill(side & (XX < CX - 100), GOLD[1])
    g.fill(side & (XX > CX) & (XX < CX + 97), GOLD[1])
    g.fill(side & (XX > CX + 101), GOLD[3])
    # Le creux : les deux joues, puis les lattes, plus claires au fond du bombe.
    g.fill(dilate(hole, 2) & rim, NIGHT)
    g.fill(hole, DARK[3])
    inside = hole & (np.abs(XX - CX) < 78 + np.clip((YY - 74) * -.9, 0, 12)) & (YY > 72)
    for i, k in enumerate((3, 2, 1, 1, 2)):
        slat = inside & (YY >= 72 + i * 15) & (YY < 87 + i * 15)
        g.fill(slat, DARK[k])
        grain(g, slat, i + 3, DARK, True)
        g.fill(slat & (YY < 74 + i * 15), DARK[max(0, k - 1)])
        g.fill(slat & (YY >= 85 + i * 15), DARK[3])
    g.fill(hole & (np.abs(np.abs(XX - CX) - 79) < 1.2), NIGHT)
    for x in (-54, 54):
        b = inside & (np.abs(XX - CX - x) < 7)
        g.fill(dilate(b, 2) & inside, NIGHT)
        g.fill(b, GOLD[3])
        g.fill(b & (XX < CX + x - 3), GOLD[2])
        g.fill(b & (YY < 84), GOLD[4])
        rivet(g, CX + x, 95)
    for x in (-88, -30, 30, 88):
        rivet(g, CX + x, 55.5, 2.6)
    for x in (-98.5, 98.5):
        for y in (78, 104, 128):
            rivet(g, CX + x, y)


def small(opened):
    """Le meme coffre en 48 x 48, pour la partie : ferme, ou ouvert sur son or."""
    g = Img()
    g.fill(pave(5, 29, 43, 45), NIGHT)
    if opened:
        g.part(pave(6, 3, 42, 12, 1, 4), WOOD[1])
        g.fill(pave(8, 3, 40, 5, 1), WOOD[0])
        for x in (7, 37):
            g.fill(pave(x, 4, x + 4, 12), GOLD[1])
        g.part(pave(4, 10, 44, 30, 1, 2), GOLD[2])
        g.fill(pave(5, 10, 43, 12, 1), GOLD[0])
        g.fill(pave(41, 13, 43, 30), GOLD[3])
        g.fill(pave(8, 14, 40, 30), NIGHT)
        g.fill(pave(9, 15, 39, 30), DARK[2])
        g.fill(pave(9, 18, 39, 19), DARK[3])
        heap_top = 28 - 9 * np.maximum(0, 1 - (np.abs(XX - 24) / 16) ** 2)
        m = (YY >= heap_top) & (YY < 30) & (np.abs(XX - 24) < 15)
        g.part(m, GOLD[2], 1)
        for x, y in ((15, 26), (21, 22), (28, 24), (34, 27), (24, 27)):
            c = pave(x - 2, y - 1, x + 3, y + 2)
            g.fill(c, GOLD[4])
            g.fill(pave(x - 2, y - 1, x + 2, y + 1), GOLD[1])
            g.fill(pave(x - 2, y - 1, x, y), GOLD[0])
        for x, y, kind in ((18, 24, 'rubis'), (31, 23, 'saphir')):
            d = np.abs(XX - x) + np.abs(YY - y)
            g.fill(d < 4, NIGHT)
            g.fill(d < 3, GEMS[kind][2])
            g.fill((d < 3) & (XX + YY < x + y), GEMS[kind][1])
            g.fill(pave(x - 1, y - 2, x, y - 1), GEMS[kind][0])
    else:
        g.part(pave(4, 12, 44, 30, 0, 7), WOOD[2])
        g.fill(pave(4, 12, 44, 22, 0, 7), WOOD[1])
        g.fill(pave(8, 13, 40, 16), WOOD[0])
        g.fill(pave(4, 21, 44, 22), WOOD[4])
        for x in (4, 38):
            b = pave(4, 12, 44, 30, 0, 7) & (XX >= x) & (XX < x + 6)
            g.fill(dilate(b, 1) & pave(4, 12, 44, 30, 0, 7), NIGHT)
            g.fill(b, GOLD[2])
            g.fill(b & (XX < x + 2), GOLD[1])
            g.fill(b & (YY < 15), GOLD[0])
            g.fill(b & (XX >= x + 5), GOLD[3])
    g.part(pave(5, 30, 43, 45), WOOD[2])
    g.fill(pave(5, 32, 43, 37), WOOD[1])
    g.fill(pave(5, 37, 43, 38), WOOD[4])
    for x in (5, 37):
        g.fill(pave(x - 1, 30, x + 7, 45) & pave(5, 30, 43, 45), NIGHT)
        g.fill(pave(x, 30, x + 6, 45), GOLD[2])
        g.fill(pave(x, 30, x + 2, 45), GOLD[1])
        g.fill(pave(x + 5, 30, x + 6, 45), GOLD[3])
    g.part(pave(3, 28, 45, 32), GOLD[2])
    g.fill(pave(3, 28, 45, 29), GOLD[0])
    g.fill(pave(3, 31, 45, 32), GOLD[3])
    g.part(pave(19, 28, 29, 39), GOLD[1])
    g.fill(pave(19, 28, 21, 39), GOLD[0])
    g.fill(pave(27, 28, 29, 39), GOLD[3])
    g.fill(pave(23, 31, 25, 36) | pave(22, 31, 26, 33), NIGHT)
    return g.px[:48, :48]


def heap(g, rnd):
    """Le tas : un fond d'or, puis des pieces du fond vers l'avant."""
    top = 141 - 53 * np.maximum(0, 1 - (np.abs(XX - CX) / 96) ** 2.1)
    m = (np.abs(XX - CX) < 92) & (YY > top) & (YY < 158)
    g.part(m, GOLD[3])
    spots = []
    for _ in range(210):
        x = CX + rnd.uniform(-86, 86)
        y0 = 141 - 53 * max(0, 1 - (abs(x - CX) / 96) ** 2.1)
        spots.append((rnd.uniform(y0 + 1, 156), x))
    for y, x in sorted(spots):
        coin(g, x, y, rnd.uniform(8, 10), rnd.uniform(3.6, 7), rnd.uniform(-.6, .6))


def goblet(g, x, y):
    """Une coupe plantee dans l'or : `y` est le bord."""
    v = YY - y
    half = np.where(v < 22, 14 - 9 * (np.maximum(0, v) / 22) ** 2.4, 3.2)
    m = (np.abs(XX - x) < half) & (v >= 0) & (v < 36)
    for side in (-1, 1):
        d = np.hypot((XX - x - side * 13) / 7, (YY - y - 9) / 8)
        g.part((d < 1) & (d > .55), GOLD[3])
    g.part(m, GOLD[2])
    g.fill(m & (XX < x - half * .3), GOLD[1])
    g.fill(m & (np.abs(XX - x + half * .55) < 2), GOLD[0])
    g.fill(m & (XX > x + half * .45), GOLD[3])
    rim = np.hypot((XX - x) / 15, (YY - y) / 4.4)
    g.part(rim < 1, GOLD[1])
    g.fill(rim < .72, GOLD[4])
    gem(g, x, y + 13, 5, 'rubis')


def crown(g, x, y):
    """Une couronne posee de biais au sommet : `y` est son pied."""
    u = (XX - x) + (YY - y) * .14
    v = YY - y + (XX - x) * .14
    q = np.abs(((u + 27) % 18) - 9) / 9
    m = (np.abs(u) < 27 - v * .02) & (v < 0) & (v > -14 - 17 * (1 - q))
    back = (np.hypot(u / 26, (v + 14) / 6) < 1)
    g.part(back, GOLD[4])
    g.part(m, GOLD[2])
    g.fill(m & (u < -14), GOLD[1])
    g.fill(m & (q > .72) & (v < -14), GOLD[3])
    g.fill(m & (u > 17), GOLD[3])
    base = m & (v > -11)
    g.fill(dilate(base, 1) & m, GOLD[4])
    g.fill(base, GOLD[1])
    g.fill(base & (v > -4), GOLD[3])
    for k, kind in ((-18, 'saphir'), (0, 'rubis'), (18, 'emeraude')):
        gem(g, x + k * .98 + 1, y - 7 - k * .14, 4.6, kind)
    for k in (-18, 0, 18):
        px, py = x + k + 4, y - 33 - k * .14
        d = np.hypot(XX - px, YY - py)
        g.part(d < 4, GOLD[1])
        g.fill(np.hypot(XX - px + 1, YY - py + 1) < 1.7, GOLD[0])


def necklace(g, rnd):
    """Un rang de perles qui deborde sur la facade."""
    for i in range(17):
        t = i / 16
        x = CX - 82 + 46 * t
        y = 141 + 34 * math.sin(math.pi * t)
        d = np.hypot(XX - x, YY - y)
        g.part(d < 3.6, rgb('e9e2f2'), 1)
        g.fill((d < 3.6) & (XX + YY > x + y + 1.5), rgb('b3a9cf'))
        g.fill(np.hypot(XX - x + 1.2, YY - y + 1.2) < 1.3, (255, 255, 255))
    gem(g, CX - 59, 181, 8, 'saphir')


def front(g):
    half = 108 - (YY - 148) * .07
    body = (np.abs(XX - CX) < half) & (YY >= 150) & (YY < 232)
    g.part(body, WOOD[2], 3)
    for i in range(4):
        y0 = 162 + i * 15
        plank = body & (YY >= y0) & (YY < y0 + 15)
        g.fill(plank, WOOD[1 if i < 2 else 2])
        grain(g, plank, i * 1.7, WOOD if i < 2 else WOOD[1:] + WOOD[-1:])
        g.fill(plank & (YY < y0 + 2), WOOD[0 if i < 2 else 1])
        g.fill(plank & (YY >= y0 + 13), WOOD[4])
    g.fill(body & (YY < 169), WOOD[4])  # l'ombre du rebord
    for x in (-56, 56):
        b = body & (np.abs(XX - CX - x) < 9)
        band(g, b, 'x', CX + x - 9, CX + x + 9)
        for y in (174, 192, 210):
            rivet(g, CX + x, y)
    for side in (-1, 1):
        b = body & (side * (XX - CX) > half - 17)
        lo = CX + side * 100 - 9
        band(g, b, 'x', lo, lo + 18)
        for y in (174, 192, 210):
            rivet(g, CX + side * 97, y)
    for y0, y1, w in ((150, 163, 113), (221, 234, 109)):
        m = (np.abs(XX - CX) < w) & (YY >= y0) & (YY < y1)
        band(g, m, 'y', y0, y1)
    for x in (-84, -28, 28, 84):
        rivet(g, CX + x, 227.5, 2.6)
    # La serrure : un ecu, sa bordure, le trou de la cle.
    for grow, c in ((0, None), (-4, 3), (-6, 1)):
        u, v = np.abs(XX - CX), YY - 158
        w = 23 + grow
        m = (v >= -grow) & (v < 46 + grow * 1.4) & (u < np.where(v < 26, w, w * np.sqrt(np.maximum(0, 1 - ((v - 26) / (21 + grow)) ** 2))))
        if c is None:
            g.part(m, GOLD[2], 3)
            g.fill(m & (XX < CX - 17), GOLD[0])
            g.fill(m & (v < 4), GOLD[0])
            g.fill(m & (XX > CX + 16), GOLD[3])
        else:
            g.fill(m, GOLD[c])
            if c == 1:
                g.fill(m & (XX - CX + v * .6 > 20), GOLD[2])
    hole = (np.hypot(XX - CX, YY - 174) < 6.4) | ((np.abs(XX - CX) < 2.2 + (YY - 174) * .17) & (YY > 174) & (YY < 193))
    g.fill(dilate(hole, 1), GOLD[4])
    g.fill(hole, NIGHT)


def spill(g):
    """Ce qui a deborde : sur le rebord, et dans l'herbe."""
    for x, y, a in ((-92, 149, .3), (-24, 151, -.2), (30, 150, .25), (47, 153, -.3), (74, 150, .15), (90, 152, -.4)):
        coin(g, CX + x, y, 9.5, 5.4, a, 2)
    gem(g, CX + 60, 148, 10, 'emeraude')
    for x, y, a in ((-128, 226, .1), (-117, 234, -.1), (-134, 236, .2), (-106, 241, 0), (120, 230, -.1), (134, 236, .15), (112, 240, .1)):
        coin(g, CX + x, y, 10, 5.4, a, 2)
    # Une petite pile, a droite.
    for k in range(4):
        coin(g, CX + 128 + (k % 2), 226 - k * 5, 10, 5, 0, 2)
    gem(g, CX - 122, 217, 9, 'amethyste')
    gem(g, CX + 104, 234, 7, 'rubis')


def sparkle(px, x, y, s):
    u, v = np.abs(XX - x), np.abs(YY - y)
    px[(np.minimum(u, v) < 1.6) & (u + v < s + 1.5)] = (*GOLD[1], 255)
    px[(np.minimum(u, v) < .9) & (u + v < s)] = (255, 255, 255, 255)
    px[u + v < s * .42] = (255, 255, 255, 255)


GLINTS = ((-30, 64, 0, 11), (44, 104, 3, 9), (-66, 124, 5, 8), (14, 118, 6, 8), (82, 143, 1, 8), (-10, 166, 4, 7), (128, 208, 2, 8), (-122, 214, 7, 8))
SIZE = (.45, 1, .6)


def main():
    rnd = random.Random(11)
    g = Img()
    shade = np.hypot((XX - CX) / 146, (YY - 236) / 12) < 1
    g.px[shade] = (*NIGHT, 90)
    lid(g)
    heap(g, rnd)
    goblet(g, CX + 46, 84)
    crown(g, CX - 14, 96)
    for x, y, r, kind in ((-54, 112, 10, 'rubis'), (16, 110, 11, 'saphir'), (74, 130, 9, 'amethyste'), (-34, 128, 8, 'emeraude')):
        gem(g, CX + x, y, r, kind)
    # Quelques pieces par-dessus : rien n'est pose, tout est enfonce.
    for x, y in ((-28, 102), (0, 104), (38, 120), (56, 119), (-62, 124), (24, 124), (-44, 138), (-10, 134), (6, 143), (70, 141)):
        coin(g, CX + x, y, 9.5, rnd.uniform(4, 6.4), rnd.uniform(-.5, .5))
    front(g)
    necklace(g, rnd)
    spill(g)
    sheet = np.zeros((H, W * FRAMES, 4), np.uint8)
    for f in range(FRAMES):
        px = g.px.copy()
        for x, y, at, s in GLINTS:
            k = (f - at) % FRAMES
            if k < len(SIZE):
                sparkle(px, CX + x, y, s * SIZE[k])
        sheet[:, f * W:(f + 1) * W] = px
    img = Image.fromarray(sheet)
    img.quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE).save(OUT, optimize=True)
    print(OUT, img.size, OUT.stat().st_size)
    mini = Image.fromarray(np.hstack([small(False), small(True)]))
    mini.save(OUT.with_name('coffre-porteur.png'), optimize=True)


main()
