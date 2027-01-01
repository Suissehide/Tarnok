#!/usr/bin/env python3
"""Impacts, trainees et poix des armes : dessines par code, poses dans armes.webp.

    python3 tools/gen_weapon_fx.py

Remplace les clips du meme nom dans front/src/assets/fx/armes.json et range leurs
images SOUS la planche d'origine (`BASE_H`) : relancer l'outil refait donc
exactement le meme fichier (puis `npx biome check --write` pour le json). Deux texels par px monde, cap vers la droite, aplats
francs sans transparence partielle. Rien n'est tire du pack.
"""
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image

FX = Path(__file__).resolve().parent.parent / 'front/src/assets/fx'
BASE_H = 4029
N = 280
YY, XX = np.mgrid[0:N, 0:N].astype(float)
X = XX - N / 2 + 0.5
Y = YY - N / 2 + 0.5
TAU = math.tau

RAMPS = {
    'acier': ['ffffff', 'dfe8f0', '9fb2c4', '566580'],
    'sang': ['ffe3ea', 'ff7a9c', 'e0315f', '7d1840'],
    'violet': ['ffffff', 'd9c2ff', '9a5cff', '4f2c9c'],
    'rose': ['ffffff', 'ffb8ea', 'f04fc0', '8c2478'],
    'braise': ['fff6c8', 'ffc53a', 'ff7a3c', 'b32d1c'],
    'givre': ['ffffff', 'c6f3ff', '7ad8ff', '2f74c4'],
    'foudre': ['ffffff', 'fff7a0', 'f3e94b', 'c78a1a'],
    'or': ['fffbe0', 'ffe27a', 'e9b44c', '96622a'],
    'vif': ['ffffff', 'e2dfff', 'b9b4ff', '6a61b8'],
    'pierre': ['f4f1ea', 'cfcbc6', '8d8a94', '4a4857'],
    'vert': ['ffffff', 'd2f7a6', '7fd069', '2f7d5a'],
    'poix': ['ffcf7a', 'b8742f', '3d2a33', '1a1320'],
    'encens': ['fff0c0', 'f2b550', 'b8742f', '5a3320'],
    'chaux': ['ffffff', 'f7f1e0', 'e8dcc0', 'ab946e'],
}
RGB = {k: [tuple(int(c[i:i + 2], 16) for i in (0, 2, 4)) for c in v] for k, v in RAMPS.items()}


def h(a, b=0):
    s = math.sin(a * 127.1 + b * 311.7) * 43758.5453
    return s - math.floor(s)


def ease(k):
    return 1 - (1 - min(1, max(0, k))) ** 3


class Img:
    def __init__(self):
        self.px = np.zeros((N, N, 4), np.uint8)

    def fill(self, mask, ramp, tone):
        self.px[mask] = (*RGB[ramp][tone], 255)

    def tones(self, depth, ramp, cuts=(0, .16, .42, .68)):
        """`depth` : 0 au bord, 1 au coeur. Du ton d'ombre a l'eclat."""
        for tone, cut in zip((3, 2, 1, 0), cuts):
            self.fill(depth > cut, ramp, tone)

    def erase(self, mask):
        self.px[mask] = 0

    # --- formes ---
    def disc(self, x, y, r, ramp, cuts=(0, .16, .42, .68)):
        if r > .6:
            self.tones(1 - np.hypot(X - x, Y - y) / r, ramp, cuts)

    def spike(self, x, y, a, length, width, ramp, tail=.3, cuts=(0, .16, .42, .68)):
        """Un losange effile : la pointe a `length`, le talon a `-length * tail`."""
        if length < 1.5 or width < .8:
            return
        c, s = math.cos(a), math.sin(a)
        u = (X - x) * c + (Y - y) * s
        v = -(X - x) * s + (Y - y) * c
        t = np.where(u >= 0, 1 - u / length, 1 + u / max(.1, length * tail))
        self.tones(np.where(t > 0, t - np.abs(v) / width, -1), ramp, cuts)

    def slash(self, r, thick, mid, half, ramp, x=0., y=0., sharp=.8):
        """Un croissant : epais au milieu de sa course, effile aux deux bouts."""
        dx, dy = X - x, Y - y
        d = np.hypot(dx, dy)
        q = (np.arctan2(dy, dx) - mid + math.pi) % TAU - math.pi
        w = thick * np.maximum(0, 1 - (np.abs(q) / half) ** 2) ** sharp
        inside = r - d
        depth = np.where((w > .8) & (inside > 0) & (inside < w), 1 - inside / np.maximum(w, .1), -1)
        self.tones(depth, ramp, (0, .16, .4, .66))

    def ring(self, r, w, ramp, gap=0., seed=1, sq=1., n=14):
        d = np.hypot(X, Y / sq)
        cell = ((np.arctan2(Y / sq, X) / TAU) % 1 * n).astype(int)
        keep = np.array([h(i, seed) >= gap for i in range(n + 1)])[cell]
        self.tones(np.where(keep, 1 - np.abs(d - r) / w, -1), ramp, (0, .22, .5, .8))

    def bolt(self, a, r0, r1, seed, w, ramp='foudre'):
        pts = []
        n = 5
        for i in range(n + 1):
            r = r0 + (r1 - r0) * i / n
            j = 0 if i in (0, n) else (h(seed, i) - .5) * (r1 - r0) * .42
            pts.append((math.cos(a) * r - math.sin(a) * j, math.sin(a) * r + math.cos(a) * j))
        best = np.full((N, N), -1.)
        for i, ((x0, y0), (x1, y1)) in enumerate(zip(pts, pts[1:])):
            dx, dy = x1 - x0, y1 - y0
            t = np.clip(((X - x0) * dx + (Y - y0) * dy) / max(.01, dx * dx + dy * dy), 0, 1)
            ww = w * (1 - .7 * (i + t) / n)
            best = np.maximum(best, 1 - np.hypot(X - x0 - t * dx, Y - y0 - t * dy) / ww)
        self.tones(best, ramp, (0, .3, .5, .72))

    def flame(self, x, y, a, length, width, ramp='braise', bend=0.):
        """Une langue : ronde au pied, pointue et tordue au bout."""
        if length < 3 or width < 1:
            return
        c, s = math.cos(a), math.sin(a)
        u = ((X - x) * c + (Y - y) * s) / length
        v = -(X - x) * s + (Y - y) * c - bend * np.maximum(0, u) ** 2
        w = width * np.where(u < .25, np.sqrt(np.maximum(0, 1 - ((u - .25) / .45) ** 2)),
                             np.maximum(0, 1 - (u - .25) / .75) ** .8)
        self.tones(np.where(w > .5, 1 - np.abs(v) / np.maximum(w, .1) - np.maximum(0, u) * .35, -1), ramp,
                   (0, .22, .5, .74))

    def spark(self, x, y, s, ramp, tone=0):
        """Un eclat a quatre branches, `s` texels de bras."""
        if s >= 1:
            m = np.abs(X - x) + np.abs(Y - y)
            self.fill((np.minimum(np.abs(X - x), np.abs(Y - y)) < 1) & (m < s), ramp, min(3, tone + 1))
            self.fill(m < max(1.2, s * .45), ramp, tone)


# --- Impacts : f(image, tick, duree) -------------------------------------------

def bits(g, u, n, ramp, seed, r0, r1, life, size, lift=0., spin=False, spread=TAU, mid=0.):
    """Des eclats qui partent vite, ralentissent et maigrissent. `lift` : ils retombent (>0) ou montent (<0)."""
    k = u / life
    if k >= 1:
        return
    for i in range(n):
        a = mid + spread * ((i + .5) / n - .5 + (h(i, seed) - .5) * .7 / n)
        v = .6 + .4 * h(seed, i)
        d = r0 + (r1 - r0) * v * ease(k)
        x, y = math.cos(a) * d, math.sin(a) * d + lift * k * k
        s = size * (.7 + .6 * h(i, seed + 4)) * (1 - k ** 2)
        g.spike(x, y, a + (k * 7 * (h(i, 9) - .5) if spin else 0), s, max(1.4, s * .42), ramp, .8)


def dague(g, u, n):
    k = u / n
    turn = -1.25 + 2.1 * ease(k * 1.7)
    g.slash(42, 24 * (1 - k) ** .8, turn, .35 + 1.05 * ease(k * 3) * (1 - .55 * k), 'acier', x=-10)
    bits(g, u, 6, 'acier', 3, 14, 50, n, 9, spread=2.4)
    if u < 2:
        g.spike(8, 0, 0, 30 - 8 * u, 8, 'acier', 1)
        g.spike(8, 0, TAU / 4, 22 - 8 * u, 7, 'acier', 1)


def moulin(g, u, n):
    k = u / n
    for i in (0, 1):
        g.slash(44, 24 * (1 - k) ** .8, i * math.pi + 2.6 * ease(k), .3 + 1.1 * ease(k * 3) * (1 - .5 * k), 'sang')
    bits(g, u, 8, 'sang', 5, 12, 50, n, 9, lift=10)
    if u < 2:
        g.disc(0, 0, 13 - 4 * u, 'sang')


def arbalete(g, u, n):
    k = u / n
    g.ring(12 + 34 * ease(k), 7 * (1 - k), 'violet', gap=k * .7, sq=1)
    w = 11 * (1 - k * 1.5)
    g.spike(6, 0, 0, 78 * ease(.35 + k), w, 'violet', .75)
    bits(g, u, 7, 'violet', 2, 12, 66, n, 15, spread=1.9)


def gueule(g, u, n):
    k = u / n
    for i in range(5):
        a = -TAU / 4 + (i - 2) * .42
        q = min(1, max(0, k * 1.35 - i % 2 * .12))
        if q < 1:
            size = math.sin(math.pi * min(1, q + .22)) if q < .78 else 0
            g.flame((i - 2) * 9, 12 - 26 * q, a, 40 * size, 12 * size, bend=(h(i, 3) - .5) * 24)
    for i in range(6):
        q = k * (.8 + .4 * h(i, 2))
        if q < 1:
            g.spark((h(i, 1) - .5) * 54, 6 - 58 * q, 4.5 * (1 - q) + 1, 'braise', i % 2)


def couronne(g, u, n):
    k = u / n
    for i in range(7):
        a = i / 7 * TAU + k * 1.6
        d = 8 + 26 * ease(k)
        g.spike(math.cos(a) * d, math.sin(a) * d, a + .5, 21 * (1 - k ** 1.6), 7.5 * (1 - k), 'rose', .7)
    if u < 3:
        g.disc(0, 0, 14 - 4 * u, 'rose')
    bits(g, u, 5, 'rose', 6, 20, 50, n, 5)


def tromblon(g, u, n):
    k = u / n
    if u < 4:
        for i in range(8):
            g.spike(0, 0, i / 8 * TAU + .2, (30 if i % 2 else 19) * (1 - u * .22), 8, 'or', .1)
        g.disc(0, 0, 11 - 2 * u, 'or')
    bits(g, u, 9, 'or', 4, 12, 52, n, 8, lift=14)
    if 2 < u:
        g.ring(18 + 14 * ease(k), 4 * (1 - k), 'pierre', gap=.35 + k * .5)


def sceptre(g, u, n):
    k = u / n
    r = 40 * ease(.3 + k * 1.4)
    w = 7 * (1 - k)
    for i in range(6):
        a = i / 6 * TAU + .26
        c, s = math.cos(a), math.sin(a)
        g.spike(c * r * .45, s * r * .45, a, r * .62, w, 'givre', .8)
        for side in (-1, 1):
            g.spike(c * r * .62, s * r * .62, a + side * .95, r * .32, w * .7, 'givre', .1)
    if u < 3:
        g.disc(0, 0, 13 - 3 * u, 'givre')
    bits(g, u, 7, 'givre', 8, 26, 54, n, 7, lift=12)


def marteau(g, u, n):
    k = u / n
    step = u // 2
    for i in range(6):
        if h(i, step + 3) > .2 + k * .6:
            g.bolt(i / 6 * TAU + h(step, i) * .8, 4, 26 + 26 * h(i, step), step * 9 + i, 7.5 * (1 - k * .6))
    if u < 4:
        g.disc(0, 0, 17 - 4 * u, 'foudre')
    bits(g, u, 6, 'foudre', 7, 14, 54, n, 6)


def croissant(g, u, n):
    k = u / n
    turn = -1.5 + 2.4 * ease(k * 1.5)
    g.slash(52, 30 * (1 - k) ** .8, turn, .4 + 1.15 * ease(k * 3) * (1 - .5 * k), 'vif', x=-14)
    g.slash(33, 11 * (1 - k), turn - .35, .9 * (1 - .4 * k), 'vif', x=-14)
    for i in range(5):
        q = u - i * .8
        if q > 0 and q < 9:
            a = -1 + i * .55
            d = 34 + 14 * ease(q / 9)
            g.spark(math.cos(a) * d - 8, math.sin(a) * d, 8 * math.sin(math.pi * q / 9) + 1, 'vif')


def rune(g, u, n):
    k = u / n
    # Le glyphe s'allume dans son anneau, la pierre vole en eclats.
    r = 16 + 22 * ease(k * 1.5)
    g.ring(r, 5.5 * (1 - k), 'or', gap=max(0, k - .4) * 1.4)
    if u < 9:
        s = 1 - u / 12
        g.spike(0, 0, TAU / 4, 17 * s, 5, 'or', 1)
        g.spike(0, -3, .7, 13 * s, 4, 'or', .1)
        g.spike(0, 5, math.pi + .7, 13 * s, 4, 'or', .1)
    bits(g, u, 8, 'pierre', 3, 14, 54, n, 11, lift=22, spin=True)


def plumes(g, u, n):
    k = u / n
    for i in range(8):
        a = i / 8 * TAU + .2
        q = 1 - k
        d = 4 + 24 * ease(k)
        g.flame(math.cos(a) * d, math.sin(a) * d, a, 28 * q * (1.1 if i % 2 else .8), 9 * q, bend=14)
    if u < 4:
        g.disc(0, 0, 17 - 4 * u, 'braise')
    for i in range(6):
        q = k * (.8 + .3 * h(i, 5))
        if .15 < q < 1:
            g.spark((h(i, 8) - .5) * 80, 14 - 60 * q * h(i, 4) - 20 * q, 4.5 * (1 - q) + 1, 'braise', i % 2)


def poison(g, u, n):
    for i in range(6):
        q = (u - i * .9) / (n - 5)
        if 0 < q < 1:
            x, y = (h(i, 2) - .5) * 42 + math.sin(q * 6 + i) * 3, 14 - 46 * q
            r = 3 + 6 * h(i, 7) * min(1, q * 3) + 1.5
            if q < .82:
                g.disc(x, y, r, 'vert', (0, .3, 9, 9))
                g.fill(np.hypot(X - x + r * .3, Y - y + r * .35) < max(1, r * .28), 'vert', 0)
            else:
                for j in range(4):
                    a = j * TAU / 4 + .7
                    g.spark(x + math.cos(a) * r * 1.4, y + math.sin(a) * r * 1.4, 2, 'vert', 1)


def zone(ramp):
    """Une arme de zone n'a pas de coup a elle : une onde courte de sa matiere."""
    def draw(g, u, n):
        k = u / n
        g.ring(8 + 24 * ease(k), 8 * (1 - k), ramp, gap=k * .6)
        if u < 3:
            g.disc(0, 0, 12 - 3 * u, ramp)
        bits(g, u, 7, ramp, 5, 8, 44, n, 10, lift=10)
    return draw


# --- La flaque de poix : clip a l'echelle r = 35 px ----------------------------

def poix(g, u, n):
    grow, worn = ease((u + 1) / 7), max(0., (u - 52) / 18)
    k = grow * math.sqrt(max(0, 1 - worn))
    phi = np.arctan2(Y, X)
    # Des lobes ronds et inegaux : une flaque, pas une pierre.
    edge = 62 * k * (1 + .07 * np.sin(phi * 3 + 1) + .055 * np.sin(phi * 5 + 2.4) + .02 * np.sin(phi * 8))
    d = np.hypot(X, Y * 1.08) / np.maximum(edge, .1)
    if k < .05:
        return
    g.fill(d < 1, 'poix', 3)
    g.fill(d < .93, 'poix', 2)
    # Le reflet : un arc franc en haut a gauche, un rappel mince en bas a droite.
    q = (phi + 2.2 + math.pi) % TAU - math.pi
    g.fill(np.abs(d - .8) < .055 * np.maximum(0, 1 - (q / .85) ** 2), 'poix', 1)
    g.fill(np.abs(d - .8) < .03 * np.maximum(0, 1 - (q / .5) ** 2), 'poix', 0)
    q = (phi - .9 + math.pi) % TAU - math.pi
    g.fill(np.abs(d - .84) < .025 * np.maximum(0, 1 - (q / .6) ** 2), 'poix', 1)
    # Des rides lentes, qui tournent avec la flaque.
    swirl = np.sin(d * 11 - phi * 2 + u * .09)
    g.fill((d < .62) & (d > .12) & (swirl > .93), 'poix', 3)
    # Des bulles gonflent puis crevent.
    for i in range(9):
        t = (u + h(i, 1) * 24) % 24
        a, q = h(i, 2) * TAU, .15 + .6 * h(i, 3)
        x, y = math.cos(a) * q * 66 * k, math.sin(a) * q * 60 * k
        if u < 8 or worn > .5:
            continue
        if t < 16:
            r = (5 + 8 * h(i, 5)) * math.sin(t / 16 * math.pi / 2)
            g.disc(x, y, r, 'poix', (0, .22, 9, 9))
            g.fill((np.hypot(X - x, Y - y) < r * .72) & (Y - y < -r * .15) & (X - x < r * .2), 'poix', 1)
            g.fill(np.hypot(X - x + r * .3, Y - y + r * .4) < r * .24, 'poix', 0)
        elif t < 20:
            for j in range(5):
                b = j / 5 * TAU
                g.spark(x + math.cos(b) * (t - 12) * 1.6, y + math.sin(b) * (t - 12) * 1.6, 2, 'poix', 0)
    # La gerbe de l'eclatement.
    if u < 14:
        q = u / 14
        for i in range(12):
            a = i / 12 * TAU + h(i, 4) * .4
            r = 18 + (44 + 34 * h(i, 6)) * ease(q)
            z = math.sin(q * math.pi) * (26 + 22 * h(i, 7))
            g.disc(math.cos(a) * r, math.sin(a) * r - z, (4 + 5 * h(i, 8)) * (1 - q * .5), 'poix', (0, .3, .72, 9))
    if u < 4:
        for i in range(10):
            g.spike(0, 0, i / 10 * TAU, 58 - 10 * u, 9, 'encens', .1)


# --- Trainees : boucle de 12 ticks passe la montee ------------------------------

def ribbon(g, u, length, width, ramp, wave=0., phase=0., turns=1., y0=0., cuts=(0, .3, .62, .86), dash=.0, x0=0.):
    """Un ruban qui s'effile vers l'arriere ; il s'allonge pendant la montee."""
    grow = min(1, (u + 2) / 8)
    q = (x0 - X) / (length * grow)
    ph = TAU * u / 12
    c = y0 + wave * np.minimum(1, q * 2.4) * np.sin(q * turns * TAU - ph + phase)
    w = width * np.maximum(0, 1 - q) ** .8
    m = np.where((q >= 0) & (q < 1) & (w > .6), 1 - np.abs(Y - c) / np.maximum(w, .1) - q * .45, -1)
    if dash:
        m = np.where(np.sin(q * 9 * TAU / 2 - ph * 2) < 1 - q * dash, m, -1)
    g.tones(m, ramp, cuts)


def motes(g, u, n, ramp, length, spread, size, drift=0., star=True, seed=1):
    """Ce que le tir perd en route : chaque grain recule, s'ecarte et s'eteint, en boucle."""
    for i in range(n):
        born = i * 12 / n
        t = (u - born) % 12
        if u < born:
            continue
        q = t / 12
        x = -8 - length * q
        y = (h(i, seed) - .5) * 2 * spread * (.3 + q) + drift * q * q
        s = size * (1 - q) * (.7 + .5 * h(seed, i))
        if star:
            g.spark(x, y, s + 1, ramp, 0 if q < .5 else 1)
        else:
            g.disc(x, y, s, ramp)


def t_dague(g, u):
    ribbon(g, u, 116, 10, 'acier', dash=.7)
    motes(g, u, 3, 'acier', 116, 9, 7)


def t_moulin(g, u):
    """Un coup de faux : la trace se courbe du cote ou la roue tourne (+y), comme ses bras."""
    grow = min(1, (u + 2) / 8)
    for r, width, span, cuts in ((82, 11, 1.6, (0, .16, .4, .64)), (66, 4.5, 1.1, (9, 0, .3, .7))):
        # Un arc de cercle tangent au vol a la tete ; `q` : 0 a la tete, 1 au bout de la queue.
        dy = Y - r - (82 - r) * .7
        q = np.arctan2(-X, -dy) / (span * grow)
        w = width * np.maximum(0, 1 - q) ** .9 * np.minimum(1, .45 + q * 4)
        d = np.abs(np.hypot(X, dy) - r)
        g.tones(np.where((q >= 0) & (q < 1) & (w > .6), 1 - d / np.maximum(w, .1) - q * .35, -1), 'sang', cuts)
    for i in range(3):
        t = (u - i * 4) % 12
        if u >= i * 4:
            a = .35 + 1.1 * t / 12
            g.spark(-math.sin(a) * 92, 82 - math.cos(a) * 92, 6 * (1 - t / 12) + 1, 'sang', t > 5)


def t_arbalete(g, u):
    ribbon(g, u, 128, 8, 'violet', wave=17, turns=1.5)
    ribbon(g, u, 128, 8, 'violet', wave=17, turns=1.5, phase=math.pi)
    ribbon(g, u, 132, 13, 'violet')


def t_crocs(g, u):
    ribbon(g, u, 112, 11, 'givre')
    motes(g, u, 5, 'givre', 118, 16, 9, drift=10)


def t_tromblon(g, u):
    ribbon(g, u, 78, 12, 'or')
    motes(g, u, 3, 'or', 80, 9, 6)


def t_croissant(g, u):
    ribbon(g, u, 124, 10, 'vif', y0=-26, wave=5)
    ribbon(g, u, 124, 10, 'vif', y0=26, wave=-5)
    motes(g, u, 5, 'vif', 120, 26, 10)


def t_rune(g, u):
    ribbon(g, u, 96, 15, 'pierre', wave=4, dash=.9)
    motes(g, u, 4, 'or', 104, 15, 9)
    motes(g, u, 3, 'pierre', 96, 15, 6, drift=14, star=False, seed=4)


def t_plumes(g, u):
    ribbon(g, u, 122, 18, 'braise', wave=10, turns=1.4)
    ribbon(g, u, 84, 10, 'braise', wave=6, turns=1.1, phase=1, cuts=(9, 9, 0, .4))
    motes(g, u, 5, 'braise', 122, 18, 7, drift=-12)


CLIPS = {
    'i0': (dague, 9, 1), 'i1': (moulin, 10, 1), 'i2': (arbalete, 11, 1), 'i3': (gueule, 14, 1),
    'i5': (couronne, 10, 1), 'i7': (tromblon, 10, 1), 'i8': (sceptre, 12, 1), 'i9': (marteau, 10, 1),
    'i16': (croissant, 12, 1), 'i17': (rune, 14, 1), 'i18': (plumes, 13, 1), 'ip': (poison, 18, 1),
    's12': (poix, 70, 2),
}
for _id, _ramp in ((4, 'braise'), (10, 'foudre'), (11, 'encens'), (12, 'encens'), (13, 'chaux'),
                   (14, 'chaux'), (15, 'vif')):
    CLIPS[f'i{_id}'] = (zone(_ramp), 10, 1)
TRAILS = {'t0': t_dague, 't1': t_moulin, 't2': t_arbalete, 't6': t_crocs, 't7': t_tromblon,
          't16': t_croissant, 't17': t_rune, 't18': t_plumes}


# --- Le rayon du Sceptre : ses huit images pleines dans la planche d'origine -----

RAY = [(0, 1728, 118), (0, 1847, 118), (0, 1966, 118), (0, 2313, 110),
       (264, 2531, 102), (675, 2739, 94), (0, 3023, 86), (0, 3196, 76)]
RAY_W = 1284
RAY_TIP = 120


def ray(sheet, u):
    """Le trait s'arretait net et cachait la horde : trois aiguilles au bout, un coeur translucide."""
    x, y, height = RAY[u]
    src = np.array(sheet.crop((x, y, x + RAY_W, y + height)))
    out = src.copy()
    out[:, -RAY_TIP:] = 0
    mid = (height - 1) / 2
    rows = (np.arange(height) - mid) / mid
    # (centre, epaisseur, longueur) : les deux eclats de cote, puis la pointe par-dessus.
    for c, w, length in ((-.5, .5, .6 + .05 * (u % 3)), (.5, .5, .72 - .05 * (u % 2)), (0, 1., 1.)):
        n = int(RAY_TIP * length)
        for i in range(n):
            q = i / n
            half = w * (1 - q)
            if half * mid < 1:
                break
            v = (rows - c * (1 + .3 * q)) / half
            take = np.clip(np.round(mid + v * mid), 0, height - 1).astype(int)
            # Sa propre colonne, resserree : rien ne casse a la jointure.
            col = src[take, min(RAY_W - RAY_TIP + i, RAY_W - 6)]
            put = (np.abs(v) <= 1) & (col[:, 3] > 0)
            out[put, RAY_W - RAY_TIP + i] = col[put]
    # Le blanc du coeur s'efface le plus, le bleu et le lisere tiennent la forme.
    light = out[..., :3].mean(axis=2)
    out[..., 3] = out[..., 3] * np.interp(light, [60, 130, 185, 250], [.8, .66, .54, .46])
    # Un blanc pur a demi efface vire au beige sur l'herbe : on lui retire du rouge.
    out[..., 0] = out[..., 0] * np.interp(light, [185, 250], [1, .8])
    return out


def main():
    sheet = Image.open(FX / 'armes.webp').convert('RGBA')
    meta = json.loads((FX / 'armes.json').read_text())
    width = sheet.width
    jobs = []
    for name, (f, ticks, pas) in CLIPS.items():
        clip = {'pas': pas, 'b': [], 'f': [], 'c': [[] for _ in range(ticks)]}
        meta['fx'][name] = clip
        for i in range(math.ceil(ticks / pas)):
            g = Img()
            f(g, i * pas, ticks)
            jobs.append((clip, g.px))
    for name, f in TRAILS.items():
        clip = {'pas': 1, 'b': [], 'f': [], 'c': [[] for _ in range(24)]}
        meta['fx'][name] = clip
        for u in range(24):
            g = Img()
            f(g, u)
            jobs.append((clip, g.px))
    cuts = []
    for n, (clip, px) in enumerate(jobs):
        ys, xs = np.nonzero(px[..., 3])
        clip['b'].append(0)
        if len(xs):
            x0, y0, x1, y1 = xs.min(), ys.min(), xs.max() + 1, ys.max() + 1
            assert x0 > 0 and y0 > 0 and x1 < N and y1 < N, f'image {n} coupee par le bord'
            cuts.append((clip, len(clip['b']) - 1, px[y0:y1, x0:x1], int(x0) - N // 2, int(y0) - N // 2))
    for u in range(len(RAY)):
        cuts.append((meta['fx']['ray'], u, ray(sheet, u), 26, -RAY[u][2] // 2))
    cuts.sort(key=lambda c: -c[2].shape[0])
    x, y, row, places = 0, BASE_H + 1, 0, []
    for *_, img, _, _ in cuts:
        ih, iw = img.shape[:2]
        if x + iw + 1 > width:
            x, y, row = 0, y + row + 1, 0
        places.append((x, y))
        x, row = x + iw + 1, max(row, ih)
    out = Image.new('RGBA', (width, y + row))
    out.paste(sheet.crop((0, 0, width, BASE_H)), (0, 0))
    for (clip, i, img, ox, oy), (px, py) in zip(cuts, places):
        out.paste(Image.fromarray(img), (px, py))
        clip['b'][i] = [px, py, img.shape[1], img.shape[0], ox, oy]
    out.save(FX / 'armes.webp', lossless=True, quality=100, method=6)
    (FX / 'armes.json').write_text(json.dumps(meta, separators=(',', ':'), ensure_ascii=False))
    print(out.size, len(cuts), 'images')


if __name__ == '__main__':
    main()
