import type forgeMeta from '../../assets/fx/forge.json';
import type solsMeta from '../../assets/fx/sols.json';
import type { Strip } from './clips';
import { type Ramp, SHEETS, type Sheet, tone } from './particles';

/**
 * Le crayon des effets : ce qu'une choregraphie sait poser, sans savoir sur
 * quoi. Deux crayons l'implementent — `PixiPen` dans la partie, `CanvasPen`
 * dans les loupes du guide —, donc le guide joue EXACTEMENT ce que le jeu joue.
 *
 * ⚠️ **Une choregraphie est une fonction pure de l'age de l'effet** (en ticks
 * de 30 par seconde) : pas d'etat, pas de particule vivante. On peut la
 * reprendre a n'importe quel instant, deux clients dessinent la meme image, et
 * un effet qui sort de l'ecran ne coute rien.
 *
 * Le trait est celui de Tiny Swords : contour nuit, aplats francs, deux texels
 * par px monde. Les fumees, les feux et les explosions viennent du pack.
 */

/** Un sprite de la forge : `assets/fx/forge.webp`. */
export type Sprite = keyof typeof forgeMeta;
/** Une tache au sol : `assets/fx/sols.webp`. */
export type Soil = keyof (typeof solsMeta)['sols'];

/**
 * Le plan d'un objet : `bas` derriere les corps (le sol, ce qui est plante
 * plus loin que l'effet), `haut` devant.
 */
export type Plane = 'bas' | 'haut';

export interface PoseOptions {
  /** Echelle, et ses deux axes : l'ecrasement et l'etirement. */
  s?: number;
  sx?: number;
  sy?: number;
  /** Rotation, en radians. */
  a?: number;
  /** Miroir horizontal. */
  flip?: boolean;
  /** Defaut : `bas` si le pied est plus haut a l'ecran que le centre de l'effet. */
  plane?: Plane;
  /** Hauteur de tri, defaut `y` : les morceaux d'un meme effet gardent leur ordre. */
  z?: number;
}

export interface SoilOptions {
  /** 0 a 1 : la tache s'etale. */
  grow?: number;
  /** 0 a 1 : la tache se retracte. */
  worn?: number;
  /** Ecrasement vertical, defaut 1 : la tache est deja dessinee en perspective. */
  squash?: number;
  flip?: boolean;
  /** Opacite, defaut 0,92 : une zone simple s'efface devant celle d'une reaction. */
  alpha?: number;
}

export interface Pen {
  /** Le centre de l'effet en cours : decide du plan des objets debout. */
  centerY: number;
  /** 0 a 1, defaut 1 : la presence de ce qui suit. Une reaction qui se repete s'efface. */
  veil: number;
  /** Un sprite, pose par son pied (ou son centre s'il vole). */
  pose(name: Sprite, frame: number, x: number, y: number, o?: PoseOptions): void;
  /** Une image d'une feuille de fumee ou de feu, par son centre. */
  fx(sheet: Sheet, ramp: Ramp, frame: number, x: number, y: number, o?: PoseOptions): void;
  /** Un morceau de `armes.webp`. */
  strip(strip: Strip, x: number, y: number, o?: PoseOptions): void;
  /** Une tache au sol, de rayon `r`. */
  soil(kind: Soil, x: number, y: number, r: number, o?: SoilOptions): void;
  /** Une lumiere ajoutee au decor : elle eclaire, elle ne dessine pas. */
  glow(x: number, y: number, r: number, color: number, alpha: number): void;
  /** Un rai de lumiere qui part de `(x, y)` vers `a`, s'evase et se perd. */
  ray(
    x: number,
    y: number,
    a: number,
    length: number,
    width: number,
    color: number,
    alpha: number,
  ): void;
  /** Un aplat, en points `[x, y, x, y…]`. */
  poly(points: readonly number[], color: number, plane?: Plane): void;
  line(points: readonly number[], width: number, color: number, plane?: Plane): void;
  disc(x: number, y: number, r: number, color: number, plane?: Plane): void;
  oval(x: number, y: number, rx: number, ry: number, color: number, plane?: Plane): void;
  /** Une icone du jeu (le sceau d'une reaction, une arme), `size` px de cote. */
  icon(name: string, x: number, y: number, size: number, angle?: number): void;
  /** Le rempart, son anneau et ses etendards : dessines a part (`rempart.webp`). */
  rampart(
    part: 'anneau' | 'lueur' | 'use',
    frame: number,
    x: number,
    y: number,
    tint?: number,
  ): void;
  pennant(frame: number, x: number, y: number, scale: number, angle: number): void;
}

export const TAU = Math.PI * 2;
export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Part vite, se pose doucement. */
export const easeOut = (k: number): number => 1 - (1 - k) ** 3;
/** Jaillit, depasse sa taille, se pose : la courbe de tout ce qui apparait. */
export function spring(k: number): number {
  const u = clamp01(k);
  return u <= 0 ? 0 : 1 - Math.exp(-5.5 * u) * Math.cos(u * 13);
}

/** Hachage stable dans [0, 1[ : l'aleatoire d'un effet, le meme chez tous. */
export function h1(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Joue `f(avancement, tick)` de `delay` a `delay + life`. */
export function during(
  u: number,
  delay: number,
  life: number,
  f: (k: number, u: number) => void,
): void {
  const t = u - delay;
  if (t >= 0 && t < life) {
    f(t / life, t);
  }
}

/* --- Les gestes communs ---------------------------------------------------- */

/** Un avancement de 0 a 1 sur toute une feuille. */
export function smoke(
  pen: Pen,
  sheet: Sheet,
  ramp: Ramp,
  k: number,
  x: number,
  y: number,
  o: PoseOptions = {},
): void {
  if (k >= 0 && k < 1) {
    pen.fx(sheet, ramp, Math.floor(k * SHEETS[sheet][2]), x, y, { plane: 'haut', ...o });
  }
}

/** Une bouffee : elle nait pleine, monte un peu, se fend, finit en miettes. */
export function puff(
  pen: Pen,
  ramp: Ramp,
  x: number,
  y: number,
  k: number,
  s = 1,
  o: PoseOptions = {},
): void {
  smoke(pen, 'd2', ramp, k < 0 ? k : 0.1 + k * 0.9, x, y - k * 5, {
    s,
    a: Math.floor((o.a ?? 0) * 3) * (TAU / 4),
    ...(o.plane ? { plane: o.plane } : {}),
  });
}

/** Une couronne de bouffees qui roulent vers l'exterieur. */
export function puffRing(
  pen: Pen,
  ramp: Ramp,
  count: number,
  x: number,
  y: number,
  r: number,
  k: number,
  s = 0.8,
): void {
  for (let i = 0; i < count && k >= 0 && k < 1; i++) {
    const a = (i / count) * TAU;
    const d = r * (0.35 + 0.65 * easeOut(k));
    const py = y + Math.sin(a) * d * 0.78;
    puff(pen, ramp, x + Math.cos(a) * d, py, k, s * (0.8 + 0.4 * h1(i, count)), {
      a: i,
      plane: py < y ? 'bas' : 'haut',
    });
  }
}

/** Un feu plante par son pied, `height` px de haut. */
export function flame(
  pen: Pen,
  x: number,
  y: number,
  height: number,
  t: number,
  plane?: Plane,
  ramp: Ramp = 'braise',
): void {
  if (height > 3) {
    // Dans sa case de 128, le feu fait 86 texels et pose a 46 sous le centre.
    const s = height / 43;
    pen.fx('feu', ramp, (Math.floor(t / 2.5) + Math.floor(Math.abs(x))) % 7, x, y - 23 * s, {
      s,
      z: y,
      flip: Math.floor(Math.abs(x)) % 2 === 0,
      plane: plane ?? (y < pen.centerY ? 'bas' : 'haut'),
    });
  }
}

/** Une gerbe de debris en cloche : chacun tourne, et rebondit une fois. */
export function spray(
  pen: Pen,
  names: readonly Sprite[],
  count: number,
  x: number,
  y: number,
  r: number,
  height: number,
  k: number,
  o: { seed?: number; s?: number; from?: number; spread?: number } = {},
): void {
  if (k < 0 || k >= 1) {
    return;
  }
  const sd = o.seed ?? 1;
  for (let i = 0; i < count; i++) {
    const a =
      o.from === undefined
        ? (i / count) * TAU + h1(i, sd) * 0.7
        : o.from + (h1(i, sd) - 0.5) * (o.spread ?? 2);
    const v = 0.45 + 0.65 * h1(sd, i);
    const u = k * (0.85 + 0.3 * h1(i, sd + 2));
    const lift =
      u < 0.7
        ? Math.sin((u / 0.7) * Math.PI) * height * (0.5 + 0.7 * h1(sd + 3, i))
        : Math.sin(((u - 0.7) / 0.3) * Math.PI) * height * 0.16;
    const d = r * v * easeOut(clamp01(u * 1.1));
    pen.pose(
      names[i % names.length] ?? 'cha',
      Math.floor(h1(i, sd + 5) * 12) % 3,
      x + Math.cos(a) * d,
      y + Math.sin(a) * d * 0.8 - Math.max(0, lift),
      {
        s: (o.s ?? 1) * (0.75 + 0.5 * h1(i, sd + 6)) * (k > 0.8 ? (1 - k) * 5 : 1),
        a: a + (h1(i, sd + 7) - 0.5) * 16 * Math.min(u, 0.85),
        plane: 'haut',
      },
    );
  }
}

/** Une ligne brisee de `n` segments. */
function zigzag(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  seed: number,
  amp: number,
  n: number,
): number[] {
  const p = [x0, y0];
  const dx = x1 - x0;
  const dy = y1 - y0;
  const l = Math.hypot(dx, dy) || 1;
  for (let i = 1; i < n; i++) {
    const k = i / n;
    const j = (h1(seed, i) - 0.5) * 2 * amp;
    p.push(x0 + dx * k - (dy / l) * j, y0 + dy * k + (dx / l) * j);
  }
  p.push(x1, y1);
  return p;
}

/** Un eclair : tronc a trois tons, branches qui se perdent. `seed` : une autre graine, un autre trace. */
export function bolt(
  pen: Pen,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  seed: number,
  w = 2,
  amp = 0,
  ramp: Ramp = 'foudre',
): void {
  const d = Math.hypot(x1 - x0, y1 - y0);
  if (d < 4 || w < 0.2) {
    return;
  }
  const n = Math.max(3, Math.round(d / 13));
  const p = zigzag(x0, y0, x1, y1, seed, amp || Math.min(12, d * 0.15), n);
  const a = Math.atan2(y1 - y0, x1 - x0);
  const twigs: number[][] = [];
  for (let i = 1; i < n; i++) {
    if (h1(seed, i + 40) > 0.6) {
      const side = h1(i, seed) > 0.5 ? 1 : -1;
      const l = 8 + 14 * h1(seed + 3, i);
      const b = a + side * (0.5 + 0.5 * h1(i + 7, seed));
      const bx = p[i * 2] ?? 0;
      const by = p[i * 2 + 1] ?? 0;
      twigs.push(zigzag(bx, by, bx + Math.cos(b) * l, by + Math.sin(b) * l, seed + i, 3, 3));
    }
  }
  pen.line(p, w * 1.9 + 2, INK);
  for (const t of twigs) {
    pen.line(t, w * 0.7 + 1.6, INK);
  }
  pen.line(p, w * 1.9, tone(ramp, 3));
  for (const t of twigs) {
    pen.line(t, w * 0.7, tone(ramp, 1));
  }
  pen.line(p, w * 1.2, tone(ramp, 1));
  pen.line(p, Math.max(0.8, w * 0.55), 0xffffff);
}

/** Le contour des formes. */
export const INK = 0x1b1a2e;

/** Une onde de choc : un ruban d'epaisseur inegale qui se casse. */
export function shock(
  pen: Pen,
  x: number,
  y: number,
  r: number,
  w: number,
  k: number,
  ramp: Ramp,
  sq = 1,
  seed = 1,
): void {
  if (w < 0.3 || r < 2 || k >= 1) {
    return;
  }
  const n = Math.max(10, Math.round(r / 5));
  const gap = clamp01((k - 0.35) * 1.5);
  for (let i = 0; i < n; i++) {
    if (h1(i, seed) < gap * 0.9) {
      continue;
    }
    const a = (i / n) * TAU;
    const b = a + (TAU / n) * (1.06 - gap * 0.4);
    const z = w * (0.65 + 0.7 * h1(seed, i));
    const arc = (q: number, width: number, color: number): void => {
      const pts: number[] = [];
      for (let j = 0; j <= 2; j++) {
        const t = a + ((b - a) * j) / 2;
        pts.push(x + Math.cos(t) * q, y + Math.sin(t) * q * sq);
      }
      pen.line(pts, width, color);
    };
    arc(r, z * 1.6, tone(ramp, 3));
    arc(r, z * 1.2, tone(ramp, 2));
    arc(r + z * 0.15, z * 0.6, tone(ramp, 1));
  }
}

/** La rampe de chaque element. */
export const RAMP_OF: Readonly<Record<number, Ramp>> = {
  0: 'neutre',
  1: 'braise',
  2: 'givre',
  3: 'foudre',
  4: 'poix',
  5: 'chaux',
  6: 'vif',
};
export const ORB_OF: Readonly<Record<number, Sprite>> = {
  1: 'orb1',
  2: 'orb2',
  3: 'orb3',
  4: 'orb4',
  5: 'orb5',
  6: 'orb6',
};
/** Teinte claire, franche et sombre de chaque element. */
export const ELEMENT_COLORS: Readonly<Record<number, readonly [number, number, number]>> = {
  0: [0xffffff, 0xd4edc2, 0x5d7f84],
  1: [0xffcf4a, 0xf98a32, 0xb8392c],
  2: [0xd8f6fb, 0x63b6dc, 0x3a78b0],
  3: [0xfff08a, 0xf7cb3c, 0xc98524],
  4: [0xdbb883, 0x8c6148, 0x38241f],
  5: [0xffffff, 0xf2e8cb, 0xa08a72],
  6: [0xc6c1f4, 0x938cd6, 0x5d57a0],
};
