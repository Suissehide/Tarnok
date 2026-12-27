#!/usr/bin/env python3
"""
Dessine les monstres propres a Tarnok, au format des planches Tiny Swords.

Aucun pixel du pack n'est lu ni repris : tout est trace ici, en courbes, puis
tramé sans lissage. Format vise : bande horizontale, cellule carree de 192 px,
10 images/s, regard vers la droite, contour de 2 px, ombre au sol translucide.

    python3 tools/gen_monsters.py [dossier de sortie]

Sortie : assets/monsters/<Nom>/<Nom>_{Idle,Run,Attack}.png (boss : Idle, Walk, Windup, Attack, Recovery)
"""

import math
import random
import sys
from functools import lru_cache
from multiprocessing import Pool
from pathlib import Path

from PIL import Image, ImageChops, ImageColor, ImageDraw, ImageFilter

CELL = 192  # change par `main` pour chaque monstre : 384 pour un boss, comme le troll
SS = 8  # surechantillonnage avant seuillage
INK = "#161c2e"
SHADOW = (0x16, 0x1C, 0x2E, 0x50)


# --- Transformations affines (a, b, c, d, e, f) : x' = ax + by + c -------------
def mul(m, n):
    a, b, c, d, e, f = m
    g, h, i, j, k, l = n
    return (a * g + b * j, a * h + b * k, a * i + b * l + c,
            d * g + e * j, d * h + e * k, d * i + e * l + f)


def tf(x=0.0, y=0.0, rot=0.0, sx=1.0, sy=1.0):
    r = math.radians(rot)
    c, s = math.cos(r), math.sin(r)
    return (c * sx, -s * sy, x, s * sx, c * sy, y)


def at(m, p):
    return (m[0] * p[0] + m[1] * p[1] + m[2], m[3] * p[0] + m[4] * p[1] + m[5])


# --- Trace --------------------------------------------------------------------
def smooth(pts, steps=10):
    """Catmull-Rom fermee. Un point a 3 valeurs (x, y, 1) est un angle vif."""
    out, n = [], len(pts)
    for i in range(n):
        p1, p2 = pts[i], pts[(i + 1) % n]
        # Un angle vif coupe la tangente : le voisin est remplace par le point.
        p0 = p1 if len(p1) > 2 else pts[i - 1]
        p3 = p2 if len(p2) > 2 else pts[(i + 2) % n]
        for k in range(steps):
            t = k / steps
            out.append(tuple(
                0.5 * (2 * p1[a] + (p2[a] - p0[a]) * t
                       + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t * t
                       + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t ** 3)
                for a in (0, 1)))
    return out


def ell(cx, cy, rx, ry, n=12):
    return [(cx + rx * math.cos(2 * math.pi * i / n), cy + ry * math.sin(2 * math.pi * i / n))
            for i in range(n)]


def mask(pts, m):
    poly = [at(m, p) for p in smooth(pts)]
    out = Image.new("L", (CELL, CELL), 0)
    # On ne surechantillonne que la boite de la piece.
    x0, y0 = (max(0, math.floor(min(p[a] for p in poly))) for a in (0, 1))
    x1, y1 = (min(CELL, math.ceil(max(p[a] for p in poly)) + 1) for a in (0, 1))
    if x1 <= x0 or y1 <= y0:
        return out
    big = Image.new("L", ((x1 - x0) * SS, (y1 - y0) * SS), 0)
    ImageDraw.Draw(big).polygon([((x - x0) * SS, (y - y0) * SS) for x, y in poly], fill=255)
    out.paste(big.resize((x1 - x0, y1 - y0), Image.BOX).point(lambda v: 255 if v >= 128 else 0), (x0, y0))
    return out


def tube(path, w0, w1, dx=0.0, dy=0.0):
    """Ruban d'epaisseur w0 -> w1 le long d'une courbe ouverte (tige, bras, langue)."""
    pts = [path[0], *path, path[-1]]
    line = []
    for i in range(1, len(pts) - 2):
        a, b, c, d = pts[i - 1:i + 3]
        for k in range(8):
            u = k / 8
            line.append(tuple(0.5 * (2 * b[j] + (c[j] - a[j]) * u + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u * u
                                     + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u ** 3) for j in (0, 1)))
    line.append(tuple(path[-1][:2]))
    left, right = [], []
    for i, (x, y) in enumerate(line):
        (ax, ay), (bx, by) = line[max(0, i - 1)], line[min(len(line) - 1, i + 1)]
        d = math.hypot(bx - ax, by - ay) or 1
        w = (w0 + (w1 - w0) * i / (len(line) - 1)) / 2
        nx, ny = (ay - by) / d * w, (bx - ax) / d * w
        left.append((x + nx + dx, y + ny + dy, 1))
        right.append((x - nx + dx, y - ny + dy, 1))
    return left + right[::-1]


def grow(msk):
    """Contour de 2 px a coins arrondis : 3x3 plein, puis croix."""
    a = msk.filter(ImageFilter.MaxFilter(3))
    out = a
    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        out = ImageChops.lighter(out, ImageChops.offset(a, dx, dy))
    return out


@lru_cache(None)
def comb_mask(ox, size):
    comb = Image.new("L", (7, 1), 0)
    for x, v in enumerate((255, 0, 0, 255, 255, 0, 0)):
        comb.putpixel(((x + ox) % 7, 0), v)
    strip = Image.new("L", (size, 1))
    for x in range(0, size, 7):
        strip.paste(comb, (x, 0))
    return strip.resize((size, size), Image.NEAREST)


def fringe(msk, m):
    """Bord superieur d'une ombre en meches (poil, fibre), ancre au repere de la piece."""
    comb, out = comb_mask(round(m[2]) % 7, CELL), msk
    for dy in (1, 2):
        out = ImageChops.lighter(out, ImageChops.multiply(ImageChops.offset(msk, 0, -dy), comb))
    return out


def part(img, m, pts, color, shades=(), ink=INK, rim=None, marks=(), joints=()):
    """
    Une piece : contour, aplat, ombres/lumieres decoupees dans l'aplat, puis
    lisere eclaire (`rim`, haut droit) et motifs au pixel (`marks`).
    Une ombre a 3 valeurs (points, couleur, 1) a le bord en meches.
    `joints` : disques (x, y, rayon) ou le contour ne coupe pas ce qui est deja
    dessine dessous. C'est ce qui SOUDE un membre au corps au lieu de le poser.
    """
    body = mask(pts, m)
    if ink:
        line = grow(body)
        if joints:
            solid = img.getchannel("A").point(lambda v: 255 if v == 255 else 0)
            for x, y, rad in joints:
                cx, cy = at(m, (x, y))
                line = ImageChops.subtract(line, ImageChops.multiply(solid, mask(ell(cx, cy, rad, rad), tf())))
        img.paste(ink, (0, 0), line)
    img.paste(color, (0, 0), body)
    if rim:
        img.paste(rim, (0, 0), ImageChops.subtract(body, ImageChops.offset(body, -1, 1)))
    for spts, scol, *hairy in shades:
        s = mask(spts, m)
        img.paste(scol, (0, 0), ImageChops.multiply(body, fringe(s, m) if hairy else s))
    # Un motif est pose au pixel entier, jamais tourne : il reste net a chaque image.
    for x, y, rows, col in marks:
        px, py = at(m, (x, y))
        px, py = round(px) - len(rows[0]) // 2, round(py) - len(rows) // 2
        for j, row in enumerate(rows):
            for i, ch in enumerate(row):
                q = (px + i, py + j)
                if ch != " " and 0 <= q[0] < CELL and 0 <= q[1] < CELL and body.getpixel(q):
                    img.paste(col if isinstance(col, str) else col[ch], (*q, q[0] + 1, q[1] + 1))


TICK, TICK3, DASH, DOT = ("#", "#"), ("#", "#", "#"), ("##",), ("#",)
SLANT, SLANT2, CUP = (" #", "# "), ("# ", " #"), ("#  #", " ## ")
WART = (" ll ", "lbbd", "bbdd", " dd ")
WART_S = ("lb", "bd")


def scatter(seed, n, box, motifs, color):
    """Motifs semes dans une boite : tirage fixe, donc identique a chaque image."""
    rnd = random.Random(seed)
    return [(rnd.uniform(box[0], box[2]), rnd.uniform(box[1], box[3]), rnd.choice(motifs), color) for _ in range(n)]


def groove(path, dark, light, w=2.4):
    """Fissure effilee, avec son arete eclairee."""
    return [(tube(path, w, 1, 1.7, .8), light), (tube(path, w, 1), dark)]


def ground(cx, cy, rx, ry):
    img = Image.new("RGBA", (CELL, CELL), (0, 0, 0, 0))
    img.paste(SHADOW, (0, 0), mask(ell(cx, cy, rx, ry), tf()))
    return img


def toward(q, p, d):
    """Vecteur de longueur `d` de q vers p : ou souder une main a son bras."""
    n = math.hypot(p[0] - q[0], p[1] - q[1]) or 1
    return (p[0] - q[0]) / n * d, (p[1] - q[1]) / n * d


def limb(img, path, w0, w1, color, dark, rim=None, weld=1.0):
    """Un membre articule, d'un seul tenant, soude a ce qu'il touche a sa racine."""
    part(img, tf(), tube(path, w0, w1), color, [(tube(path, w0 * .5, w1 * .5, -w0 * .22, w0 * .22), dark)], rim=rim,
         joints=((*path[0], w0 * .5 + 3),) if weld else ())


def cloud(img, puffs, color, dark, light, ink):
    """Des bouffees FONDUES en un seul nuage : un contour commun, pas des billes."""
    def union(dx, dy, k):
        out = Image.new("L", (CELL, CELL), 0)
        for x, y, r in puffs:
            if r * k >= 1:
                out = ImageChops.lighter(out, mask(ell(x + dx * r, y + dy * r, r * k, r * k * .92), tf()))
        return out
    whole = union(0, 0, 1)
    img.paste(ink, (0, 0), grow(whole))
    img.paste(dark, (0, 0), whole)
    img.paste(color, (0, 0), ImageChops.multiply(whole, ImageChops.offset(whole, 1, -4)))
    img.paste(light, (0, 0), ImageChops.multiply(ImageChops.offset(whole, -3, 3), union(.3, -.3, .5)))


# --- Champignon ---------------------------------------------------------------
CAP, CAP_D, CAP_DD, CAP_L = "#b23f4e", "#7c3350", "#54284a", "#dd6a58"
SPOT, SPOT_D = "#efdcae", "#bd8d86"
SKIN, SKIN_D, SKIN_DD = "#dccb9f", "#a98672", "#6a4a5c"
SPORE, SPORE_D, SPORE_L, SPORE_INK = "#cfdc7c", "#93ac5c", "#f4f6c4", "#4d6a52"

# Chapeau bas et large, bord dechire, pointe molle qui retombe en arriere.
CAP_PTS = [(-38, 0), (-36, 8, 1), (-29, 7), (-25, 13, 1), (-14, 12), (-6, 16), (0, 13, 1), (12, 14), (21, 11),
           (25, 13, 1), (32, 6), (39, 5, 1), (38, -4), (32, -14), (22, -21), (9, -25), (-3, -28), (-12, -34),
           (-24, -37), (-35, -33), (-39, -25, 1), (-31, -25), (-27, -21), (-33, -12)]
BODY_PTS = [(-12, -36), (12, -36), (15, -20), (20, -8), (17, 0), (10, 2), (5, 4), (-3, 2), (-10, 4), (-18, 0), (-20, -8), (-14, -18)]


def mushroom(dx=0.0, dy=0.0, lean=0.0, sx=1.0, sy=1.0, cap=0.0, cap_y=0.0, cap_sy=1.0, tip=0.0,
             feet=((-9, 0), (10, 0)), hands=((-26, -4), (26, -5)), eyes="open", mouth=0.0, spores=(), specks=(), smear=False):
    img = ground(93 + dx, 129, 29, 8)
    root = tf(92 + dx, 121 + dy, lean, sx, sy)

    def arm(shoulder, hand):
        p, q = at(root, shoulder), at(root, hand)
        limb(img, [p, ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2 + 1), q], 6, 5, SKIN, SKIN_D)
        part(img, tf(*q), [(-3, -4), (2, -4), (4, -1), (5, 3, 1), (2, 2, 1), (1, 5, 1), (-1, 3, 1), (-4, 4, 1), (-4, 0)], SKIN,
             [([(-7, 1), (0, 1), (7, 0), (7, 7), (-7, 7)], SKIN_D)], rim="#f3e8c4", joints=((*toward(q, p, 4), 4.5),))

    arm((13, -13), hands[1])  # bras du fond

    for i, (fx, fy) in enumerate(feet):  # jambes : soudees sous le corps
        hip, foot = at(root, (-8 if i == 0 else 8, -4)), (92 + dx + fx, 128 + fy)
        part(img, tf(*foot), [(-4, -4), (2, -5), (8, -1), (8, 2, 1), (-4, 2, 1)], SKIN_DD, [([(2, -4), (8, -1), (6, 0), (0, -2)], SKIN_D)])
        part(img, tf(), tube([hip, ((hip[0] + foot[0]) / 2, (hip[1] + foot[1]) / 2), (foot[0], foot[1] - 3)], 8, 6), "#8a6460", joints=((foot[0], foot[1] - 2, 5),))

    part(img, root, BODY_PTS, SKIN, [
        ([(-26, -34), (-9, -34), (-9, -20), (-13, -10), (-7, -3), (5, -1), (16, -5), (24, -8), (24, 10), (-26, 10)], SKIN_D, 1),
        ([(-26, -3), (-12, 0), (4, 2), (24, -2), (24, 10), (-26, 10)], "#8a6460", 1),
        ([(-22, -42), (24, -42), (22, -15), (15, -12, 1), (10, -14), (5, -11, 1), (-1, -13), (-7, -10, 1), (-12, -13), (-20, -12)], SKIN_DD),
        ([(-17, -6, 1), (-11, -5, 1), (-11, -3, 1), (-16, -4, 1)], SKIN_DD),
        ([(13, -1, 1), (18, -3, 1), (18, -1, 1), (13, 1, 1)], SKIN_DD),
    ], rim="#f3e8c4", marks=[(-15, -11, TICK, SKIN_DD), (-10, -8, DOT, SKIN_DD), (-6, -1, TICK, SKIN_DD), (3, 0, TICK, SKIN_DD), (11, -3, DOT, SKIN_DD),
                             (18, -9, TICK, SKIN_D), (-7, -5, DASH, SKIN), (6, -2, DASH, "#f3e8c4")], joints=((-8, 2, 5), (8, 2, 5)))

    arm((-15, -13), hands[0])  # bras de devant

    # Visage, tourne vers la droite, a moitie mange par l'ombre du chapeau
    if eyes == "open":
        part(img, root, [(-5, -19.5, 1), (4, -14.5, 1), (3, -10.5), (-3.5, -11)], "#ffffff", ink=None)
        part(img, root, [(17, -19.5, 1), (8.5, -14.5, 1), (9.5, -10.5), (15.5, -11)], "#ffffff", ink=None)
        for x in (0.2, 11.2):
            part(img, root, [(x, -15.5, 1), (x + 2.4, -15.5, 1), (x + 2.4, -11.6, 1), (x, -11.6, 1)], INK, ink=None)
    else:  # plisses par l'effort
        for ex, s in ((-1, 1), (12, -1)):
            for y0, y1 in ((-20, -16), (-12, -16)):
                part(img, root, [(ex - 4 * s, y0 - 1, 1), (ex + 4 * s, y1 - 1, 1), (ex + 4 * s, y1 + 1, 1), (ex - 4 * s, y0 + 1, 1)],
                     INK, ink=None)
    h = 3.5 + mouth
    part(img, root, [(-2, -8, 1), (6, -7, 1), (15, -8.5, 1), (13, -8 + h, 1), (6, -6.5 + h, 1), (1, -7 + h, 1)], INK, ink=None)
    for tx in (0.5, 9.5):
        part(img, root, [(tx, -8, 1), (tx + 3.4, -8, 1), (tx + 1.7, -4, 1)], "#ffffff", ink=None)

    c = mul(root, tf(-1, -32 + cap_y, cap, .93, .9 * cap_sy))
    # La pointe molle traine : seuls les points hauts a gauche bougent.
    pts = [(p[0] - 1.0 * tip * .4, p[1] + tip, *p[2:]) if p[0] < -10 and p[1] < -22 else p for p in CAP_PTS]
    part(img, c, pts, CAP, [
        ([(-48, -45), (-32, -29), (-20, -24), (-23, -12), (-14, -1), (2, 4), (18, 3), (31, -3), (45, -9), (45, 24), (-48, 24)], CAP_D, 1),
        ([(-45, 6), (-30, 1), (-26, 7, 1), (-14, 7), (-6, 11), (0, 8, 1), (12, 9), (21, 6), (25, 8, 1), (33, 1), (45, 0), (45, 24), (-45, 24)], CAP_DD, 1),
        *[(tube([(x * .93, 5), (x, 17)], 1.5, 1.5), INK) for x in (-33, -21, -10, 3, 16, 29)],
        ([(-1, -25), (10, -22), (21, -17), (28, -10), (30, -5, 1), (22, -10), (12, -16), (2, -20)], CAP_L),
        ([(-24, -33 + tip), (-14, -30 + tip), (-9, -26), (-17, -28 + tip)], CAP_L),
        ([(-29, -24 + tip, 1), (-17, -23), (-8, -18, 1), (-19, -20)], CAP_DD),  # pli
        ([(-14, -13), (-9, -18), (0, -17), (3, -11), (-1, -6), (-10, -6)], SPOT),
        ([(-16, -12), (-9, -10), (-2, -10), (5, -14), (5, -3), (-14, -3)], SPOT_D),
        ([(12, -7), (17, -10), (23, -7), (22, -3), (15, -2)], SPOT),
        ([(10, -6), (16, -5), (25, -6), (24, 0), (12, 0)], SPOT_D),
        ([(-31, -8), (-27, -10), (-24, -5), (-27, -1), (-31, -3)], SPOT_D),
        ([(31, -10), (34, -8), (35, -3), (32, -4)], SPOT),
        ([(4, 4), (9, 3), (11, 6), (6, 7)], SPOT_D),
        ([(-15, 3), (-12, 2), (-10, 5), (-14, 6)], SPOT_D),
        ([(-20, -30 + tip), (-17, -32 + tip), (-15, -29 + tip), (-18, -27 + tip)], SPOT),
        (tube([(-33, -14), (-24, -13), (-19, -17)], 1.8, 1), CAP_DD), (tube([(24, -14), (28, -4), (26, 3)], 1.8, 1), CAP_DD),
    ], rim=CAP_L, marks=[(-8, -15, DASH, "#fff6d8"), (17, -8, DOT, "#fff6d8"), (-3, -8, ("# #",), "#9a6a72"), (18, -2, DASH, "#9a6a72"), (5, -9, TICK, CAP_L),
                         (-20, -4, TICK, CAP), (-6, 1, DASH, CAP), (26, -1, TICK, CAP), (-28, 4, DOT, CAP), (9, -20, DASH, "#ffb08a"), (20, -14, DOT, "#ffb08a"),
                         (0, -14, DOT, CAP_DD), (9, -3, DOT, CAP_DD), (-30, -30 + tip, SLANT, CAP_DD), (-25, -34 + tip, DASH, "#ffb08a")])
    part(img, mul(c, tf(13, -22, 14)), tube([(0, 1), (0, -5)], 3, 3), SKIN)  # rejeton sur le chapeau
    part(img, mul(c, tf(13, -22, 14)), [(-6, -4), (-4, -9), (1, -11), (6, -7), (6, -4), (0, -3)], CAP, [([(-8, -6), (0, -5), (8, -6), (8, 0), (-8, 0)], CAP_D)],
         marks=[(-1, -8, DOT, SPOT), (3, -6, DOT, SPOT)])

    if smear:  # trainee du coup de tete
        part(img, tf(), [(108, 44, 1), (135, 45), (156, 62), (163, 96, 1), (151, 72), (133, 54)], SPOT, ink=None)
        part(img, tf(), [(122, 43, 1), (142, 49), (157, 65), (162, 86, 1), (152, 67), (138, 53)], "#ffffff", ink=None)
    if spores:
        cloud(img, spores, SPORE, SPORE_D, SPORE_L, SPORE_INK)
    for x, y, r in specks:
        part(img, tf(x, y), [(-r, 0, 1), (0, -r, 1), (r, 0, 1), (0, r, 1)], SPORE, ink=SPORE_INK if r > 2 else None)
    return img


def mushroom_clips():
    idle = []
    for i in range(8):
        s = math.sin(2 * math.pi * i / 8)
        late = math.sin(2 * math.pi * (i - 1.3) / 8)  # le chapeau suit avec un temps de retard
        idle.append(mushroom(sx=1 + .035 * s, sy=1 - .06 * s, cap=1.5 * late, cap_y=1.5 * late, tip=1.6 * late,
                             hands=((-26, -4 + 1.5 * late), (26, -5 + 1.5 * late))))

    run = []
    for i in range(6):
        p = 2 * math.pi * i / 6
        s, hop = math.sin(p), abs(math.sin(p))
        # Un pied recule au sol pendant que l'autre passe en l'air.
        feet = tuple((x + 12 * math.cos(p + o), -7 * max(0.0, -math.sin(p + o))) for x, o in ((-3, 0), (3, math.pi)))
        run.append(mushroom(dy=-4 * hop, lean=8 + 2 * s, sx=1.04 - .06 * hop, sy=.94 + .09 * hop,
                            cap=-4 - 3 * s, cap_y=2.5 * (1 - hop) - 1, tip=5 * hop - 3, feet=feet,
                            hands=((-25 - 4 * s, -11 - 7 * s), (24 - 5 * s, -12 + 7 * s))))

    stance, lunge = ((-13, 0), (13, 0)), ((-27, 0), (13, 0))
    attack = [
        mushroom(dx=-3, lean=-8, sx=1.05, sy=.92, cap=-5, cap_y=2, tip=2, feet=stance, hands=((-28, -6), (25, -16))),
        mushroom(dx=-7, lean=-18, sx=1.13, sy=.80, cap=-9, cap_y=4, tip=4, feet=((-8, 0), (18, 0)), hands=((-28, -2), (24, -22)), eyes="shut"),
        mushroom(dx=9, dy=-5, lean=34, sx=.93, sy=1.08, cap=14, cap_y=-2, tip=-5, feet=lunge, hands=((-28, -20), (18, -2)),
                 eyes="shut", mouth=2, smear=True),
        mushroom(dx=12, dy=-3, lean=36, sx=1.06, sy=.90, cap=8, cap_y=4, cap_sy=.86, tip=-7, feet=lunge, hands=((-29, -23), (16, 0)),
                 eyes="shut", mouth=3, spores=[(156, 88, 9), (163, 97, 9), (158, 107, 11), (149, 117, 8), (168, 113, 7), (171, 104, 5), (149, 78, 6), (163, 82, 5), (160, 120, 5)],
                 specks=[(176, 84, 2), (165, 70, 2), (181, 104, 2), (176, 124, 2)]),
        mushroom(dx=12, lean=27, sx=1.03, sy=.95, cap=7, cap_y=1, tip=3, feet=lunge, hands=((-28, -14), (22, -4)), mouth=2,
                 spores=[(163, 82, 7), (170, 90, 7), (165, 75, 4), (175, 98, 4), (160, 114, 6), (168, 118, 5), (172, 111, 4)],
                 specks=[(151, 64, 3), (181, 78, 2), (171, 66, 2), (183, 106, 2), (165, 126, 2)]),
        mushroom(dx=7, lean=12, sx=.98, sy=1.03, cap=-3, cap_y=-1, tip=-3, feet=((-19, 0), (12, 0)),
                 spores=[(172, 74, 5), (177, 81, 4)], specks=[(175, 104, 3.5), (160, 112, 3), (156, 58, 2), (184, 92, 2)]),
        mushroom(dx=2, lean=3, cap=-2, cap_y=1, tip=2, feet=((-11, 0), (10, 0)),
                 specks=[(174, 66, 2), (181, 90, 2), (163, 100, 1.6)]),
    ]
    return {"Idle": idle, "Run": run, "Attack": attack}


def tri(x0, y0, x1, y1, x2, y2):
    return [(x0, y0, 1), (x1, y1, 1), (x2, y2, 1)]


def wave(i, n, lag=0.0):
    return math.sin(2 * math.pi * (i - lag) / n)


# --- Scarabee -----------------------------------------------------------------
SHELL, SHELL_D, SHELL_DD, SHELL_L = "#2f8f8a", "#2a5f72", "#2c3d5c", "#7fd0a4"
HORN, HORN_D = "#e8d3a0", "#a9826a"
CHITIN, CHITIN_D = "#6b4a6e", "#46324f"


def beetle(dx=0.0, dy=0.0, lean=0.0, sy=1.0, head=0.0, steps=(0,) * 6, lift=(0,) * 6, wing=0.0, smear=False, specks=()):
    img = ground(91 + dx, 129, 36, 8)
    root = tf(88 + dx, 116 + dy, lean, 1, sy)

    def leg(i, hx, fx, fy):  # une patte d'un seul tenant, qui sort de sous la carapace
        hip = at(root, (hx, -6))
        foot = (88 + dx + fx + steps[i], fy - lift[i])
        out = 1 if fx > hx else -1
        knee = (hip[0] + (foot[0] - hip[0]) * .55 + 4 * out, hip[1] + 5 - lift[i] * .4)
        col, dk = (CHITIN, CHITIN_D) if i > 2 else (CHITIN_D, "#2f2440")
        part(img, tf(), tube([foot, (foot[0] + 3, foot[1]), (foot[0] + 6, foot[1] + 1)], 3, 2), INK, ink=None)
        limb(img, [hip, knee, foot], 7, 3, col, dk, rim="#94688a" if i > 2 else None)
        part(img, tf(*knee), tri(-2 * out, -2, 2 * out, -1, 5 * out, -5), col)
        part(img, tf(*knee), ell(0, 0, 2.4, 2.4), "#94688a" if i > 2 else CHITIN, ink=None)

    for i, (hx, fx) in enumerate(((-14, -24), (2, 4), (16, 30))):
        leg(i, hx, fx, 123)
    part(img, root, [(-30, -12), (24, -14), (26, -4), (8, 2), (-22, 0)], CHITIN_D,
         [(tube([(x, -14), (x + 2, 3)], 1.6, 1.6), INK) for x in (-22, -14, -6, 2, 10)], marks=[(x, -2, DASH, CHITIN) for x in (-17, -9, -1, 7, 15)])
    for i, (hx, fx) in enumerate(((-22, -36), (-4, -9), (13, 22))):
        leg(i + 3, hx, fx, 129)
    if wing > 0:
        for rot, col in ((34, "#c9dfd0"), (12, "#eef5df")):
            part(img, mul(root, tf(-2, -30, wing * rot)), [(4, 0), (-14, -10), (-38, -10), (-46, -2), (-34, 5), (-10, 5)], col,
                 [([(0, 2), (-20, 0), (-44, -1), (-40, 10), (0, 10)], "#9fb9b4"), (tube([(0, 0), (-20, -4), (-42, -4)], 1.5, 1), "#7b98a0"),
                  (tube([(-14, -2), (-24, 2), (-36, 3)], 1.5, 1), "#7b98a0"), (tube([(-18, -4), (-26, -9)], 1.4, 1), "#7b98a0")])

    h = mul(root, tf(20, -16, head))
    for x, y in ((24, -5), (21, -1)):  # antennes
        part(img, h, tube([(11, -2), (18, y), (x + 6, y + 1)], 2, 2), INK, ink=None)
        part(img, h, ell(x + 7, y + 1, 1.8, 1.6), HORN_D)
    part(img, h, tube([(8, 4), (20, 7), (25, 1)], 6, 2), HORN_D, rim=HORN)
    part(img, h, tube([(8, -6), (20, -10), (27, -20), (25, -33)], 11, 2), HORN,
         [(tube([(8, -6), (20, -10), (27, -20), (25, -33)], 9, 2, 3, 3), HORN_D), (tube([(12, -14), (16, -4)], 1.6, 1.6), "#7d5a58"),
          (tube([(17, -17), (23, -7)], 1.6, 1.6), "#7d5a58"), (tube([(21, -21), (29, -14)], 1.6, 1.6), "#7d5a58"), (tube([(23, -26), (30, -22)], 1.4, 1.4), HORN_D)],
         rim="#fff3cf", marks=[(24, -30, TICK, "#ffffff")])
    part(img, h, [(-6, -12), (6, -13), (15, -6), (15, 4), (6, 10), (-6, 9)], CHITIN,
         [([(-10, 2), (4, 3), (18, -1), (18, 14), (-10, 14)], CHITIN_D, 1), (tube([(-2, 6), (6, 4), (13, 5)], 1.6, 1.4), INK)],
         rim="#94688a", marks=[(-1, -9, DASH, "#b98aa0"), (1, 0, DOT, "#94688a"), (-3, 3, DOT, "#94688a")])
    part(img, h, [(4, -8, 1), (13, -3, 1), (11, 1), (5, 0)], "#ffd95a", ink=None)
    part(img, h, [(8, -5, 1), (10.4, -4, 1), (10.4, 0, 1), (8, 0, 1)], INK, ink=None)

    part(img, root, [(6, -36), (18, -32), (25, -20), (23, -6), (12, -4), (4, -14)], CHITIN,
         [([(2, -12), (12, -14), (28, -16), (28, 0), (2, 0)], CHITIN_D, 1), ([(9, -33), (16, -30), (20, -23), (13, -26)], "#94688a"),
        (tube([(14, -34), (17, -22), (14, -5)], 1.8, 1.4), INK)], rim="#94688a",
         marks=[(12, -30, DASH, "#c9a0b0"), (20, -20, WART_S, {"l": "#94688a", "b": CHITIN, "d": CHITIN_D}), (9, -20, TICK, CHITIN_D), (20, -10, TICK, CHITIN), (9, -10, TICK, CHITIN)])
    for x in (6, 10, 14, 19, 23):  # soies entre corselet et elytres
        part(img, root, tri(x - 3, -7, x, -7, x - 3, -1), HORN_D, ink=None)
    s = mul(root, tf(8, -22, wing * 42))
    part(img, s, [(-43, 13), (-44, 0), (-37, -12), (-22, -20), (-5, -18), (4, -8), (5, 6), (0, 15, 1), (-18, 18), (-34, 17)], SHELL, [
        ([(-50, -10), (-38, -6), (-30, 4), (-14, 9), (8, 6), (10, 26), (-50, 26)], SHELL_D, 1),
        ([(-50, 8), (-36, 11), (-18, 14), (8, 11), (10, 26), (-50, 26)], SHELL_DD, 1),
        ([(-32, -12), (-20, -18), (-9, -16), (-18, -12), (-28, -6)], SHELL_L),
        ([(-3, -13), (1, -8), (1, -3), (-3, -7)], SHELL_L),
        (tube([(-2, -19), (-12, -8), (-28, -1), (-46, 2)], 2.2, 2), INK),
        # stries et ponctuations
        (tube([(-1, -8), (-14, 1), (-28, 6), (-42, 8)], 1.6, 1.4), SHELL_DD), (tube([(1, 2), (-12, 9), (-26, 13), (-36, 13)], 1.6, 1.4), INK),
        (tube([(-6, -18), (-18, -10), (-32, -5), (-42, -3)], 1.6, 1.2), SHELL_D),
        ([(0, -4), (3, -2), (3, 4), (0, 2)], SHELL_L),
    ], rim=SHELL_L, marks=[(-24, -14, ("###", "## "), "#dff5cf"), (-12, -17, DASH, "#dff5cf"), (-34, -8, DASH, SHELL_L), (-27, 8, DOT, SHELL_L), (-33, 6, DOT, SHELL_L), (-4, 6, DOT, SHELL_L),
                           (-38, 3, TICK, SHELL_DD), (-29, 2, DOT, SHELL_DD), (-5, 0, DOT, SHELL_DD), (-20, 13, DASH, SHELL_D), (-9, 13, DASH, SHELL_D), (-31, 12, DASH, SHELL_D)])
    if smear:
        part(img, tf(), [(128, 116, 1), (152, 108), (166, 88), (166, 60, 1), (174, 88), (160, 114)], "#ffffff", ink=None)
        part(img, tf(), [(120, 122, 1), (146, 118), (160, 108, 1), (144, 124)], SHELL_L, ink=None)
    for x, y, r in specks:
        part(img, tf(x, y), [(-r, 0, 1), (0, -r, 1), (r, 0, 1), (0, r, 1)], "#efe1ab", ink=INK if r > 2 else None)
    return img


def beetle_clips():
    idle = [beetle(sy=1 - .04 * wave(i, 8), dy=.6 * wave(i, 8), head=3 * wave(i, 8, 1.3)) for i in range(8)]
    run = []
    for i in range(6):
        ph = [2 * math.pi * (i / 6 + o) for o in (0, .5, .2, .5, 0, .7)]
        run.append(beetle(dy=-1.5 * abs(wave(i, 6)), lean=2 * wave(i, 6), head=4 * wave(i, 6, 1),
                          steps=[7 * math.cos(a) for a in ph], lift=[5 * max(0, -math.sin(a)) for a in ph]))
    brace = (4, 2, -3, 5, 3, -4)
    attack = [
        beetle(dx=-3, dy=1, lean=4, head=12, sy=.96),
        beetle(dx=-9, dy=2, lean=8, head=26, sy=.90, steps=brace, wing=.35),
        beetle(dx=13, dy=0, lean=4, head=20, wing=1, steps=(-9, -7, -4, -10, -7, -5), specks=[(40, 122, 3), (32, 114, 2)]),
        beetle(dx=17, dy=-4, lean=-17, head=-22, wing=.9, smear=True, lift=(0, 2, 12, 0, 2, 13), specks=[(34, 120, 2)]),
        beetle(dx=15, dy=-4, lean=-20, head=-18, wing=.5, lift=(0, 2, 13, 0, 3, 14), specks=[(171, 70, 3), (177, 88, 2)]),
        beetle(dx=9, dy=-1, lean=-8, head=-4, wing=.15, lift=(0, 0, 5, 0, 0, 5)),
        beetle(dx=3, dy=1, lean=1, head=5, sy=.96),
    ]
    return {"Idle": idle, "Run": run, "Attack": attack}


# --- Plante carnivore : une dionee a trois pieges ------------------------------
TRAP, TRAP_D, TRAP_DD, TRAP_L = "#6aa84f", "#3f7a52", "#2c5350", "#b4d766"
FLESH, FLESH_D, FLESH_L = "#cf4450", "#8a2b48", "#f58d78"
CILIA, CILIA_D = "#f4edc4", "#bba888"
STEM, STEM_D, STEM_L = "#4f9460", "#33655a", "#98c968"
ROOT, ROOT_D, ROOT_L = "#8a6250", "#583f4c", "#b88e62"


def trap(img, m, k, gape):
    """Un piege de dionee vu de profil : deux valves vertes, chair rouge, longs cils."""
    c = mul(m, tf(0, 0, 0, k, k))
    ru, rl = tf(0, -1, -gape), tf(0, 1, gape * .7)
    up, lo = mul(c, ru), mul(c, rl)
    big = k > .8
    part(img, c, [(1, -2), at(ru, (20, 1)), at(ru, (37, 0)), (25, 0), at(rl, (35, -1)), at(rl, (20, 0)), (1, 2)], FLESH_D,
         [([at(ru, (4, -2)), at(ru, (38, -4)), at(ru, (30, 5)), (8, 1)], "#561f3c")], ink=None)
    if big and gape > 14:  # poils sensitifs et goutte de nectar
        for x, y in ((14, 3), (21, 4), (28, 3)):
            part(img, lo, tube([(x, y), (x + 1, y - 7)], 1.4, 1), FLESH_L, ink=None)
    n = 6 if big else 4
    for j in range(n):
        x = 9 + 27 * j / (n - 1)
        part(img, lo, tri(x - 2, 1, x + 2, 1, x + 3.5, -8 - 2 * (j % 2)), CILIA, [(tri(x - 3, 1, x, 1, x + 3, -10), CILIA_D)], ink=INK if big else None)
    part(img, lo, [(-4, 0), (8, 0), (22, -1), (37, -4, 1), (37, 4), (27, 12), (12, 14), (-1, 9)], TRAP, [
        ([(-8, 7), (10, 8), (24, 7), (42, 0), (42, 20), (-8, 20)], TRAP_D, 1), ([(-8, 11), (12, 12), (30, 9), (42, 4), (42, 20), (-8, 20)], TRAP_DD, 1),
        ([(-2, -3), (20, -4), (40, -8), (37, 0), (20, 3), (4, 3)], FLESH), (tube([(4, 3.4), (20, 3.4), (37, 0)], 1.8, 1.4), TRAP_L),
        *([(tube([(x, 4), (x - 1, 14)], 1.4, 1), TRAP_D) for x in (9, 18, 27)] if big else ())],
         marks=[(12, 1, DOT, FLESH_L), (22, 0, DASH, FLESH_L), (30, -1, DOT, FLESH_L), (14, 7, DASH, TRAP_L), (24, 6, DOT, TRAP_L)] if big else ())
    for j in range(n):
        x = 11 + 27 * j / (n - 1)
        part(img, up, tri(x - 2, -1, x + 2, -1, x + 3.5, 8 + 2 * (j % 2)), CILIA, [(tri(x - 3, -1, x, -1, x + 3, 10), CILIA_D)], ink=INK if big else None)
    part(img, up, [(-4, 1), (-7, -9), (0, -20), (13, -26), (28, -22), (38, -11), (41, 1, 1), (24, 0), (8, 1)], TRAP, [
        ([(-12, -14), (-3, -8), (12, -8), (28, -9), (46, -8), (46, 6), (-12, 6)], TRAP_D, 1),
        ([(2, -19), (13, -23), (25, -19), (16, -17), (7, -15)], TRAP_L, 1),
        ([(-2, 4), (6, -3), (22, -5), (44, -4), (44, 6), (-2, 6)], FLESH), (tube([(4, -3.4), (22, -5.4), (41, -4)], 1.8, 1.4), TRAP_L),
        *([(tube([(-4, -5), (x * .5, -12), (x, -24)], 1.6, 1), TRAP_D) for x in (2, 14, 26)] if big else ()),
        *([(ell(x, y, 2.2, 1.8), FLESH) for x, y in ((8, -13), (19, -13), (29, -13), (0, -11))] if big else ())],
         rim=TRAP_L, marks=[(12, -2, DOT, FLESH_L), (20, -3, DASH, FLESH_L), (30, -2, DASH, FLESH_L), (8, -14, DOT, FLESH_L), (19, -14, DOT, FLESH_L), (29, -14, DOT, FLESH_L),
                            (13, -23, DASH, "#e6f3a6"), (23, -20, DOT, "#e6f3a6")] if big else ())


def plant(dx=0.0, dy=0.0, sy=1.0, head=(-8, -45, -8, 16), left=(-23, -30, -24, 14), right=(28, -19, -4, 12), sway=0.0, steps=(0,) * 4, lift=(0,) * 4, specks=()):
    img = ground(90 + dx, 129, 33, 9)
    root = tf(90 + dx, 122 + dy, 0, 1, sy)

    for i, (hx, fx) in enumerate(((3, 12), (-4, -14), (-8, -29), (8, 29))):  # racines qui marchent
        hip, foot, o = at(root, (hx, -6)), (90 + dx + fx + steps[i], (125 if i < 2 else 128) - lift[i]), 1 if fx > 0 else -1
        col, dk = (ROOT_D, "#3f2f40") if i < 2 else (ROOT, ROOT_D)
        limb(img, [hip, ((hip[0] + foot[0]) / 2 + 3 * o, hip[1] - 1), foot, (foot[0] + 5 * o, foot[1] - 3)], 10, 2.5, col, dk, rim=None if i < 2 else ROOT_L)

    def neck(path, w0, w1):
        part(img, root, tube(path, w0, w1), STEM, [(tube(path, w0 * .45, w1 * .45, w0 * .25, 1), STEM_D, 1), (tube(path, 1.8, 1.6, -w0 * .28, 0), STEM_L)], joints=((*path[0], w0),))
        for q, a in zip(path[1:-1], (200, -20)):
            part(img, mul(root, tf(*q, a)), [(2, -2.6, 1), (w0 * .5 + 5, 0, 1), (2, 2.6, 1)], STEM_L, joints=((2, 0, 3),))

    x, y, a, g = right
    neck([(4, -6), (13, -9), (x - 7, y + 6), (x, y)], 7, 6)
    trap(img, mul(root, tf(x, y, a)), .5, g)
    x, y, a, g = left
    neck([(-4, -6), (-15, -10), (-17, y + 7), (x, y)], 7, 6)
    trap(img, mul(root, tf(x, y, -a, -1, 1)), .5, g)
    x, y, a, g = head
    neck([(0, -4), (-3 + x * .1, -16), (x * .75 - 7, y * .62), (x, y)], 13, 10)
    trap(img, mul(root, tf(x, y, a)), 1.0, g)

    # rosette de feuilles : elle couvre le collet, tiges et racines en sortent
    for a, l, front in ((-152, 27, 0), (-28, 27, 0), (172, 31, 1), (8, 31, 1), (142, 20, 1), (38, 20, 1), (90, 13, 1)):
        q = mul(root, tf(0, -7, a + sway * (1 if a > 90 or a < -90 else -1), l / 30, 1))
        part(img, q, [(-2, -4), (8, -7), (18, -6, 1), (20, -4, 1), (31, 0, 1), (20, 4, 1), (18, 6, 1), (8, 7), (-2, 4)], STEM if front else STEM_D, [
            ([(-4, 0), (32, 0), (32, 10), (-4, 10)], STEM_D if front else "#274a4c"), (tube([(-2, 0), (28, 0)], 2, 1.2), FLESH if front else FLESH_D),
            (tube([(8, 0), (14, -5)], 1.4, 1), STEM_L if front else STEM), (tube([(15, 0), (20, -4)], 1.4, 1), STEM_L if front else STEM)], joints=((0, 0, 6),))
    for px, py, rad in specks:
        part(img, tf(px, py), [(-rad, 0, 1), (0, -rad, 1), (rad, 0, 1), (0, rad, 1)], FLESH_L, ink=INK if rad > 2 else None)
    return img


def plant_clips():
    idle = [plant(sy=1 - .025 * wave(i, 8), head=(-8 + 2 * wave(i, 8, 1), -45 + 1.5 * wave(i, 8), -8 + 4 * wave(i, 8, 2), 16 + 6 * wave(i, 8, 1)),
                  left=(-23, -30 + 2 * wave(i, 8, 3), -24 + 6 * wave(i, 8, 3), 14 + 12 * wave(i, 8, 4)),
                  right=(28, -19 + 2 * wave(i, 8, 5), -6 + 6 * wave(i, 8, 5), 12 + 12 * wave(i, 8, 6)), sway=4 * wave(i, 8, 2)) for i in range(8)]
    run = []
    for i in range(6):
        ph = [2 * math.pi * (i / 6 + o) for o in (.5, 0, .5, 0)]
        run.append(plant(dy=-2 * abs(wave(i, 6)), head=(-2 + 3 * wave(i, 6, 1), -42 + 2 * wave(i, 3, .5), 2 + 5 * wave(i, 6, 1), 18 + 9 * wave(i, 6)),
                         left=(-25 + 2 * wave(i, 6), -26 + 3 * wave(i, 6, 2), -10 + 9 * wave(i, 6, 2), 16 + 10 * wave(i, 6, 1)),
                         right=(28 + 2 * wave(i, 6), -17 + 3 * wave(i, 6, 3), 4 + 9 * wave(i, 6, 3), 14 + 10 * wave(i, 6, 2)), sway=8 * wave(i, 6),
                         steps=[7 * math.cos(a) for a in ph], lift=[5 * max(0, -math.sin(a)) for a in ph]))
    attack = [
        plant(head=(-13, -45, -14, 22), left=(-25, -30, -30, 24), right=(27, -21, -16, 22)),
        plant(dx=-3, sy=.95, head=(-20, -42, -28, 38), left=(-26, -33, -42, 34), right=(24, -24, -28, 34), sway=6),
        plant(dx=5, head=(16, -41, -2, 40), left=(-24, -30, -20, 26), right=(28, -14, 10, 30), sway=-8),
        plant(dx=8, sy=.97, head=(33, -30, 9, 2), left=(-22, -32, -8, 6), right=(27, -11, 14, 2), sway=-12, specks=[(178, 70, 3), (184, 88, 2), (180, 116, 2.6), (170, 122, 2)]),
        plant(dx=8, sy=.97, head=(30, -33, 2, 5), left=(-22, -31, -14, 10), right=(27, -12, 8, 6), sway=-6, specks=[(184, 64, 2), (184, 104, 2)]),
        plant(dx=5, head=(12, -41, -6, 14), left=(-23, -30, -20, 14), right=(28, -16, 0, 12)),
        plant(dx=1, head=(-3, -45, -10, 16), left=(-23, -30, -26, 14), right=(28, -19, -6, 12), sway=3),
    ]
    return {"Idle": idle, "Run": run, "Attack": attack}


# --- Epouvantail a tete de citrouille -------------------------------------------
STRAW, STRAW_D, STRAW_L = "#dba843", "#9c6a3f", "#f7dc7a"
HAT, HAT_D, HAT_L = "#7a5044", "#4e3645", "#a87a52"
STEEL, STEEL_D = "#dcebd6", "#8fb0b0"
PUMP, PUMP_D, PUMP_DD, PUMP_L = "#e5832f", "#b34c30", "#74303f", "#ffbf58"
SHIRT, SHIRT_D, SHIRT_DD, SHIRT_L = "#646b9e", "#434a76", "#2f3357", "#99a3c8"
PANTS, PANTS_D, PANTS_L = "#86614c", "#563f48", "#b58b60"
SCARF, SCARF_D = "#b8434c", "#752c47"


def scarecrow(dx=0.0, dy=0.0, lean=0.0, sy=1.0, feet=((-10, 0), (11, 0)), fork=(25, -23, -82), grips=(None, 0), near=(-22, -17), head=0.0, flap=0.0,
              glow="#ffd84a", smear=False, specks=()):
    img = ground(92 + dx, 129, 27, 8)
    root = tf(92 + dx, 126 + dy, lean, 1, sy)

    def straw(m, k=1.0, welds=()):  # poignee de paille, prise dans le bout de la manche
        part(img, mul(m, tf(0, 0, 0, k, k)), [(-4, -4), (2, -5), (8, -8, 1), (7, -3, 1), (13, -2, 1), (8, 1, 1), (12, 6, 1), (4, 5), (-4, 4)], STRAW, [
            ([(-6, 1), (6, 2), (16, 3), (16, 12), (-6, 12)], STRAW_D), (tube([(-3, -2), (6, -5)], 1.4, 1), STRAW_L), (tube([(-2, 0), (10, -1)], 1.4, 1), STRAW_L)], joints=welds)

    # echarpe qui flotte derriere
    path = [(-4, -37), (-14, -38 + flap * .4), (-23, -33 - flap), (-32, -35 + flap)]
    part(img, root, tube(path, 6, 8), SCARF_D, [(tube(path, 2.4, 3, 0, -2), SCARF)])

    for i in (1, 0):  # jambes de pantalon, d'un seul tenant de la hanche a la cheville
        hip, foot = at(root, (-6 if i == 0 else 6, -14)), (92 + dx + feet[i][0], 127 + feet[i][1])
        knee = ((hip[0] + foot[0]) / 2 + 2.5, (hip[1] + foot[1]) / 2 - feet[i][1] * -.1)
        part(img, tf(*foot), [(-5, -4), (2, -5), (9, -1), (9, 3, 1), (-5, 3, 1)], "#4a3648", [([(-6, 1), (10, 1), (10, 5), (-6, 5)], INK), ([(1, -4), (7, -1), (3, -1)], PANTS_D)])
        for a in (-150, -40):  # paille a la cheville
            part(img, tf(foot[0] - 1, foot[1] - 4, a), tri(0, -2, 8, 0, 0, 2), STRAW, ink=None)
        col, dk = (PANTS, PANTS_D) if i == 0 else (PANTS_D, HAT_D)
        part(img, tf(), tube([hip, knee, (foot[0] - 1, foot[1] - 4)], 11, 8), col, [(tube([hip, knee, (foot[0] - 1, foot[1] - 4)], 5, 4, -3, 0), dk, 1)],
             rim=PANTS_L if i == 0 else None, marks=[(knee[0], knee[1], ("rrr", "rrd", "ddd"), {"r": SCARF, "d": SCARF_D})] if i == 0 else (), joints=((foot[0], foot[1] - 3, 4),))
    part(img, root, [(-12, -21), (12, -21), (13, -12), (8, -9), (0, -8, 1), (-8, -9), (-13, -12)], PANTS, [([(-16, -16), (-4, -13), (16, -15), (16, -4), (-16, -4)], PANTS_D, 1)],
         joints=((-6, -10, 7), (7, -10, 7)))  # bassin soude aux jambes

    part(img, root, [(-12, -38), (12, -38), (15, -28), (14, -17), (8, -15, 1), (4, -18, 1), (-2, -14, 1), (-8, -17, 1), (-14, -15, 1), (-15, -28)], SHIRT, [
        ([(-20, -40), (-8, -38), (-7, -26), (0, -20), (20, -24), (20, -8), (-20, -8)], SHIRT_D, 1),
        *[(tube([(x, -39), (x * 1.12, -26), (x * 1.08, -12)], 1.6, 1.6), SHIRT_L) for x in (-8, 1, 10)], *[(tube([(-17, y), (0, y + 2), (17, y)], 1.6, 1.6), SHIRT_DD) for y in (-33, -25)],
        (tube([(-9, -39), (-6, -27), (-7, -14)], 3.4, 3.4), HAT_L), (tube([(7, -39), (9, -27), (8, -14)], 3.4, 3.4), HAT_L),
        ([(-3, -27, 1), (2, -28, 1), (4, -23, 1), (0, -19, 1), (-4, -22, 1)], STRAW_D), ([(-2, -26, 1), (2, -26, 1), (2, -23, 1), (-2, -22, 1)], STRAW_L)],
         rim=SHIRT_L, marks=[(-7, -20, ("yy", "yo"), {"y": STRAW_L, "o": STRAW_D}), (8, -20, ("yy", "yo"), {"y": STRAW_L, "o": STRAW_D})])
    for x, a in ((-11, 110), (0, 90), (11, 70)):
        part(img, mul(root, tf(x, -17, a)), tri(0, -2, 7, 0, 0, 2), STRAW_L, ink=None)

    # Les mains se placent SUR le manche : elles suivent la fourche, et les bras suivent les mains.
    f = mul(root, tf(*fork))
    local = tf(*fork)

    def sleeve(shoulder, hand, front):
        s, h = at(root, shoulder), at(root, hand)
        mid = ((s[0] + h[0]) / 2 - (2 if front else -1), (s[1] + h[1]) / 2 + 4)
        path = [s, mid, h]
        part(img, tf(), tube(path, 11, 11), SHIRT if front else SHIRT_D, [(tube(path, 5, 5, -2, 3), SHIRT_D if front else SHIRT_DD, 1),
             (tube([(mid[0] - 4, mid[1] - 5), (mid[0] + 3, mid[1] + 4)], 1.6, 1.4), SHIRT_DD), (tube(path, 1.4, 1.4, 1, -2), SHIRT_L if front else SHIRT)], joints=((*s, 8),))
        return math.degrees(math.atan2(h[1] - mid[1], h[0] - mid[0]))

    far_hand = at(local, (grips[1], 0))
    a = sleeve((10, -33), far_hand, False)
    part(img, f, tube([(-25, 0), (0, .6), (25, 0)], 4, 4), HAT_L, [(tube([(-25, 1.4), (25, 1.4)], 1.6, 1.6), HAT)], marks=[(-14, 0, DOT, HAT_D), (14, 0, DOT, HAT_D)])
    part(img, f, tube([(29, -9), (24, -7), (23, 0), (24, 7), (29, 9)], 3.4, 3.4), STEEL_D)
    for y, x1 in ((-9, 42), (0, 45), (9, 42)):
        part(img, f, tube([(24 if y == 0 else 28, y), (35, y), (x1, y * .92)], 3.4, 1.6), STEEL, [(tube([(24, y + 1.4), (x1, y + 1)], 1.6, 1), STEEL_D)], rim="#ffffff", joints=((25 if y == 0 else 28, y, 3.4),),
             marks=[(33, y, DOT, "#a8603f")])
    part(img, f, tube([(21, -2.6), (22, 0), (21, 2.6)], 4, 4), STRAW, ink=None)
    straw(mul(root, tf(*far_hand, math.degrees(math.atan2(far_hand[1] + 30, far_hand[0] - 10)))), .85, ((-3, 0, 5),))
    hand = at(local, (grips[0], 0)) if grips[0] is not None else near
    a = sleeve((-11, -33), hand, True)
    straw(tf(*at(root, hand), a), 1.0, ((-4, 0, 6),))

    h = mul(root, tf(1, -39, head))
    for a in (15, 50, 90, 130, 165):  # col de paille
        part(img, mul(h, tf(0, 0, a)), [(0, -4), (15, -3, 1), (11, 0, 1), (16, 3, 1), (0, 4)], STRAW_D if a in (50, 130) else STRAW, joints=((2, 0, 6),))
    part(img, h, [(-13, -1), (0, 2), (14, -1), (15, 4), (6, 8), (-6, 8), (-14, 4)], SCARF, [([(-18, 4), (0, 6), (18, 3), (18, 12), (-18, 12)], SCARF_D)], rim="#de6f66")
    # citrouille : cotes, tige, vrille, visage creuse et eclaire
    part(img, h, tube([(2, -26), (1, -33), (-5, -38)], 8, 5), "#6f8a4a", [(tube([(2, -26), (1, -33), (-5, -38)], 3, 2, -2, 0), "#455f4c")], rim="#a9bf62")
    part(img, h, [(-22, -13), (-19, -23), (-11, -28), (-3, -27, 1), (4, -29), (10, -27, 1), (18, -27), (25, -20), (27, -10), (22, 0), (12, 4), (0, 5), (-12, 4), (-20, -2)], PUMP, [
        ([(-28, -30), (-13, -26), (-14, -12), (-8, -2), (8, 0), (32, -6), (32, 12), (-28, 12)], PUMP_D, 1),
        ([(-28, -8), (-17, -5), (-8, 1), (8, 3), (32, -1), (32, 12), (-28, 12)], PUMP_DD, 1),
        ([(8, -26), (17, -25), (23, -18), (24, -11), (17, -17), (10, -22)], PUMP_L, 1), ([(-9, -26), (-4, -25), (-7, -19), (-12, -20)], PUMP),
        (tube([(-3, -28), (-13, -16), (-10, 5)], 2, 2), PUMP_DD), (tube([(2, -29), (0, -14), (1, 6)], 1.8, 1.6), PUMP_D), (tube([(10, -28), (19, -16), (15, 5)], 2, 2), PUMP_D)],
         rim=PUMP_L, marks=[(14, -23, DASH, "#fff0b0"), (20, -17, DOT, "#fff0b0"), (-17, -12, TICK, PUMP), (-16, -5, DOT, PUMP_D), (24, -6, TICK, PUMP), (-6, -23, DASH, PUMP_L), (5, -25, DASH, "#fff0b0")])
    part(img, h, [(3, -29), (9, -35), (17, -34, 1), (14, -29), (6, -27)], STEM, [([(2, -27), (17, -34), (17, -26)], STEM_D)], rim=STEM_L)
    for pts in ([(-12, -19, 1), (.5, -13, 1), (-8, -9.5, 1)], [(24, -19, 1), (12.5, -13, 1), (20, -9.5, 1)]):
        cx = sum(q[0] for q in pts) / 3
        part(img, h, pts, glow, [([(cx - 9, -20), (cx + 9, -20), (cx + 9, -14.5), (cx - 9, -14.5)], "#ff9d2e")], ink=PUMP_DD)
    part(img, h, [(4.4, -9, 1), (8.4, -9, 1), (6.4, -12, 1)], PUMP_DD, ink=None)
    part(img, h, [(-11, -6, 1), (-5, -4, 1), (-3, -6.4, 1), (1, -3, 1), (5, -5.6, 1), (9, -3, 1), (13, -6, 1), (16, -4, 1), (21, -7, 1), (17, .6, 1), (13, -.6, 1), (10, 2.6, 1),
                  (6, .4, 1), (2, 2.6, 1), (-1, 0, 1), (-6, 1, 1)], glow, [([(-12, -8), (22, -8), (22, -3.4), (-12, -3.4)], "#ff9d2e")], ink=PUMP_DD)

    if smear:
        for y, x0, x1 in ((99, 128, 170), (124, 122, 176)):  # filets de vitesse de part et d'autre du manche
            part(img, tf(), [(x0, y, 1), ((x0 + x1) / 2, y - 2), (x1, y, 1), ((x0 + x1) / 2, y + 2)], "#ffffff", ink=None)
    for x, y, a in specks:
        part(img, tf(x, y, a), [(-5, 0, 1), (0, -1.2, 1), (5, 0, 1), (0, 1.2, 1)], STRAW_L, ink=None)
    return img


def scarecrow_clips():
    flick = ("#ffd84a", "#ffe98a", "#ffd84a", "#ffc63a")
    idle = [scarecrow(sy=1 - .025 * wave(i, 8), lean=1.5 * wave(i, 8), head=4 * wave(i, 8, 1.3), flap=3 * wave(i, 8, 2), near=(-22, -17 + 1.5 * wave(i, 8, 1)), glow=flick[i % 4]) for i in range(8)]
    run = []
    for i in range(6):
        p = 2 * math.pi * i / 6
        feet = tuple((x + 13 * math.cos(p + o), -8 * max(0.0, -math.sin(p + o))) for x, o in ((-3, 0), (4, math.pi)))
        run.append(scarecrow(dy=-3 * abs(math.sin(p)), lean=9 + 2 * math.sin(p), feet=feet, fork=(23, -26 + 2 * math.sin(p), -48 + 4 * math.sin(p)), grips=(None, -4),
                             near=(-22 - 5 * math.cos(p), -20 - 4 * math.sin(p)), head=-4 - 4 * math.sin(p - 1), flap=5 * math.sin(p - 1), glow=flick[i % 4]))
    braced, lunge = ((-14, 0), (13, 0)), ((-25, 0), (17, 0))
    attack = [
        scarecrow(dx=-2, lean=-4, feet=braced, fork=(10, -27, -28), grips=(-14, 6), head=3),
        scarecrow(dx=-7, lean=-10, sy=.95, feet=braced, fork=(-6, -28, 4), grips=(-10, 12), head=8, flap=-3, glow="#fff3a8"),
        scarecrow(dx=9, lean=14, sy=.96, feet=lunge, fork=(26, -28, -14), grips=(-16, 0), head=-6, flap=5, glow="#fff3a8", smear=True),
        scarecrow(dx=11, lean=15, sy=.95, feet=lunge, fork=(27, -28, -15), grips=(-16, 0), head=-6, flap=7, glow="#fff3a8", specks=[(58, 70, 20), (52, 88, -10), (180, 78, 40), (183, 116, -30)]),
        scarecrow(dx=9, lean=12, sy=.96, feet=lunge, fork=(20, -28, -14), grips=(-14, 2), head=-3, flap=2, specks=[(56, 96, 50), (62, 60, 10)]),
        scarecrow(dx=5, lean=5, feet=braced, fork=(16, -27, -34), grips=(-10, 4), head=2, flap=-2, specks=[(56, 112, 10)]),
        scarecrow(dx=1, feet=((-11, 0), (12, 0)), fork=(23, -24, -68), head=1, flap=-1),
    ]
    return {"Idle": idle, "Run": run, "Attack": attack}


# --- Crapaud ------------------------------------------------------------------
TOAD, TOAD_D, TOAD_DD, TOAD_L = "#5a86a8", "#3e5a80", "#33405f", "#8fc0bd"
BELLY, BELLY_D = "#f0c767", "#c0824f"
TONGUE, TONGUE_D = "#ee7f8d", "#a94a6b"
W = {"l": "#cdeede", "b": TOAD_L, "d": TOAD_DD}


def toad(dx=0.0, dy=0.0, lean=0.0, sx=1.0, sy=1.0, hind=0.0, fore=0.0, mouth=0.0, tongue=0.0, sag=0.0, splat=1.0, puff=0.0, blink=False, specks=()):
    img = ground(92 + dx, 129, 35 + dy * .5, 8)
    root = tf(90 + dx, 124 + dy, lean, sx, sy)

    def foot(x, y, rot, col):
        part(img, mul(root, tf(x, y, rot)), [(-6, -4), (3, -4), (13, -1, 1), (9, 1, 1), (14, 4, 1), (6, 3, 1), (4, 6, 1), (-6, 3)], col,
             [([(-8, 1), (16, 1), (16, 8), (-8, 8)], TOAD_DD)], rim=TOAD_L if col == TOAD else TOAD,
             marks=[(12, -1, DOT, BELLY), (12, 3, DOT, BELLY), (5, 4, DOT, BELLY), (-1, -2, DASH, TOAD_L if col == TOAD else TOAD)], joints=((-3, -3, 6),))

    # pattes du fond
    limb(img, [at(root, q) for q in ((20, -12), (21 + fore * .4, -4), (26 + fore, 1))], 10, 6, TOAD_D, TOAD_DD)
    foot(27 + fore, 1, -fore, TOAD_D)
    part(img, root, [(18, -46), (28, -46), (33, -38), (30, -30), (18, -32)], TOAD_D)  # oeil du fond
    if not blink:
        part(img, root, [(24, -44, 1), (31, -41), (30, -35), (24, -36)], "#ffe27a", ink=None)
        part(img, root, [(26, -41, 1), (31, -40, 1), (31, -38, 1), (26, -38, 1)], INK, ink=None)

    part(img, root, [(-31, -4), (-33, -16), (-30, -20), (-29, -25, 1), (-24, -27), (-21, -32, 1), (-16, -32), (-12, -37, 1), (-7, -36), (-2, -41, 1), (8, -41),
                     *([(25, -40), (37, -33), (41, -27, 1), (25, -23), (9, -18, 1), (14, -8), (24, -2)] if mouth > 0 else [(25, -37), (35, -26), (35, -16), (28, -5)]),
                     (12, 1), (-16, 1)], TOAD, [
        ([(-40, -22), (-22, -16), (-6, -8), (12, -8), (40, -12), (40, 10), (-40, 10)], TOAD_D, 1),
        ([(4, -17), (20, -15), (40, -19), (40, 10), (8, 10), (3, -4)], BELLY),
        ([(2, -4), (18, -4), (40, -11), (40, 10), (0, 10)], BELLY_D, 1),
        (tube([(6, -13), (18, -11), (34, -14)], 1.5, 1), BELLY_D), (tube([(5, -9), (18, -7), (32, -9)], 1.5, 1), "#8c5a4e"),
        ([(-22, -26), (-10, -33), (2, -36), (-6, -30), (-18, -22)], TOAD_L, 1),
        ([(-14, -24), (-6, -28), (1, -25), (-2, -19), (-10, -17)], TOAD_DD), ([(-12, -23), (-6, -26), (-1, -24), (-4, -20), (-9, -19)], TOAD_D),
        ([(8, -34), (16, -33), (20, -29), (12, -28)], TOAD_D),
    ], rim=TOAD_L, marks=[(x, y, WART, W) for x, y in ((-24, -20), (-15, -29), (-4, -34), (-6, -13))]
         + [(x, y, WART_S, W) for x, y in ((-18, -23), (-10, -30), (2, -30), (0, -18), (-27, -12), (-2, -8), (-16, -15), (4, -24), (27, -27), (31, -23))]
         + [(12, -12, DOT, "#fff0b0"), (20, -14, DASH, "#fff0b0"), (28, -13, DOT, "#fff0b0"), (16, -3, DASH, BELLY), (33, -28, ("#", "#"), INK), (30, -30, DOT, INK)])
    if puff > 0:  # goitre gonfle
        part(img, root, ell(22, -9, 10 + puff, 7 + puff * .7), BELLY,
             [([(4, -6), (22, -4), (44, -10), (44, 10), (4, 10)], BELLY_D), ([(20, -14), (28, -14), (27, -11), (21, -11)], "#fff0b0")])
    # gueule
    if mouth > 0:  # la machoire s'ouvre vraiment ; la langue part du fond de la gorge
        a = (mouth - 5) * 3
        jaw = mul(root, tf(9, -15, a))
        part(img, root, [(11, -17), (24, -20.5), (38, -24.5, 1), at(tf(9, -15, a), (27, 1)), at(tf(9, -15, a), (12, 3)), (11, -13)], "#6b2848",
             [([(8, -24), (42, -30), (40, -21), (8, -15)], "#3b1a38")], ink=None)
        part(img, jaw, [(-3, -1, 1), (8, 3), (19, 2), (29, -1, 1), (28, 6), (19, 12), (6, 14), (-4, 9)], BELLY, [
            ([(-8, 6), (10, 9), (34, 5), (34, 20), (-8, 20)], BELLY_D, 1), (tube([(0, 1), (8, 4.6), (19, 3.6), (29, 1)], 2, 2), TOAD_L)],
             rim="#fff0b0", marks=[(14, 6, DASH, "#fff0b0"), (22, 5, DOT, "#fff0b0")], joints=((0, 8, 9),))
    else:
        part(img, root, tube([(4, -20), (12, -16.4), (24, -16.4), (36, -20)], 2, 2), TOAD_L, ink=None)
        part(img, root, tube([(3, -23), (6, -20), (12, -18), (24, -18), (36, -22)], 2.2, 2.2), INK, ink=None)
    if tongue > 0:
        ex, ey = 34 + tongue, -15 + sag * .4
        path = [(18, -16), (27, -16), (27 + (ex - 27) * .35, -19 - sag * .5), (27 + (ex - 27) * .7, -16 + sag), (ex, ey)]
        part(img, root, tube(path, 6, 5), TONGUE, [(tube(path, 3.4, 2.4, 0, 2.6), TONGUE_D), (tube(path[1:], 1.6, 1.2, 0, -1.6), "#ffc2bd"),
                                                   (ell(17, -16, 8, 6), TONGUE_D), (ell(16, -16, 4.5, 5), "#6b2848")], joints=((17, -16, 8),))
        tip = mul(root, tf(ex, ey, sag * -2, 1, splat))  # bout charnu, dans le prolongement
        part(img, tip, [(-5, -2.5), (0, -5), (6, -6), (11, -3), (12, 2), (8, 6), (2, 5), (-5, 2.5)], TONGUE, [
            ([(-8, 1), (3, 3), (14, 0), (14, 12), (-8, 12)], TONGUE_D), ([(3, -5), (8, -4), (9, -1), (4, -2)], "#ffd9d2")], joints=((-5, 0, 5.5),))

    part(img, root, [(2, -46), (13, -49), (21, -43), (21, -34), (12, -30), (3, -34)], TOAD,
         [([(-2, -36), (10, -36), (24, -38), (24, -26), (-2, -26)], TOAD_D, 1), (tube([(4, -36), (11, -32), (19, -35)], 1.6, 1.2), TOAD_DD)],
         rim=TOAD_L, marks=[(9, -46, ("###",), "#cdeede"), (5, -42, WART_S, W)])
    if blink:
        part(img, root, tube([(6, -39), (13, -37), (19, -40)], 2.2, 2.2), INK, ink=None)
    else:
        part(img, root, [(7, -45, 1), (19, -41, 1), (18, -35), (10, -34)], "#ffe27a", [([(4, -48), (22, -44), (22, -40), (4, -42)], "#e08a3c")], ink=None)
        part(img, root, [(10, -41, 1), (18.5, -40, 1), (18.5, -37.4, 1), (10, -37.4, 1)], INK, ink=None)
    # pattes de devant l'ecran
    limb(img, [at(root, q) for q in ((5, -15), (4 + fore * .4, -6), (12 + fore, 2))], 13, 7, TOAD, TOAD_D)
    foot(14 + fore, 3, -fore, TOAD)
    if hind > 4:
        # cuisse, genou, tarse : la patte se deplie depuis la hanche
        limb(img, [at(root, q) for q in ((-17, -12), (-26, -3), (-19 - hind * .5, 5), (-26 - hind, 7))], 18, 6, TOAD, TOAD_D, rim=TOAD_L)
        foot(-27 - hind, 7, 35, TOAD)
    else:
        foot(-14, 3, 0, TOAD)
        part(img, root, [(-34, -6), (-30, -18), (-18, -21), (-8, -13), (-9, -2), (-20, 4), (-31, 3)], TOAD, [
            ([(-40, -5), (-22, -4), (-4, -10), (-4, 10), (-40, 10)], TOAD_D, 1), ([(-40, 0), (-20, 1), (-4, -4), (-4, 10), (-40, 10)], TOAD_DD, 1),
            (tube([(-28, -15), (-24, -9), (-27, -3)], 2.4, 1.4), TOAD_DD), (tube([(-20, -18), (-16, -11), (-19, -5)], 2.4, 1.4), TOAD_DD)], rim=TOAD_L,
             marks=[(-23, -14, WART, W), (-13, -12, WART_S, W), (-29, -8, WART_S, W), (-14, -4, WART_S, W), (-22, -4, DOT, TOAD_L)], joints=((-20, -22, 10), (-34, -12, 8)))
    for x, y, r in specks:
        part(img, tf(x, y), [(-r, 0, 1), (0, -r, 1), (r, 0, 1), (0, r, 1)], "#ffd0c8", ink=INK if r > 2 else None)
    return img


def toad_clips():
    idle = [toad(sx=1 + .02 * wave(i, 8), sy=1 - .035 * wave(i, 8), puff=max(0, 5 * wave(i, 8, 1)), blink=i == 6) for i in range(8)]
    run = [toad(sx=1.07, sy=.86), toad(dx=1, dy=-6, lean=-14, sx=.97, sy=1.05, hind=10, fore=5),
           toad(dx=2, dy=-17, lean=-6, sx=1.05, sy=.97, hind=12, fore=9), toad(dx=2, dy=-18, lean=5, sx=1.05, sy=.97, hind=9, fore=9),
           toad(dx=1, dy=-7, lean=13, hind=5, fore=7), toad(sx=1.09, sy=.82, blink=True)]
    attack = [
        toad(dx=-2, lean=-3, sx=1.03, sy=.95, puff=6),
        toad(dx=-6, lean=-9, sx=1.06, sy=.90, puff=10, blink=True),
        toad(dx=0, lean=-2, sx=1.03, mouth=11, tongue=22, sag=-5),
        toad(dx=2, lean=-2, sx=1.05, sy=.97, mouth=12, tongue=45, splat=1.4, specks=[(184, 90, 2), (183, 122, 2.6), (174, 84, 2)]),
        toad(dx=1, lean=-1, sx=1.02, mouth=10, tongue=30, sag=5, specks=[(181, 84, 2), (184, 112, 2)]),
        toad(dx=-1, lean=-2, mouth=9, tongue=9, sag=1),
        toad(dx=0, sx=1.03, sy=.96, puff=3, blink=True),
    ]
    return {"Idle": idle, "Run": run, "Attack": attack}


# --- Feu follet ---------------------------------------------------------------
WISP, WISP_D, WISP_L, WISP_INK = "#4fc3d0", "#2f7fa6", "#b9f2df", "#23406b"


def wisp(ph=0.0, dx=0.0, dy=0.0, lean=0.0, sx=1.0, sy=1.0, trail=0.0, hands=((-27, 2), (27, 0)), eyes="open", mouth=2.0,
         fire=(), embers=(), smear=False):
    img = ground(92 + dx, 129, 20 + dy * .2, 6)
    root = tf(92 + dx, 92 + dy, lean, sx, sy)
    a, b, c = (math.sin(ph + o) for o in (0, 2.1, 4.2))
    t = trail

    def flame(k, up):
        """Une goutte de feu a trois langues ; `k` la retrecit vers le coeur."""
        return [(x * k, (y - 6) * k + 6 + up, *z) for x, y, *z in (
            (0, 20), (15, 16), (22, 4), (21, -8), (17 + 2 * a, -18), (18 - t * .6 + 3 * b, -31 + 3 * a, 1), (9 - t * .3, -23),
            (4 - t + 4 * a, -46 + 4 * b, 1), (-5 - t * .5, -26), (-13 - t + 3 * c, -38 + 4 * c, 1), (-17 - t * .4, -18), (-22, -6), (-21, 7), (-14, 17))]

    def hand(p, lag):  # bras de flamme, soude au corps
        q, side = math.sin(ph + lag) * 2, 1 if p[0] > 0 else -1
        path = [(13 * side, 8), ((13 * side + p[0]) / 2, 10 + q * .5), (p[0], p[1] + 2)]
        part(img, root, tube(path, 9, 6), WISP, [(tube(path, 4, 3), WISP_L)], ink=WISP_INK, joints=((13 * side, 8, 8),))
        part(img, mul(root, tf(*p)), [(0, 6), (6, 2), (5, -4), (1 - t * .3 + q, -12, 1), (-5, -4), (-6, 2)], WISP,
             [([(-2, 5), (4, 2), (3, -3), (0, -5), (-3, 0)], WISP_L)], ink=WISP_INK, rim=WISP_L,
             marks=[(-2, 3, TICK, WISP_D), (2, 4, TICK, WISP_D), (0, 0, DOT, "#ffffff")], joints=((-4 * side, 4, 6),))

    hand(hands[1], 1)
    part(img, root, flame(1, 0), WISP_D, [(flame(.82, 2), WISP), (flame(.68, 3), "#7fded6"), (flame(.56, 4), WISP_L), (flame(.30, 6), "#ffffff"),
        # volutes qui montent dans la flamme
        (tube([(-15, 10), (-18 + a, -4), (-12 - t * .3, -14 + b), (-15 - t * .6 + c, -28)], 2.4, 1), WISP_INK), (tube([(16, 8), (18, -6 + a), (12 - t * .3, -16), (14 - t * .5 + b, -26)], 2.4, 1), WISP_INK),
        (tube([(-5, -14), (0 + b, -21), (-4 - t * .5 + a, -34)], 2.2, 1), WISP_D), (tube([(6, -12), (9 + c, -18), (4 - t * .4, -27)], 2, 1), WISP),
        (tube([(-14, 14), (0, 19), (13, 14)], 2, 2), WISP_D),
    ], ink=WISP_INK, rim=WISP, marks=[(-9 - t * .3, -20 + 3 * a, SLANT, "#ffffff"), (10 - t * .2, -13 + 3 * b, TICK, "#ffffff"), (1 - t * .5, -26 + 3 * c, TICK, WISP_L), (-17, 2, TICK, WISP_L), (17, 2, TICK, WISP_L)])
    # Fer brise au col : il s'est echappe d'une lanterne
    part(img, root, [(-15, 17), (-13, 15), (0, 20), (13, 15), (15, 17), (13, 23), (0, 27), (-13, 23)], "#5d6a7c", [
        ([(-18, 21), (0, 24), (18, 21), (18, 32), (-18, 32)], "#3b4560"), ([(5, 12, 1), (8, 19, 1), (6, 27, 1), (10, 27, 1), (11, 12, 1)], INK)], rim="#a9bcc0",
         marks=[(-11, 20, DOT, "#dcebd6"), (-4, 22, DOT, "#dcebd6"), (2, 22, DOT, "#dcebd6"), (-7, 22, ("rr",), {"r": "#a8603f"})])
    for k in range(3):  # chainons
        x, y = -8 - t * .25 * k + math.sin(ph + k) * (1 + k * .6), 28 + 5 * k
        part(img, root, ell(x, y, 2.6 if k % 2 else 1.4, 2.8), "#7f8c98", [(ell(x, y, 1, 1.2), INK)] if k % 2 else ())
    if eyes == "open":
        for pts in ([(-9, -9, 1), (4, -2, 1), (1, 4), (-7, 5)], [(19, -9, 1), (7, -2, 1), (10, 4), (17, 5)]):
            part(img, root, pts, INK, ink=None)
        part(img, root, tube([(-7, 6), (-3, 7), (1, 6)], 1.6, 1.2), WISP_D, ink=None)
        part(img, root, tube([(10, 6), (14, 7), (17, 6)], 1.6, 1.2), WISP_D, ink=None)
        for x in (-3, 13):
            part(img, root, [(x, -1, 1), (x + 2, -1, 1), (x + 2, 1.4, 1), (x, 1.4, 1)], "#ffffff", ink=None)
    else:
        for x, s in ((-3, 1), (13, -1)):
            part(img, root, tube([(x - 4 * s, -4), (x + 4 * s, 0), (x - 4 * s, 4)], 2.4, 2.4), INK, ink=None)
    part(img, root, [(-2, 8, 1), (4, 9.5, 1), (8, 8.5, 1), (15, 7, 1), (12, 9 + mouth, 1), (8.5, 9 + mouth * .7, 1), (5, 10.5 + mouth, 1), (1, 9.5 + mouth * .7, 1)], INK, ink=None)
    for x in (1.5, 6, 10.5) if mouth >= 5 else ():  # crocs
        part(img, root, tri(x - 1.4, 8.6, x + 1.6, 8.6, x, 11.4), "#ffffff", ink=None)
    hand(hands[0], 3)
    if smear:
        part(img, tf(), [(50, 96, 1), (74, 84), (104, 82, 1), (78, 92)], WISP_L, ink=None)
        part(img, tf(), [(42, 110, 1), (70, 104), (98, 104, 1), (70, 112)], WISP, ink=None)
    if fire:
        cloud(img, fire, WISP, WISP_D, "#eafff0", WISP_INK)
    for x, y, r in embers:
        part(img, tf(x, y), [(-r, 0, 1), (0, -r * 1.4, 1), (r, 0, 1), (0, r, 1)], WISP_L, ink=WISP_INK if r > 2 else None)
    return img


def wisp_clips():
    def sparks(i, n):  # trois braises qui montent en boucle
        out = []
        for k, x in enumerate((66, 112, 90)):
            u = (i / n + k / 3) % 1
            out.append((x + 4 * math.sin(6 * u + k), 74 - 40 * u, 2.8 - 2 * u))
        return out
    idle = [wisp(2 * math.pi * i / 8, dy=3 * wave(i, 8), hands=((-27, 2 + 3 * wave(i, 8, 1.5)), (27, 3 * wave(i, 8, 2.5))), embers=sparks(i, 8)) for i in range(8)]
    run = [wisp(2 * math.pi * i / 6, dy=2.5 * wave(i, 6), lean=13, sx=1.03, trail=15 + 3 * wave(i, 6, 1), mouth=3,
                hands=((-24, 7 + 3 * wave(i, 6, 1)), (25, -5 + 3 * wave(i, 6, 2))),
                embers=[(x - 24 * ((i / 6 + k / 2) % 1), y - 10 * ((i / 6 + k / 2) % 1), 2.8 - 2 * ((i / 6 + k / 2) % 1)) for k, (x, y) in enumerate(((58, 82), (62, 104)))])
           for i in range(6)]
    attack = [
        wisp(0, dx=-3, lean=-8, sx=1.04, sy=.94, hands=((-28, -4), (22, -8))),
        wisp(1, dx=-8, dy=4, lean=-15, sx=1.13, sy=.80, trail=-8, hands=((-30, -12), (18, -18)), eyes="shut", mouth=1,
             embers=[(116, 66, 2), (124, 82, 2.6), (112, 104, 2)]),
        wisp(2, dx=10, dy=-3, lean=17, sx=1.08, sy=1.04, trail=20, hands=((-18, 10), (26, -8)), mouth=7, smear=True,
             fire=[(142, 98, 7), (150, 94, 6), (154, 101, 5)]),
        wisp(3, dx=12, dy=-1, lean=14, trail=16, hands=((-20, 11), (22, -11)), mouth=8,
             fire=[(145, 97, 7), (155, 93, 10), (165, 98, 11), (158, 107, 8), (171, 88, 6), (174, 106, 5)], embers=[(180, 78, 2), (166, 76, 2.6), (182, 116, 2)]),
        wisp(4, dx=10, lean=8, trail=8, hands=((-23, 6), (24, -8)), mouth=5,
             fire=[(162, 90, 7), (170, 97, 7), (161, 108, 5), (173, 84, 4)], embers=[(178, 70, 2), (156, 74, 2), (182, 110, 2.6)]),
        wisp(5, dx=5, lean=2, sy=.97, mouth=2, fire=[(172, 82, 4), (176, 88, 3)], embers=[(168, 70, 2), (164, 100, 2.6), (180, 102, 1.6)]),
        wisp(6, dx=1, lean=-2, embers=[(172, 66, 1.6), (166, 90, 1.6)]),
    ]
    return {"Idle": idle, "Run": run, "Attack": attack}


def burst(img, specks, color):
    """Eclats en losange : contour seulement au-dessus de 2 px."""
    for x, y, r in specks:
        part(img, tf(x, y), [(-r, 0, 1), (0, -r, 1), (r, 0, 1), (0, r, 1)], color, ink=INK if r > 2 else None)


# --- Escargot cuirasse ----------------------------------------------------------
SLUG, SLUG_D, SLUG_DD, SLUG_L = "#a99bb8", "#75688f", "#4d456b", "#d9cbd6"
COIL, COIL_D, COIL_DD, COIL_L = "#c9793f", "#8c4640", "#592f44", "#f0b863"
IRON, IRON_D, IRON_L = "#66748a", "#3f4a66", "#a9bcc4"


def snail(dx=0.0, dy=0.0, ext=1.0, stretch=1.0, roll=0.0, hop=0.0, stalk=0.0, wide=1.0, smear=False, dust=(), specks=()):
    img = ground((90 if ext > .1 else 80) + dx, 129, 36 if ext > .1 else 26, 8)
    root = tf(88 + dx, 126 + dy)
    if ext > .1:
        b = mul(root, tf(0, 0, 0, stretch * (.55 + .45 * ext), 1))
        for x, y, lag in ((40, -44, 0), (31, -48, 1.2)):  # tentacules oculaires, soudes a la tete
            q = (x + stalk, y * ext + 1.5 * math.sin(stalk + lag))
            path = [(31 + (4 if lag == 0 else 0), -20 * ext), (33 + (3 if lag == 0 else -1), -32 * ext), q]
            part(img, b, tube(path, 7, 4), SLUG_D if lag else SLUG, [(tube(path, 3, 2, -1.4, 0), SLUG_D)])
            part(img, mul(b, tf(*q)), ell(0, -2, 5.4, 5.4), "#fff1b8", [([(-8, -9), (8, -9), (8, -4), (-8, -3)], SLUG if not lag else SLUG_D), (ell(2, -1, 1.8, 2.4), INK)], joints=((0, 4, 3),))
        part(img, b, [(-44, 1, 1), (-34, -6), (-14, -11), (8, -12), (18, -20), (25, -29 * ext), (36, -31 * ext), (45, -25 * ext), (47, -14), (41, -6), (38, 2), (0, 3)], SLUG, [
            ([(-50, -5), (-10, -5), (14, -6), (26, -14), (34, -13), (50, -10), (50, 8), (-50, 8)], SLUG_D, 1), ([(-50, -1), (0, -1), (30, -4), (50, -4), (50, 8), (-50, 8)], SLUG_DD, 1),
            ([(28, -27 * ext), (36, -29 * ext), (42, -24 * ext), (35, -23 * ext)], SLUG_L), *[(tube([(x, -14), (x + 2, 4)], 1.4, 1.2), SLUG_D) for x in (-30, -21, -12, 10)],
            (tube([(20, -18), (26, -13), (25, -4)], 1.6, 1.2), SLUG_DD)],
             rim=SLUG_L, marks=[(27, -21, WART_S, {"l": SLUG_L, "b": SLUG, "d": SLUG_DD}), (22, -14, WART_S, {"l": SLUG_L, "b": SLUG, "d": SLUG_DD}), (-26, -6, DASH, SLUG_L), (-37, -3, DOT, SLUG_L), (32, -8, DOT, SLUG_L)],
             joints=((33, -26 * ext, 7),))
        part(img, b, tube([(33, -12), (39, -10), (46, -15)], 2.2, 2), INK, ink=None)  # moue
        part(img, b, tri(39, -11, 43, -13, 42, -7), "#ffffff", ink=None)

    s = mul(root, tf(-8, -26 - hop, roll, wide, 1 / wide))
    for a in (178, 205, 232, 259, 286, 313, 340):  # pointes de fer, rivees dans la coquille
        part(img, mul(s, tf(0, 0, a)), [(20, -6, 1), (37, 0, 1), (20, 6, 1)], IRON, [([(18, 0), (38, 0), (30, 8), (18, 8)], IRON_D)], rim=IRON_L)
    spiral = [(math.cos(u) * rr, math.sin(u) * rr) for u, rr in ((math.radians(40 + 45 * k), 25 - 1.55 * k) for k in range(16))]
    part(img, s, ell(0, 0, 27, 25), COIL, [
        ([(-32, -6), (-12, 6), (8, 12), (32, 6), (32, 32), (-32, 32)], COIL_D, 1), ([(-32, 8), (-12, 17), (8, 20), (32, 14), (32, 32), (-32, 32)], COIL_DD, 1),
        ([(-8, -23), (8, -23), (19, -14), (10, -16), (-4, -17)], COIL_L, 1),
        (tube(spiral, 2, 2, 1.6, 1.6), COIL_L), (tube(spiral, 3, 2.4), INK),
        *[(tube([(math.cos(math.radians(a)) * 17, math.sin(math.radians(a)) * 16), (math.cos(math.radians(a + 6)) * 26, math.sin(math.radians(a + 6)) * 25)], 1.6, 1.6), COIL_DD) for a in range(0, 360, 24)]],
         rim=COIL_L, marks=[(2, -20, ("###",), "#ffe6a8"), (12, -16, DASH, "#ffe6a8"), (-4, -10, DASH, COIL_L), (5, -6, DOT, COIL_L), (-15, -12, TICK, COIL_L)] + scatter(21, 12, (-22, -18, 22, 18), (TICK, DASH, SLANT), COIL_D))
    band = [(-26, -6), (-24, 4), (-15, 15), (-2, 21), (12, 20)]  # cerclage de fer
    part(img, s, tube(band, 5, 5), IRON, [(tube(band, 2, 2, 0, 2), IRON_D)], rim=IRON_L, marks=[(-24, 0, DOT, "#eef5df"), (-19, 10, DOT, "#eef5df"), (-9, 18, DOT, "#eef5df"), (4, 20, DOT, "#eef5df")])
    if ext > .1:
        part(img, s, [(-20, 20), (-6, 22), (10, 21), (17, 17), (13, 26, 1), (6, 23), (0, 28, 1), (-8, 24), (-14, 27, 1)], SLUG_L, [([(-24, 24), (20, 23), (20, 30), (-24, 30)], SLUG)])  # manteau qui deborde
    part(img, s, [(-20, -18), (-12, -25), (-4, -24), (-5, -17, 1), (-10, -19), (-14, -13, 1)], MOSS, [([(-22, -17), (-4, -19), (-4, -10), (-22, -10)], MOSS_D, 1)], marks=[(-13, -21, SLANT, MOSS_L), (-8, -22, DASH, MOSS_L)])
    if smear:
        for y, x0, c in ((84, 28, COIL_L), (100, 20, "#ffffff"), (115, 30, COIL_L)):
            part(img, tf(), [(x0, y, 1), (x0 + 24, y - 3), (x0 + 48, y - 2, 1), (x0 + 24, y + 3)], c, ink=None)
    if dust:
        cloud(img, dust, "#d9c69b", "#a98c74", "#f6ecc8", "#5e4850")
    burst(img, specks, COIL_L)
    return img


def snail_clips():
    idle = [snail(ext=1 - .04 * wave(i, 8), stalk=2.5 * wave(i, 8, 1), hop=.8 * wave(i, 8, .5)) for i in range(8)]
    run = [snail(stretch=1 + .08 * wave(i, 6), ext=1 - .05 * wave(i, 6), stalk=4 * wave(i, 6, 1), roll=5 * wave(i, 6, 1.5), hop=1 + 1.5 * wave(i, 6, 1.5), dx=1.5 * wave(i, 6)) for i in range(6)]
    attack = [
        snail(dx=-2, ext=.7, stalk=-6, roll=-6),
        snail(dx=-6, ext=0, roll=-24, wide=1.08, hop=-3),
        snail(dx=10, dy=-6, ext=0, roll=130, wide=1.05, smear=True, specks=[(60, 122, 2), (50, 116, 2)]),
        snail(dx=42, ext=0, roll=300, wide=.90, dust=[(172, 122, 7), (180, 112, 6), (164, 127, 6), (178, 126, 5)], specks=[(182, 82, 2.6), (184, 98, 2), (172, 70, 2)]),
        snail(dx=33, dy=-4, ext=0, roll=330, specks=[(180, 76, 2), (184, 108, 2)], dust=[(178, 124, 5), (170, 128, 4)]),
        snail(dx=17, ext=.45, roll=354, stalk=-4),
        snail(dx=5, ext=.85, stalk=3),
    ]
    return {"Idle": idle, "Run": run, "Attack": attack}


# --- Frelon ---------------------------------------------------------------------
BEE, BEE_D, BEE_L = "#f0a834", "#b8603a", "#ffe07a"
NIGHT, NIGHT_D, NIGHT_L = "#4b3650", "#2e2440", "#7d5a78"
WING, WING_D, WING_L = "#cfe6e6", "#8fb4c4", "#f6fffb"


def hornet(dx=0.0, dy=0.0, lean=0.0, beat=0, tail=-28.0, head=0.0, legs=0.0, trail=False, specks=()):
    img = ground(94 + dx, 129, 19 + dy * .15, 6)
    root = tf(94 + dx, 82 + dy, lean)

    def wing(x, y, a, k, far):
        path = [(0, 0), (10, -7), (30, -10), (43, -5), (40, 3), (24, 6), (8, 4)]
        part(img, mul(root, tf(x, y, a, k, k)), path, WING_D if far else WING, [
            ([(0, 1), (22, 1), (46, -2), (46, 12), (0, 12)], "#6d93ab" if far else WING_D), (tube([(0, 0), (18, -4), (40, -4)], 1.6, 1.2), "#4f7390"), (tube([(16, -4), (26, 4)], 1.4, 1), "#4f7390"),
            (tube([(24, -5), (34, 2)], 1.4, 1), "#4f7390"), ([(14, -7), (28, -9), (36, -7), (24, -6)], WING if far else WING_L)], joints=((0, 0, 5),))

    up = (-128, -150, -172, -150)[beat % 4]  # quatre positions d'aile
    wing(2, -14, up + 26, .92, True)
    wing(-1, -12, up + 6, .72, True)

    for k, (x, a) in enumerate(((10, 14), (3, 2), (-3, -10))):  # pattes pendantes, soudees au thorax
        q = legs * (1 + k * .3)
        limb(img, [at(root, v) for v in ((x, 4), (x + a * .4 + 4 + q, 14), (x + a * .3 - 1 + q, 23), (x + a * .3 + 4 + q, 27))], 5, 2, NIGHT, NIGHT_D, rim=NIGHT_L)

    t = mul(root, tf(-7, 1, tail))  # abdomen articule a la taille
    part(img, t, tri(-42, -4, -42, 4, -57, 1), "#e8d3a0", [([(-60, 1), (-40, 1), (-40, 8), (-60, 8)], "#a9826a")])
    part(img, t, [(4, -5), (-6, -11), (-20, -14), (-34, -11), (-45, -1), (-34, 9), (-20, 12), (-6, 9), (4, 5)], BEE, [
        ([(8, 2), (-20, 4), (-50, 1), (-50, 20), (8, 20)], BEE_D, 1), ([(-6, -9), (-18, -12), (-29, -9), (-18, -8)], BEE_L),
        *[(tube([(x, -16), (x - 3, 0), (x, 16)], 5.4, 5.4), NIGHT) for x in (-9, -21, -33)], *[(tube([(x + 1, 5), (x + 1, 16)], 5, 5), NIGHT_D) for x in (-9, -21, -33)],
        ([(-38, -12), (-50, -12), (-50, 12), (-38, 12), (-41, 0)], NIGHT)],
         rim=BEE_L, marks=[(x, -9, DASH, NIGHT_L) for x in (-10, -22, -33)] + [(-15, -10, DASH, "#fff6c8"), (-27, -8, DOT, "#fff6c8"), (-15, 0, TICK, BEE_D), (-27, 0, TICK, BEE_D)], joints=((2, 0, 7),))

    part(img, root, [(-13, -3), (-11, -12, 1), (-7, -12), (-4, -17, 1), (1, -15), (6, -18, 1), (9, -14), (15, -12, 1), (16, -3), (12, 6), (2, 9), (-8, 6)], NIGHT, [
        ([(-18, -1), (0, 2), (20, -2), (20, 14), (-18, 14)], NIGHT_D, 1), ([(-10, -8), (0, -13), (13, -10), (12, -5), (0, -7), (-9, -3)], BEE, 1), ([(0, -12), (10, -10), (6, -8)], BEE_L)],
         rim=NIGHT_L, marks=scatter(31, 9, (-9, -4, 13, 5), (TICK, SLANT), NIGHT_L), joints=((-9, 1, 6),))
    wing(4, -13, up - 6, 1.0, False)
    wing(0, -11, up - 26, .78, False)

    h = mul(root, tf(17, -5, head))
    for x, y in ((21, -22), (15, -25)):  # antennes coudees
        part(img, h, tube([(6, -8), (9, -17), (x, y)], 3, 1.8), NIGHT_L if x > 18 else NIGHT, joints=((6, -8, 4),))
    for a, c in ((24, BEE_D), (46, BEE)):  # mandibules
        part(img, mul(h, tf(12, 6, a)), [(-2, -3), (6, -4), (13, 1, 1), (6, 2), (-2, 4)], c, [([(6, -5), (14, -1), (14, 4), (9, 4)], NIGHT)], joints=((-1, 0, 5),))
    part(img, h, [(-5, -7), (3, -12), (13, -11), (19, -4), (18, 5), (10, 10), (0, 9), (-6, 2)], BEE, [([(-10, 2), (6, 4), (22, 2), (22, 14), (-10, 14)], BEE_D, 1), ([(5, -10), (12, -9), (15, -6), (8, -7)], BEE_L)],
         rim=BEE_L, marks=[(15, 5, DOT, NIGHT), (12, 6, DOT, NIGHT), (-2, -4, TICK, BEE_D)], joints=((-4, 1, 5),))
    part(img, h, [(1, -7, 1), (12, -3, 1), (10, 4), (4, 4), (0, -1)], "#8a2b48", [([(-1, -8), (14, -4), (10, -1), (0, -3)], INK), (ell(6, 1, 2.6, 1.8), "#e8535a")], marks=[(4, -1, DOT, "#ffffff"), (8, 2, DOT, "#ffb0a0")])
    part(img, h, [(16, -4, 1), (19, -3), (18, 3), (15, 2)], "#8a2b48", ink=None)
    if trail:
        for x, y, w in ((26, 60, 40), (18, 74, 44), (34, 90, 34)):
            part(img, tf(), [(x, y, 1), (x + w * .5, y - 2), (x + w, y + 3, 1), (x + w * .5, y + 2)], "#ffffff", ink=None)
    burst(img, specks, BEE_L)
    return img


def hornet_clips():
    idle = [hornet(beat=i, dy=3 * wave(i, 8), tail=-30 + 5 * wave(i, 8, 1), head=3 * wave(i, 8, 1.5), legs=2 * wave(i, 8, 2)) for i in range(8)]
    # Six images : les ailes font 1-2-3-1-2-3 pour boucler juste.
    run = [hornet(beat=i % 3, dy=2.5 * wave(i, 6), lean=13, tail=-16 + 5 * wave(i, 6, 1), head=-6, legs=-6 + 2 * wave(i, 6, 1)) for i in range(6)]
    attack = [
        hornet(beat=0, dx=-3, dy=-3, lean=-8, tail=-46),
        hornet(beat=1, dx=-10, dy=-12, lean=-20, tail=-78, head=14, legs=3),
        hornet(beat=2, dx=8, dy=0, lean=-18, tail=-138, head=16, legs=5, trail=True),
        hornet(beat=3, dx=20, dy=2, lean=-22, tail=-146, head=18, legs=7, specks=[(178, 122, 3), (184, 108, 2), (168, 126, 2), (184, 98, 2)]),
        hornet(beat=0, dx=17, dy=0, lean=-18, tail=-136, head=14, legs=5, specks=[(182, 124, 2), (174, 100, 2)]),
        hornet(beat=1, dx=9, dy=-5, lean=-8, tail=-84, head=6, legs=2),
        hornet(beat=2, dx=2, dy=-2, lean=-2, tail=-44),
    ]
    return {"Idle": idle, "Run": run, "Attack": attack}


# --- Taupe mineuse --------------------------------------------------------------
FUR, FUR_D, FUR_DD, FUR_L = "#6d5a70", "#4a3d58", "#332b45", "#9a849a"
PINK, PINK_D, PINK_L = "#eaa09a", "#b0606e", "#ffd3c4"
BRASS, BRASS_D, BRASS_L = "#e0a33c", "#99593c", "#ffe08a"
VEST, VEST_D, VEST_L = "#a8683f", "#6d3f42", "#d79a58"


def mole(dx=0.0, dy=0.0, lean=0.0, sy=1.0, feet=((-11, 0), (11, 0)), near=(-20, -12, 80), far=(27, -14, 60), head=0.0, light=1.0, slash=0, rocks=(), dust=()):
    img = ground(91 + dx, 129, 31, 8)
    root = tf(90 + dx, 125 + dy, lean, 1, sy)

    def claw(shoulder, hand, front):  # bras court et pelle a cinq griffes, d'un seul tenant
        x, y, a = hand
        s, h = at(root, shoulder), at(root, (x, y))
        limb(img, [s, ((s[0] + h[0]) / 2 - 2, (s[1] + h[1]) / 2 + 3), h], 14, 11, FUR if front else FUR_D, FUR_D if front else FUR_DD, rim=FUR_L if front else None)
        m = mul(tf(*h), tf(0, 0, a + lean))
        for k, (gy, ga) in enumerate(((-7, -20), (-3.4, -9), (0, 0), (3.4, 9), (7, 20))):
            part(img, mul(m, tf(8, gy, ga)), [(-1, -2.2, 1), (6, -2, 1), (13, 1, 1), (5, 2, 1), (-1, 2.2, 1)], "#f4ead0" if front else "#c9b79a", [([(-2, .4), (14, .4), (14, 4), (-2, 4)], "#bba888")])
        part(img, m, [(-6, -6), (2, -9), (10, -8), (12, 0), (10, 8), (2, 9), (-6, 6)], PINK if front else PINK_D, [([(-9, 2), (4, 3), (14, 2), (14, 12), (-9, 12)], PINK_D if front else "#7d4458")],
             rim=PINK_L if front else None, marks=[(5, -4, DASH, PINK_L)] if front else (), joints=((-5, 0, 7),))

    claw((13, -26), far, False)
    for i in (1, 0):  # pattes roses
        hip, foot = at(root, (-10 if i == 0 else 10, -6)), (90 + dx + feet[i][0], 127 + feet[i][1])
        part(img, tf(*foot), [(-6, -4), (3, -5), (10, -3, 1), (8, -1, 1), (12, 1, 1), (8, 2, 1), (9, 4, 1), (-6, 3)], PINK if i == 0 else PINK_D, [([(-8, 0), (12, 0), (12, 6), (-8, 6)], PINK_D if i == 0 else "#7d4458")])
        part(img, tf(), tube([hip, ((hip[0] + foot[0]) / 2, (hip[1] + foot[1]) / 2), (foot[0] - 1, foot[1] - 3)], 13, 9), FUR_D if i == 0 else FUR_DD, joints=((foot[0], foot[1] - 2, 5),))

    part(img, root, [(-22, -5), (-26, -17), (-22, -32), (-13, -42), (0, -46), (13, -43), (22, -33), (24, -18), (21, -5), (10, 2), (-10, 2)], FUR, [
        ([(-32, -40), (-14, -34), (-15, -18), (-6, -8), (10, -6), (30, -14), (30, 10), (-32, 10)], FUR_D, 1), ([(-32, -12), (-16, -6), (0, -1), (30, -7), (30, 10), (-32, 10)], FUR_DD, 1),
        ([(0, -44), (12, -41), (19, -33), (10, -36)], FUR_L, 1)],
         rim=FUR_L, marks=scatter(41, 20, (-22, -40, 20, -4), (TICK, SLANT, TICK3), FUR_D) + scatter(42, 9, (-16, -38, 18, -18), (TICK, SLANT), FUR_L), joints=((-10, -1, 7), (10, -1, 7)))
    # salopette de cuir, boucle et poche
    part(img, root, [(-24, -16), (-8, -15), (-5, -23, 1), (17, -23, 1), (19, -16), (24, -15), (21, -3), (10, 3), (-10, 3), (-22, -3)], VEST, [
        ([(-30, -10), (-8, -6), (12, -5), (30, -9), (30, 10), (-30, 10)], VEST_D, 1), (tube([(-22, -13), (0, -12), (24, -12)], 1.6, 1.6), VEST_L),
        ([(-1, -10, 1), (12, -10, 1), (11, -3, 1), (0, -3, 1)], VEST_D), (tube([(-1, -9), (12, -9)], 1.8, 1.8), VEST_L)],
         rim=VEST_L, marks=[(-3, -20, ("bb", "bd"), {"b": BRASS_L, "d": BRASS_D}), (15, -20, ("bb", "bd"), {"b": BRASS_L, "d": BRASS_D}), (-14, -8, TICK, VEST_L), (-18, -11, DOT, BRASS_L), (17, -6, TICK, VEST_L)])
    for a, b in (((-4, -23), (-10, -33)), ((16, -23), (18, -31))):
        part(img, root, tube([a, b], 3.4, 3.4), VEST_L, joints=((*a, 4),))

    h = mul(root, tf(4, -34, head))
    part(img, h, [(4, -10), (14, -11), (26, -5), (38, -1), (39, 5), (28, 9), (14, 10), (2, 8)], FUR, [([(0, 3), (20, 4), (42, 3), (42, 14), (0, 14)], FUR_D, 1), ([(14, -8), (26, -3), (34, 0), (24, -1)], FUR_L, 1)],
         rim=FUR_L, marks=[(25, 4, DOT, INK), (29, 5, DOT, INK), (27, 7, DOT, INK)], joints=((4, 0, 11),))
    for y0, y1 in ((3, -3), (5, 5), (7, 12)):  # moustaches
        part(img, h, tube([(29, y0), (25, y1), (18, y1 + 1)], 1.4, 1), FUR_L, ink=None)
    star = [(39 + rr * math.cos(math.radians(18 * k)), 1 + rr * math.sin(math.radians(18 * k)), 1) for k in range(20) for rr in ((9.5,) if k % 2 == 0 else (5,))]
    part(img, h, star, PINK, [([(28, 2), (50, 2), (50, 14), (28, 14)], PINK_D)], rim=PINK_L)  # museau etoile
    part(img, h, ell(39, 1, 4.4, 4.2), "#c8606c", marks=[(38, -1, DASH, PINK_L), (41, 1, DOT, INK), (37, 1, DOT, INK)], ink=None)
    part(img, h, [(11, 9, 1), (24, 9, 1), (20, 14), (13, 13)], INK, ink=None)
    part(img, h, tri(19, 8, 22.6, 8, 20.6, 14), "#ffffff", ink=None)
    part(img, h, [(5, -8, 1), (17, -3, 1), (13, 2), (7, 1)], "#fff1b8", [([(3, -10), (18, -5), (16, -3), (3, -5)], BRASS)], ink=INK)  # oeil plisse
    part(img, h, [(11, -4, 1), (13.4, -3, 1), (13.4, 1, 1), (11, 1, 1)], INK, ink=None)
    # casque de laiton et lampe
    part(img, h, [(-19, -5), (-18, -16), (-8, -24), (5, -25), (15, -18), (18, -9), (24, -6, 1), (10, -7), (-8, -5), (-22, -1, 1)], BRASS, [
        ([(-26, -14), (-10, -11), (8, -13), (28, -11), (28, 4), (-26, 4)], BRASS_D, 1), ([(-8, -21), (3, -23), (10, -19), (0, -18)], BRASS_L), (tube([(-3, -26), (0, -16), (-3, -4)], 2.4, 2.4), BRASS_D), (tube([(-1, -26), (2, -16), (-1, -4)], 1.2, 1.2), BRASS_L)],
         rim=BRASS_L, marks=[(-14, -7, DOT, BRASS_L), (-7, -8, DOT, BRASS_L), (6, -10, DOT, BRASS_L), (-11, -14, ("dd ", " dd"), {"d": BRASS_D})])
    part(img, h, [(8, -22), (14, -25), (20, -22), (21, -16), (16, -13), (9, -15)], IRON, [([(6, -18), (24, -18), (24, -10), (6, -10)], IRON_D)], rim=IRON_L)
    part(img, h, ell(18, -19, 3.6, 4.6), "#fff3a8", [(ell(19, -20, 1.6, 2.2), "#ffffff")])
    if light > .9:
        for a in (-38, 0, 34):
            part(img, mul(h, tf(24, -19, a)), [(2, -1, 1), (8, 0, 1), (2, 1, 1)], "#fff3a8", ink=None)

    claw((-11, -26), near, True)
    if slash:
        for k in range(3):  # trois balafres paralleles
            o = k * 9
            part(img, tf(), [(120 + o * .5, 54 + o, 1), (146 + o * .4, 62 + o * .8), (164 - o * .2, 84 + o * .5), (168 - o, 112, 1), (157 - o * .2, 86 + o * .5), (141 + o * .4, 68 + o * .8)], "#ffffff" if k != 1 else PINK_L, ink=None)
    if dust:
        cloud(img, dust, "#b9966c", "#7d5a50", "#e6cda0", "#4a3444")
    for x, y, rad, a in rocks:
        part(img, tf(x, y, a), [(-rad, -rad * .3, 1), (-rad * .2, -rad, 1), (rad, -rad * .2, 1), (rad * .5, rad * .8, 1), (-rad * .6, rad * .7, 1)], "#8c8496", [([(-9, 1), (9, 0), (9, 9), (-9, 9)], "#575069")], ink=INK if rad > 2.5 else None)
    return img


def mole_clips():
    idle = [mole(sy=1 - .03 * wave(i, 8), head=2.5 * wave(i, 8, 1.3), near=(-20, -12 + 1.5 * wave(i, 8, 1), 80 + 4 * wave(i, 8, 1)), far=(27, -14 + 1.5 * wave(i, 8, 1), 60 + 4 * wave(i, 8, 2)), light=i % 4 != 3) for i in range(8)]
    run = []
    for i in range(6):
        p = 2 * math.pi * i / 6
        s, c = math.sin(p), math.cos(p)
        feet = tuple((x + 10 * math.cos(p + o), -6 * max(0.0, -math.sin(p + o))) for x, o in ((-6, 0), (7, math.pi)))
        run.append(mole(dy=-2.5 * abs(s), lean=7 + 3 * s, feet=feet, near=(-10 - 14 * c, -14 - 5 * s, 70 + 30 * c), far=(26 + 9 * c, -16 + 5 * s, 40 - 30 * c), head=-4 - 3 * s))
    braced, lunge = ((-14, 0), (13, 0)), ((-21, 0), (15, 0))
    attack = [
        mole(dx=-2, lean=-6, feet=braced, near=(-25, -24, 180), far=(25, -20, 20), head=4),
        mole(dx=-7, lean=-14, sy=.95, feet=braced, near=(-24, -46, 236), far=(24, -14, 40), head=10),
        mole(dx=8, lean=16, feet=lunge, near=(10, -62, -52), far=(24, -12, 60), head=-8, slash=1),
        mole(dx=11, lean=22, sy=.95, feet=lunge, near=(31, -14, 42), far=(24, -10, 70), head=-12, dust=[(156, 125, 7), (166, 122, 8), (176, 126, 6), (146, 129, 5)],
             rocks=[(166, 80, 4, 10), (176, 98, 5, 50), (182, 114, 3, 20), (150, 110, 3, 70)]),
        mole(dx=11, lean=20, sy=.96, feet=lunge, near=(30, -13, 46), far=(24, -10, 70), head=-9, dust=[(154, 128, 5), (170, 127, 6), (180, 129, 4)], rocks=[(164, 88, 4, 70), (182, 90, 4, 90), (186, 118, 2, 0)]),
        mole(dx=6, lean=8, feet=braced, near=(6, -14, 60), far=(26, -13, 60), head=-2, rocks=[(168, 108, 3, 0), (180, 116, 3, 40)]),
        mole(dx=1, lean=1, near=(-16, -12, 78), far=(27, -14, 60), head=1),
    ]
    return {"Idle": idle, "Run": run, "Attack": attack}


# --- Herisson -------------------------------------------------------------------
QUILL, QUILL_D, QUILL_DD, QUILL_L = "#7c6258", "#4f3f4c", "#352c40", "#e6cfa0"
MUG, MUG_D, MUG_L = "#e0b088", "#a8705f", "#f8dcb4"


def quills(img, m, cx, cy, rx, ry, a0, a1, n, length, w, color, tip, ink=INK):
    """Une rangee de piquants plantes sur un arc d'ellipse, pointes claires."""
    for k in range(n):
        a = math.radians(a0 + (a1 - a0) * k / (n - 1))
        l = length * (1 + .18 * ((k * 7) % 3 - 1))
        q = mul(m, tf(cx + rx * math.cos(a), cy + ry * math.sin(a), math.degrees(math.atan2(ry * math.sin(a), rx * math.cos(a)))))
        part(img, q, [(-3, -w, 1), (l, 0, 1), (-3, w, 1)], color, [([(l * .6, -w), (l + 1, -w), (l + 1, w), (l * .6, w)], tip), ([(-4, .6), (l * .6, .3), (l * .6, w + 1), (-4, w + 1)], QUILL_DD)], ink=ink)


def hedgehog(dx=0.0, dy=0.0, lean=0.0, sx=1.0, sy=1.0, bristle=1.0, feet=((0, 0),) * 4, nose=0.0, ball=None, smear=False, flying=(), dust=()):
    img = ground(92 + dx, 129, 32 if ball is None else 26, 8)
    root = tf(88 + dx, 122 + dy, lean, sx, sy)
    if ball is not None:  # roule en boule
        b = mul(root, tf(4, -20, ball))
        quills(img, b, 0, 0, 20, 20, 0, 340, 18, 15 * bristle, 4, QUILL_D, QUILL_L)
        part(img, b, ell(0, 0, 21, 21), QUILL_D, [([(-26, -4), (0, 6), (26, 2), (26, 28), (-26, 28)], QUILL_DD, 1)])
        quills(img, b, 0, 0, 13, 13, 10, 350, 13, 12, 3, QUILL, QUILL_L, None)
        # la frimousse rentree dans la boule
        part(img, b, [(-4, -2), (4, -5), (12, -2), (16, 5), (10, 12), (1, 12), (-5, 6)], MUG, [([(-8, 6), (6, 8), (18, 5), (18, 16), (-8, 16)], MUG_D, 1)], rim=MUG_L)
        part(img, b, tube([(1, 1), (5, 3), (9, 2)], 2.2, 1.8), INK, ink=None)
        part(img, b, ell(14, 5, 3, 2.8), "#3d2c44", marks=[(14, 4, DOT, "#ffffff")])
        for y in (9, 12):
            part(img, b, ell(3 + y * .3, y, 3.4, 2), MUG_L)
    else:
        def paw(i, hx, fx, far):
            hip, foot = at(root, (hx, -8)), (88 + dx + fx + feet[i][0], (126 if far else 128) + feet[i][1])
            col, dk = (MUG_D, "#7a4a52") if far else (MUG, MUG_D)
            part(img, tf(*foot), [(-4, -4), (2, -4), (8, -2, 1), (6, 0, 1), (8, 2, 1), (-4, 2)], col, [([(-6, 0), (10, 0), (10, 5), (-6, 5)], dk)])
            limb(img, [hip, ((hip[0] + foot[0]) / 2 - 1, (hip[1] + foot[1]) / 2), (foot[0] - 1, foot[1] - 2)], 10, 7, col, dk)
        paw(0, -10, -12, True)
        paw(1, 14, 18, True)
        quills(img, root, -4, -17, 24, 18, 168, 322, 13, 17 * bristle, 4.4, QUILL_D, QUILL_L)
        part(img, root, [(-29, -10), (-27, -23), (-15, -34), (2, -38), (17, -33), (24, -22), (24, -8), (12, -1), (-18, 0)], QUILL_D, [([(-34, -14), (-10, -8), (10, -8), (30, -14), (30, 6), (-34, 6)], QUILL_DD, 1)])
        part(img, root, [(-24, -7), (-8, -8), (10, -8), (18, -4), (10, 1), (-16, 1)], MUG, [([(-28, -3), (20, -3), (20, 4), (-28, 4)], MUG_D, 1)], ink=None)  # ventre
        quills(img, root, -4, -13, 21, 15, 176, 320, 10, 15 * bristle, 3.6, QUILL, QUILL_L, None)
        quills(img, root, -3, -9, 15, 11, 182, 322, 8, 13 * bristle, 3.2, QUILL_D, QUILL_L, None)
        quills(img, root, -2, -6, 9, 7, 185, 330, 6, 11 * bristle, 3, QUILL, QUILL_L, None)
        h = mul(root, tf(12, -15, nose))
        part(img, h, ell(5, -13, 5, 5.4), MUG_D, [(ell(6, -12, 2.6, 3), "#7a4a52")], rim=MUG_L)
        part(img, h, [(-3, -10), (6, -14), (15, -10), (24, -2), (33, 2), (33, 7), (23, 12), (8, 13), (-3, 8)], MUG, [
            ([(-6, 5), (12, 6), (36, 5), (36, 18), (-6, 18)], MUG_D, 1), ([(6, -12), (14, -8), (22, -1), (12, -5)], MUG_L, 1), ([(-3, -12), (3, -12), (1, -2), (3, 8), (-3, 10)], QUILL_D, 1)],
             rim=MUG_L, marks=[(5, 2, SLANT, MUG_D), (9, 9, TICK, "#7a4a52"), (4, 8, TICK, "#7a4a52"), (21, 5, DOT, MUG_D), (24, 6, DOT, MUG_D)])
        part(img, h, ell(33, 3, 3.6, 3.2), "#3d2c44", marks=[(33, 2, DOT, "#ffffff")])
        part(img, h, [(8, -7, 1), (19, -1, 1), (16, 4), (10, 3)], "#ffffff", [(ell(15, 1, 2.2, 2.6), "#c23b4a"), (ell(15.4, 1, 1.2, 1.6), INK)], ink=INK)
        part(img, h, tube([(6, -10), (13, -7), (20, -2)], 3.4, 2.4), QUILL_D, ink=None)
        part(img, h, tube([(13, 10), (20, 9), (28, 8)], 2, 1.6), INK, ink=None)
        part(img, h, tri(21, 8.6, 24.6, 8.4, 23, 13), "#ffffff", ink=None)
        # butin plante dans les piquants : pomme et feuille
        ap = mul(root, tf(-12, -41, -14))
        part(img, ap, [(-7, -2), (-5, -8), (0, -6), (5, -8), (8, -2), (5, 5), (0, 6), (-5, 5)], "#c23b4a", [([(-10, 0), (0, 2), (10, -1), (10, 10), (-10, 10)], "#7d2746"), ([(2, -6), (5, -5), (5, -2), (2, -3)], "#f58d78")], rim="#f07a6a")
        part(img, ap, tube([(0, -6), (1, -11)], 2, 2), QUILL_D, ink=None)
        part(img, ap, [(1, -10, 1), (5, -14), (10, -12, 1), (6, -9)], MOSS_L, [([(1, -10), (10, -12), (8, -7)], MOSS)])
        paw(2, -14, -17, False)
        paw(3, 9, 11, False)
    if smear:
        for y, x0, c in ((86, 30, QUILL_L), (101, 20, "#ffffff"), (116, 32, QUILL_L)):
            part(img, tf(), [(x0, y, 1), (x0 + 22, y - 3), (x0 + 46, y - 1, 1), (x0 + 22, y + 3)], c, ink=None)
    if dust:
        cloud(img, dust, "#d9c69b", "#a98c74", "#f6ecc8", "#5e4850")
    for x, y, a in flying:  # piquants projetes
        part(img, tf(x, y, a), [(-7, -1.6, 1), (7, 0, 1), (-7, 1.6, 1)], QUILL, [([(1, -3), (8, -3), (8, 3), (1, 3)], QUILL_L)])
    return img


def hedgehog_clips():
    idle = [hedgehog(sy=1 - .035 * wave(i, 8), bristle=1 + .10 * wave(i, 8, 1), nose=3 * wave(i, 8, 1.5)) for i in range(8)]
    run = []
    for i in range(6):
        ph = [2 * math.pi * (i / 6 + o) for o in (.5, 0, 0, .5)]
        run.append(hedgehog(dy=-2.5 * abs(wave(i, 6)), lean=3 * wave(i, 6), bristle=.95 + .1 * wave(i, 6, 1), nose=-3 * wave(i, 6, 1),
                            feet=[(8 * math.cos(a), -5 * max(0.0, -math.sin(a))) for a in ph]))
    attack = [
        hedgehog(dx=-3, sx=1.04, sy=.92, nose=14, bristle=1.15),
        hedgehog(dx=-10, dy=1, ball=-30, bristle=.8, sx=1.07, sy=.93),
        hedgehog(dx=12, dy=-9, ball=120, bristle=1.0, smear=True),
        hedgehog(dx=30, dy=-1, ball=250, bristle=1.3, sx=.95, sy=1.02, flying=[(172, 72, -40), (180, 92, -8), (130, 52, -100), (90, 62, -150)], dust=[(158, 126, 6), (168, 123, 7), (178, 127, 5)]),
        hedgehog(dx=24, dy=-5, ball=310, bristle=1.05, flying=[(180, 60, -40), (184, 90, -5), (132, 36, -95), (72, 52, -150)], dust=[(172, 128, 4)]),
        hedgehog(dx=12, ball=350, bristle=.9, sx=1.04, sy=.96),
        hedgehog(dx=3, sx=1.03, sy=.94, nose=8, bristle=1.1),
    ]
    return {"Idle": idle, "Run": run, "Attack": attack}


# --- Boss : le Roi-Souche ---------------------------------------------------
BARK, BARK_D, BARK_DD, BARK_L = "#85604d", "#5c4350", "#3e2f46", "#b98a5e"
WOOD, WOOD_D = "#e3bd7c", "#b0805a"
MOSS, MOSS_D, MOSS_L = "#7f9f45", "#4d7150", "#b9cc62"
GLOW, GLOW_L = "#ffb52e", "#fff2a0"
BARK_X = "#2b2338"


def stump(dx=0.0, dy=0.0, lean=0.0, sx=1.0, sy=1.0, back=(-86, -44), front=(82, -46), feet=((-34, 0), (36, 0)), mouth=6.0, eyes=1.0,
          sprout=0.0, fists_front=False, dust=(), chips=(), smear=False, spikes=()):
    img = ground(192 + dx * .6, 290, 82, 17)
    root = tf(190 + dx, 278 + dy, lean, sx, sy)

    def shroom(m, k, rot):
        c = mul(m, tf(0, 0, rot, k, k))
        part(img, c, tube([(0, 2), (1, -8), (0, -14)], 8, 6), SKIN, [(tube([(0, 2), (1, -8), (0, -14)], 4, 3, -3, 0), SKIN_D)])
        part(img, c, [(-16, -12), (-13, -23), (-3, -30), (8, -27), (16, -17), (16, -11), (6, -8), (-7, -8)], CAP, [
            ([(-20, -26), (-9, -22), (-6, -15), (6, -13), (20, -15), (20, -4), (-20, -4)], CAP_D),
            ([(-20, -13), (0, -11), (20, -14), (20, -4), (-20, -4)], CAP_DD, 1),
            ([(-4, -28), (5, -26), (11, -20), (4, -23)], CAP_L),
            (ell(0, -21, 4, 3.4), SPOT), (ell(9, -16, 2.6, 2.2), SPOT), (ell(-9, -14, 2.6, 2.2), SPOT_D)],
             marks=[(1, -19, DASH, SPOT_D), (-4, -27, DOT, SPOT), (13, -21, DOT, SPOT), (-13, -18, DOT, SPOT_D)])
        part(img, c, [(-5, -8, 1), (0, -6), (6, -8, 1), (5, -4, 1), (2, -5.5, 1), (0, -3, 1), (-3, -5, 1), (-6, -4, 1)], SPOT, ink=None)  # anneau

    def arm(shoulder, hand, near):
        base, dark = (BARK, BARK_D) if near else (BARK_D, BARK_DD)
        s, h = at(root, shoulder), at(root, hand)
        out = -1 if shoulder[0] < 0 else 1
        elbow = ((s[0] + h[0]) / 2 + 13 * out, (s[1] + h[1]) / 2 - 6)
        path = [s, elbow, h]
        part(img, tf(), tube(path, 30, 25), base, [
            (tube(path, 16, 13, -5 if near else 4, 7), dark, 1),
            (tube(path, 6, 5, -8 if near else 8, 11), BARK_DD if near else BARK_X, 1),
            (tube(path, 3, 2, 4, -6), BARK_L if near else BARK), (tube(path, 2.4, 2, -1, 1), BARK_DD if near else BARK_X),
            (tube([(s[0] + 8, s[1] + 8), (elbow[0] + 7, elbow[1] + 2), (h[0] + 6, h[1] - 18)], 2, 1), BARK_DD if near else BARK_X),
            (tube([(elbow[0] - 7, elbow[1] - 10), (elbow[0] - 8, elbow[1] + 6), (elbow[0] - 4, elbow[1] + 16)], 2, 1), BARK_DD if near else BARK_X)],
             rim=BARK_L if near else BARK, joints=((*s, 20),))
        for u in (.25, .5, .75):  # ecailles d'ecorce
            x, y = s[0] + (h[0] - s[0]) * u + 11 * out, s[1] + (h[1] - s[1]) * u
            for k in (-7, 5):
                q = (round(x + k), round(y + k * .6))
                if 0 < q[0] < CELL - 4 and 0 < q[1] < CELL - 4 and img.getpixel(q) == ImageColor.getcolor(base, "RGBA"):
                    img.paste(BARK_L if near else BARK, (q[0], q[1], q[0] + 3, q[1] + 1))
                    img.paste(dark, (q[0], q[1] + 1, q[0] + 1, q[1] + 3))
        if near:  # vieux bandage au poignet, comme le troll
            a, b = ((elbow[k] * .66 + h[k] * .34) for k in (0, 1))
            wm = tf(a, b, math.degrees(math.atan2(h[1] - elbow[1], h[0] - elbow[0])) - 90)
            part(img, wm, [(-15, -9), (0, -7), (15, -10), (16, -2), (16, 8), (0, 11), (-16, 9), (-16, 0)], WOOD, [
                ([(-20, 3), (0, 6), (20, 1), (20, 16), (-20, 16)], WOOD_D), (tube([(-17, -3), (0, 0), (17, -4)], 2, 2), "#7a5148"),
                (tube([(-17, 6), (0, 3), (17, 4)], 2, 2), "#7a5148"), (tube([(-10, -7), (0, -5), (10, -7)], 1.6, 1.6), GLOW_L)], rim="#f3dca0")
            part(img, wm, [(-14, 6, 1), (-9, 7), (-13, 18, 1), (-15, 13, 1), (-20, 20, 1), (-18, 10)], WOOD_D)
        for q, a in ((elbow, -70 if out > 0 else -120),):  # brindille au coude
            part(img, tf(*q, a), [(4, -4), (17, -3), (27, -8, 1), (20, 1), (30, 5, 1), (4, 5)], dark, joints=((3, 0, 8),))
        m = tf(*h, math.degrees(math.atan2(h[1] - elbow[1], h[0] - elbow[0])) - 90)
        part(img, m, [(-21, -9), (-12, -17), (12, -17), (22, -8), (25, 8), (20, 22), (9, 27), (1, 24, 1), (-8, 28), (-20, 22), (-25, 7)], base, [
            ([(-32, 6), (-12, 9), (10, 8), (32, 2), (32, 36), (-32, 36)], dark),
            ([(-32, 16), (-12, 19), (10, 18), (32, 13), (32, 36), (-32, 36)], BARK_DD if near else BARK_X, 1),
            ([(6, -12), (15, -8), (18, 1), (10, -2)], BARK_L if near else BARK),
            (tube([(-9, 11), (-9, 27)], 2.6, 2.6), INK), (tube([(1, 10), (1, 25)], 2.6, 2.6), INK), (tube([(11, 9), (11, 26)], 2.6, 2.6), INK),
            (tube([(-15, -4), (-5, -10), (5, -4), (-3, 3), (-11, -1), (-5, -5), (-2, -3)], 2.2, 1.6), BARK_DD if near else BARK_X),
            (tube([(9, 3), (17, 5), (22, 2)], 2, 1), BARK_DD if near else BARK_X), (tube([(-20, 1), (-14, 5), (-9, 4)], 2, 1), BARK_DD if near else BARK_X)],
             rim=BARK_L if near else BARK, marks=[(x, 20, ("###", "## "), BARK_L if near else BARK) for x in (-14, -4, 6, 15)]
             + scatter(5, 7, (-18, -12, 18, 8), (TICK, DASH, SLANT), dark), joints=((0, -17, 14),))
        if near:
            part(img, tf(*s), [(-23, 2), (-19, -13), (-4, -21), (13, -17), (23, -5), (20, 5, 1), (13, 2), (8, 11, 1), (1, 4), (-5, 14, 1), (-11, 5), (-18, 11, 1)], MOSS, [
                ([(-26, -4), (-8, 0), (8, -3), (28, -6), (28, 18), (-26, 18)], MOSS_D), ([(-10, -15), (2, -17), (9, -12), (-2, -11)], MOSS_L, 1)],
                 marks=scatter(3, 9, (-20, -14, 18, -3), (SLANT, TICK, CUP), MOSS_L) + scatter(4, 9, (-20, -4, 18, 8), (TICK, SLANT2), "#38525a"))
            sprig(tf(s[0] + 6, s[1] - 14, 12), .9)

    def sprig(m, k):  # pousse de trois feuilles
        m = mul(m, tf(0, 0, sprout, k, k))
        part(img, m, tube([(0, 2), (1, -6), (0, -13)], 2.4, 2), MOSS_D)
        for x, y, a in ((0, -5, -150), (1, -8, -30), (0, -13, -80)):
            part(img, mul(m, tf(x, y, a)), [(0, 0, 1), (5, -4), (12, 0, 1), (5, 4)], MOSS_L, [([(0, 0), (12, 0), (12, 6), (0, 6)], MOSS)])

    def vine(path, leaves):  # liane qui pend
        part(img, root, tube(path, 3, 2), MOSS_D)
        for x, y, a in leaves:
            part(img, mul(root, tf(x, y, a + sprout)), [(0, 0, 1), (4, -4), (11, 0, 1), (4, 4)], MOSS, [([(0, -5), (11, -5), (11, 0), (0, 0)], MOSS_L)])

    if not fists_front:
        arm((44, -112), front, False)

    for i, (fx, fy) in enumerate(feet):  # jambes-racines
        hip, foot = at(root, (-26 if i == 0 else 26, -28)), (190 + dx * .5 + fx, 284 + fy)
        col, dk = (BARK, BARK_D) if i == 0 else (BARK_D, BARK_DD)
        path = [hip, ((hip[0] + foot[0]) / 2 + (-4 if i == 0 else 4), (hip[1] + foot[1]) / 2), foot]
        for ox, oy, w in ((-22, 5, 10), (0, 9, 10), (24, 5, 11)):  # orteils
            toe = [(foot[0], foot[1] - 7), (foot[0] + ox * .6, foot[1] - 4 + oy * .4), (foot[0] + ox, foot[1] + oy)]
            part(img, tf(), tube(toe, 14, 4), col, [(tube(toe, 7, 2, 0, 4), dk, 1)], rim=BARK_L if i == 0 else BARK)
            tip = tf(toe[2][0], toe[2][1], math.degrees(math.atan2(oy, ox)))
            part(img, tip, [(-4, -3), (2, -2), (6, 1, 1), (1, 3), (-4, 3)], HORN if i == 0 else HORN_D, joints=((-3, 0, 3),))  # griffe
        part(img, tf(), tube(path, 46, 30), col, [
            (tube(path, 20, 14, -8, 3), dk, 1), (tube(path, 8, 6, -14, 5), BARK_DD if i == 0 else BARK_X, 1), (tube(path, 2.4, 1, 6, 0), dk), (tube(path, 2, 1, 12, 3), dk),
            (ell(hip[0] + 5, (hip[1] + foot[1]) / 2 + 8, 5, 4), dk), (ell(hip[0] + 5, (hip[1] + foot[1]) / 2 + 8, 2.4, 2), BARK_DD)], rim=BARK_L if i == 0 else BARK,
             joints=((foot[0] - 11, foot[1] - 3, 8), (foot[0], foot[1], 8), (foot[0] + 11, foot[1] - 3, 8)))

    # Tronc : evase en bas, casse en couronne en haut
    top = [(-50, -146), (-55, -170, 1), (-41, -157, 1), (-32, -186, 1), (-20, -160, 1), (-8, -172, 1), (1, -158, 1), (15, -196, 1),
           (24, -160, 1), (37, -176, 1), (42, -156, 1), (56, -164, 1), (52, -144)]
    # le bois clair de la cassure, vu derriere le bord avant
    part(img, root, [*top, (30, -134), (0, -130), (-32, -134)], WOOD, [
        ([(-60, -200), (-36, -190), (-26, -150), (-10, -152), (10, -148), (30, -150), (60, -140), (60, -120), (-60, -120)], WOOD_D),
        (tube([(15, -190), (17, -166), (14, -150)], 2.4, 2), WOOD_D), (tube([(37, -172), (38, -158), (34, -148)], 2.4, 2), WOOD_D),
        (tube([(-32, -180), (-31, -164), (-34, -150)], 2.4, 2), BARK_D),
        *[(tube([(x, y), (x + b, y + 14), (x + b * .4, -140)], 1.8, 1.4), c) for x, y, b, c in (
            (10, -176, -2, WOOD_D), (20, -170, 3, WOOD_D), (-26, -166, 2, WOOD_D), (-45, -158, 2, BARK_D), (-12, -160, -2, BARK_D), (-3, -160, 1, WOOD_D),
            (30, -160, -2, BARK_D), (45, -152, 2, BARK_D), (6, -160, 1, BARK_D), (51, -156, -1, WOOD_D))],
        ([(13, -190), (15, -196), (13, -168), (9, -160)], "#f6dfa4"), ([(-34, -180), (-31, -186), (-34, -164), (-37, -158)], "#f6dfa4"),
        ([(-60, -146), (0, -139), (60, -146), (60, -120), (-60, -120)], "#7d5650", 1)], rim="#f6dfa4")
    part(img, root, [(-52, -147, 1), (-44, -141, 1), (-36, -149, 1), (-26, -138, 1), (-12, -145, 1), (-2, -135, 1), (12, -143, 1), (22, -136, 1),
                     (34, -146, 1), (42, -139, 1), (54, -147, 1), (57, -118), (54, -86), (57, -54), (66, -30), (58, -16), (38, -10, 1), (26, -17),
                     (10, -8, 1), (-6, -16), (-22, -8, 1), (-36, -16), (-60, -14), (-68, -28), (-59, -52), (-56, -84), (-58, -120)], BARK, [
        ([(-76, -156), (-38, -150), (-34, -112), (-39, -74), (-26, -44), (4, -34), (40, -38), (74, -56), (80, 0), (-80, 0)], BARK_D, 1),
        ([(-76, -132), (-52, -128), (-49, -92), (-52, -58), (-36, -30), (0, -22), (40, -25), (74, -36), (80, 0), (-80, 0)], BARK_DD, 1),
        ([(-80, -20), (-50, -14), (0, -12), (50, -15), (80, -22), (80, 0), (-80, 0)], BARK_X, 1),
        ([(36, -134), (47, -136), (50, -112), (46, -88), (41, -100), (42, -118)], BARK_L, 1),
        ([(10, -136), (18, -132), (20, -122), (13, -124)], BARK_L),
        *groove([(-28, -136), (-31, -118), (-27, -104), (-30, -90)], BARK_DD, BARK, 3), *groove([(-43, -112), (-41, -92), (-46, -74), (-42, -56)], INK, BARK_D, 3),
        *groove([(53, -82), (47, -66), (51, -48), (45, -34)], BARK_DD, BARK_L, 3), *groove([(-18, -46), (-22, -32), (-16, -20)], BARK_X, BARK_D, 3),
        *groove([(20, -46), (24, -30), (20, -14)], BARK_X, BARK_D, 3), *groove([(-36, -60), (-30, -46), (-34, -30), (-28, -18)], BARK_DD, BARK, 3),
        *groove([(4, -44), (0, -30), (5, -16)], BARK_X, BARK_D), *groove([(37, -48), (34, -32), (38, -20)], BARK_X, BARK_D),
        *groove([(-52, -52), (-55, -34), (-48, -20)], INK, BARK_D), *groove([(6, -138), (2, -128), (6, -118)], BARK_D, BARK_L),
        *groove([(28, -136), (31, -126), (26, -116)], BARK_D, BARK_L), *groove([(-10, -140), (-14, -130), (-9, -122)], BARK_D, BARK_L),
        *groove([(-52, -118), (-55, -98), (-50, -84)], BARK_X, BARK_D),
        # noeud a cernes concentriques
        (ell(-31, -52, 9, 10), BARK_DD), (ell(-31, -52, 7.4, 8.2), BARK), (ell(-31, -52, 5.4, 6), BARK_DD), (ell(-31, -52, 3.6, 4), BARK_D), (ell(-31, -52, 2, 2.4), INK),
        (ell(47, -30, 7, 6), BARK_X), (ell(47, -30, 5, 4), BARK_D), (ell(47, -30, 3, 2.4), INK),
    ], rim=BARK_L, marks=scatter(11, 34, (-34, -136, 50, -40), (CUP, TICK3, SLANT, DASH), BARK_D) + scatter(12, 14, (-20, -136, 50, -50), (DASH, TICK), BARK_L)
         + scatter(13, 26, (-58, -120, 60, -22), (TICK3, SLANT2, CUP), BARK_DD) + scatter(14, 16, (-60, -40, 60, -12), (TICK3, TICK), BARK_D))
    ax = mul(root, tf(17, -146, 24, 1.1, 1.1))  # hache oubliee dans la cassure
    part(img, ax, tube([(0, 2), (1, -22), (-1, -46)], 6, 5), HAT_L, [(tube([(0, 2), (1, -22), (-1, -46)], 2.4, 2, -2, 0), HAT_D)],
         marks=[(0, -38, ("####", "    ", "####"), SKIN), (1, -18, TICK3, HAT)])
    part(img, ax, [(-3, -10, 1), (4, -10, 1), (15, -16, 1), (18, -5), (14, 8, 1), (4, 1, 1), (-3, 2, 1)], STEEL_D, [
        ([(12, -20), (22, -20), (22, 12), (12, 12), (15, -5)], STEEL), ([(-6, -4), (8, -5), (13, 3), (6, 10), (-6, 10)], "#5f7f88")],
         marks=[(5, -6, ("rr", " r"), {"r": "#a8603f"}), (9, 2, ("r", "r"), {"r": "#a8603f"}), (15, -2, DOT, "#5f7f88")])
    for x, y, l, b in ((-52, -13, 9, -2), (-28, -10, 12, 2), (-12, -13, 8, -2), (8, -9, 13, 1), (28, -14, 8, 2), (46, -12, 10, -2)):  # radicelles
        part(img, root, tube([(x, y), (x + b, y + l * .5), (x - b, y + l)], 4, 1.5), BARK_D, [(tube([(x, y), (x + b, y + l * .5), (x - b, y + l)], 2, 1, -1, 0), BARK_DD)])
    for y, k in ((-86, 1), (-73, .75)):  # polypores en etagere
        part(img, mul(root, tf(-55, y, -4, k, k)), [(12, -5), (0, -8), (-14, -5), (-18, 1), (-10, 5), (12, 4)], WOOD, [
            ([(-22, 0), (-6, 1), (14, -1), (14, 10), (-22, 10)], CAP_D), (tube([(-16, -1), (-4, -3), (12, -3)], 1.8, 1.8), WOOD_D)], rim="#f6dfa4", marks=[(-6, 3, ("# # #",), SKIN_DD)])

    # Visage taille dans l'ecorce
    part(img, root, [(-24, -118, 1), (-4, -110), (8, -101, 1), (4, -88), (-10, -86), (-21, -94)], INK, ink=None)
    part(img, root, [(48, -118, 1), (32, -110), (20, -101, 1), (24, -88), (36, -86), (46, -94)], INK, ink=None)
    for pts, cx in (([(-17, -110, 1), (-4, -104), (3, -98, 1), (-1, -91), (-10, -90), (-17, -97)], -5),
                    ([(42, -109, 1), (32, -103), (26, -98, 1), (29, -92), (36, -91), (41, -97)], 33)):
        e = eyes
        part(img, mul(root, tf(cx, -98, 0, 1, e)), [(x - cx, y + 98, *z) for x, y, *z in pts], GLOW,
             [([(-14, -14), (14, -14), (12, -4), (-14, -7)], "#e2762c"), (ell(1, 1, 5.6, 5), GLOW_L), (ell(1.5, 1, 1.4, 4), INK)], ink=None)
        part(img, root, tube([(cx - 9, -84), (cx, -81), (cx + 9, -84)], 2.4, 1), BARK_DD, ink=None)  # cernes
        part(img, root, tube([(cx - 6, -79), (cx + 1, -77), (cx + 7, -79)], 2, 1), BARK_D, ink=None)
    part(img, root, [(-29, -124, 1), (-12, -121), (4, -112), (12, -103, 1), (10, -98, 1), (-2, -105), (-16, -112), (-28, -116, 1)], BARK, [([(-30, -118), (-10, -112), (14, -100), (14, -92), (-30, -108)], BARK_D, 1),
        (tube([(-22, -121), (-19, -116)], 2, 1), BARK_DD), (tube([(-9, -118), (-7, -112)], 2, 1), BARK_DD)], rim=BARK_L)
    part(img, root, [(53, -124, 1), (38, -121), (24, -112), (16, -103, 1), (18, -98, 1), (28, -105), (41, -112), (52, -116, 1)], BARK, [([(54, -118), (36, -112), (14, -100), (14, -92), (54, -108)], BARK_D, 1),
        (tube([(46, -121), (44, -116)], 2, 1), BARK_DD), (tube([(34, -118), (32, -112)], 2, 1), BARK_DD)], rim=BARK_L)
    for y in (-126, -131):  # rides du front
        part(img, root, tube([(-6, y), (8, y + 3), (14, y + 4), (22, y + 3), (34, y)], 2, 1.4), BARK_DD, ink=None)
    part(img, root, [(10, -100), (17, -100), (21, -86), (16, -79), (8, -81), (6, -86)], BARK_L, [([(4, -88), (24, -90), (24, -74), (4, -74)], BARK_D, 1)], rim="#dcb07a",
         marks=[(10, -82, ("##",), INK), (17, -82, ("##",), INK), (12, -94, TICK3, BARK_D), (15, -90, TICK, BARK_D)])  # nez
    m = mouth
    part(img, root, [(-24, -74, 1), (-14, -69, 1), (-6, -73, 1), (4, -67, 1), (14, -72, 1), (24, -67, 1), (32, -72, 1), (46, -75, 1),
                     (42, -64 + m, 1), (33, -58 + m, 1), (26, -62 + m, 1), (16, -55 + m, 1), (6, -61 + m, 1), (-4, -56 + m, 1), (-12, -62 + m, 1), (-20, -62 + m * .7, 1)], INK, [
        ([(-12, -61 + m), (8, -67 + m * .8), (32, -61 + m), (30, -50 + m), (-10, -50 + m)], GLOW if m > 9 else CAP_D)])
    for x, y, d, k in ((-17, -71, 1, .7), (-9, -71, 1, 1.15), (2, -69, 1, .6), (9, -69, 1, 1), (20, -69, 1, .7), (28, -69, 1, 1.2), (38, -72, 1, .7),
                       (-13, -59 + m, -1, .7), (-4, -57 + m, -1, 1.1), (6, -59 + m, -1, .6), (16, -55 + m, -1, 1), (25, -60 + m, -1, .7), (34, -59 + m, -1, 1.1)):
        part(img, root, tri(x - 4.4 * k, y - 2 * d, x + 4.4 * k, y - 2 * d, x + .6, y + 9 * d * k), WOOD,
             [(tri(x - 6 * k, y - 3 * d, x - .6, y - 3 * d, x, y + 10 * d * k), WOOD_D)], ink=None)
    for side, x0 in ((-1, -27), (1, 48)):  # commissures
        part(img, root, tube([(x0, -80), (x0 + 3 * side, -70), (x0 + side, -58 + m)], 2.6, 1), BARK_DD, ink=None)
    part(img, root, tube([(-14, -49 + m), (4, -46 + m), (24, -47 + m), (36, -52 + m)], 2.4, 1), BARK_L, ink=None)  # levre

    # Mousse et champignons
    part(img, root, [(-59, -132), (-49, -145), (-36, -148), (-25, -139), (-26, -130, 1), (-32, -134), (-35, -119, 1), (-41, -130), (-46, -112, 1), (-51, -127), (-58, -117, 1)], MOSS, [
        ([(-62, -128), (-44, -132), (-22, -138), (-22, -108), (-62, -108)], MOSS_D), ([(-48, -142), (-38, -145), (-32, -141), (-42, -138)], MOSS_L, 1)], marks=scatter(8, 8, (-57, -144, -26, -132), (SLANT, TICK), MOSS_L)
         + scatter(9, 8, (-57, -130, -28, -116), (TICK, SLANT2), "#38525a"))
    part(img, root, [(28, -143), (40, -146), (54, -142), (58, -130, 1), (52, -134), (49, -122, 1), (44, -134), (38, -127, 1), (34, -136)], MOSS, [
        ([(26, -134), (44, -136), (62, -134), (62, -118), (26, -118)], MOSS_D, 1)], marks=scatter(10, 7, (30, -145, 56, -136), (SLANT, TICK, DASH), MOSS_L))
    part(img, root, [(-6, -36), (10, -42), (26, -38), (30, -28, 1), (22, -33), (18, -24, 1), (12, -33), (6, -25, 1), (2, -32), (-5, -27, 1)], MOSS, [
        ([(-10, -34), (10, -36), (34, -34), (34, -20), (-10, -20)], MOSS_D, 1)], marks=scatter(15, 6, (0, -41, 24, -35), (SLANT, DASH), MOSS_L))
    vine([(52, -134), (58, -116), (54, -98), (57, -86)], ((56, -122, 30), (56, -108, 160), (55, -96, 40)))
    vine([(-46, -20), (-20, -28), (6, -20), (34, -28), (57, -44)], ((-34, -24, 60), (-12, -25, -70), (12, -22, 70), (30, -27, -60), (46, -36, 60)))
    sprig(mul(root, tf(45, -144, 14)), .8)
    shroom(mul(root, tf(-42, -142)), 1.0, -16 + sprout)
    shroom(mul(root, tf(-21, -140)), .62, 8 + sprout * 1.4)
    shroom(mul(root, tf(55, -52)), .60, 48 + sprout)

    arm((-46, -114), back, True)
    if fists_front:
        arm((44, -112), front, False)
    if smear:
        for pts, col in (([(150, 74, 1), (214, 52), (274, 92), (306, 168), (308, 232, 1), (288, 172), (258, 112), (208, 74)], WOOD),
                         ([(196, 62, 1), (252, 80), (294, 146), (308, 234, 1), (282, 158), (246, 98)], "#ffffff")):
            part(img, tf(), pts, col, ink=None)
    for x, y, k, rot in spikes:  # racines qui percent le sol
        part(img, tf(x, y, rot, k, k), [(-11, 4), (-8, -14), (-2, -28), (5, -42, 1), (6, -24), (10, -8), (12, 4)], BARK,
             [([(-14, 6), (-8, -14), (0, -30), (0, 6)], BARK_D), ([(5, -34), (7, -18), (9, -8), (4, -14)], BARK_L)])
    if dust:
        cloud(img, dust, "#d9c69b", "#a98c74", "#f6ecc8", "#5e4850")
    for x, y, r, rot in chips:
        part(img, tf(x, y, rot), [(-r, -r * .4, 1), (r * .4, -r * .6, 1), (r, r * .3, 1), (-r * .3, r * .6, 1)], BARK_L, ink=INK if r > 3 else None)
    return img


def stump_clips():
    idle = []
    for i in range(12):
        s, late = wave(i, 12), wave(i, 12, 1.5)
        idle.append(stump(sx=1 + .012 * s, sy=1 - .02 * s, back=(-86, -44 + 4 * late), front=(82, -46 + 4 * late), sprout=3 * late,
                          mouth=6 + 2 * late, eyes=.25 if i == 9 else 1))
    walk = []
    for i in range(10):
        p = 2 * math.pi * i / 10
        s = math.sin(p)
        feet = tuple((x + 17 * math.cos(p + o), -13 * max(0.0, -math.sin(p + o))) for x, o in ((-32, 0), (34, math.pi)))
        walk.append(stump(dy=-4 * abs(s), lean=3 + 4 * s, feet=feet, back=(-84 + 12 * math.cos(p), -46 - 6 * s), front=(82 + 12 * math.cos(p), -48 + 6 * s),
                          sprout=-5 * wave(i, 10, 1.5)))
    planted = ((-42, 0), (44, 0))
    windup = [
        stump(lean=-2, sy=.97, back=(-88, -52), front=(84, -56), feet=planted, mouth=7),
        stump(dx=-3, lean=-5, sy=.96, back=(-92, -96), front=(88, -100), feet=planted, mouth=9, sprout=6),
        stump(dx=-6, lean=-8, sy=.98, back=(-80, -156), front=(78, -160), feet=planted, mouth=12, sprout=9),
        stump(dx=-8, dy=-1, lean=-11, sy=1.0, back=(-46, -196), front=(52, -200), feet=planted, mouth=15, sprout=11, eyes=1.15, fists_front=True),
        stump(dx=-9, dy=-1, lean=-13, sy=1.0, back=(-38, -200), front=(46, -204), feet=planted, mouth=17, sprout=12, eyes=1.2, fists_front=True),
    ]
    slam = {"feet": ((-52, 0), (44, 0)), "fists_front": True}
    attack = [
        stump(dx=4, dy=-5, lean=5, sy=1.03, back=(28, -178), front=(82, -170), mouth=18, sprout=-12, eyes=1.2, smear=True, **slam),
        stump(dx=14, lean=17, sx=1.04, sy=.92, back=(-20, -16), front=(100, -48), mouth=19, sprout=-18, eyes=1.2,
              dust=[(252, 292, 13), (272, 284, 15), (296, 288, 16), (318, 292, 12), (286, 300, 12), (328, 300, 8),
                    (150, 296, 9), (166, 301, 11), (186, 304, 12), (206, 301, 10), (221, 297, 8)],
              chips=[(262, 214, 5, 20), (300, 206, 5, 70), (328, 236, 5, 10), (338, 262, 4, 50)], **slam),
        stump(dx=14, lean=18, sx=1.04, sy=.91, back=(-20, -14), front=(100, -46), mouth=16, sprout=10, spikes=[(318, 296, .8, 14), (340, 300, .95, 22), (288, 302, .7, -6)],
              dust=[(146, 299, 7), (160, 304, 8), (212, 304, 8), (226, 299, 6), (264, 302, 10), (304, 304, 9), (326, 306, 8)], chips=[(250, 192, 5, 60), (306, 184, 5, 10), (342, 216, 5, 80), (354, 246, 4, 20)], **slam),
        stump(dx=13, lean=17, sx=1.03, sy=.92, back=(-20, -15), front=(99, -47), mouth=13, sprout=-6, spikes=[(318, 296, 1.05, 14), (342, 300, 1.2, 22), (288, 302, .95, -6)],
              dust=[(244, 302, 8), (256, 306, 7)], chips=[(240, 204, 4, 10), (316, 196, 4, 50), (354, 238, 4, 40)], **slam),
        stump(dx=13, lean=16, sx=1.02, sy=.93, back=(-20, -16), front=(99, -48), mouth=11, sprout=3, spikes=[(318, 296, 1.0, 14), (342, 300, 1.12, 22), (288, 302, .9, -6)], **slam),
        stump(dx=12, lean=15, sx=1.02, sy=.94, back=(-22, -18), front=(98, -49), mouth=10, spikes=[(318, 297, .8, 14), (342, 301, .9, 22), (288, 303, .7, -6)], **slam),
    ]
    recovery = []
    for i in range(10):
        u = i / 9
        e = 0 if i < 5 else (i - 4) / 5  # cinq images d'essoufflement, puis il se redresse
        e = e * e * (3 - 2 * e)
        pant = wave(i, 5) * (1 - e)
        lerp = lambda a, b: a + (b - a) * e
        recovery.append(stump(dx=lerp(11, 0), lean=lerp(14, 0), sx=1 + .012 * pant, sy=lerp(.93, 1) - .025 * pant,
                              back=(lerp(-24, -86), lerp(-18, -44) - 26 * math.sin(math.pi * e)), front=(lerp(97, 82), lerp(-49, -46)),
                              feet=((lerp(-52, -34), 0), (lerp(44, 36), 0)), mouth=lerp(11, 6) + 3 * pant, eyes=lerp(.45, 1), sprout=6 * pant,
                              fists_front=e < .5, spikes=[(318, 299, .55 - .3 * i, 14), (342, 303, .6 - .3 * i, 22)] if i < 2 else ()))
    return {"Idle": idle, "Walk": walk, "Windup": windup, "Attack": attack, "Recovery": recovery}


# nom -> (cote de la cellule, clips). Le boss a les cinq clips du troll.
MONSTERS = {
    "Mushroom": (192, mushroom_clips),
    "Beetle": (192, beetle_clips),
    "Carnivorous Plant": (192, plant_clips),
    "Scarecrow": (192, scarecrow_clips),
    "Toad": (192, toad_clips),
    "Wisp": (192, wisp_clips),
    "Snail": (192, snail_clips),
    "Hornet": (192, hornet_clips),
    "Mole": (192, mole_clips),
    "Hedgehog": (192, hedgehog_clips),
    "Stump King": (384, stump_clips),
}


def draw(job) -> list[str]:
    global CELL
    name, out = job
    CELL, clips = MONSTERS[name]
    (out / name).mkdir(parents=True, exist_ok=True)
    done = []
    for clip, frames in clips().items():
        sheet = Image.new("RGBA", (CELL * len(frames), CELL), (0, 0, 0, 0))
        for i, f in enumerate(frames):
            box = f.getbbox()
            # Un contenu qui touche le bord serait coupe : defaut de dessin.
            assert box and min(box[:2]) > 0 and max(box[2:]) < CELL, f"{name}_{clip} image {i} deborde : {box}"
            sheet.paste(f, (i * CELL, 0))
        sheet.save(out / name / f"{name}_{clip}.png")
        done.append(f"{name}_{clip}.png : {len(frames)} images de {CELL} px")
    return done


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "assets" / "monsters"
    with Pool() as pool:
        for done in pool.imap(draw, [(name, out) for name in reversed(MONSTERS)]):  # le boss, plus long, d'abord
            print(*done, sep="\n")


if __name__ == "__main__":
    main()
