import meta from '../../assets/fx/armes.json';
import type { Ramp, Sheet } from './particles';
import type { Pen, Plane } from './pen';

/**
 * Les animations d'armes, image par image : des formes dessinees
 * (`armes.webp`) et, entre leurs deux couches, les fumees du pack a poser
 * (`particles.ts`). Enregistrees depuis les maquettes, au tick pres.
 */

/** `[x, y, largeur, hauteur, decalage x, decalage y]`, en texels. */
export type Strip = readonly number[];

interface Clip {
  /** Ticks par image dessinee ; les fumees, elles, changent a chaque tick. */
  pas: number;
  b: (Strip | 0)[];
  f: (Strip | 0)[];
  c: number[][];
}
const CLIPS = meta.fx as unknown as Record<string, Clip>;
const HEADS = meta.tetes as unknown as Record<string, [Strip | 0, Strip | 0]>;

export const clipTicks = (name: string): number => CLIPS[name]?.c.length ?? 0;
export const headStrips = (name: string): readonly [Strip | 0, Strip | 0] => HEADS[name] ?? [0, 0];

/** Les couches d'une image : formes, fumees `[feuille, rampe, image, x, y, s, a, miroir, alpha]`, eclats. */
export interface ClipFrame {
  back: Strip | 0;
  front: Strip | 0;
  calls: readonly {
    sheet: Sheet;
    ramp: Ramp;
    frame: number;
    x: number;
    y: number;
    s: number;
    a: number;
    flip: boolean;
  }[];
}
const cache = new Map<string, ClipFrame>();
export function clipFrame(name: string, u: number): ClipFrame | null {
  const key = `${name}:${u}`;
  const known = cache.get(key);
  if (known) {
    return known;
  }
  const clip = CLIPS[name];
  const flat = clip?.c[u];
  if (!clip || !flat) {
    return null;
  }
  const at = Math.floor(u / clip.pas);
  const calls: ClipFrame['calls'][number][] = [];
  for (let i = 0; i < flat.length; i += 9) {
    const [sheet = 0, ramp = 0, frame = 0, x = 0, y = 0, s = 0, a = 0, flip = 1] = flat.slice(i);
    calls.push({
      sheet: meta.sheets[sheet] as Sheet,
      ramp: meta.ramps[ramp] as Ramp,
      frame,
      x: x / 2,
      y: y / 2,
      s: s / 50,
      a: a / 100,
      flip: flip < 0,
    });
  }
  const out: ClipFrame = { back: clip.b[at] ?? 0, front: clip.f[at] ?? 0, calls };
  cache.set(key, out);
  return out;
}

/** Joue l'image `u` d'un clip en `(x, y)`, tourne de `a`, a l'echelle `s`. */
export function playClip(
  pen: Pen,
  name: string,
  u: number,
  x: number,
  y: number,
  o: { a?: number; s?: number; sx?: number; sy?: number; ramp?: Ramp; plane?: Plane } = {},
): void {
  const f = clipFrame(name, Math.floor(u));
  if (!f) {
    return;
  }
  const { a = 0, s = 1, sx = 1, sy = 1, plane = 'haut' } = o;
  const cos = Math.cos(a) * s;
  const sin = Math.sin(a) * s;
  const z = y;
  if (f.back) {
    pen.strip(f.back, x, y, { a, s, sx, sy, plane, z });
  }
  for (const c of f.calls) {
    pen.fx(
      c.sheet,
      o.ramp ?? c.ramp,
      c.frame,
      x + c.x * cos - c.y * sin,
      y + c.x * sin + c.y * cos,
      {
        s: c.s * s,
        a: c.a + a,
        flip: c.flip,
        plane,
        z,
      },
    );
  }
  if (f.front) {
    pen.strip(f.front, x, y, { a, s, sx, sy, plane, z });
  }
}
