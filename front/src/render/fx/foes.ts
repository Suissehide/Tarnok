import { archetypeOf } from '@shared/archetypes';
import { ATTACK, attackOf, type BossCharge, FROST_TICKS, SALVE_RING_TICKS } from '@shared/boss';
import { type Aim, type EnemyShot, shotRays } from '@shared/enemy-shots';

import { type Ramp, tone } from './particles';
import {
  clamp01,
  during,
  easeOut,
  flame,
  h1,
  INK,
  type Pen,
  puff,
  puffRing,
  type Sprite,
  shock,
  smoke,
  spray,
  spring,
  TAU,
} from './pen';

/**
 * Les attaques des ennemis : visees, tirs, explosions, coups de boss, auras.
 * Memes regles que les armes (`weapons.ts`) : fonctions pures de l'age `u`, en
 * ticks de 30 par seconde.
 *
 * ⚠️ **Le rouge annonce, et seulement lui** : ce qui va faire mal est rouge au
 * sol ; la matiere (os, bois, glace, feu) ne sert qu'a l'instant du coup.
 */

const DANGER = 0xe0352b;
const DANGER_DARK = 0x6e1a1c;

/** Au-dela, les auras gardent leur seul cercle : l ecran reste lisible. */
export const AURAS_DRAWN = 8;

/** Longueur annoncee d'un tir lent, en px ; le harpon annonce toute sa ligne. */
const AIM_SHORT = 110;
const AIM_FULL_SPEED = 400;

/**
 * La visee : une file de chevrons part du tireur dans la direction FIGEE du tir
 * et s'allonge ; quand elle est pleine, il tire. `k` : l'avancement.
 */
export function aimWarning(pen: Pen, x: number, y: number, aim: Aim, k: number): void {
  const { speed, life } = aim.def;
  const full = speed >= AIM_FULL_SPEED;
  const length = full ? speed * life : AIM_SHORT;
  const w = full ? 7 : 5;
  for (const { ux, uy } of shotRays(aim.def, aim.ux, aim.uy)) {
    const step = full ? 26 : 18;
    for (let d = 34; d <= 34 + (length - 34) * easeOut(k); d += step) {
      const [px, py] = [x + ux * d, y + uy * d];
      const chevron = [
        px - ux * w - uy * w,
        py - uy * w + ux * w,
        px,
        py,
        px - ux * w + uy * w,
        py - uy * w - ux * w,
      ];
      pen.line(chevron, 5, DANGER_DARK, 'bas');
      pen.line(chevron, 2.5, k > 0.8 ? 0xffd9c8 : DANGER, 'bas');
    }
  }
}

/** Ce que chaque tir seme : sa poussiere, et les morceaux qu'il laisse a l'impact. */
interface Matter {
  ramp: Ramp;
  bits: readonly Sprite[];
  size: number;
}
const ICE: Matter = { ramp: 'givre', bits: ['esq'], size: 0.55 };
const MATTER: Readonly<Record<string, Matter>> = {
  gnoll: { ramp: 'chaux', bits: ['cha'], size: 0.42 },
  'slingshot-gnome': { ramp: 'encens', bits: ['gpo'], size: 0.32 },
  'harpoon-shark': { ramp: 'acier', bits: ['roc'], size: 0.36 },
  porteur: { ramp: 'or', bits: ['cha'], size: 0.36 },
};
/** Un tir de boss (la salve) est de glace. */
const matterOf = (s: EnemyShot): Matter => MATTER[archetypeOf(s.archetype).name] ?? ICE;

/** Le sillage d'un tir en vol, et son ombre ; l'eclat de glace y est dessine en entier. */
export function shotTrail(pen: Pen, s: EnemyShot): void {
  const m = matterOf(s);
  const { x, y, ux, uy } = s;
  pen.oval(x, y + 14, s.radius, s.radius * 0.45, 0x2c3428, 'bas');
  const tail = Math.min(46, s.speed * 0.09);
  for (const [side, from, to] of [
    [0, 0.4, 1],
    [0.55, 0.3, 0.75],
    [-0.55, 0.3, 0.75],
  ] as const) {
    const [ox, oy] = [x - uy * s.radius * side, y + ux * s.radius * side];
    const back = s.radius + tail;
    pen.line(
      [ox - ux * back * from, oy - uy * back * from, ox - ux * back * to, oy - uy * back * to],
      side ? 1.5 : 3,
      tone(m.ramp, side ? 1 : 2),
      'bas',
    );
  }
  if (m === ICE) {
    pen.pose('esq', 1, x, y, { a: Math.atan2(uy, ux), s: 1.1, plane: 'haut' });
  }
}

/** L'impact : la poussiere de sa matiere, et des morceaux qui repartent d'ou il vient. */
export function shotImpact(pen: Pen, s: EnemyShot, u: number): void {
  const m = matterOf(s);
  const seed = Math.floor(s.x) % 97;
  pen.centerY = s.y;
  during(u, 0, 5, (k) =>
    shock(pen, s.x, s.y, 6 + 12 * easeOut(k), 3 * (1 - k), k, m.ramp, 1, seed),
  );
  during(u, 0, 11, (k) => puff(pen, m.ramp, s.x, s.y, k, 0.8, { a: seed }));
  during(u, 0, 15, (k) =>
    spray(pen, m.bits, 5, s.x, s.y, 30, 16, k, {
      seed,
      s: m.size,
      from: Math.atan2(-s.uy, -s.ux),
      spread: 2.6,
    }),
  );
}

/** La meche du kamikaze : elle crepite de plus en plus vite au-dessus de lui. */
export function fuseSpark(pen: Pen, x: number, y: number, k: number, t: number): void {
  const beat = Math.sin(t * (0.5 + 1.1 * k)) > 0;
  pen.glow(x, y - 10, 34 + 40 * k, 0xff7a3c, beat ? 0.55 : 0.2);
  flame(pen, x, y - 24, 18 + 16 * k, t, 'haut');
  for (let i = 0; i < 5; i++) {
    const q = (t / 9 + h1(i, 4)) % 1;
    const a = h1(i, Math.floor(t / 9 + h1(i, 4))) * TAU;
    pen.disc(
      x + Math.cos(a) * 20 * q,
      y - 36 + Math.sin(a) * 14 * q - 8 * q,
      2.2 * (1 - q),
      tone('braise', i % 2 ? 0 : 1),
    );
  }
}

/** Duree de l'explosion d'un kamikaze, terre brulee comprise, en ticks. */
export const BOOM_TICKS = 54;

/** L'explosion d'un kamikaze : un coeur, sa couronne de deflagrations, la terre brulee. */
export function boom(pen: Pen, x: number, y: number, r: number, u: number): void {
  pen.centerY = y;
  pen.soil('armeBrulure', x, y, r * 0.92, {
    grow: Math.min(1, 0.4 + u / 6),
    worn: clamp01((u - 28) / 26),
  });
  if (u < 8) {
    pen.glow(x, y, r * 1.8, 0xff9a3c, 0.6 * (1 - u / 8));
  }
  during(u, 0, 12, (k) => shock(pen, x, y, r * easeOut(k), 9 * (1 - k), k, 'braise'));
  smoke(pen, 'e2', 'braise', u / 16, x, y - 8, { s: 1.5 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.6 * h1(i, 7);
    const d = r * (0.5 + 0.18 * h1(7, i));
    smoke(pen, 'e1', 'braise', (u - 1 - (i % 3)) / 13, x + Math.cos(a) * d, y + Math.sin(a) * d, {
      s: 0.9 + 0.3 * h1(i, 2),
      a: Math.floor(h1(i, 5) * 4) * (TAU / 4),
    });
  }
  during(u, 5, 20, (k) => puffRing(pen, 'suie', 11, x, y, r * 0.92, k, 1));
  during(u, 0, 18, (k) => spray(pen, ['roc', 'cha'], 10, x, y, r, 46, k, { seed: 3, s: 0.6 }));
}

/** Des braises violettes tournent sur le bord de l'aura et montent. */
export function auraMotes(pen: Pen, x: number, y: number, r: number, t: number): void {
  pen.centerY = y;
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * TAU + t * 0.006;
    const k = (t / 40 + h1(i, 3)) % 1;
    const [px, py] = [x + Math.cos(a) * r, y + Math.sin(a) * r];
    pen.line(
      [px, py, x + Math.cos(a + 0.16) * r, y + Math.sin(a + 0.16) * r],
      4,
      tone('violet', 3),
      'bas',
    );
    const q = 3.6 * Math.sin(Math.PI * k);
    const top = py - 26 * k;
    pen.poly([px, top - q * 2.2, px + q * 1.3, top, px, top + q * 2.2, px - q * 1.3, top], INK);
    const p = Math.max(0, q - 1);
    pen.poly(
      [px, top - p * 2.2, px + p * 1.3, top, px, top + p * 2.2, px - p * 1.3, top],
      tone('violet', i % 3 ? 1 : 2),
    );
  }
}

/** La terre des morts : des feux follets verts naissent et meurent, partout dans le rayon. */
export function graveWisps(pen: Pen, x: number, y: number, r: number, t: number): void {
  pen.centerY = y;
  for (let i = 0; i < 12; i++) {
    const life = t / 60 + h1(i, 9);
    const k = life % 1;
    const a = h1(i, Math.floor(life)) * TAU;
    const d = r * (i % 3 ? 1 : 0.35 + 0.5 * h1(Math.floor(life), i));
    const [px, py] = [x + Math.cos(a) * d, y + Math.sin(a) * d];
    flame(pen, px, py, 22 * Math.sin(Math.PI * k), t + i * 5, 'bas', 'vert');
  }
}

/** Des fissures en etoile, du centre vers le bord. */
function cracks(pen: Pen, x: number, y: number, r: number, k: number, color: number): void {
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + 0.5 * h1(i, 11);
    const length = r * (0.55 + 0.4 * h1(11, i)) * easeOut(clamp01(k));
    const points: number[] = [];
    for (let j = 0; j <= 6; j++) {
      const d = 18 + ((length - 18) * j) / 6;
      const b = a + (j ? (h1(i * 7, j) - 0.5) * 0.3 : 0);
      points.push(x + Math.cos(b) * d, y + Math.sin(b) * d);
    }
    if (length > 24) {
      // Elle s'affine vers le bord, et sa levre basse prend la lumiere.
      pen.line(
        points.map((v, j) => (j % 2 ? v + 2 : v)),
        2,
        0xd8c9a0,
        'bas',
      );
      pen.line(points, 2, color, 'bas');
      pen.line(points.slice(0, 10), 4, color, 'bas');
      pen.line(points.slice(0, 6), 6.5, color, 'bas');
    }
  }
}

/** Duree des fissures d'une frappe, en ticks : moins que son repos. */
const CRACK_TICKS = 48;

/**
 * Le coup d'un boss, une fois parti. `u` : les ticks depuis son depart (negatif :
 * il arme encore, `ChargeRenderer` l'annonce).
 */
export function bossStrike(pen: Pen, c: BossCharge, u: number): void {
  if (u < 0) {
    return;
  }
  const { x, y } = c;
  const r = c.width / 2;
  pen.centerY = y;
  if (c.kind === ATTACK.CHARGE || c.kind === ATTACK.RUEE) {
    stampede(pen, c, u);
  } else if (c.kind === ATTACK.FRAPPE) {
    if (u < CRACK_TICKS) {
      pen.veil = 1 - clamp01((u - 30) / 18);
      cracks(pen, x, y, r, u / 5, 0x3a2c26);
      pen.veil = 1;
    }
    during(u, 0, 14, (k) => {
      shock(pen, x, y, r * easeOut(k), 13 * (1 - k), k, 'chaux', 1, 2);
      shock(pen, x, y, r * 0.65 * easeOut(k), 7 * (1 - k), k, 'fumee', 1, 5);
    });
    during(u, 1, 22, (k) => puffRing(pen, 'chaux', 20, x, y, r * 0.95, k, 1.3));
    during(u, 0, 24, (k) =>
      spray(pen, ['roc', 'cha'], 18, x, y, r * 0.9, 80, k, { seed: 8, s: 0.9 }),
    );
  } else if (c.kind === ATTACK.GIVRE) {
    frost(pen, x, y, r, u, attackOf(c.kind).active + FROST_TICKS);
  } else if (c.kind === ATTACK.SALVE) {
    const ring = u % SALVE_RING_TICKS;
    if (u < c.endTick - c.startTick) {
      pen.glow(x, y - 30, 120, 0x7ad8ff, 0.5 * (1 - ring / SALVE_RING_TICKS));
      during(ring, 0, 9, (k) => {
        shock(pen, x, y, 40 + 70 * easeOut(k), 6 * (1 - k), k, 'givre', 1, u - ring);
        puffRing(pen, 'givre', 10, x, y, 90, k, 0.9);
      });
    }
  } else if (c.kind === ATTACK.APPEL) {
    for (let i = 0; i < 3; i++) {
      during(u, i * 5, 16, (k) =>
        shock(pen, x, y, 50 + 210 * easeOut(k), 7 * (1 - k), k, 'or', 1, i + 1),
      );
    }
    during(u, 0, 18, (k) => puffRing(pen, 'encens', 14, x, y, r, k, 1.1));
  }
}

/** Le sol gele : la glace gagne le bord, des cristaux y poussent, puis se retirent. */
function frost(pen: Pen, x: number, y: number, r: number, u: number, life: number): void {
  if (u >= life) {
    return;
  }
  const worn = clamp01((u - life + 14) / 14);
  // Des plaques, du centre au bord : une seule tache etiree aurait des pixels trop gros.
  for (let i = 0; i < 9; i++) {
    const a = i * (TAU / 8);
    const d = i === 8 ? 0 : r * 0.63;
    const grow = clamp01((u - (i === 8 ? 0 : 3)) / 6);
    pen.soil('givre', x + Math.cos(a) * d, y + Math.sin(a) * d, r * 0.37, {
      grow,
      worn,
      alpha: 0.75,
      flip: i % 2 === 0,
    });
  }
  during(u, 0, 12, (k) => shock(pen, x, y, r * easeOut(k), 11 * (1 - k), k, 'givre'));
  during(u, 0, 20, (k) => puffRing(pen, 'givre', 18, x, y, r * 0.9, k, 1.2));
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * TAU + 0.25 * h1(i, 3);
    // Un cristal sur trois pousse dedans : le bord reste le plus lisible.
    const d = r * (i % 3 ? 0.95 : 0.45 + 0.25 * h1(3, i));
    const up = spring((u - 2 - 3 * (d / r)) / 14) * (1 - worn);
    pen.pose('crist', i % 4, x + Math.cos(a) * d, y + Math.sin(a) * d, {
      s: 0.75 + 0.35 * h1(i, 6),
      sy: up,
      flip: i % 2 === 0,
    });
  }
}

/** La charge : la terre vole de part et d'autre du couloir, la ou le boss vient de passer. */
function stampede(pen: Pen, c: BossCharge, u: number): void {
  const span = Math.max(1, c.endTick - c.startTick);
  const n = Math.round(c.length / 60);
  for (let i = 0; i < n; i++) {
    const at = ((i + 0.5) / n) * span;
    const d = ((i + 0.5) / n) * c.length;
    for (const side of [-1, 1]) {
      const off = side * c.width * (0.28 + 0.14 * h1(i, side + 2));
      const [px, py] = [c.x + c.dirX * d - c.dirY * off, c.y + c.dirY * d + c.dirX * off];
      during(u, at, 18, (k) => puff(pen, 'chaux', px, py, k, 1.3, { a: i }));
      during(u, at, 16, (k) =>
        spray(pen, ['roc'], 2, px, py, 34, 26, k, {
          seed: i + side,
          s: 0.6,
          from: Math.atan2(c.dirX * side, -c.dirY * side),
        }),
      );
    }
  }
}
