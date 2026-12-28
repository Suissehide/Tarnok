#!/usr/bin/env python3
"""Le coffre ouvert de l'extraction : dessine par code, en `FRAMES` images d'eclats.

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


def lid(g):
    """Le couvercle rabattu en arriere : on voit son dedans, plus sombre."""
    edge = 26 + 26 * ((XX - CX) / 106) ** 2
    m = (np.abs(XX - CX) < 106) & (YY > edge) & (YY < 150)
    g.part(m, GOLD[2], 3)
    g.fill(m & (YY < edge + 4), GOLD[0])
    g.fill(m & (YY >= edge + 4) & (YY < edge + 7), GOLD[1])
    g.fill(m & (YY >= edge + 10), GOLD[3])
    inside = (np.abs(XX - CX) < 93) & (YY > edge + 13) & (YY < 140)
    g.fill(dilate(inside, 2), NIGHT)
    depth = YY - edge - 13
    for i in range(6):
        slat = inside & (depth >= i * 17) & (depth < (i + 1) * 17)
        g.fill(slat, DARK[1 if i < 2 else 2])
        grain(g, slat, i + 3, DARK, True)
        g.fill(slat & (depth < i * 17 + 2), DARK[0])
        g.fill(slat & (depth >= i * 17 + 15), DARK[3])
    g.fill(inside & (depth < 9), DARK[3])
    g.fill(inside & (np.abs(XX - CX) > 86), DARK[3])
    for x in (-52, 52):
        b = inside & (np.abs(XX - CX - x) < 8)
        g.fill(dilate(b, 2) & inside, NIGHT)
        g.fill(b, GOLD[3])
        g.fill(b & (XX < CX + x - 3), GOLD[2])
        g.fill(b & (depth < 9), GOLD[4])
        for y in (62, 92):
            rivet(g, CX + x, y)
    for x in (-99.5, 99.5):
        for y in (68, 98, 124):
            rivet(g, CX + x, y)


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


main()
