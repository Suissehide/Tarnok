import { FLOWFIELD_CELL, MAP_SIZE } from '@shared/constants';
import { FlowField } from '@shared/flowfield';
import { applyObstacles } from '@shared/worldmap';

/**
 * Le chemin PRATICABLE jusqu'a un evenement : par les escaliers, autour de
 * l'eau et des falaises. Une fleche droite envoyait le joueur contre un mur.
 *
 * ⚠️ Un champ a lui, jamais ceux de la simulation : le recalculer ne touche ni
 * la horde ni la prediction. Un parcours en largeur de 94 x 94 cellules,
 * seulement quand le but change de cellule, et au plus quatre fois par seconde
 * (une proie court).
 */

/** Jusqu'ou la piste se dessine devant le joueur, en px monde. */
export const PATH_REACH = 640;
const REFRESH_MS = 250;

export interface Trail {
  points: number[];
  length: number;
}

export class EventPath {
  #field: FlowField | null = null;
  #cell = -1;
  #atMs = Number.NEGATIVE_INFINITY;

  setMap(mask: Uint8Array, walls: Uint8Array): void {
    this.#field = new FlowField(MAP_SIZE, FLOWFIELD_CELL);
    applyObstacles(this.#field, mask, walls);
    this.#cell = -1;
  }

  /**
   * La piste, du joueur vers le but, et la longueur TOTALE du trajet : c'est
   * elle qui ancre les chevrons au sol. Comptes depuis le joueur, ils
   * glisseraient avec lui.
   */
  toward(from: { x: number; y: number }, to: { x: number; y: number }, nowMs: number): Trail {
    const f = this.#field;
    if (!f) {
      return { points: [], length: 0 };
    }
    const cell = f.indexAt(to.x, to.y);
    if (cell !== this.#cell && nowMs - this.#atMs >= REFRESH_MS) {
      f.update(to.x, to.y);
      this.#cell = cell;
      this.#atMs = nowMs;
    }
    const raw = [from.x, from.y];
    let at = f.indexAt(from.x, from.y);
    // Bornee : un trajet n'a jamais plus de cellules que la carte.
    for (let n = 0; n < f.cols * f.rows; n++) {
      const step = Math.sign(f.dirX[at] ?? 0) + Math.sign(f.dirY[at] ?? 0) * f.cols;
      if (step === 0) {
        break;
      }
      at += step;
      raw.push(((at % f.cols) + 0.5) * f.cellSize, (Math.floor(at / f.cols) + 0.5) * f.cellSize);
    }
    let length = 0;
    for (let i = 0; i + 3 < raw.length; i += 2) {
      length += Math.hypot(
        (raw[i + 2] ?? 0) - (raw[i] ?? 0),
        (raw[i + 3] ?? 0) - (raw[i + 1] ?? 0),
      );
    }
    const seen = 2 * (Math.ceil(PATH_REACH / f.cellSize) + 3);
    return { points: smooth(smooth(raw.slice(0, seen))), length };
  }
}

/** Arrondit les coins d'une ligne, extremites gardees : la marche en cellules se voit sinon. */
function smooth(p: readonly number[]): number[] {
  if (p.length < 6) {
    return [...p];
  }
  const out = [p[0] ?? 0, p[1] ?? 0];
  for (let i = 0; i + 3 < p.length; i += 2) {
    const [ax = 0, ay = 0, bx = 0, by = 0] = p.slice(i, i + 4);
    out.push(ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25);
    out.push(ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75);
  }
  out.push(p[p.length - 2] ?? 0, p[p.length - 1] ?? 0);
  return out;
}

export interface PathMark {
  x: number;
  y: number;
  angle: number;
  /** Distance depuis le joueur, le long de la piste. */
  d: number;
}

/** Des reperes a intervalle regulier le long d'une ligne, a partir de `start`. */
export function marksAlong(p: readonly number[], start: number, step: number): PathMark[] {
  const out: PathMark[] = [];
  let done = 0;
  let next = start;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const [ax = 0, ay = 0, bx = 0, by = 0] = p.slice(i, i + 4);
    const l = Math.hypot(bx - ax, by - ay);
    while (l > 0 && next <= done + l) {
      if (next > PATH_REACH) {
        return out;
      }
      const k = (next - done) / l;
      out.push({
        x: ax + (bx - ax) * k,
        y: ay + (by - ay) * k,
        angle: Math.atan2(by - ay, bx - ax),
        d: next,
      });
      next += step;
    }
    done += l;
  }
  return out;
}
