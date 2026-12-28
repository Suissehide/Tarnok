import { CONVOI_ESCORT_RADIUS, SIEGE_DEFEND_RADIUS } from '@shared/evenements';

import type { EventShape } from '../behavior-renderer';
import type { PathMark } from '../event-path';
import { clamp01, h1, INK, type Pen, puff, spray, TAU } from './pen';

/**
 * Les lieux des evenements, et la piste qui y mene. Memes regles que le reste
 * des effets : le bord dessine est le bord qui agit, le trait est celui des
 * monstres (`tools/gen_monsters.py`), et un lieu se voit de loin par son rai de
 * lumiere.
 *
 * `t` : une horloge en ticks de 30 par seconde. Rien n'a d'etat.
 */

const GOLD = 0xf7cb3c;
const PALE = 0xfff0a4;
/** Les zones au sol sont presque des cercles : voir `SOIL_ASPECT`. */
const SQUASH = 0.9;
const RED = 0xe0574c;

export interface SiteState {
  /** Un joueur vivant est dans le rayon. */
  active: boolean;
  /** Le chariot roule vers la gauche. */
  left?: boolean;
  /** Portee par un joueur, la relique flotte sans son eclat au sol. */
  carried?: boolean;
}

function arc(x: number, y: number, r: number, from: number, to: number): number[] {
  const n = Math.max(2, Math.ceil(((to - from) / TAU) * 48));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = from + ((to - from) * i) / n;
    out.push(x + Math.cos(a) * r, y + Math.sin(a) * r * SQUASH);
  }
  return out;
}

/** Le bord d'une zone a tenir : des tirets, pales quand elle est vide, or et tournants quand on y est. */
function edge(pen: Pen, x: number, y: number, r: number, t: number, active: boolean): void {
  const n = Math.round(r / 7);
  const turn = active ? t * 0.012 : 0;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + turn;
    const dash = arc(x, y, r, a, a + (TAU / n) * 0.56);
    pen.line(dash, active ? 6.5 : 5, INK, 'bas');
    pen.line(dash, active ? 3.4 : 2.2, active ? GOLD : 0xe6dfc8, 'bas');
  }
}

/** L'avancement, tout autour : un anneau plein qui se ferme depuis midi. */
function progress(pen: Pen, x: number, y: number, r: number, p: number): void {
  if (p <= 0) {
    return;
  }
  const ring = arc(x, y, r + 11, -TAU / 4, -TAU / 4 + TAU * Math.min(1, p));
  pen.line(ring, 10, INK, 'bas');
  pen.line(ring, 6, GOLD, 'bas');
  pen.line(ring, 2, PALE, 'bas');
}

/** Un rai qui monte : ce qui se voit d'abord, a l'autre bout de l'ecran. */
function beacon(pen: Pen, x: number, y: number, t: number, active: boolean): void {
  const breath = 0.8 + 0.2 * Math.sin(t * 0.09);
  pen.ray(x, y, -Math.PI / 2, 460, 92, GOLD, (active ? 0.24 : 0.42) * breath);
  pen.ray(x, y, -Math.PI / 2, 400, 34, 0xffffff, (active ? 0.14 : 0.3) * breath);
}

/** Les PV de ce qu'on protege : verts, or, rouges et tremblants. */
function health(pen: Pen, x: number, y: number, hp: number, t: number): void {
  const v = clamp01(hp);
  const px = x + (v < 0.35 ? Math.sin(t * 1.7) * 1.2 : 0);
  const bar = (w: number, h: number, color: number, dx = 0): void =>
    pen.poly(
      [px - 32 + dx, y - h, px - 32 + dx + w, y - h, px - 32 + dx + w, y + h, px - 32 + dx, y + h],
      color,
      'haut',
    );
  pen.poly([px - 35, y - 7, px + 35, y - 7, px + 35, y + 7, px - 35, y + 7], INK, 'haut');
  bar(64, 4, 0x4a3f4e);
  if (v > 0) {
    bar(64 * v, 4, v > 0.5 ? 0x57b455 : v > 0.35 ? 0xf2b63a : RED);
  }
}

export function eventSite(pen: Pen, s: EventShape, t: number, o: SiteState): void {
  const { x, y } = s;
  pen.centerY = y;
  const p = s.progress ?? 0;
  switch (s.kind) {
    case 'sceau': {
      pen.soil('evsceau', x, y, s.radius, { alpha: 1 });
      const lit = o.active ? 0.82 + 0.18 * Math.sin(t * 0.2) : 0.22 + 0.14 * Math.sin(t * 0.08);
      pen.soil('evsceaulu', x, y, s.radius, { alpha: lit });
      if (o.active) {
        pen.glow(x, y, s.radius * 1.15, GOLD, 0.3);
        for (let i = 0; i < 14; i++) {
          const q = (t * 0.018 + h1(i, 1)) % 1;
          const a = h1(i, 2) * TAU;
          const d = s.radius * (0.2 + 0.7 * h1(2, i));
          const px = x + Math.cos(a) * d;
          const py = y + Math.sin(a) * d * SQUASH - 34 * q;
          pen.line([px, py, px, py - 7 * (1 - q)], 1.6, i % 3 ? GOLD : 0xffffff, 'haut');
        }
      }
      progress(pen, x, y, s.radius, p);
      beacon(pen, x, y, t, o.active);
      return;
    }
    case 'forge': {
      pen.soil('evfoyer', x, y, s.radius, { alpha: 1 });
      edge(pen, x, y, s.radius, t, o.active);
      progress(pen, x, y, s.radius, p);
      beacon(pen, x - 4, y - 40, t, o.active);
      pen.pose('evfor', 0, x, y + 6, { plane: 'haut' });
      const hx = x - 18;
      pen.glow(hx, y - 4, 46, 0xff8a2c, 0.42 + 0.1 * Math.sin(t * 0.5));
      for (let i = 0; i < 3; i++) {
        const q = (t * 0.016 + i / 3) % 1;
        puff(pen, 'suie', hx + 10 * q * q, y - 52 - 34 * q, q, 0.4 + 0.3 * q, { a: i });
      }
      if (o.active) {
        // Le marteau tombe : une gerbe, puis on attend le coup suivant.
        const k = (t % 22) / 16;
        spray(pen, ['roc'], 5, x + 17, y - 26, 34, 24, k, { seed: Math.floor(t / 22), s: 0.35 });
        pen.glow(x + 17, y - 26, 36, 0xffd34a, 0.75 * Math.exp(-(t % 22) * 0.3));
      }
      return;
    }
    case 'chariot': {
      edge(pen, x, y, s.radius, t, o.active);
      pen.ray(x, y - 20, -Math.PI / 2, 380, 60, GOLD, o.active ? 0.14 : 0.34);
      pen.pose('evcha', o.active ? Math.floor(t / 4) % 4 : 0, x, y + 16, {
        plane: 'haut',
        ...(o.left ? { flip: true } : {}),
      });
      if (o.active) {
        for (let i = 0; i < 3; i++) {
          const q = (t * 0.04 + i / 3) % 1;
          puff(pen, 'chaux', x + (o.left ? 1 : -1) * (30 + 26 * q), y + 14, q, 0.45, { a: i });
        }
      }
      health(pen, x, y - 58, s.hp ?? 1, t);
      return;
    }
    case 'arrivee':
      pen.soil('evdalle', x, y, s.radius * 1.5, { alpha: 1 });
      beacon(pen, x, y, t, false);
      pen.pose('evarr', Math.floor(t / 4) % 6, x, y + 8, { plane: 'haut' });
      return;
    case 'totem': {
      edge(pen, x, y, SIEGE_DEFEND_RADIUS, t, o.active);
      progress(pen, x, y, SIEGE_DEFEND_RADIUS, p);
      beacon(pen, x, y - 30, t, o.active);
      const hp = s.hp ?? 1;
      const shake = hp < 0.35 ? Math.sin(t * 1.9) * 1.1 : 0;
      pen.pose(hp < 0.6 ? 'evtox' : 'evtot', Math.floor(t / 7) % 4, x + shake, y + 10, {
        plane: 'haut',
      });
      pen.glow(x, y - 4, 40, 0x6fd0c4, (o.active ? 0.5 : 0.28) + 0.1 * Math.sin(t * 0.2));
      health(pen, x, y - 88, hp, t);
      return;
    }
    case 'autel':
      pen.soil('evdalle', x, y, s.radius, { alpha: 1 });
      edge(pen, x, y, s.radius, t, false);
      progress(pen, x, y, s.radius, p);
      beacon(pen, x, y, t, false);
      pen.pose('evaut', 0, x, y + 10, { plane: 'haut' });
      pen.glow(x - 20, y - 34, 22, 0xffb23a, 0.4 + 0.1 * Math.sin(t * 0.7));
      pen.glow(x + 20, y - 34, 22, 0xffb23a, 0.4 + 0.1 * Math.sin(t * 0.6 + 2));
      return;
    case 'relique': {
      const lift = 4 * Math.sin(t * 0.12);
      if (!o.carried) {
        pen.oval(x, y + 16, 15, 6, 0x4c6a35, 'bas');
        for (let i = 0; i < 6; i++) {
          pen.ray(x, y - 8 + lift, t * 0.02 + (i / 6) * TAU, 62, 22, GOLD, 0.4);
        }
        beacon(pen, x, y, t, false);
      }
      pen.glow(x, y - 8 + lift, 44, GOLD, 0.5);
      pen.pose('evrel', Math.floor(t / 6) % 4, x, y - 8 + lift, {
        s: o.carried ? 0.72 : 1,
        plane: 'haut',
      });
      return;
    }
  }
}

/** Une proie : la cible flotte au-dessus d'elle. */
export function preyMark(pen: Pen, x: number, y: number, t: number): void {
  pen.pose('evpro', Math.floor(t / 5) % 4, x, y - 74 - 3 * Math.sin(t * 0.18), { plane: 'haut' });
}

/** Le porteur de lanterne, dans la nuit. */
export function lantern(pen: Pen, x: number, y: number, t: number): void {
  const ly = y - 62 - 2 * Math.sin(t * 0.1);
  pen.glow(x, ly, 74, 0xffb23a, 0.6 + 0.08 * Math.sin(t * 0.7));
  pen.pose('evlan', Math.floor(t / 6) % 4, x, ly, { s: 0.9, plane: 'haut' });
}

/** La piste : des chevrons qui coulent vers le but, francs pres du joueur, perdus au loin. */
export function trail(pen: Pen, marks: readonly PathMark[], reach: number, hot: boolean): void {
  for (const m of marks) {
    const near = clamp01((m.d - 56) / 40);
    const k = near * clamp01((reach - m.d) / (reach * 0.55));
    if (k < 0.06) {
      continue;
    }
    const c = Math.cos(m.angle);
    const s = Math.sin(m.angle);
    const at = (f: number, side: number): number[] => [
      m.x + c * f - s * side,
      m.y + (s * f + c * side) * SQUASH,
    ];
    const z = 0.55 + 0.45 * k;
    const chevron = (g: number): number[] => [
      ...at((9 + g) * z, 0),
      ...at((-5 - g) * z, (-11 - g) * z),
      ...at((-11 - g) * z, (-7 - g * 0.6) * z),
      ...at((-1 - g * 0.8) * z, 0),
      ...at((-11 - g) * z, (7 + g * 0.6) * z),
      ...at((-5 - g) * z, (11 + g) * z),
    ];
    pen.poly(chevron(2.6), INK, 'bas');
    pen.poly(chevron(0), hot ? RED : k > 0.6 ? PALE : GOLD, 'bas');
  }
}

/** Le rayon qui dit « tu y es », par forme : sert a allumer le lieu. */
export function activeRadius(s: EventShape): number {
  return s.kind === 'chariot' ? CONVOI_ESCORT_RADIUS : s.radius;
}
