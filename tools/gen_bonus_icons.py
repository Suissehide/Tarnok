#!/usr/bin/env python3
"""Quatre icones de bonus, dessinees par code : egide, second souffle, transfusion, fracture.

    python3 tools/gen_bonus_icons.py

104 px de cote, dessinees sur une grille de 52 (deux pixels par point) : aplats
francs, contour encre, lumiere en haut a gauche. Rien n'est tire du pack.
"""
import math
from pathlib import Path

from PIL import Image

OUT = Path(__file__).resolve().parent.parent / 'front/src/assets/icons'
N = 52


def rgb(c):
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4)) + (255,)


INK = rgb('161c2e')
GOLD = [rgb(c) for c in ('fff3b0', 'f7cf5a', 'e0a138', 'a8692e')]
RED = [rgb(c) for c in ('ff8c78', 'f36b55', 'd33f3b', '8f3848')]
BLUE = [rgb(c) for c in ('dff6ff', '8fd3ec', '4a9cc4', '2c5f8f')]
GREEN = [rgb(c) for c in ('e2f7c0', '9fd67a', '56a862', '2f6b58')]
STONE = [rgb(c) for c in ('e6e2d4', 'bdb8ad', '8d8a8c', '5c5a68')]
VIOLET = [rgb(c) for c in ('f0d9ff', 'bb8ae0', '8450b8', '4f2f80')]


class Icon:
    def __init__(self):
        self.px = {}

    def part(self, inside, colour):
        """Une piece : son contour encre d'abord, puis son aplat ombre."""
        pts = [(x, y) for y in range(N) for x in range(N) if inside(x + 0.5, y + 0.5)]
        for x, y in pts:
            for i, j in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                if 0 <= x + i < N and 0 <= y + j < N:
                    self.px[x + i, y + j] = INK
        for x, y in pts:
            self.px[x, y] = colour(x + 0.5, y + 0.5)

    def paint(self, inside, c):
        """Un detail pose sur une piece, sans contour."""
        for y in range(N):
            for x in range(N):
                if (x, y) in self.px and inside(x + 0.5, y + 0.5):
                    self.px[x, y] = c

    def save(self, name):
        im = Image.new('RGBA', (N, N), (0, 0, 0, 0))
        for p, c in self.px.items():
            im.putpixel(p, c)
        im.resize((104, 104), Image.NEAREST).save(OUT / f'bonus-{name}.png', optimize=True)


def disc(cx, cy, r):
    return lambda x, y: (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def poly(*p):
    def inside(x, y):
        odd = False
        for (x1, y1), (x2, y2) in zip(p, p[1:] + p[:1]):
            if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                odd = not odd
        return odd
    return inside


def ramp(c, cx, cy, r):
    """Ombrage en diagonale : clair en haut a gauche."""
    def at(x, y):
        t = ((x - cx) + (y - cy)) / r
        return c[0] if t < -0.95 else c[1] if t < 0 else c[2] if t < 0.8 else c[3]
    return at


def heart(cx, cy, s):
    def inside(x, y):
        u, v = (x - cx) / s, (cy - y) / s
        return (u * u + v * v - 1) ** 3 - u * u * v ** 3 <= 0
    return inside


def drop(cx, top, r):
    cy = top + 2 * r
    return lambda x, y: disc(cx, cy, r)(x, y) or (
        top <= y <= cy and abs(x - cx) <= r * ((y - top) / (2 * r)) ** 0.8)


def spark(ic, cx, cy, r):
    ic.part(lambda x, y: abs(x - cx) ** 0.6 + abs(y - cy) ** 0.6 <= r ** 0.6,
            lambda x, y: GOLD[0])


# Egide : un ecu bleu dans une bulle de lumiere.
ic = Icon()
ic.part(lambda x, y: 20.5 <= math.hypot(x - 26, y - 26) <= 23.5, ramp(BLUE, 26, 26, 22))
ecu = lambda k: poly((26 - 13 * k, 14), (26, 14 - 3 * k), (26 + 13 * k, 14), (26 + 13 * k, 26),
                     (26 + 8 * k, 26 + 8 * k), (26, 26 + 13 * k), (26 - 8 * k, 26 + 8 * k), (26 - 13 * k, 26))
ic.part(ecu(1), ramp(GOLD, 26, 25, 16))
ic.paint(poly((16, 16.5), (26, 14), (36, 16.5), (36, 25.5), (32, 32), (26, 35.5), (20, 32), (16, 25.5)), BLUE[2])
ic.paint(poly((16, 16.5), (26, 14), (26, 35.5), (20, 32), (16, 25.5)), BLUE[1])
ic.paint(poly((26, 18), (30, 24), (26, 30), (22, 24)), GOLD[1])
ic.paint(poly((26, 18), (26, 30), (22, 24)), GOLD[0])
spark(ic, 43, 9, 5)
ic.save('shield')

# Second souffle : un coeur bande, souleve par le vent.
ic = Icon()
for y0, x0, x1 in ((31, 3, 22), (38, 8, 27), (45, 5, 20)):
    ic.part(lambda x, y, y0=y0, x0=x0, x1=x1: x0 <= x <= x1 and abs(y - y0 - 1.5 * math.sin(x / 3)) <= 1.4,
            lambda x, y: BLUE[1] if x > 12 else BLUE[0])
ic.part(heart(29, 21, 15), ramp(RED, 29, 21, 17))
ic.paint(disc(21, 14, 2.6), RED[0])
bande = lambda x, y: abs((x - 29) * 0.55 + (y - 21)) <= 3.6 and heart(29, 21, 14.6)(x, y)
ic.paint(lambda x, y: abs((x - 29) * 0.55 + (y - 21)) <= 4.8 and heart(29, 21, 14.6)(x, y), INK)
ic.paint(bande, STONE[0])
ic.paint(lambda x, y: bande(x, y) and (x - 29) * 0.55 + (y - 21) > 1.6, STONE[1])
ic.paint(lambda x, y: bande(x, y) and int(x) % 7 == 1, STONE[2])
ic.save('secondWind')

# Transfusion : l'eclair d'une reaction tombe dans une goutte de sang.
ic = Icon()
ic.part(drop(26, 5, 14), ramp(RED, 26, 32, 17))
ic.paint(disc(18, 29, 2.6), RED[0])
ic.part(poly((29, 18), (20, 32), (25.5, 32), (22, 43), (33, 28), (27.5, 28), (32, 18)),
        lambda x, y: GOLD[0] if x < 26 else GOLD[1])
ic.part(disc(8, 15, 4), ramp(BLUE, 8, 15, 5))
ic.part(disc(44, 15, 4), ramp(VIOLET, 44, 15, 5))
ic.save('transfusion')

# Fracture : une pierre fendue par une pointe d'energie.
ic = Icon()
for a in range(8):
    c, s = math.cos(a * math.pi / 4 + 0.35), math.sin(a * math.pi / 4 + 0.35)
    ic.part(lambda x, y, c=c, s=s: 0 <= (x - 26) * c + (y - 28) * s <= 23
            and abs((x - 26) * -s + (y - 28) * c) <= 3.2 * (1 - ((x - 26) * c + (y - 28) * s) / 24),
            lambda x, y: VIOLET[1])
roc = poly((14, 20), (22, 12), (33, 13), (41, 22), (40, 35), (31, 43), (18, 42), (11, 32))
ic.part(roc, ramp(STONE, 26, 28, 19))
fente = poly((25, 12), (30, 12), (27, 21), (33, 27), (27, 33), (30, 43), (24, 43), (22, 33), (27, 27), (21, 21))
ic.paint(lambda x, y: roc(x, y) and any(fente(x + i, y) for i in (-1.3, 0, 1.3)), INK)
ic.paint(lambda x, y: roc(x, y) and fente(x, y), VIOLET[1])
ic.paint(lambda x, y: roc(x, y) and fente(x + 1.4, y) and fente(x - 1.2, y), VIOLET[0])
spark(ic, 44, 8, 5)
ic.save('fracture')
