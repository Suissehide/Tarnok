import { FLOWFIELD_CELL, MAP_SIZE } from '@shared/constants';
import { describe, expect, it } from 'vitest';

import { edgePin } from './event-marker';
import { EventPath, marksAlong, PATH_REACH } from './event-path';

const COLS = Math.ceil(MAP_SIZE / FLOWFIELD_CELL);
const vide = (): Uint8Array => new Uint8Array(COLS * COLS);
const centre = (c: number): number => (c + 0.5) * FLOWFIELD_CELL;

describe('la piste d un evenement', () => {
  it('contourne un mur au lieu de le traverser', () => {
    const mask = vide();
    // Un mur vertical, ouvert seulement tout en bas.
    for (let y = 0; y < 30; y++) {
      mask[y * COLS + 20] = 1;
    }
    const path = new EventPath();
    path.setMap(mask, vide());
    const from = { x: centre(15), y: centre(25) };
    const to = { x: centre(25), y: centre(25) };
    const { points, length } = path.toward(from, to, 0);
    expect(length).toBeGreaterThan(10 * FLOWFIELD_CELL);
    for (let i = 0; i < points.length; i += 2) {
      const cx = Math.floor((points[i] ?? 0) / FLOWFIELD_CELL);
      const cy = Math.floor((points[i + 1] ?? 0) / FLOWFIELD_CELL);
      expect(mask[cy * COLS + cx]).toBe(0);
    }
  });

  it('sans carte, aucune piste', () => {
    expect(new EventPath().toward({ x: 0, y: 0 }, { x: 900, y: 0 }, 0).points).toEqual([]);
  });

  it('les chevrons s arretent a la portee, et gardent leur ecart', () => {
    const marks = marksAlong([0, 0, 5000, 0], 10, 52);
    expect(marks.at(-1)?.d).toBeLessThanOrEqual(PATH_REACH);
    expect((marks[1]?.x ?? 0) - (marks[0]?.x ?? 0)).toBeCloseTo(52);
  });
});

describe('le repere au bord de l ecran', () => {
  it('rien pour un but visible', () => {
    expect(edgePin(1600, 900, 800, 450)).toBeNull();
  });

  it('un but cache sous le chrono a quand meme son repere, sous la consigne', () => {
    expect(edgePin(1600, 900, 800, 60)?.y).toBeGreaterThanOrEqual(170);
  });

  it('jamais sous la mini-carte ni sous la roue', () => {
    // La mini-carte se regle de 60 a 150 % : le repere suit sa vraie taille.
    for (const map of [200, 340]) {
      expect(edgePin(1600, 900, 9000, 4900, 1, map)?.y).toBeLessThan(900 - map);
    }
    expect(edgePin(1600, 700, 9000, 4900, 1, 500)?.x).toBeLessThan(1600 - 500);
    const haut = edgePin(1600, 900, 9000, -3000);
    expect(haut?.y).toBeGreaterThanOrEqual(276);
  });
});
