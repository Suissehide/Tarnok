import { ABILITY_ZONE_RADIUS } from '@shared/abilities';
import { REVIVE_RADIUS, ZONE_RADIUS } from '@shared/constants';
import { SANCTUARY_RADIUS } from '@shared/sanctuary';

import {
  clamp01,
  during,
  ELEMENT_COLORS,
  easeOut,
  h1,
  type Pen,
  puffRing,
  RAMP_OF,
  shock,
  smoke,
  spray,
  spring,
  TAU,
} from './pen';

/**
 * Les verbes des classes et les moments de la partie. Memes regles que les
 * reactions (`reactions.ts`) : fonctions pures de l'age `u`, en ticks de 30
 * par seconde.
 *
 * ⚠️ **Le bord dessine est le bord qui agit** : le Rempart a le rayon de
 * `ABILITY_ZONE_RADIUS`, l'Amorce celui de la zone qu'elle pose.
 */

const SQUASH = 0.86;

/** L'Amorce marque ce qui touche SA zone : une zone d'element ordinaire. */
export const AMORCE_RADIUS = ZONE_RADIUS;
/** Un battement marque : l'anneau part de l'autel et va jusqu'au bord. */
const MARK_BEAT = 26;

/**
 * L'Amorce : l'element de l'arme tombe du ciel sur un petit autel. Il flotte
 * au-dessus — on lit QUEL element attend la — et chaque battement envoie un
 * anneau jusqu'au bord : ce qu'il traverse est marque.
 *
 * ⚠️ Le sol n'est pas a elle : c'est la zone d'element (`elementZone`).
 */
export function amorce(
  pen: Pen,
  x: number,
  y: number,
  element: number,
  u: number,
  life: number,
): void {
  pen.centerY = y;
  const r = AMORCE_RADIUS;
  const [light, tint, dark] = ELEMENT_COLORS[element] ?? [0xffffff, 0xd4edc2, 0x5d7f84];
  const ramp = RAMP_OF[element] ?? 'neutre';
  const LAND = 8;
  const end = clamp01((u - (life - 12)) / 12);
  const v = u - LAND;

  if (v < 0) {
    const k = u / LAND;
    const fall = 150 * (1 - k * k);
    pen.oval(x, y + 2, 5 + 13 * k, 3 + 6 * k, 0x2c3428, 'bas');
    pen.line([x, y - 20 - fall, x, y - 20 - fall - 60 * k], 9, dark);
    pen.line([x, y - 20 - fall, x, y - 20 - fall - 46 * k], 4, light);
    pen.icon(`el-${element}`, x, y - 20 - fall, 34);
    return;
  }

  // Le bord : des tirets francs qui tournent, a la couleur de l'element.
  const reach = easeOut(clamp01(v / 9)) * (1 - end * 0.4);
  const dashes = 16;
  for (let i = 0; i < dashes; i++) {
    if (h1(i, 6) < end) {
      continue;
    }
    const a = (i / dashes) * TAU + u * 0.012;
    const dash: number[] = [];
    for (let j = 0; j <= 3; j++) {
      const t = a + (j / 3) * (TAU / dashes) * 0.62;
      dash.push(x + Math.cos(t) * r * reach, y + Math.sin(t) * r * reach * 0.9);
    }
    pen.line(dash, 6.5, 0x161c2e, 'bas');
    pen.line(dash, 3.6, i % 2 ? tint : light, 'bas');
  }
  // L'anneau qui marque.
  const beat = (v % MARK_BEAT) / 16;
  if (beat < 1 && end === 0) {
    shock(pen, x, y, r * easeOut(beat), 7 * (1 - beat) + 1, beat * 0.6, ramp, 0.9, 3);
  }

  smoke(pen, 'magie', ramp, v / 18, x, y - 10, { s: 1.5 });
  during(v, 0, 10, (k) => pen.glow(x, y - 16, 90, tint, 0.8 * (1 - k)));
  during(v, 0, 18, (k) => puffRing(pen, 'fumee', 8, x, y + 4, 40, k, 0.7));

  const z = spring(v / 13) * (1 - end);
  pen.pose('autel', 0, x, y + 8, { s: 1.1 * z, sx: 2 - Math.max(0.8, z), plane: 'haut' });
  const lit = Math.exp(-(v % MARK_BEAT) * 0.25);
  const hy = y - 40 - 3 * Math.sin(v * 0.13);
  pen.glow(x, hy, 34 + 20 * lit, tint, (0.45 + 0.4 * lit) * z);
  pen.icon(`el-${element}`, x, hy, (34 + 7 * lit) * z);
}

/** Le Rempart : un cercle de dalles gravees affleure, huit etendards se plantent. */
export function rempart(pen: Pen, x: number, y: number, u: number, life: number): void {
  pen.centerY = y;
  const rr = ABILITY_ZONE_RADIUS - 2;
  const end = clamp01((u - (life - 14)) / 14);
  const lum = clamp01((u - 9) / 12) * (1 - end);
  const pulse = 0.75 + 0.25 * Math.sin(u * 0.12);
  if (u >= 3) {
    if (end === 0) {
      pen.rampart('anneau', 0, x, y);
      if (lum > 0.15) {
        pen.rampart('lueur', 0, x, y, pulse > 0.86 ? 0xeafaff : lum > 0.7 ? 0xa8e4fa : 0x6fb4d4);
      }
    } else {
      pen.rampart('use', Math.min(2, Math.floor(end * 3)), x, y);
    }
  }
  // Le voile : des fils de lumiere froide montent des gravures et se perdent.
  for (let i = 0; i < 90; i++) {
    if (h1(i, 5) > lum) {
      continue;
    }
    const a = h1(i, 1) * TAU;
    const q = (u * (0.012 + 0.012 * h1(i, 2)) + h1(1, i)) % 1;
    const px = x + Math.cos(a) * rr * 0.945;
    const py = y + Math.sin(a) * rr * 0.945 * SQUASH - 2 - 30 * q;
    pen.line([px, py, px, py - (5 + 12 * h1(i, 6)) * (1 - q)], 1, i % 4 ? 0x8ed2ec : 0xffffff);
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    pen.glow(
      x + Math.cos(a) * rr * 0.945,
      y + Math.sin(a) * rr * 0.945 * SQUASH - 5,
      42,
      0x4aa8d8,
      0.24 * lum * pulse,
    );
  }
  const poles = Array.from({ length: 8 }, (_, i) => {
    const a = -1.57 + (i / 8) * TAU + 0.39;
    return [x + Math.cos(a) * rr * 0.945, y + Math.sin(a) * rr * 0.945 * SQUASH, i] as const;
  }).sort((p, q) => p[1] - q[1]);
  for (const [px, py, i] of poles) {
    const g = overshoot(clamp01((u - 6 - i) / 6));
    if (g > 0.05) {
      pen.pennant(
        Math.floor((u + i * 4) / 2) % 13,
        px,
        py + 2,
        g,
        (end > h1(i, 2) * 0.7 ? 1.3 * end : 0) +
          Math.sin(u * 0.5 + i) * 0.05 * clamp01(1 - (u - 12 - i) / 10),
      );
    }
  }
  during(u, 2, 26, (k) => {
    for (let i = 0; i < 22; i++) {
      const a = i * 0.286;
      pen.pose(
        'buee',
        k * 6,
        x + Math.cos(a) * rr * 0.95,
        y + Math.sin(a) * rr * 0.95 * SQUASH - 10 * k,
        { s: 0.42, a: i, plane: 'haut' },
      );
    }
  });
  during(u, 0, 14, (k) => pen.glow(x, y - 4, 60 + 120 * k, 0xa9e4f0, 0.7 * (1 - k)));
}

/** Depasse d'un rien, puis se pose. */
function overshoot(k: number): number {
  const c = 1.7;
  return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2;
}

/**
 * L'Appat : un epouvantail jaillit du sol, nargue la horde, eclate en paille.
 *
 * ⚠️ `epv` est trace avec l'outil des monstres (`tools/gen_monsters.py`) : meme
 * encre, meme grain. Son balancement, sa cloche et son gigot sont dans ses huit images.
 */
export function appat(
  pen: Pen,
  x: number,
  y: number,
  element: number,
  u: number,
  life: number,
): void {
  pen.centerY = y;
  const popped = life - 26;
  const [light, tint] = ELEMENT_COLORS[element] ?? [0xffffff, 0xf0705a];
  during(u, 0, 20, (k) => {
    puffRing(pen, 'fumee', 9, x, y + 2, 42, k, 0.7);
    spray(pen, ['pai'], 7, x, y - 10, 48, 30, k, { seed: 2, s: 0.8 });
  });
  if (u < life && u >= 0) {
    // Il tremble de plus en plus avant de sauter ; il reste debout jusqu'au bout.
    const z = spring(u / 16);
    const fin = clamp01((u - popped) / 26);
    pen.pose('epv', (u >> 2) % 8, x + fin * 4 * Math.sin(u * 3), y + 4, {
      sy: z,
      sx: u < 16 ? 2 - Math.max(0.6, z) : 1,
      plane: 'haut',
    });
    if (u > 14) {
      // Une ride d'appel se referme sur lui.
      const k = (u % 30) / 30;
      shock(pen, x, y, 30 + 70 * (1 - k), 2.4 * k, 0.3, 'sang', SQUASH, 4);
      for (let j = 0; j < 4; j++) {
        const a = u * 0.05 + (j * TAU) / 4;
        const at = (d: number, da: number): [number, number] => [
          x + Math.cos(a + da) * d,
          y + Math.sin(a + da) * d * 0.78,
        ];
        pen.poly([...at(94, -0.12), ...at(72, 0), ...at(94, 0.12), ...at(87, 0)], 0x161c2e, 'bas');
        pen.poly(
          [...at(91, -0.08), ...at(77, 0), ...at(91, 0.08), ...at(86, 0)],
          j % 2 ? light : tint,
          'bas',
        );
      }
    }
  }
  // La fin : il se defait. Le leurre n'attire deja plus.
  during(u, life, 26, (k) => {
    smoke(pen, 'e2', 'neutre', k * 1.5, x, y - 20, { s: 0.7 });
    spray(pen, ['pai'], 14, x, y - 6, 74, 46, k, { seed: 4 });
    puffRing(pen, 'fumee', 10, x, y - 4, 48, k, 0.8);
  });
}
/** La gerbe de paille dure au-dela du leurre. */
export const APPAT_TAIL_TICKS = 26;

/** Un tourbillon du Relais, en un bout du trajet. */
function vortex(pen: Pen, x: number, y: number, u: number, life: number): void {
  if (u < 0 || u >= life) {
    return;
  }
  const hy = y - 26;
  const z = u < life - 9 ? spring(u / 10) : clamp01((life - u) / 9) ** 0.6;
  for (let i = 0; i < 9; i++) {
    const q = 1 - ((u * 0.045 + i / 9) % 1);
    const a = i * 2.4 + q * 3;
    if (z > 0.7) {
      pen.disc(
        x + Math.cos(a) * 48 * q,
        hy + Math.sin(a) * 44 * q,
        1.6 * q + 0.5,
        i % 3 ? 0xb98acb : 0xffffff,
      );
    }
  }
  const wob = 0.06 * Math.sin(u * 0.7);
  pen.pose('tou', (u >> 1) % 6, x, hy - 2, { s: 0.72 * z, sx: 1 + wob, sy: 1 - wob, plane: 'bas' });
  pen.glow(x, hy, 74 * z, 0x8a5aa8, 0.4);
}

/** Le Relais, de `(x0, y0)` a `(x, y)` : aval, comete, puis on ressort d'un bond. */
export const RELAIS_TICKS = 46;
export function relais(pen: Pen, x0: number, y0: number, x: number, y: number, u: number): void {
  pen.centerY = Math.max(y0, y) + 1;
  const dir = Math.sign(x - x0) || 1;
  vortex(pen, x0, y0, u, 30);
  vortex(pen, x, y, u, 40);
  // Le corps est deja arrive : la comete montre d'ou il vient, en un tiers de seconde.
  during(u, 0, 12, (k) => {
    const at = (t: number): [number, number] => [
      x0 + (x - x0) * t,
      y0 - 26 + (y - y0) * t - 58 * Math.sin(t * Math.PI),
    ];
    const head = Math.min(1, k * 1.15);
    const tail = Math.max(0, head - 0.46);
    const n = 14;
    for (const [w, color, lift] of [
      [13, 0x2a1f42, 0],
      [10, 0x4f2c9c, 0],
      [6.5, 0x9a5cff, 0],
      [3, 0xd9c2ff, -1],
      [1.2, 0xffffff, -1],
    ] as const) {
      const left: number[] = [];
      const right: number[] = [];
      for (let i = 0; i <= n; i++) {
        const q = i / n;
        const t = tail + (head - tail) * q;
        const [px, py] = at(t);
        const [qx, qy] = at(Math.min(1, t + 0.01));
        const a = Math.atan2(qy - py, qx - px || dir);
        const z = w * q ** 0.8 * (1 + 0.16 * Math.sin(q * 16 - u));
        left.push(px - Math.sin(a) * z * 0.5, py + Math.cos(a) * z * 0.5 + lift);
        right.unshift(px + Math.sin(a) * z * 0.5, py - Math.cos(a) * z * 0.5 + lift);
      }
      pen.poly([...left, ...right], color);
    }
    const [hx, hy] = at(head);
    smoke(pen, 'e1', 'violet', 0.15 + 0.5 * k, hx, hy, { s: 0.9 });
    for (let i = 0; i < 6; i++) {
      const [px, py] = at(tail + (head - tail) * h1(i, 1));
      smoke(pen, 'd1', 'violet', 0.2 + 0.7 * k, px, py + 14 * k * h1(1, i), { s: 0.7 });
    }
  });
  during(u, 10, 18, (k) => {
    puffRing(pen, 'violet', 9, x, y + 4, 44, k, 0.62);
    shock(pen, x, y, 52 * easeOut(k), 3.5 * (1 - k), k, 'violet', SQUASH, 4);
  });
}

/* --- Les moments ----------------------------------------------------------- */

/** Montee de niveau : un soleil grave tourne au sol, l'embleme saute au-dessus de la tete. */
export const LEVEL_TICKS = 66;
export function levelUp(pen: Pen, x: number, y: number, u: number): void {
  if (u < 0 || u >= LEVEL_TICKS) {
    return;
  }
  pen.centerY = y;
  const end = clamp01((u - LEVEL_TICKS * 0.8) / (LEVEL_TICKS * 0.2));
  const g = easeOut(clamp01(u / 10)) * (1 - end);
  // Un cercle fin au sol, qui respire.
  const ring: number[] = [];
  for (let i = 0; i <= 40; i++) {
    const a = (i / 40) * TAU;
    const d = (34 + 1.5 * Math.sin(u * 0.2)) * g;
    ring.push(x + Math.cos(a) * d, y + 3 + Math.sin(a) * d * 0.66);
  }
  pen.line(ring, 3 * g, 0x96622a, 'bas');
  pen.line(ring, 1.4 * g, 0xffe27a, 'bas');
  pen.glow(x, y - 14, 80 * g, 0xffce6a, 0.4);
  // Des grains d'or montent autour du corps.
  for (let i = 0; i < 16; i++) {
    const q = (u * (0.02 + 0.012 * h1(i, 1)) + h1(1, i)) % 1;
    const a = i * 2.4;
    if (h1(i, 3) >= end) {
      pen.disc(
        x + Math.cos(a) * 26,
        y + 4 - 66 * q + Math.sin(a) * 12,
        1.7 * (1 - q) + 0.4,
        i % 3 ? 0xffe27a : 0xffffff,
        Math.sin(a) < 0 ? 'bas' : 'haut',
      );
    }
  }
  pen.pose('niv', 0, x, y - 64 - 6 * easeOut(clamp01(u / 20)), {
    s: 0.62 * easeOut(clamp01((u - 2) / 8)) * (1 - end),
    plane: 'haut',
  });
  during(u, 0, 16, (k) => shock(pen, x, y, 74 * easeOut(k), 4 * (1 - k), k, 'or', SQUASH, 2));
  smoke(pen, 'e2', 'or', (u - 1) / 15, x, y - 16, { s: 0.8 });
}

/**
 * Un chevalier tombe : son crane jaillit, une lame tombe du ciel et se fiche
 * dans la pierre, sa cape s'y accroche, son ame monte dans la lumiere.
 * La tombe reste.
 */
export const DEATH_TICKS = 120;
/** L'echelle de la tombe et de ce qu'elle souleve : la lame depasse a peine un joueur debout. */
const GRAVE_SCALE = 0.5;
export function fallen(pen: Pen, x: number, y: number, u: number): void {
  pen.centerY = y;
  const HIT = 24;
  const v = u - HIT;
  const g = GRAVE_SCALE;

  // Le coup fatal.
  smoke(pen, 'e2', 'sang', u / 16, x, y - 18, { s: 1.35 });
  during(u, 0, 14, (k) => {
    shock(pen, x, y, 96 * easeOut(k), 7 * (1 - k), k, 'sang', SQUASH, 2);
    pen.glow(x, y - 14, 110, 0xe0315f, 0.7 * (1 - k));
  });
  pen.fx(
    'mort',
    'neutre',
    Math.min(6, Math.floor(u / 3)),
    x - 30 * g * easeOut(clamp01(u / 15)),
    y - 4 * g,
    {
      s: g,
      z: y + 6,
      plane: 'haut',
    },
  );

  // La lumiere descend, puis s'eteint.
  const day = clamp01((u - 12) / 10) * (1 - clamp01((u - 86) / 34));
  if (day > 0) {
    for (const [dx, w, a] of [
      [0, 120, 0.6],
      [-26, 46, 0.4],
      [24, 60, 0.4],
    ] as const) {
      const sway = Math.sin(u * 0.05 + dx) * 0.02;
      pen.ray(x + dx * 0.4, y - 640, Math.PI / 2 + sway, 730, w * 1.4, 0xfff3c4, a * day);
    }
  }

  // La lame : elle tombe droit, le sol cede.
  if (u >= HIT - 7) {
    const k = clamp01((u - HIT + 7) / 7);
    const lift = (1 - k * k) * 300;
    if (lift > 0) {
      pen.line([x, y - 70 * g - lift, x, y - 190 * g - lift], 10 * g, 0x5d7f84);
      pen.line([x, y - 70 * g - lift, x, y - 160 * g - lift], 4 * g, 0xffffff);
    }
    if (v >= 0) {
      pen.soil('brulure', x, y + 6 * g, 44 * g, { grow: easeOut(clamp01(v / 5)), alpha: 0.75 });
      const z = spring(v / 14);
      pen.oval(x, y + 11 * g, 36 * g * z, 9 * g * z, 0x2c3428, 'bas');
      pen.pose('epg', 0, x, y + 6 * g, {
        s: g,
        a: 0.09 * Math.sin(v * 1.6) * Math.exp(-v * 0.14),
        plane: 'haut',
      });
      // La cape se prend dans la garde et claque au vent.
      pen.pose('cape', Math.floor(u / 3) % 6, x + 3 * g, y - 62 * g, {
        s: g * spring((v - 5) / 16),
        z: y + 0.1,
        plane: 'haut',
      });
      pen.pose('mont', 0, x, y + 10 * g, {
        s: 0.95 * g * z,
        sx: 2 - Math.max(0.8, z),
        plane: 'haut',
      });
    } else {
      pen.pose('epg', 0, x, y + 6 * g - lift, { s: g, sy: 1.1, plane: 'haut' });
    }
  }
  smoke(pen, 'e1', 'neutre', v / 10, x, y - 4 * g, { s: 1.6 * g });
  during(v, 0, 9, (k) => pen.glow(x, y - 20 * g, 150 * g, 0xffffff, 0.8 * (1 - k)));
  during(v, 0, 18, (k) =>
    shock(pen, x, y + 4 * g, 120 * g * easeOut(k), 8 * g * (1 - k), k, 'acier', SQUASH, 5),
  );
  during(v, 0, 26, (k) => {
    puffRing(pen, 'chaux', 14, x, y + 4 * g, 84 * g, k, 1.15 * g);
    spray(pen, ['roc', 'cha', 'vou'], 14, x, y, 100 * g, 74 * g, k, { seed: 7, s: g });
  });

  // Le heaume roule au pied de la tombe.
  if (u > 4) {
    const q = clamp01((u - 4) / 24);
    const hop = Math.abs(Math.sin(q * Math.PI * 1.7)) * 40 * g * (1 - q);
    const hx = x + 40 * g * easeOut(q);
    pen.oval(hx, y + 13 * g, 14 * g - hop * 0.1, 4.5 * g, 0x2c3428, 'bas');
    pen.pose('hea', 0, hx, y + 13 * g - hop, { s: g, a: -0.25 - (1 - q) * 7, plane: 'haut' });
  }

  // L'ame.
  smoke(pen, 'soin', 'givre', (v - 6) / 34, x, y - 26, { s: 1.35 });
  during(v, 10, 74, (k) => {
    const fade = 1 - k * k;
    const sy = y - 60 - 150 * k;
    pen.glow(x, sy, 46, 0xcfe8ff, 0.9 * fade);
    for (let i = 0; i < 20; i++) {
      const q = (k * 2.4 + h1(i, 1)) % 1;
      const a = i * 2.4 + u * 0.05;
      const d = 24 * (1 - q * 0.6);
      pen.disc(
        x + Math.cos(a) * d,
        y - 10 - 170 * q,
        (2.4 * (1 - q) + 0.5) * fade,
        i % 3 ? 0xbfe0f4 : 0xffffff,
      );
    }
  });
}

/** Le portail d'extraction : une arche se monte pierre a pierre, puis s'ouvre. */
const ARCH = { stones: 15, rx: 37, ry: 47 } as const;
export function portal(pen: Pen, x: number, y: number, u: number): void {
  pen.centerY = y;
  const { stones, rx, ry } = ARCH;
  const oy = y - 58;
  const open = easeOut(clamp01((u - 34) / 12));
  pen.soil('dalles', x, y + 3, 70, { grow: spring(u / 10), squash: 0.55 });
  during(u, 0, 20, (k) => {
    puffRing(pen, 'chaux', 10, x, y + 2, 62, k, 0.75);
  });
  if (open > 0) {
    // Le voile : des ovales qui tournent, du plus sombre au plus clair.
    const beat = 1 + 0.035 * Math.sin(u * 0.3);
    for (const [s, color, spin] of [
      [1, 0x161c2e, 0],
      [0.94, 0x1e7ab2, 0],
      [0.74, 0x46bade, 0.11],
      [0.5, 0x96e4f6, -0.16],
      [0.24, 0xffffff, 0.2],
    ] as const) {
      const wob = 3 * (1 - s) * open;
      pen.oval(
        x + Math.cos(u * spin) * wob * 2,
        oy + Math.sin(u * spin) * wob * 2,
        rx * s * open * beat,
        ry * s * open,
        color,
      );
    }
    for (let i = 0; i < 5; i++) {
      const a = u * 0.09 + (i / 5) * TAU;
      const arc: number[] = [];
      for (let j = 0; j <= 7; j++) {
        const t = j / 7;
        arc.push(
          x + Math.cos(a + t * 1.7) * rx * (0.9 - 0.62 * t) * open,
          oy + Math.sin(a + t * 1.7) * ry * (0.9 - 0.62 * t) * open,
        );
      }
      pen.line(arc, 2.4, i % 2 ? 0xffffff : 0xc4f1ff);
    }
    pen.glow(x, oy, 105, 0x5cc8f0, 0.5 * open);
  }
  const zb = spring(u / 14);
  pen.pose('soc', 0, x, y + 2, { sy: zb, sx: 2 - Math.max(0.7, zb), plane: 'haut' });
  let gem = 0;
  for (let i = 0; i < stones; i++) {
    const a = 2.28 + (i / (stones - 1)) * (TAU - 1.42);
    const start = 6 + (stones / 2 - Math.abs(i - (stones - 1) / 2)) * 2.4;
    const key = i === (stones - 1) / 2;
    const lit = i % 2 === 1 && !key;
    const frame = lit ? gem++ : i % 3;
    const q = clamp01((u - start) / 7);
    if (q <= 0) {
      continue;
    }
    const b = 1 - q;
    pen.pose(
      key ? 'clv' : lit ? 'gem' : 'vou',
      frame,
      x + Math.cos(a) * (rx + 9) + Math.sin(i * 3) * 24 * b,
      oy + Math.sin(a) * (ry + 9) + 74 * b * b - 50 * Math.sin(q * Math.PI) * b,
      {
        s: key ? 1.15 : 0.98,
        a: a + Math.PI / 2 + b * 1.5 * (i % 2 ? 1 : -1),
        plane: 'haut',
      },
    );
  }
  smoke(pen, 'e2', 'givre', (u - 33) / 14, x, oy, { s: 0.9 });
  for (let i = 0; i < 12 && open > 0.6; i++) {
    const q = (u * (0.018 + 0.012 * h1(i, 1)) + h1(1, i)) % 1;
    const a = h1(i, 2) * TAU + q * 5;
    const d = 1.75 * (1 - q);
    pen.disc(
      x + Math.cos(a) * rx * d,
      oy + Math.sin(a) * ry * d,
      1.6 * (1 - q) + 0.5,
      i % 3 ? 0x8ed9f4 : 0xffffff,
    );
  }
}

/**
 * Le coffre du porteur : il tombe du ciel dans un rai d'or, fend le sol, se
 * souleve en tremblant — la lumiere fuit par le couvercle — et explose en
 * pieces et en joyaux.
 */
export const CHEST_TICKS = 126;
export function chest(pen: Pen, x: number, y: number, u: number): void {
  if (u < 0 || u >= CHEST_TICKS) {
    return;
  }
  pen.centerY = y;
  const LAND = 14;
  const OPEN = 42;
  const end = clamp01((u - (CHEST_TICKS - 10)) / 10);
  const v = u - LAND;
  const since = u - OPEN;
  const charge = clamp01((u - 24) / (OPEN - 24));

  // Le rai qui l'annonce et qui l'accompagne.
  const sky = clamp01(u / 6) * (1 - clamp01((u - LAND) / 14));
  if (sky > 0) {
    pen.ray(x, y - 640, Math.PI / 2, 730, 200, 0xffd75a, 0.85 * sky);
    pen.ray(x, y - 640, Math.PI / 2, 730, 80, 0xffffff, 0.45 * sky);
  }
  if (v >= 0) {
    pen.soil('brulure', x, y + 4, 58, {
      grow: easeOut(clamp01(v / 5)),
      alpha: 0.7,
      worn: end,
    });
  }

  // Avant l'ouverture il flotte ; l'explosion le repose.
  const fall = u < LAND ? (1 - (u / LAND) ** 2) * 320 : 0;
  const hover =
    since < 0 ? 16 * easeOut(charge) : 16 * Math.max(0, 1 - (since / 6) ** 2) * (since < 6 ? 1 : 0);
  const lift = fall + hover;
  const cy = y + 6 - lift;
  pen.oval(
    x,
    y + 7,
    46 - Math.min(26, lift * 0.12),
    13 - Math.min(7, lift * 0.04),
    0x2c3428,
    'bas',
  );

  if (since >= 0) {
    // La roue de lumiere, derriere lui.
    const g = easeOut(clamp01(since / 8)) * (1 - end);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU + u * 0.022;
      const long = (i % 2 ? 190 : 140) * g;
      pen.ray(x, y - 34, a, long, i % 2 ? 54 : 40, i % 2 ? 0xffd75a : 0xfff3b0, 0.75 * g);
    }
    pen.glow(x, y - 34, 90 * g, 0xffe27a, 0.65 * g);
  } else if (charge > 0) {
    // La lumiere fuit par le couvercle, de plus en plus.
    for (let i = 0; i < 7; i++) {
      const on = Math.sin(u * 1.3 + i * 2.1) > 0.7 - charge * 1.4;
      if (on) {
        const a = -Math.PI / 2 + (i - 3) * 0.42;
        pen.ray(x + (i - 3) * 9, cy - 28, a, 60 + 90 * charge, 26, 0xffe27a, 0.9 * charge);
      }
    }
    pen.glow(x, cy - 24, 40 + 60 * charge, 0xffce4a, 0.7 * charge);
    // Et l'or du sol remonte vers lui.
    for (let i = 0; i < 14; i++) {
      const q = (u * 0.05 + h1(i, 1)) % 1;
      const a = i * 2.4;
      const d = 78 * (1 - q);
      const py = y + Math.sin(a) * d * 0.7 - 30 * q;
      pen.disc(x + Math.cos(a) * d, py, (1 + 1.8 * q) * charge, i % 3 ? 0xffe27a : 0xffffff);
    }
  }

  const thump = v >= 0 && v < 4 ? 0.78 : v >= 4 && v < 8 ? 1.1 : 1;
  const burst = since >= 0 && since < 12 ? 1 + 0.16 * Math.exp(-since * 0.3) : 1;
  const sy = thump * burst;
  const jolt = charge > 0 && since < 0 ? Math.sin(u * 2.9) * 0.09 * charge : 0;
  pen.pose('cof', since >= 0 ? 3 : charge > 0.35 ? 1 : 0, x, cy, {
    s: 1.25 * (1 - end),
    sy: fall > 0 ? 1.08 : sy,
    sx: fall > 0 ? 0.94 : 2 - sy,
    a: jolt,
    plane: 'haut',
  });

  smoke(pen, 'e1', 'or', v / 10, x, y, { s: 1.8 });
  during(v, 0, 18, (k) => shock(pen, x, y + 4, 118 * easeOut(k), 8 * (1 - k), k, 'or', SQUASH, 3));
  during(v, 0, 24, (k) => {
    puffRing(pen, 'chaux', 13, x, y + 4, 86, k, 1.1);
    spray(pen, ['roc', 'cha'], 10, x, y, 96, 58, k, { seed: 5 });
  });

  smoke(pen, 'nova', 'or', since / 22, x, y - 44, { s: 2 });
  during(since, 0, 9, (k) => pen.glow(x, y - 40, 190, 0xffffff, 0.9 * (1 - k)));
  during(since, 0, 18, (k) => shock(pen, x, y, 150 * easeOut(k), 7 * (1 - k), k, 'or', SQUASH, 8));
  for (let i = 0; i < 26 && since >= 0; i++) {
    loot(pen, i, x, y, since - (i % 9), end);
  }
}

/**
 * Une piece ou un joyau : lance en cloche, un rebond, puis pose au sol ou il brille.
 * Trois sur cinq retombent DEVANT le coffre.
 *
 * ⚠️ C'est le point de chute qui decide de la profondeur, pas la hauteur du
 * moment : trie sur sa hauteur, tout le butin passait derriere le coffre.
 */
function loot(pen: Pen, i: number, x: number, y: number, t: number, end: number): void {
  if (t < 0 || h1(i, 9) < end) {
    return;
  }
  const FLY = 24;
  const front = h1(i, 4) < 0.6;
  const a = (front ? 0.12 + 0.76 * h1(i, 6) : 1.05 + 0.9 * h1(i, 6)) * Math.PI;
  const d = 48 + 74 * h1(i, 2);
  const k = clamp01(t / (FLY + 9));
  const up =
    t < FLY
      ? Math.sin((t / FLY) * Math.PI) * (90 + 70 * h1(i, 3)) + 36 * (1 - t / FLY)
      : t < FLY + 9
        ? Math.sin(((t - FLY) / 9) * Math.PI) * 12
        : 0;
  const px = x + Math.cos(a) * d * k;
  const gy = y + Math.sin(a) * d * k * 0.72 + 6;
  const jewel = i % 5 === 0;
  pen.oval(px, gy + 3, 5, 2, 0x2c3428, 'bas');
  pen.pose(
    jewel ? 'joyau' : 'piece',
    jewel ? (i / 5) % 4 : up > 0 ? (t >> 1) % 4 : 0,
    px,
    gy - up,
    {
      s: jewel ? 1.1 : 0.95,
      a: up > 0 ? t * 0.3 * (i % 2 ? 1 : -1) : 0,
      plane: front ? 'haut' : 'bas',
      z: gy + 12,
    },
  );
  if (up === 0) {
    smoke(pen, 'e1', 'or', ((t + i * 7) % 34) / 9, px, gy - 4, { s: 0.4 });
  }
}

const SOUL = 0x9fdcf2;
const SOUL_LIGHT = 0xe9fbff;
const GOLD = 0xffe27a;

/** Un arc de cercle de `from` a `to` (radians), en points pour `Pen.line`. */
function arc(x: number, y: number, r: number, from: number, to: number): number[] {
  const n = Math.max(2, Math.ceil(((to - from) / TAU) * 64));
  return Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n).flatMap((a) => [
    x + Math.cos(a) * r,
    y + Math.sin(a) * r,
  ]);
}

/**
 * Le cercle de releve autour d'une tombe. Vide : des tirets bleus qui tournent,
 * « viens ici ». Tenu : l'or fait le tour depuis le haut — le tour complet
 * releve —, les ames du bord convergent vers la tombe et la lumiere descend.
 *
 * ⚠️ Un vrai cercle, sans ecrasement : c'est `REVIVE_RADIUS` qui agit.
 */
export function reviveZone(
  pen: Pen,
  x: number,
  y: number,
  u: number,
  progress: number,
  held: boolean,
): void {
  pen.centerY = y;
  const r = REVIVE_RADIUS * easeOut(clamp01((u - 24) / 12));
  if (r < 4) {
    return;
  }
  const spin = u * (held ? 0.03 : 0.008);
  for (let i = 0; i < 16; i++) {
    const a = spin + (i / 16) * TAU;
    const dash = arc(x, y, r, a, a + 0.22);
    pen.line(dash, 5, 0x2f5f78, 'bas');
    pen.line(dash, 2.5, SOUL, 'bas');
  }
  if (progress > 0) {
    const tour = arc(x, y, r - 9, -TAU / 4, -TAU / 4 + TAU * progress);
    pen.line(tour, 9, 0x96622a, 'bas');
    pen.line(tour, 5, GOLD, 'bas');
    pen.glow(x, y - 10, 60 + 80 * progress, 0xffce6a, 0.15 + 0.35 * progress);
    pen.ray(x, y - 420, TAU / 4, 430, 50 + 90 * progress, 0xfff3c4, 0.5 * progress);
  }
  if (!held) {
    return;
  }
  for (let i = 0; i < 18; i++) {
    const k = (u * (0.018 + 0.012 * h1(i, 2)) + h1(3, i)) % 1;
    const a = i * 2.4 + k * 1.6;
    const d = r * (1 - k);
    const py = y + Math.sin(a) * d;
    pen.disc(
      x + Math.cos(a) * d,
      py - 40 * k * k,
      1.4 + 2 * k,
      i % 3 ? GOLD : SOUL_LIGHT,
      py < y ? 'bas' : 'haut',
    );
  }
}

/** Le sillage d'un fantome : une lueur froide, et des volutes qui montent de lui. */
export function wraith(pen: Pen, x: number, y: number, u: number): void {
  pen.centerY = y;
  pen.glow(x, y - 14, 58 + 5 * Math.sin(u * 0.15), SOUL, 0.7);
  for (let i = 0; i < 12; i++) {
    const k = (u * 0.022 + i / 12) % 1;
    pen.disc(
      x + Math.sin(k * 7 + i * 2.1) * 13,
      y + 16 - 62 * k,
      3.6 * (1 - k) + 0.5,
      i % 2 ? SOUL : SOUL_LIGHT,
      i % 2 ? 'bas' : 'haut',
    );
  }
}

/**
 * La releve : la lame s'arrache de la tombe et file au ciel, la lumiere
 * s'abat a sa place et l'ame reprend corps dans une couronne d'or.
 */
export const REVIVED_TICKS = 54;
export function revived(pen: Pen, x: number, y: number, u: number): void {
  if (u < 0 || u >= REVIVED_TICKS) {
    return;
  }
  pen.centerY = y;
  const HIT = 8;
  const v = u - HIT;
  during(u, 0, 16, (k) =>
    pen.pose('epg', 0, x, y + 6 * GRAVE_SCALE - 420 * k * k, {
      s: GRAVE_SCALE,
      sy: 1 + 0.4 * k,
      plane: 'haut',
    }),
  );
  const day = clamp01(u / HIT) * (1 - clamp01((u - 26) / 28));
  for (const [dx, w, a] of [
    [0, 130, 0.8],
    [-24, 44, 0.5],
    [26, 56, 0.5],
  ] as const) {
    pen.ray(x + dx * 0.4, y - 640, TAU / 4, 660, w * (0.5 + 0.7 * day), 0xfff3c4, a * day);
  }
  during(v, 0, 10, (k) => pen.glow(x, y - 20, 170, 0xffffff, 0.9 * (1 - k)));
  during(v, 0, 20, (k) =>
    shock(pen, x, y, REVIVE_RADIUS * easeOut(k), 9 * (1 - k), k, 'or', SQUASH, 4),
  );
  during(v, 0, 24, (k) => {
    puffRing(pen, 'chaux', 12, x, y, 70, k, 1);
    spray(pen, ['roc', 'cha'], 10, x, y, 80, 60, k, { seed: 9 });
  });
  for (let i = 0; i < 20 && v >= 0; i++) {
    const k = v / (REVIVED_TICKS - HIT);
    const a = i * 2.4 + v * 0.12;
    const d = 30 * (1 - 0.5 * k) * (0.6 + 0.6 * h1(i, 5));
    pen.disc(
      x + Math.cos(a) * d,
      y - 110 * k * (0.4 + h1(i, 8)) + Math.sin(a) * d * 0.5,
      2.6 * (1 - k),
      i % 3 ? GOLD : SOUL_LIGHT,
      Math.sin(a) < 0 ? 'bas' : 'haut',
    );
  }
}

const HEAL = 0xb8f27a;
const HEAL_DARK = 0x2f7d5a;

/**
 * Le cercle du monastere. Pret (`rest` a 0) : un anneau vert qui respire et des
 * lucioles qui montent. Au repos : des tirets ternes, et le vert qui refait le
 * tour depuis le haut.
 *
 * ⚠️ Un vrai cercle, sans ecrasement : c'est `SANCTUARY_RADIUS` qui agit.
 */
export function sanctuary(pen: Pen, x: number, y: number, u: number, rest: number): void {
  pen.centerY = y;
  const r = SANCTUARY_RADIUS;
  const ready = rest <= 0;
  const spin = ready ? u * 0.006 : 0;
  for (let i = 0; i < 20; i++) {
    const a = spin + (i / 20) * TAU;
    const dash = arc(x, y, r, a, a + 0.17);
    pen.line(dash, 5, ready ? HEAL_DARK : 0x4a5a58, 'bas');
    pen.line(dash, 2.5, ready ? HEAL : 0x8d9a94, 'bas');
  }
  if (!ready) {
    const tour = arc(x, y, r - 9, -TAU / 4, -TAU / 4 + TAU * (1 - rest));
    pen.line(tour, 7, HEAL_DARK, 'bas');
    pen.line(tour, 3, HEAL, 'bas');
    return;
  }
  pen.glow(x, y - 30, 150 + 14 * Math.sin(u * 0.08), 0x9be86a, 0.4);
  for (let i = 0; i < 12; i++) {
    const k = (u * 0.012 + h1(i, 4)) % 1;
    const a = i * 2.4;
    const d = r * (0.35 + 0.6 * h1(i, 7));
    const py = y + Math.sin(a) * d;
    pen.disc(
      x + Math.cos(a) * d + 5 * Math.sin(k * 9 + i),
      py - 46 * k,
      2.8 * Math.sin(k * Math.PI),
      i % 3 ? HEAL : 0xffffff,
      py < y ? 'bas' : 'haut',
    );
  }
}

/** Le monastere soigne : la lumiere s'abat, l'onde file jusqu'au bord exact du cercle. */
export const BLESSING_TICKS = 40;
export function blessing(pen: Pen, x: number, y: number, u: number): void {
  pen.centerY = y;
  const day = 1 - clamp01(u / BLESSING_TICKS);
  pen.ray(x, y - 560, TAU / 4, 580, 150 * (0.6 + 0.4 * day), 0xd9ffb0, 0.7 * day);
  pen.glow(x, y - 20, SANCTUARY_RADIUS * 1.4, 0x9be86a, 0.8 * day);
  during(u, 0, 16, (k) => {
    shock(pen, x, y, SANCTUARY_RADIUS * easeOut(k), 9 * (1 - k), k, 'vert', 1, 4);
    puffRing(pen, 'vert', 14, x, y, SANCTUARY_RADIUS * 0.8, k, 0.9);
  });
}

/** Un corps soigne, par le monastere : le cercle et les croix du moine. */
export function mended(pen: Pen, x: number, y: number, u: number): void {
  smoke(pen, 'soin', 'vert', u / 33, x, y - 14, { s: 1.1 });
}
