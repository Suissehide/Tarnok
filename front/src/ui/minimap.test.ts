// @vitest-environment jsdom
import { MAP_SIZE } from '@shared/constants';
import { EVENT_KIND } from '@shared/evenements';
import { generateWorld, TERRAIN } from '@shared/worldmap';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { playerColor } from './draft';
import {
  cellColor,
  Minimap,
  minimapEnemies,
  minimapPorteur,
  toMinimap,
  VIEW_RADIUS,
} from './minimap';

describe('mini-carte', () => {
  // jsdom ne connait pas `Path2D` : la forme n'importe pas ici, sa place si.
  beforeAll(() => {
    vi.stubGlobal('Path2D', class {});
  });

  it('une teinte par etage, et les escaliers ressortent', () => {
    const world = generateWorld(4242, 94, 94);
    const map = { cols: world.cols, mask: world.blocked, world };
    const escalier = world.stairs[0];
    expect(escalier).toBeDefined();
    const i = ((escalier?.y ?? 0) + 1) * world.cols + (escalier?.x ?? 0);
    expect(cellColor(map, i)).toEqual([0xff, 0xf3, 0xc0]);
    const herbe = world.terrain.findIndex(
      (t, k) => t === TERRAIN.GRASS && world.blocked[k] === 0 && world.height[k] === 0,
    );
    const haut = world.terrain.findIndex(
      (t, k) => t === TERRAIN.GRASS && world.blocked[k] === 0 && world.height[k] === 2,
    );
    expect(cellColor(map, herbe)).not.toEqual(cellColor(map, haut));
  });

  it('convertit le monde en pixels entiers bornes au cadre', () => {
    expect(toMinimap(0, 6000, 150)).toBe(0);
    expect(toMinimap(3000, 6000, 150)).toBe(75);
    expect(toMinimap(39.9, 6000, 150)).toBe(0); // jamais de demi-pixel
    expect(toMinimap(6000, 6000, 150)).toBe(149); // bord exact : dans le cadre
    expect(toMinimap(-50, 6000, 150)).toBe(0);
    expect(toMinimap(9000, 6000, 150)).toBe(149);
  });

  /** Un contexte 2D qui note ses rectangles et ses formes, dans l'ordre. */
  function toile(): { canvas: HTMLCanvasElement; calls: Trait[] } {
    const calls: Trait[] = [];
    let at = { x: 0, y: 0 };
    const ctx = {
      fillStyle: '',
      save: () => undefined,
      restore: () => undefined,
      clearRect: () => undefined,
      scale: () => undefined,
      stroke: () => undefined,
      translate(x: number, y: number) {
        at = { x, y };
      },
      fill() {
        calls.push({ style: this.fillStyle, ...at, w: 0, h: 0 });
      },
      fillRect(x: number, y: number, w: number, h: number) {
        calls.push({ style: this.fillStyle, x, y, w, h });
      },
    };
    const canvas = { width: 100, height: 100, getContext: () => ctx };
    return { canvas: canvas as unknown as HTMLCanvasElement, calls };
  }
  type Trait = { style: string; x: number; y: number; w: number; h: number };
  const milieu = MAP_SIZE / 2;
  const base = {
    localId: 1,
    players: [{ id: 1, x: milieu, y: milieu, hp: 10 }],
    enemies: { count: 0, x: new Float32Array(0), y: new Float32Array(0) },
    boss: null,
    pings: [],
    blinkOn: true,
  };

  it('centre le joueur local, le dessine en dernier, et ne montre que son voisinage', () => {
    const { canvas, calls } = toile();
    new Minimap(canvas).draw({
      ...base,
      players: [...base.players, { id: 2, x: milieu + 100, y: milieu, hp: 10 }],
      enemies: {
        count: 2,
        x: Float32Array.of(milieu + 50, milieu + VIEW_RADIUS + 10),
        y: Float32Array.of(milieu, milieu),
      },
    });
    // Un ennemi sur deux : l'autre est hors du voisinage.
    expect(calls.filter((c) => c.w === 2)).toHaveLength(1);
    const formes = calls.filter((c) => c.w === 0);
    expect(formes.map((c) => c.style)).toEqual([playerColor(2), playerColor(1)]);
    // Le mien au centre, a la demi-taille de sa forme pres.
    expect(formes[1]?.x).toBeCloseTo(50 - 12 * 0.78, 5);
  });

  it('un allie hors du voisinage se colle au bord, dans sa direction', () => {
    const { canvas, calls } = toile();
    new Minimap(canvas).draw({
      ...base,
      players: [...base.players, { id: 3, x: milieu + 5 * VIEW_RADIUS, y: milieu, hp: 10 }],
    });
    const allie = calls.find((c) => c.style === playerColor(3));
    expect(allie?.x).toBeGreaterThan(70);
    expect(allie?.x).toBeLessThan(100);
  });

  it('reste muet sans contexte 2D (jsdom)', () => {
    const map = new Minimap(document.createElement('canvas'));
    expect(() =>
      map.draw({
        localId: null,
        players: [],
        enemies: { count: 0, x: new Float32Array(), y: new Float32Array() },
        boss: null,
        pings: [],
        blinkOn: true,
      }),
    ).not.toThrow();
  });

  it('un ping clignote a la couleur du joueur, seulement sur la phase allumee', () => {
    const { canvas, calls } = toile();
    const map = new Minimap(canvas);
    const ping = { ...base, pings: [{ playerId: 3, x: milieu, y: milieu }] };
    map.draw({ ...ping, blinkOn: true });
    expect(calls.filter((c) => c.style === playerColor(3) && c.w === 7)).toHaveLength(1);
    calls.length = 0;
    map.draw({ ...ping, blinkOn: false });
    expect(calls.filter((c) => c.style === playerColor(3))).toHaveLength(0);
  });

  it('etape 11 : le porteur, un point or, sous les joueurs ; rien sans porteur', () => {
    const { canvas, calls } = toile();
    const map = new Minimap(canvas);
    map.draw({ ...base, porteur: { x: milieu, y: milieu } });
    const or = calls.findIndex((c) => c.style === '#f5c542');
    expect(calls[or]).toEqual({ style: '#f5c542', x: 46, y: 46, w: 8, h: 8 });
    expect(calls.findIndex((c) => c.style === playerColor(1))).toBeGreaterThan(or);
    calls.length = 0;
    map.draw({ ...base, porteur: null });
    expect(calls.filter((c) => c.style === '#f5c542')).toHaveLength(0);
  });
});

describe('etape 16 : la mini-carte ne trahit pas la horde dans le noir', () => {
  const horde = { count: 2, x: Float32Array.of(1, 2), y: Float32Array.of(3, 4) };

  it('pendant le noir : aucun ennemi ; sinon, la horde telle quelle', () => {
    expect(minimapEnemies({ kind: EVENT_KIND.NOIR }, horde).count).toBe(0);
    expect(minimapEnemies({ kind: EVENT_KIND.SIEGE }, horde)).toBe(horde);
    expect(minimapEnemies(null, horde)).toBe(horde);
  });

  it('pendant le noir : pas de porteur de coffre non plus ; sinon, tel quel', () => {
    const porteur = { x: 10, y: 20 };
    expect(minimapPorteur({ kind: EVENT_KIND.NOIR }, porteur)).toBeNull();
    expect(minimapPorteur({ kind: EVENT_KIND.SIEGE }, porteur)).toBe(porteur);
    expect(minimapPorteur(null, porteur)).toBe(porteur);
    expect(minimapPorteur(null, null)).toBeNull();
  });
});
