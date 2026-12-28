import { ELEMENT } from '@shared/elements';
import { WEAPONS } from '@shared/weapons';

import { headStrips, playClip } from './clips';
import { type Ramp, tone } from './particles';
import {
  bolt,
  clamp01,
  during,
  easeOut,
  h1,
  type Pen,
  type PoseOptions,
  puff,
  RAMP_OF,
  shock,
  smoke,
  spray,
  TAU,
} from './pen';

/**
 * Ce que les armes laissent a l'ecran, hors de leurs projectiles. **Ce sont les
 * animations des maquettes**, rejouees au tick pres (`clips.ts`) ; celles qui
 * suivent un rayon ou un point mobile sont reprises ici, trait pour trait.
 *
 * ⚠️ **Le bord dessine est le bord qui touche** : souffle, onde et aura
 * prennent le rayon que la simulation leur donne.
 */

/** Le venin n'a pas d'arme : ses bulles vertes. */
export const POISON = -1;

const BY_TINT = new Map(WEAPONS.map((w) => [w.look.tint, w.id]));
/** L'arme derriere une teinte : `assertWeaponLooks` garantit qu'elle est seule a la porter. */
export const weaponOfTint = (tint: number): number => BY_TINT.get(tint) ?? POISON;

/** La rampe de chaque arme : une arme neutre a la sienne, les autres prennent celle de leur element. */
const NEUTRAL: Readonly<Record<number, Ramp>> = {
  0: 'acier',
  1: 'sang',
  2: 'violet',
  5: 'rose',
  17: 'fumee',
};
export const rampOf = (weapon: number): Ramp =>
  (weapon === POISON ? 'vert' : NEUTRAL[weapon]) ??
  RAMP_OF[WEAPONS[weapon]?.element ?? ELEMENT.NEUTRE] ??
  'neutre';

/** Duree du plus long impact, puis du plus long souffle (la terre brulee de l'OEuf), en ticks. */
export const IMPACT_TICKS = 24;
const BLAST_TICKS: Readonly<Record<number, number>> = { 4: 150, 10: 60, 11: 16, 12: 70, 13: 27 };
export const blastTicks = (weapon: number): number => BLAST_TICKS[weapon] ?? 18;
const CLIP_OF: Readonly<Record<number, string>> = { 4: 's4', 12: 's12', 13: 's13' };

/** Les impacts qui suivent le sens du coup : on les tourne. */
const TURNS: ReadonlySet<number> = new Set([0, 1, 2, 5, 7, 8, 9, 16]);

/** Un coup : l'impact de l'arme `weapon`. */
export function impact(
  pen: Pen,
  weapon: number,
  x: number,
  y: number,
  u: number,
  power: number,
  seed: number,
): void {
  // Le coup eclaire ce qu'il touche : c'est la lumiere qui le fait sentir.
  if (u < 5) {
    pen.glow(x, y - 8, 34, tone(rampOf(weapon), 2), 0.55 * (1 - u / 5));
  }
  playClip(pen, weapon === POISON ? 'ip' : `i${weapon}`, u, x, y - 8, {
    s: 0.92 + 0.2 * clamp01(power / 60),
    a: TURNS.has(weapon) ? h1(seed, weapon) * TAU : 0,
  });
}

/** Un souffle : tout ce qui est dans `r` est touche, donc tout ce qui est dans `r` se voit. */
export function blast(pen: Pen, weapon: number, x: number, y: number, r: number, u: number): void {
  pen.centerY = y;
  const clip = CLIP_OF[weapon];
  if (weapon === 10) {
    strike(pen, x, y, r, u);
  } else if (weapon === 11) {
    // L'Encensoir : la vague d'encens part du porteur et roule jusqu'au bord.
    during(u, 0, 14, (k) => {
      const d = r * (0.18 + 0.74 * easeOut(k));
      for (let i = 0; i < 16; i++) {
        const a = ((i + 0.6 * h1(i, 2)) / 16) * TAU;
        const e = d * (0.86 + 0.14 * h1(i, 5));
        puff(pen, 'encens', x + Math.cos(a) * e, y + Math.sin(a) * e, k * 0.9, 1.15, {
          a: i,
          plane: 'bas',
        });
      }
    });
  } else if (weapon === 12) {
    playClip(pen, 's12', u, x, y, { s: r / 35, plane: u < 14 ? 'haut' : 'bas' });
  } else if (weapon === 13) {
    playClip(pen, 's13', u, x, y, { s: r / 60 });
  } else if (clip) {
    pen.soil('armeBrulure', x, y + 5, r * 0.88, {
      grow: Math.min(1, 0.4 + u / 7),
      worn: clamp01((u - 105) / 45),
    });
    if (u < 9) {
      pen.glow(x, y, r * 1.7, 0xff9a3c, 0.5 * (1 - u / 9));
    }
    playClip(pen, clip, u, x, y, { s: r / 70 });
    during(u, 0, 14, (k) => spray(pen, ['roc'], 8, x, y, r * 1.6, 28, k, { seed: 5, s: 0.6 }));
  } else {
    // Une arme a qui un bonus donne un souffle : un eclatement de sa matiere.
    const ramp = rampOf(weapon);
    during(u, 0, 12, (k) => shock(pen, x, y, r * easeOut(k), 5 * (1 - k), k, ramp));
    smoke(pen, 'e2', ramp, u / 18, x, y, { s: r / 48 });
  }
}

/** La foudre du Cor : l'eclair, l'eclatement au sol, la brulure qui fume. */
function strike(pen: Pen, x: number, y: number, r: number, u: number): void {
  if (u < 60) {
    pen.soil('armeBrulure', x, y, r * 0.98, {
      grow: Math.min(1, u / 5),
      worn: clamp01((u - 30) / 30),
    });
  }
  during(u, 0, 8, (k, v) => {
    const seed = Math.floor(x) + Math.floor(v / 2);
    bolt(pen, x + (h1(Math.floor(x), 1) - 0.5) * 60, y - 400, x, y, seed, 5.2 * (1 - k * 0.8), 13);
  });
  playClip(pen, 's10', 9 + u, x, y, { s: r / 35 });
}

/** La frappe s'annonce : un viseur a quatre coins se referme. `k` : le delai ecoule. */
export function strikeWarning(pen: Pen, x: number, y: number, r: number, k: number): void {
  pen.centerY = y;
  playClip(pen, 's10', Math.min(8, Math.floor(k * 9)), x, y, { s: r / 35, plane: 'bas' });
}

/** Longueur et demi-largeur du rayon dans la planche, en px monde. */
const RAY = { from: 14, length: 640, half: 26 } as const;
const RAY_TICKS = 17;

/**
 * Le Sceptre : pleine largeur des la premiere image, puis le trait gele et
 * tombe en eclats. `k` : l'age, de 0 a 1.
 */
export function beam(
  pen: Pen,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  width: number,
  k: number,
): void {
  const len = Math.hypot(bx - ax, by - ay);
  if (len < 4 || k >= 1) {
    return;
  }
  const a = Math.atan2(by - ay, bx - ax);
  const u = Math.floor(k * RAY_TICKS);
  const s = width / (2 * RAY.half);
  playClip(pen, 'ray', u, ax, ay - 8, { a, s: 1, sx: len / RAY.length, sy: s });
  playClip(pen, 'prisme', u, ax, ay - 8, { a });
}

/** La Foudre qui saute : un maillon par pas. `points` : `[x, y, x, y…]`. */
export function lightning(pen: Pen, points: readonly number[], u: number): void {
  for (let i = 2; i < points.length; i += 2) {
    const step = i / 2 - 1;
    const k = (u - step) / 8;
    if (k < 0) {
      break;
    }
    const [ax = 0, ay = 0, bx = 0, by = 0] = points.slice(i - 2, i + 2);
    if (k < 0.85) {
      const w = Math.max(1.4, 2.6 - step * 0.4) * (1 - k * 0.5);
      bolt(pen, ax, ay - 8, bx, by - 8, step * 7 + Math.floor(k * 4), w);
    }
    smoke(pen, 'e1', 'foudre', k, bx, by - 8, { s: 0.8, a: 1.571 * step });
  }
}

/** La Cloche : le front de l'onde est une file de bouffees qui roulent. */
export function wave(pen: Pen, x: number, y: number, r: number, max: number, t: number): void {
  pen.centerY = y;
  const k = clamp01(max > 0 ? r / max : 1);
  const q = clamp01((k - 0.7) / 0.3);
  if (t < 12) {
    smoke(pen, 'e2', 'chaux', t / 12, x, y - 6, { s: 1.04 });
  }
  if (q >= 1) {
    return;
  }
  const n = Math.max(9, Math.round((r * TAU) / 21));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + r * 0.004;
    const b = h1(i, 6);
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    smoke(pen, 'd2', 'chaux', Math.min(0.99, 0.1 + k * 0.22 + q * q * 0.68 + b * 0.08), px, py, {
      s: 0.8 + 0.4 * h1(i, 3),
      a: Math.floor(b * 4) * 1.571,
    });
    if (i % 2 && r > 26) {
      const d = r - 22;
      const c = a + 0.1;
      smoke(
        pen,
        'd1',
        'chaux',
        Math.min(0.99, 0.2 + k * 0.8),
        x + Math.cos(c) * d,
        y + Math.sin(c) * d,
      );
    }
  }
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * TAU + 0.2;
    const d = r * (0.55 + 0.2 * h1(i, 1));
    if (d > 20) {
      const from = d * 0.8;
      pen.line(
        [x + Math.cos(a) * from, y + Math.sin(a) * from, x + Math.cos(a) * d, y + Math.sin(a) * d],
        2.6 * (1 - q),
        tone('chaux', i % 3 ? 2 : 1),
        'bas',
      );
    }
  }
}

function head(pen: Pen, name: string, x: number, y: number, o: PoseOptions): void {
  for (const strip of headStrips(name)) {
    if (strip) {
      pen.strip(strip, x, y, o);
    }
  }
}

/** L'Encensoir : le bord bouillonne, l'encensoir tourne au bout de sa chaine. */
export function censer(pen: Pen, x: number, y: number, r: number, t: number): void {
  pen.centerY = y;
  // Le bord : un filet de braise d'ou montent des etincelles ; dedans, la chaleur.
  pen.glow(x, y, r * 1.15, 0xffa640, 0.16 + 0.04 * Math.sin(t * 0.26));
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU + t * 0.012;
    const arc = [0, 0.09, 0.18].flatMap((d) => [x + Math.cos(a + d) * r, y + Math.sin(a + d) * r]);
    pen.line(arc, 4, tone('encens', 3), 'bas');
    pen.line(arc, 2, tone('encens', i % 3 ? 1 : 0), 'bas');
  }
  for (let i = 0; i < 10; i++) {
    const life = t / 26 + h1(i, 8);
    const k = life % 1;
    const a = h1(i, Math.floor(life)) * TAU;
    pen.disc(x + Math.cos(a) * r, y + Math.sin(a) * r - 20 * k, 2 * (1 - k), tone('encens', 1));
  }
  const a = t * 0.16;
  const hx = x + Math.cos(a) * 32;
  const hy = y - 12 + Math.sin(a) * 20;
  for (let i = 0; i < 9; i++) {
    const q = i / 9;
    const px = x + (hx - x) * q;
    const py = y - 20 + (hy - y + 6) * q + 6 * Math.sin(q * Math.PI);
    pen.disc(px, py, 2, INK_CHAIN);
    pen.disc(px, py, 1.1, tone('or', i % 2 ? 1 : 2));
  }
  head(pen, 'encens', hx, hy, { a: Math.cos(a) * 0.5, plane: 'haut' });
  for (let i = 0; i < 6; i++) {
    const born = Math.floor(t / 3) * 3 - i * 3;
    const b = born * 0.16;
    const k = (t - born) / 20;
    puff(pen, 'encens', x + Math.cos(b) * 32, y - 14 + Math.sin(b) * 20 - 18 * k, k, 0.7, { a: i });
  }
}
const INK_CHAIN = 0x1b1a2e;

/** Duree d'une ride de l'Homoncule, en ticks. */
const RIPPLE = 12;

/** L'Homoncule court autour de son maitre ; a chaque pulsation il frappe le sol. `beat` : de 0 a 1. */
export function aura(
  pen: Pen,
  x: number,
  y: number,
  r: number,
  t: number,
  beat: number,
  pulse: number,
): void {
  pen.centerY = y;
  const a = t * 0.1;
  const hx = x + Math.cos(a) * r * 0.55;
  const hy = y + Math.sin(a) * r * 0.42;
  const up = Math.abs(Math.sin(beat * Math.PI)) * 15;
  const v = beat * pulse;
  during(v, 0, Math.min(RIPPLE, pulse), (k) => {
    shock(pen, x, y, r * easeOut(k), 5 * (1 - k), k, 'vif', 1, 3);
    shock(pen, x, y, r * 0.7 * easeOut(k), 2.5 * (1 - k), k, 'vif', 1, 8);
    smoke(pen, 'w', 'vif', k, hx, hy + 6, { s: 0.9 });
  });
  const edge: number[] = [];
  for (let i = 0; i <= 48; i++) {
    const s = (i / 48) * TAU;
    edge.push(x + Math.cos(s) * r, y + Math.sin(s) * r);
  }
  pen.line(edge, 3, tone('vif', 3), 'bas');
  pen.line(edge, 1.4, tone('vif', 1), 'bas');
  pen.oval(hx, hy + 11, 11 - up * 0.25, 4.6, 0x2b4a48, 'bas');
  for (let i = 1; i < 5; i++) {
    const b = a - i * 0.17;
    head(pen, 'goutte', x + Math.cos(b) * r * 0.55, y + Math.sin(b) * r * 0.42 + 9, {
      s: 1.1 - i * 0.18,
      a: b + 1.57,
    });
  }
  const q = v < 2 ? 0.75 : up > 8 ? 1.12 : 1;
  head(pen, 'hom', hx, hy - up, {
    sx: 2 - q,
    sy: q,
    flip: Math.cos(a + 1.57) < 0,
    plane: 'haut',
    z: hy,
  });
}

/** Ce qui sort du canon : un eclat, ou le cone du Tromblon. `u` : l'age du tir. */
export const MUZZLE_TICKS = 8;
export function muzzle(pen: Pen, weapon: number, x: number, y: number, a: number, u: number): void {
  if (weapon === 7) {
    playClip(pen, 'cone', u, x, y, { a });
  } else {
    smoke(pen, 'e1', rampOf(weapon), u / MUZZLE_TICKS, x, y, { s: 0.75, a });
  }
}
