import { describe, expect, it } from 'vitest';

import { PLANS, sceneLayout } from './scenes';

describe('decors des menus', () => {
  it.each(Object.entries(PLANS))('%s : rien de terrestre n a le pied dans l eau', (_, plan) => {
    const l = sceneLayout(plan);
    const wet = l.props
      .filter((p) => p.layer !== 'water' && !l.land[landIndex(l.size, p.x, p.y)])
      .map((p) => `${p.name} ${p.x},${p.y}`);
    expect(wet).toEqual([]);
  });
});

/** La tuile sous un point du plan ; `sceneLayout` l'entoure de deux tuiles de marge. */
function landIndex(size: number, x: number, y: number): number {
  return (Math.floor(y / 32) + 2) * size + Math.floor(x / 32) + 2;
}
