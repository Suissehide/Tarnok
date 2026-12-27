import { MAP_SIZE } from './constants';
import type { Horde } from './horde';

/** Cote d'une case, en pixels : un peu plus que le segment et le rayon d'un tir ordinaire. */
const CELL = 128;
const COLS = Math.ceil(MAP_SIZE / CELL);

const cell = (v: number): number => Math.min(COLS - 1, Math.max(0, Math.floor(v / CELL)));

/**
 * Les corps de la horde ranges par case : `Projectiles` ne teste plus que les
 * ennemis du voisinage d'un tir, au lieu de toute la horde.
 *
 * ⚠️ **Elle rend un SUR-ENSEMBLE, dans un ordre quelconque** : l'appelant garde
 * son test exact et son departage. Une position hors carte est rangee au bord,
 * et la recherche s'y range aussi.
 */
export class BodyGrid {
  /** Les creneaux de horde rendus par le dernier `gather`. */
  found = new Int32Array(0);
  #cellOf = new Int32Array(0);
  #order = new Int32Array(0);
  /** Les corps trop gros pour une case (boss) : rendus par toute recherche. */
  #large = new Int32Array(0);
  #largeCount = 0;
  readonly #start = new Int32Array(COLS * COLS + 1);

  /** `maxRadius` : au-dela, un corps est « gros ». `radii` : par archetype. */
  build(horde: Horde, radii: Float32Array, maxRadius: number): void {
    const n = horde.count;
    if (this.found.length < n) {
      this.found = new Int32Array(horde.capacity);
      this.#cellOf = new Int32Array(horde.capacity);
      this.#order = new Int32Array(horde.capacity);
      this.#large = new Int32Array(horde.capacity);
    }
    const start = this.#start.fill(0);
    this.#largeCount = 0;
    for (let e = 0; e < n; e++) {
      if ((radii[horde.archetype[e] ?? 0] ?? 0) > maxRadius) {
        this.#cellOf[e] = -1;
        this.#large[this.#largeCount++] = e;
        continue;
      }
      const c = cell(horde.y[e] ?? 0) * COLS + cell(horde.x[e] ?? 0);
      this.#cellOf[e] = c;
      start[c] = (start[c] ?? 0) + 1;
    }
    // `start[c]` devient la FIN de la case, puis recule jusqu'a son debut.
    let running = 0;
    for (let c = 0; c < start.length; c++) {
      running += start[c] ?? 0;
      start[c] = running;
    }
    for (let e = n - 1; e >= 0; e--) {
      const c = this.#cellOf[e] ?? -1;
      if (c >= 0) {
        const at = (start[c] ?? 0) - 1;
        start[c] = at;
        this.#order[at] = e;
      }
    }
  }

  /** Remplit `found` des corps qui peuvent toucher le rectangle ; rend leur nombre. */
  gather(minX: number, minY: number, maxX: number, maxY: number): number {
    let n = 0;
    for (let k = 0; k < this.#largeCount; k++) {
      this.found[n++] = this.#large[k] ?? 0;
    }
    const cx0 = cell(minX);
    const cx1 = cell(maxX);
    const cy1 = cell(maxY);
    for (let cy = cell(minY); cy <= cy1; cy++) {
      // Les cases d'une meme ligne se suivent dans `#order`.
      const to = this.#start[cy * COLS + cx1 + 1] ?? 0;
      for (let k = this.#start[cy * COLS + cx0] ?? 0; k < to; k++) {
        this.found[n++] = this.#order[k] ?? 0;
      }
    }
    return n;
  }
}
