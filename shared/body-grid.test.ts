import { describe, expect, it } from 'vitest';

import { ARCHETYPES } from './archetypes';
import { BodyGrid } from './body-grid';
import { MAP_SIZE, PROJECTILE_CAPACITY, PROJECTILE_CONDENSE_FROM, TICK_HZ } from './constants';
import { Horde } from './horde';
import { Projectiles } from './projectiles';
import { makeRandom } from './random';
import { FORMATION } from './waves';
import { FRAGMENT_DAMAGE_RATIO, WEAPONS, type Weapon } from './weapons';

describe('BodyGrid', () => {
  it('rend chaque corps du rectangle, hors carte et boss compris, et jamais deux fois', () => {
    const rng = makeRandom(7);
    const n = 200;
    const horde = new Horde(n);
    horde.spawn({
      waveId: 1,
      spawnTick: 0,
      seed: 1,
      archetype: 0,
      formation: FORMATION.SCATTER,
      anchorX: 3000,
      anchorY: 3000,
      count: n,
    });
    expect(horde.count).toBeGreaterThan(50);
    for (let e = 0; e < horde.count; e++) {
      horde.x[e] = rng() * (MAP_SIZE + 800) - 400;
      horde.y[e] = rng() * (MAP_SIZE + 800) - 400;
      horde.archetype[e] = Math.floor(rng() * ARCHETYPES.length);
    }
    const radii = Float32Array.from(ARCHETYPES, (a) => 32 * a.hitScale);
    const grid = new BodyGrid();
    grid.build(horde, radii, 64);
    for (let k = 0; k < 500; k++) {
      const x = rng() * (MAP_SIZE + 800) - 400;
      const y = rng() * (MAP_SIZE + 800) - 400;
      const r = 20 + rng() * 500;
      const found = [...grid.found.subarray(0, grid.gather(x - r, y - r, x + r, y + r))];
      const uniques = new Set(found);
      expect(uniques.size).toBe(found.length);
      for (let e = 0; e < horde.count; e++) {
        const dedans = Math.abs((horde.x[e] ?? 0) - x) <= r && Math.abs((horde.y[e] ?? 0) - y) <= r;
        const gros = (radii[horde.archetype[e] ?? 0] ?? 0) > 64;
        if (dedans || gros) {
          expect(uniques.has(e)).toBe(true);
        }
      }
    }
  });
});

describe('un reservoir qui se remplit condense les salves au lieu de les perdre', () => {
  const arme: Weapon = { ...(WEAPONS[0] as Weapon), projectileCount: 1, projectileLifeTicks: 1 };
  const total = (p: Projectiles, from: number): number => {
    let d = 0;
    for (let i = from; i < p.count; i++) {
      d += p.damageAt(i);
    }
    return d;
  };

  it('la salve part entiere sous le seuil, puis moins large mais a degats egaux', () => {
    const p = new Projectiles(PROJECTILE_CAPACITY);
    p.fireSalvoDirected(arme, 0, 0, 0, 1, 0, 10, 12);
    expect(p.count).toBe(12);
    while (p.count < (PROJECTILE_CONDENSE_FROM + PROJECTILE_CAPACITY) / 2) {
      p.fireSalvoDirected(arme, 0, 0, 0, 1, 0, 10, 1);
    }
    const avant = p.count;
    p.fireSalvoDirected(arme, 0, 0, 0, 1, 0, 10, 12);
    expect(p.count - avant).toBeLessThan(12);
    expect(total(p, avant)).toBeCloseTo(120, 3);
    expect(p.truncatedProjectiles).toBe(0);
  });

  it('les eclats aussi', () => {
    const p = new Projectiles(PROJECTILE_CAPACITY);
    const n = PROJECTILE_CONDENSE_FROM + 1500;
    for (let i = 0; i < n; i++) {
      p.fireSalvoDirected({ ...arme, fragments: 8 }, 0, 3000, 3000, 1, 0, 10, 1);
    }
    p.step(1 / TICK_HZ);
    expect(p.count).toBeGreaterThan(n);
    expect(p.truncatedProjectiles).toBe(0);
    expect(total(p, 0) / (n * 8 * 10 * FRAGMENT_DAMAGE_RATIO)).toBeCloseTo(1, 3);
  });
});
