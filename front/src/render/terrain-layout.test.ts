import { DECO, generateWorld, TERRAIN } from '@shared/worldmap';
import { describe, expect, it } from 'vitest';

import { CELL, COL, groundTiles, layoutOf, TILE } from './terrain-layout';

const world = generateWorld(4242, 94, 94);
const layout = layoutOf(world);
const tiles = groundTiles(layout);

describe('l habillage de la carte suit le monde, jamais l inverse', () => {
  it('chaque cellule de terre porte de l herbe', () => {
    for (let i = 0; i < world.terrain.length; i++) {
      if (world.terrain[i] !== TERRAIN.WATER) {
        const x = (i % world.cols) * 2;
        const y = Math.floor(i / world.cols) * 2;
        expect(layout.land[y * layout.size + x]).toBe(1);
      }
    }
  });

  it('le dessus d un etage couvre ses cellules, plus une tuile vers le sud', () => {
    for (let y = 0; y < world.rows - 1; y++) {
      for (let x = 0; x < world.cols; x++) {
        const h = world.height[y * world.cols + x] ?? 0;
        if (h > 0) {
          expect(layout.tops[h]?.[y * 2 * layout.size + x * 2]).toBe(1);
          expect(layout.tops[h]?.[(y * 2 + 2) * layout.size + x * 2]).toBe(1);
        }
      }
    }
  });

  it('dessine chaque escalier et chaque rampe du monde', () => {
    const marches = tiles.levels.flatMap((l) =>
      l.tiles.filter((t) => t.sx >= COL.EDGE && t.sx < COL.RAMP),
    );
    expect(marches).toHaveLength(world.stairs.length * 4);
    const pentes = tiles.levels.flatMap((l) => l.tiles.filter((t) => t.sx >= COL.RAMP));
    expect(pentes).toHaveLength(world.ramps.length * 12);
  });

  it('un arbre se dessine sur sa cellule, a une demi-cellule pres', () => {
    for (const p of layout.props) {
      if (
        /^t\d$/.test(p.name) &&
        layout.land[Math.floor(p.y / TILE) * layout.size + Math.floor(p.x / TILE)] === 1
      ) {
        const x = Math.floor((p.x - 17) / CELL);
        const x2 = Math.floor((p.x + 17) / CELL);
        const y = Math.floor(p.y / CELL);
        // `PLACE` : une ruine a aussi ses propres arbres.
        const boise = [x, x2].some((c) =>
          [DECO.TREE, DECO.PLACE].some((d) => world.deco[y * world.cols + c] === d),
        );
        expect(boise).toBe(true);
      }
    }
  });

  it('est stable pour une meme carte et differe d une carte a l autre', () => {
    expect(layoutOf(world).props).toEqual(layout.props);
    expect(layoutOf(generateWorld(4243, 94, 94)).props).not.toEqual(layout.props);
  });

  it('des arbres de tailles variees, et aucun mouton', () => {
    const tailles = layout.props.filter((p) => /^t\d$/.test(p.name)).map((p) => p.scale);
    expect(Math.min(...tailles)).toBeLessThan(0.45);
    expect(Math.max(...tailles)).toBeGreaterThan(0.56);
    expect(layout.props.some((p) => p.name === 'mouton')).toBe(false);
  });

  it('aucun feu, aucun batiment debout, aucun or', () => {
    expect(layout.props.some((p) => /feu|or|gold/i.test(p.name) && p.name !== 'chateau')).toBe(
      false,
    );
  });
});
