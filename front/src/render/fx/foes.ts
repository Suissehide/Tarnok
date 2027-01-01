import { archetypeOf } from '@shared/archetypes';
import {
  ATTACK,
  aimPoint,
  airborneAt,
  attackOf,
  type BossCharge,
  chargeProgressAt,
  FROST_TICKS,
  missileAt,
  ROCHER_STEP_PX,
  SALVE_RING_TICKS,
  strikesOf,
} from '@shared/boss';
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
  type Plane,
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

/** Le tick ou le corps d'un boss cede, et celui ou il n'en reste rien. */
const BOSS_FALL_BREAK = 18;
const BOSS_FALL_GONE = 28;

/** Le corps d'un boss qui tombe : il tremble, blanchit, puis s'affaisse sur ses pieds. */
export function bossFallPose(u: number): {
  dx: number;
  sx: number;
  sy: number;
  alpha: number;
  /** 0 a 1 : une seule montee, jamais un clignotement. */
  white: number;
} {
  const k = clamp01((u - BOSS_FALL_BREAK) / (BOSS_FALL_GONE - BOSS_FALL_BREAK));
  const shudder = u < BOSS_FALL_BREAK ? 2 + Math.floor(u / 6) : 0;
  return {
    dx: Math.floor(u / 2) % 2 ? shudder : -shudder,
    sx: 1 + 0.3 * k,
    sy: 1 - 0.85 * k * k,
    alpha: 1 - clamp01((k - 0.5) * 2),
    white: clamp01(u / BOSS_FALL_BREAK),
  };
}

/** Un boss tombe : de la poussiere lui echappe, puis le choc, la couronne de fumee et les debris. */
export function bossFall(pen: Pen, x: number, y: number, u: number): void {
  pen.centerY = y;
  const feet = y + 58;
  for (let i = 0; i < 6; i++) {
    const [px, py] = [x + (h1(i, 3) - 0.5) * 150, y + (h1(3, i) - 0.5) * 130];
    during(u, i * 3, 14, (k) => puff(pen, 'fumee', px, py, k, 1.1, { a: i, plane: 'haut' }));
  }
  const v = u - BOSS_FALL_BREAK;
  if (v < 0) {
    return;
  }
  if (v < 10) {
    pen.glow(x, feet - 30, 230, 0xffe27a, 0.5 * (1 - v / 10));
  }
  during(v, 0, 16, (k) => shock(pen, x, feet, 190 * easeOut(k), 11 * (1 - k), k, 'or', 0.6));
  during(v, 1, 26, (k) => puffRing(pen, 'fumee', 14, x, feet, 150, k, 1.7));
  during(v, 5, 24, (k) => puffRing(pen, 'fumee', 7, x, feet - 20, 70, k, 2));
  during(v, 0, 24, (k) => spray(pen, ['roc', 'cha'], 14, x, feet, 160, 90, k, { seed: 5 }));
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

/** Un petit crane d'os, `w` px de large, pose par son centre, cerne du vert des morts. */
function skull(pen: Pen, x: number, y: number, w: number, plane: Plane): void {
  const r = w / 2;
  const jaw = (d: number, color: number): void =>
    pen.poly(
      [
        x - r * 0.62 - d,
        y + r * 0.4,
        x + r * 0.62 + d,
        y + r * 0.4,
        x + r * 0.62 + d,
        y + r * 1.35 + d,
        x - r * 0.62 - d,
        y + r * 1.35 + d,
      ],
      color,
      plane,
    );
  pen.disc(x, y, r + 3.5, tone('vert', 2), plane);
  jaw(3.5, tone('vert', 2));
  pen.disc(x, y, r + 1.5, INK, plane);
  jaw(1.5, INK);
  pen.disc(x, y, r, 0xf2ead0, plane);
  jaw(0, 0xf2ead0);
  for (const side of [-1, 1]) {
    pen.disc(x + side * r * 0.42, y + r * 0.12, r * 0.3, INK, plane);
  }
  pen.line([x, y + r * 0.85, x, y + r * 1.35], 1.5, INK, plane);
}

/**
 * La terre des morts : des cranes et des feux verts plantes sur le bord.
 * Le meme crane marque chaque monstre concerne (`deathMark`) et sort de terre
 * quand il se releve (`raise`) : un seul signe pour toute la mecanique.
 */
export function graveRing(pen: Pen, x: number, y: number, r: number, t: number): void {
  pen.centerY = y;
  // Un crane sur deux, un feu sur deux : le feu passerait devant l'os.
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU + 0.3;
    const [px, py] = [x + Math.cos(a) * r, y + Math.sin(a) * r];
    if (i % 2) {
      flame(pen, px, py + 2, 22 + 5 * Math.sin(t / 9 + i * 2), t + i * 5, 'bas', 'vert');
    } else {
      skull(pen, px, py, 15, 'bas');
    }
  }
}

/** Au-dela, les monstres d'une zone ne portent plus leur marque. */
export const MARKS_DRAWN = 24;
/** Deux marques ne se posent pas plus pres, en px. */
export const MARK_SPACING = 34;

/** Ce monstre-la se relevera s'il meurt ici : un crane flotte au-dessus de lui. */
export function deathMark(pen: Pen, x: number, y: number, t: number): void {
  const top = y - 52 + 2.5 * Math.sin(t / 11);
  skull(pen, x, top, 13, 'haut');
}

/** L'aura du chaman couvre ce monstre-la : un petit ecu violet au-dessus de lui. */
export function wardMark(pen: Pen, x: number, y: number, t: number): void {
  const top = y - 54 + 2.5 * Math.sin(t / 11);
  const shield = (r: number, color: number): void =>
    pen.poly(
      [
        [-1, -0.8],
        [0, -1.05],
        [1, -0.8],
        [0.9, 0.3],
        [0, 1.25],
        [-0.9, 0.3],
      ].flatMap(([dx = 0, dy = 0]) => [x + dx * r, top + dy * r]),
      color,
      'haut',
    );
  shield(11, tone('violet', 1));
  shield(9, INK);
  shield(7, tone('violet', 2));
  // La moitie eclairee, comme sur un ecu bombe.
  pen.poly(
    [x, top - 7.3, x - 7, top - 5.6, x - 6.3, top + 2.1, x, top + 8.7],
    tone('violet', 1),
    'haut',
  );
}

/** Duree de la releve, en ticks : celle de `RAISE_FLASH_MS`. */
const RAISE_TICKS = 24;

/**
 * La releve : le feu vert court de la torche (`from`) jusqu'au mort, et un
 * crane sort de terre. `from` est nul si le necromancien vient de tomber.
 */
export function raise(
  pen: Pen,
  x: number,
  y: number,
  from: { x: number; y: number } | null,
  u: number,
): void {
  pen.centerY = y;
  if (from) {
    during(u, 0, RAISE_TICKS, (k) => {
      const [x0, y0] = [from.x, from.y - 30];
      const points: number[] = [];
      for (let i = 0; i <= 14; i++) {
        const p = i / 14;
        const wave = 9 * Math.sin(Math.PI * p) * Math.sin(p * 9 - u * 0.7);
        points.push(x0 + (x - x0) * p, y0 + (y - y0) * p - 34 * Math.sin(Math.PI * p) + wave);
      }
      pen.line(points, 9 * (1 - k), tone('vert', 3), 'haut');
      pen.line(points, 4.5 * (1 - k), tone('vert', 1), 'haut');
    });
  }
  during(u, 0, 14, (k) => shock(pen, x, y, 10 + 44 * easeOut(k), 7 * (1 - k), k, 'vert'));
  during(u, 0, RAISE_TICKS, (k, v) => {
    const fade = clamp01((1 - k) * 3);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + 0.4;
      const height = (30 + 14 * h1(i, 4)) * fade;
      flame(pen, x + Math.cos(a) * 30, y + Math.sin(a) * 18, height, v + i * 4, undefined, 'vert');
    }
    skull(pen, x, y - 58 * spring(k * 1.4), 24 * fade, 'haut');
  });
  during(u, 0, 16, (k) => spray(pen, ['cha'], 6, x, y, 44, 30, k, { seed: 5, s: 0.4 }));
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

/** Ce que la terre ouverte d'un coup met a se refermer, en ticks : moins que le repos du boss. */
const SCAR_TICKS = 50;

/**
 * Le sol qui cede sous un coup : un trou aux bords souleves, des dalles dressees
 * autour, des fissures jusqu'au rayon EXACT `r`, puis la poussiere. `u` : les
 * ticks depuis l'impact, `pit` : la taille du trou, petit sous le boss lui-meme. La meme terre pour la massue, le seisme et le bond.
 */
function crater(pen: Pen, x: number, y: number, r: number, u: number, seed = 1, pit = 1): void {
  if (u < 0 || u >= SCAR_TICKS) {
    return;
  }
  pen.centerY = y;
  pen.veil = 1 - clamp01((u - SCAR_TICKS + 16) / 16);
  const open = easeOut(clamp01((u + 1) / 5));
  cracks(pen, x, y, r, (u + 2) / 5, 0x3a2622);
  const hole = (q: number, dy: number, color: number): void => {
    const points: number[] = [];
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * TAU;
      const d = r * q * pit * open * (0.86 + 0.28 * h1(i, seed));
      points.push(x + Math.cos(a) * d, y + dy + Math.sin(a) * d * 0.86);
    }
    pen.poly(points, color, 'bas');
  };
  hole(0.5, 4, 0xd8b98a);
  hole(0.49, 0, 0x7a5238);
  hole(0.4, 3, 0x4a3029);
  hole(0.27, 6, 0x2c1e24);
  // Les dalles : une face claire, une tranche sombre, dressees vers l'exterieur.
  const n = Math.max(7, Math.round(r / 17));
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.3 * h1(seed, i)) / n) * TAU;
    const up = spring(clamp01((u - 1) / 12));
    const d = r * (0.52 + 0.07 * h1(i, seed + 4));
    const w = r * (0.1 + 0.05 * h1(i, seed + 2));
    const h = r * (0.13 + 0.08 * h1(seed + 1, i)) * up;
    const [px, py] = [x + Math.cos(a) * d, y + Math.sin(a) * d * 0.86];
    const [tx, ty] = [-Math.sin(a) * w, Math.cos(a) * w * 0.86];
    const [ox, oy] = [Math.cos(a) * h * 0.7, Math.sin(a) * h * 0.4 - h];
    const slab = (g: number, color: number, lean = 1): void =>
      pen.poly(
        [
          px - tx - g,
          py - ty + g,
          px + tx + g,
          py + ty + g,
          px + tx * 0.7 + ox * lean + g,
          py + ty * 0.7 + oy * lean - g,
          px - tx * 0.8 + ox * lean - g,
          py - ty * 0.8 + oy * lean - g,
        ],
        color,
        'bas',
      );
    slab(2.5, INK);
    slab(0, 0x6b4636);
    slab(-1.5, i % 3 ? 0xa97a52 : 0xc4976a, 0.94);
  }
  pen.veil = 1;
  during(u, 0, 14, (k) => {
    shock(pen, x, y, r * easeOut(k), 4 + 0.045 * r * (1 - k), k, 'chaux', 1, seed + 1);
  });
  const many = r > 110 ? 1 : 0.5;
  during(u, 1, 22, (k) => puffRing(pen, 'chaux', 20 * many, x, y, r * 0.95, k, 0.8 + r / 480));
  during(u, 0, 24, (k) =>
    spray(pen, ['roc', 'cha'], 18 * many, x, y, r * 0.9, 90 * many, k, { seed, s: 0.9 }),
  );
}

/** Une orniere labouree de `from` a `to` px de l'origine : la terre ouverte, ses deux levres. */
function furrow(
  pen: Pen,
  c: BossCharge,
  side: number,
  width: number,
  from: number,
  to: number,
): void {
  const n = Math.max(1, Math.ceil((to - from) / 24));
  const edge = (w: number, dy: number, color: number): void => {
    const [left, right]: [number[], number[]] = [[], []];
    for (let i = 0; i <= n; i++) {
      const d = from + ((to - from) * i) / n;
      // Elle s'affine a ses deux bouts, et ses bords ne sont jamais droits.
      const taper = Math.min(1, (i + 0.4) / 2, (n - i + 0.4) / 2);
      const q = w * taper * (0.75 + 0.5 * h1(Math.round(d / 24), side + 9));
      for (const [list, s] of [
        [left, side - q],
        [right, side + q],
      ] as const) {
        list.push(c.x + c.dirX * d - c.dirY * s, c.y + c.dirY * d + c.dirX * s + dy);
      }
    }
    const back: number[] = [];
    for (let i = right.length - 2; i >= 0; i -= 2) {
      back.push(right[i] ?? 0, right[i + 1] ?? 0);
    }
    pen.poly([...left, ...back], color, 'bas');
  };
  edge(width * 1.35, 3, 0xd8b98a);
  edge(width * 1.2, 0, 0x7a5238);
  edge(width * 0.7, 1, 0x3f2a28);
}

/** Le clip du troll ou de l'ours joue son lancer pendant ces ticks-la, puis attend. */
const THROW_TICKS = 10;

/** Le projectile est parti : le boss attend, il ne rejoue pas son lancer en boucle. */
export function weaponAwayAt(c: BossCharge, tick: number): boolean {
  return tick > c.startTick + THROW_TICKS && missileAt(c, tick) !== null;
}

/** La hauteur de l'ours au-dessus de sa place, en px : son bond. */
export function leapHeight(c: BossCharge, tick: number): number {
  return airborneAt(c, tick) ? 190 * Math.sin(chargeProgressAt(c, tick) * Math.PI) : 0;
}

/**
 * Le coup d'un boss. `u` : les ticks depuis son depart (negatif : il arme
 * encore ; `ChargeRenderer` l'annonce au sol, et ici on voit ce qu'il souleve).
 */
export function bossStrike(pen: Pen, c: BossCharge, u: number): void {
  const { x, y } = c;
  const r = c.width / 2;
  pen.centerY = y;
  if (c.kind === ATTACK.ROCHER) {
    boulder(pen, c, u);
  }
  if (u < 0) {
    return;
  }
  const tick = c.startTick + u;
  if (c.kind === ATTACK.CHARGE || c.kind === ATTACK.RUEE) {
    stampede(pen, c, u);
  } else if (c.kind === ATTACK.FRAPPE) {
    crater(pen, x, y, r, u, 8, 0.6);
  } else if (c.kind === ATTACK.SEISME) {
    during(u, 0, 16, (k) => puffRing(pen, 'chaux', 12, x, y + 40, 90, k, 1.1));
    for (const [i, s] of strikesOf(c).entries()) {
      crater(pen, s.x, s.y, s.r, tick - s.at, i + 2);
    }
  } else if (c.kind === ATTACK.GOURDIN) {
    thrownClub(pen, c, tick, u);
  } else if (c.kind === ATTACK.MARTEAU) {
    thrownHammer(pen, c, tick);
  } else if (c.kind === ATTACK.PLUIE) {
    for (const [i, s] of strikesOf(c).entries()) {
      icicle(pen, s.x, s.y, s.r, tick - s.at, i);
    }
  } else if (c.kind === ATTACK.BOND) {
    const t = chargeProgressAt(c, tick);
    during(u, 0, 18, (k) => puffRing(pen, 'chaux', 14, x, y + 40, 100, k, 1.3));
    if (airborneAt(c, tick)) {
      // L'ombre suit l'ours au sol : elle dit ou il va retomber.
      const [sx, sy] = [x + c.dirX * c.length * t, y + c.dirY * c.length * t];
      const q = 1 - 0.45 * Math.sin(t * Math.PI);
      pen.oval(sx, sy + 40, 78 * q, 32 * q, 0x2c3428, 'bas');
    }
    const at = aimPoint(c);
    crater(pen, at.x, at.y, r, tick - c.endTick, 5);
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

/** La charge : deux ornieres s'ouvrent derriere le boss, la terre en gicle, puis il derape. */
function stampede(pen: Pen, c: BossCharge, u: number): void {
  const span = Math.max(1, c.endTick - c.startTick);
  const life = span + SCAR_TICKS;
  if (u >= life) {
    return;
  }
  const run = clamp01(u / span) * c.length;
  if (run > 30) {
    pen.veil = 1 - clamp01((u - life + 16) / 16);
    for (const side of [-1, 1]) {
      furrow(pen, c, side * c.width * 0.27, c.width * 0.07, 0, run);
    }
    pen.veil = 1;
  }
  const n = Math.round(c.length / 55);
  for (let i = 0; i < n; i++) {
    const k0 = (i + 0.5) / n;
    for (const side of [-1, 1]) {
      const off = side * c.width * (0.3 + 0.16 * h1(i, side + 2));
      const d = k0 * c.length;
      const [px, py] = [c.x + c.dirX * d - c.dirY * off, c.y + c.dirY * d + c.dirX * off];
      during(u, k0 * span, 20, (k) => puff(pen, 'chaux', px, py, k, 1.5, { a: i }));
      during(u, k0 * span, 18, (k) =>
        spray(pen, ['cha', 'roc'], 3, px, py, 46, 40, k, {
          seed: i + side,
          s: 0.75,
          from: Math.atan2(c.dirX * side, -c.dirY * side),
        }),
      );
    }
  }
  // Le derapage, au bout de sa course.
  const [ex, ey] = [c.x + c.dirX * c.length, c.y + c.dirY * c.length];
  during(u, span, 14, (k) => shock(pen, ex, ey, 110 * easeOut(k), 9 * (1 - k), k, 'chaux', 1, 3));
  during(u, span, 22, (k) => puffRing(pen, 'chaux', 12, ex, ey, 110, k, 1.5));
}

/** Le gourdin du troll tournoie le long du couloir, racle la terre, et revient dans sa main. */
function thrownClub(pen: Pen, c: BossCharge, tick: number, u: number): void {
  during(u, 0, 14, (k) => puffRing(pen, 'chaux', 9, c.x, c.y + 30, 70, k, 1));
  for (let back = 15; back >= 3; back -= 3) {
    const was = missileAt(c, tick - back);
    if (was) {
      puff(pen, 'chaux', was.x, was.y + 30, back / 18, 1, { a: tick - back, plane: 'bas' });
    }
  }
  const m = missileAt(c, tick);
  if (!m) {
    during(tick, c.endTick + 1, 12, (k) => puffRing(pen, 'chaux', 8, c.x, c.y, 60, k, 0.9));
    return;
  }
  const a = u * 0.62;
  pen.oval(m.x, m.y + 34, 44, 17, 0x2c3428, 'bas');
  // Le souffle de la rotation : deux arcs derriere la tete.
  for (const [q, w, color] of [
    [72, 9, 0x8f5f45],
    [72, 4, 0xe2bf8c],
    [57, 3, 0xc99565],
  ] as const) {
    const arc: number[] = [];
    for (let j = 0; j <= 9; j++) {
      const b = a - 0.25 - j * 0.16;
      arc.push(m.x + Math.cos(b) * q, m.y + Math.sin(b) * q);
    }
    pen.line(arc, w, color, 'haut');
  }
  pen.pose('gourdin', 0, m.x, m.y, { a, s: 1.5, plane: 'haut' });
}

/** Le marteau du minotaure vole en cloche, s'abat, et le sol gele autour de lui. */
function thrownHammer(pen: Pen, c: BossCharge, tick: number): void {
  const at = aimPoint(c);
  const t = chargeProgressAt(c, tick);
  const fallen = tick - c.endTick;
  if (fallen < 0) {
    const [x, y] = [c.x + (at.x - c.x) * t, c.y + (at.y - c.y) * t];
    pen.oval(x, y + 20, 26 + 22 * t, 11 + 9 * t, 0x2c3428, 'bas');
    const height = Math.sin(t * Math.PI) * 230;
    // Il tombe tete en bas.
    const a = Math.PI / 2 - (1 - t) * 13;
    pen.pose('marteau', 0, x, y - height, { a, s: 1.3, plane: 'haut' });
    return;
  }
  pen.centerY = at.y;
  frost(pen, at.x, at.y, c.width / 2, fallen, FROST_TICKS);
  during(fallen, 0, 22, (k) =>
    spray(pen, ['esq', 'roc'], 16, at.x, at.y, 130, 90, k, { seed: 4, s: 0.8 }),
  );
  if (fallen < 26) {
    // Plante dans la glace, puis il s'y enfonce.
    const sunk = clamp01((fallen - 18) / 8);
    pen.pose('marteau', 0, at.x, at.y - 24 + 26 * sunk, {
      a: Math.PI / 2 + 0.16,
      s: 1.3 * (1 - sunk),
      plane: 'haut',
    });
  }
}

/** Un bloc de glace tombe (`u` < 0), eclate au tick 0, et ses eclats fondent. */
function icicle(pen: Pen, x: number, y: number, r: number, u: number, seed: number): void {
  const fall = 11;
  if (u < -fall || u > 40) {
    return;
  }
  pen.centerY = y;
  if (u < 0) {
    const k = 1 + u / fall;
    pen.oval(x, y, 10 + 24 * k, 5 + 11 * k, 0x2c3428, 'bas');
    pen.pose('crist', 3, x, y - 50 - 420 * (1 - k * k), { a: Math.PI, s: 2, plane: 'haut' });
    return;
  }
  const worn = clamp01((u - 26) / 14);
  pen.soil('givre', x, y, r * 0.8, { grow: clamp01((u + 1) / 4), worn, flip: seed % 2 === 0 });
  during(u, 0, 12, (k) => shock(pen, x, y, r * easeOut(k), 8 * (1 - k), k, 'givre', 1, seed + 1));
  during(u, 0, 18, (k) => puffRing(pen, 'givre', 9, x, y, r * 0.9, k, 0.9));
  during(u, 0, 20, (k) => spray(pen, ['esq'], 9, x, y, r, 70, k, { seed: seed + 3, s: 0.7 }));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + seed;
    const d = r * 0.42;
    pen.pose('crist', i % 3, x + Math.cos(a) * d, y + Math.sin(a) * d, {
      s: 0.6 + 0.35 * h1(i, seed),
      sy: spring((u + 1) / 12) * (1 - worn),
      flip: i % 2 === 0,
    });
  }
}

/** L'ours arrache un rocher (`u` < 0), le lance : il roule, laboure, et se brise. */
function boulder(pen: Pen, c: BossCharge, u: number): void {
  if (u <= 0) {
    const k = clamp01(1 + u / (c.startTick - c.windupTick));
    const up = easeOut(clamp01(k * 1.6));
    during(k * 30, 0, 18, (q) => puffRing(pen, 'chaux', 10, c.x, c.y + 40, 80, q, 1.1));
    during(k * 30, 0, 20, (q) =>
      spray(pen, ['cha'], 8, c.x, c.y + 30, 80, 70, q, { seed: 2, s: 0.8 }),
    );
    pen.pose('rocher', 0, c.x, c.y + 30 - 130 * up, { s: 1.15 * up, plane: 'haut' });
    return;
  }
  const end = Math.floor(c.length / ROCHER_STEP_PX);
  const run = Math.min(u * ROCHER_STEP_PX, c.length);
  if (u < end + 30) {
    pen.veil = 1 - clamp01((u - end - 14) / 16);
    furrow(pen, c, 0, 15, 40, Math.max(41, run));
    pen.veil = 1;
  }
  for (let back = 2; back <= 14; back += 3) {
    const d = (u - back) * ROCHER_STEP_PX;
    if (d > 0 && d < c.length) {
      const off = (h1(u - back, 3) - 0.5) * 50;
      puff(
        pen,
        'chaux',
        c.x + c.dirX * d - c.dirY * off,
        c.y + c.dirY * d + c.dirX * off + 20,
        back / 16,
        1.2,
        {
          a: u - back,
          plane: 'bas',
        },
      );
    }
  }
  const m = u <= end ? missileAt(c, c.startTick + u) : null;
  if (m) {
    pen.oval(m.x, m.y + 36, 50, 20, 0x2c3428, 'bas');
    const hop = Math.abs(Math.sin(u * 0.45)) * 9;
    const a = (run / 50) * (c.dirX < 0 ? -1 : 1);
    pen.pose('rocher', 0, m.x, m.y - hop, { a, s: 1.2, plane: 'haut' });
    return;
  }
  const [x, y] = [c.x + c.dirX * c.length, c.y + c.dirY * c.length];
  during(u, end, 14, (k) => shock(pen, x, y, 90 * easeOut(k), 9 * (1 - k), k, 'fumee', 1, 6));
  during(u, end, 22, (k) => puffRing(pen, 'fumee', 11, x, y, 90, k, 1.3));
  during(u, end, 26, (k) => spray(pen, ['roc'], 18, x, y, 110, 90, k, { seed: 7, s: 1.2 }));
}
