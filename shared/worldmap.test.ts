import { describe, expect, it } from 'vitest';

import { FlowField } from './flowfield';
import { Horde } from './horde';
import { Projectiles } from './projectiles';
import { sanctuaryCells } from './sanctuary';
import { FORMATION } from './waves';
import { weaponOf } from './weapons';
import {
  applyObstacles,
  DECO,
  type Ground,
  generateObstacles,
  generateWorld,
  MAX_HEIGHT,
  moveOnMap,
  PLAYER_BODY_RADIUS,
  reachable,
  shotStop,
  TERRAIN,
  WALL,
  wallBetween,
} from './worldmap';

describe('generateObstacles', () => {
  it('rend exactement la meme carte pour la meme graine', () => {
    const a = generateObstacles(4242, 40, 40);
    const b = generateObstacles(4242, 40, 40);

    expect([...a]).toEqual([...b]);
  });

  it('rend des cartes differentes pour des graines differentes', () => {
    const a = generateObstacles(1, 40, 40);
    const b = generateObstacles(2, 40, 40);

    expect([...a]).not.toEqual([...b]);
  });

  it('mure une part raisonnable de la carte', () => {
    const mask = generateObstacles(7, 94, 94);
    const blocked = mask.reduce((n, v) => n + v, 0);
    const ratio = blocked / mask.length;

    // L'eau autour de l'ile en fait la plus grosse part : assez pour que
    // contourner ait un sens, jamais au point d'enfermer la horde.
    expect(ratio).toBeGreaterThan(0.15);
    expect(ratio).toBeLessThan(0.6);
  });

  it('laisse toute la zone d apparition libre, pas seulement son centre', () => {
    const cols = 40;
    const rows = 40;
    // Plusieurs graines : avec une seule, le test passerait par chance meme si
    // la protection de la zone etait supprimee.
    for (const seed of [11, 12, 13, 101, 999]) {
      const mask = generateObstacles(seed, cols, rows);
      // Bornes: centre (20) +/- SPAWN_CLEARANCE (4) = [16, 24]
      // Le monastere y tient debout, seul : deux cellules, au nord du centre.
      const murs = sanctuaryCells(cols, rows);
      for (let cy = 16; cy <= 24; cy++) {
        for (let cx = 16; cx <= 24; cx++) {
          const i = cy * cols + cx;
          expect(mask[i]).toBe(murs.includes(i) ? 1 : 0);
        }
      }
    }
  });
});

describe('applyObstacles', () => {
  it('reporte le masque dans le champ', () => {
    const field = new FlowField(400, 100);
    const mask = new Uint8Array(field.cols * field.rows);
    mask[5] = 1;

    applyObstacles(field, mask);

    expect(field.blocked[5]).toBe(1);
  });

  it('efface les obstacles precedents', () => {
    const field = new FlowField(400, 100);
    field.block(1, 1);
    const vide = new Uint8Array(field.cols * field.rows);

    applyObstacles(field, vide);

    expect(field.blocked[1 * field.cols + 1]).toBe(0);
  });

  it('efface au-dela d un masque plus court que le champ', () => {
    const field = new FlowField(400, 100);
    field.block(1, 1);
    const dernier = field.cols * field.rows - 1;
    expect(field.blocked[dernier]).toBe(0);
    field.blocked[dernier] = 1;

    // Masque volontairement tronque : sans le `fill(0)`, la queue du champ
    // garderait ses obstacles precedents.
    applyObstacles(field, new Uint8Array(2));

    expect(field.blocked[dernier]).toBe(0);
  });

  it('donne le meme champ a deux instances qui partagent le masque', () => {
    const mask = generateObstacles(303, 60, 60);
    const a = new FlowField(3840, 64);
    const b = new FlowField(3840, 64);
    applyObstacles(a, mask);
    applyObstacles(b, mask);

    a.update(1000, 1000);
    b.update(1000, 1000);

    expect([...a.dirX]).toEqual([...b.dirX]);
  });
});

describe('generateWorld — l ile', () => {
  const COLS = 110;
  const ROWS = 110;
  const SEEDS = [1, 2, 3, 77, 4242, 0xffff_fffe];

  it('le bord de la carte est de l eau, le centre de l herbe', () => {
    for (const seed of SEEDS) {
      const w = generateWorld(seed, COLS, ROWS);
      for (let c = 0; c < COLS; c++) {
        expect(w.terrain[c]).toBe(TERRAIN.WATER);
        expect(w.terrain[(ROWS - 1) * COLS + c]).toBe(TERRAIN.WATER);
      }
      expect(w.terrain[55 * COLS + 55]).toBe(TERRAIN.GRASS);
    }
  });

  it('chaque cellule libre est atteignable depuis le centre, falaises comprises', () => {
    for (const seed of SEEDS) {
      const w = generateWorld(seed, COLS, ROWS);
      const seen = reachable(55 * COLS + 55, w.blocked, w.walls, COLS, ROWS);
      for (let i = 0; i < seen.length; i++) {
        expect(seen[i] === 1).toBe(w.blocked[i] === 0);
      }
    }
  });

  it('monte en etages, et chaque etage se rejoint par un escalier ou une rampe', () => {
    for (const seed of SEEDS) {
      const w = generateWorld(seed, COLS, ROWS);
      expect(Math.max(...w.height)).toBeGreaterThanOrEqual(2);
      expect(Math.max(...w.height)).toBeLessThanOrEqual(MAX_HEIGHT);
      const h = (x: number, y: number): number => w.height[y * COLS + x] ?? -1;
      for (const s of w.stairs) {
        for (const a of [0, 1]) {
          expect(h(s.x + a, s.y)).toBe(s.level);
          expect(h(s.x + a, s.y + 1)).toBe(s.level - 1);
          expect(w.blocked[(s.y + 1) * COLS + s.x + a]).toBe(0);
        }
      }
      for (const r of w.ramps) {
        for (const b of [0, 1, 2]) {
          expect(h(r.x, r.y + b)).toBe(r.level);
          expect(h(r.x + r.side, r.y + b)).toBe(r.level - 1);
        }
      }
    }
  });

  it('les acces ne se comptent pas sur les doigts d une main', () => {
    const acces = SEEDS.map((seed) => {
      const w = generateWorld(seed, COLS, ROWS);
      return w.stairs.length + w.ramps.length;
    });
    expect(Math.min(...acces)).toBeGreaterThanOrEqual(18);
    expect(acces.reduce((a, b) => a + b, 0) / SEEDS.length).toBeGreaterThan(28);
  });

  it('presque aucun cul-de-sac : on fuit dans plusieurs directions, meme en hauteur', () => {
    // Une cellule est un piege si, en huit cellules de marche, on ne s'eloigne
    // que vers trois des huit directions. Avant, un sixieme des hauteurs l'etait.
    const N = 110;
    for (const seed of SEEDS) {
      const w = generateWorld(seed, N, N);
      const passe = (i: number, o: number): boolean => {
        const mur = Math.abs(o) === 1 ? WALL.EAST : WALL.SOUTH;
        return !w.blocked[i + o] && ((w.walls[Math.min(i, i + o)] ?? 0) & mur) === 0;
      };
      let libres = 0;
      let pieges = 0;
      for (let i = 0; i < w.blocked.length; i++) {
        if (w.blocked[i]) {
          continue;
        }
        libres++;
        const pas = new Map([[i, 0]]);
        const fuites = new Set<number>();
        for (const [a, d] of pas) {
          const dx = (a % N) - (i % N);
          const dy = Math.floor(a / N) - Math.floor(i / N);
          if (Math.abs(dx) + Math.abs(dy) >= 5) {
            fuites.add(Math.round((Math.atan2(dy, dx) / Math.PI + 1) * 4) % 8);
          }
          for (const o of d < 8 ? [1, -1, N, -N] : []) {
            if (!pas.has(a + o) && passe(a, o)) {
              pas.set(a + o, d + 1);
            }
          }
        }
        pieges += fuites.size <= 3 ? 1 : 0;
      }
      expect(pieges / libres).toBeLessThan(0.03);
    }
  });

  it('deux cellules libres de hauteurs differentes sont separees, sauf par un acces', () => {
    for (const seed of SEEDS) {
      const w = generateWorld(seed, COLS, ROWS);
      const acces = new Set<string>();
      for (const s of w.stairs) {
        acces.add(`S${s.y * COLS + s.x}`).add(`S${s.y * COLS + s.x + 1}`);
      }
      for (const r of w.ramps) {
        for (const b of [0, 1, 2]) {
          acces.add(`E${(r.y + b) * COLS + Math.min(r.x, r.x + r.side)}`);
        }
      }
      for (let i = 0; i < COLS * (ROWS - 1); i++) {
        if (i % COLS < COLS - 1) {
          const ouvert = w.height[i] === w.height[i + 1] || acces.has(`E${i}`);
          expect(((w.walls[i] ?? 0) & WALL.EAST) === 0).toBe(ouvert);
        }
        const ouvert = w.height[i] === w.height[i + COLS] || acces.has(`S${i}`);
        expect(((w.walls[i] ?? 0) & WALL.SOUTH) === 0).toBe(ouvert);
      }
    }
  });

  it('pose des falaises, des rochers et des ruines, et ils bloquent', () => {
    const w = generateWorld(7, COLS, ROWS);
    const compte = (pred: (i: number) => boolean): number =>
      Array.from(w.terrain.keys()).filter(pred).length;
    expect(compte((i) => w.terrain[i] === TERRAIN.CLIFF)).toBeGreaterThan(0);
    expect(compte((i) => w.deco[i] === DECO.ROCK)).toBeGreaterThan(0);
    expect(w.places.some((p) => p.kind === 'chateau')).toBe(true);
    for (let i = 0; i < w.blocked.length; i++) {
      if (w.terrain[i] !== TERRAIN.GRASS || w.deco[i] === DECO.ROCK) {
        expect(w.blocked[i]).toBe(1);
      }
    }
    // Les buissons ne bloquent pas.
    const buisson = Array.from(w.deco.keys()).find((i) => w.deco[i] === DECO.BUSH);
    expect(buisson).toBeDefined();
  });

  it('les arbres ne bloquent jamais, et leurs bois se traversent', () => {
    for (const seed of SEEDS) {
      const w = generateWorld(seed, COLS, ROWS);
      const arbres = Array.from(w.deco.keys()).filter((i) => w.deco[i] === DECO.TREE);
      expect(arbres.length).toBeGreaterThan(0);
      expect(arbres.filter((i) => w.blocked[i] === 1)).toEqual([]);
    }
  });

  it('generateObstacles rend le masque de generateWorld', () => {
    expect([...generateObstacles(9, COLS, ROWS)]).toEqual([
      ...generateWorld(9, COLS, ROWS).blocked,
    ]);
  });
});

describe('moveOnMap — les joueurs butent sur le decor', () => {
  // Une carte de 4 x 1 cellules de 100 px : la troisieme est un mur.
  const mask = new Uint8Array([0, 0, 1, 0]);
  const move = (x: number, y: number, dx: number, dy: number): { x: number; y: number } =>
    moveOnMap(x, y, dx, dy, mask, 4, 1, 100, 400);

  it('avance librement sur une cellule libre', () => {
    expect(move(50, 50, 30, 0)).toEqual({ x: 80, y: 50 });
  });

  it('s arrete avant le mur, a son rayon de corps pres', () => {
    expect(move(200 - PLAYER_BODY_RADIUS - 5, 50, 10, 0).x).toBe(200 - PLAYER_BODY_RADIUS - 5);
  });

  it('glisse sur l autre axe quand un seul est bloque', () => {
    const glisse = moveOnMap(
      170,
      50,
      20,
      10,
      new Uint8Array([0, 0, 1, 0, 0, 0, 0, 0]),
      4,
      2,
      100,
      400,
    );
    expect(glisse).toEqual({ x: 170, y: 60 });
  });

  it('un joueur deja DANS un mur peut en sortir', () => {
    expect(move(250, 50, 60, 0)).toEqual({ x: 310, y: 50 });
  });

  it('reste dans la carte', () => {
    expect(move(390, 50, 50, 0).x).toBe(400);
  });

  it('s arrete au bord d un etage, des deux cotes', () => {
    // Deux cellules libres, le cote ferme entre elles.
    const libre = new Uint8Array(2);
    const walls = new Uint8Array([WALL.EAST, 0]);
    const go = (x: number, dx: number): number =>
      moveOnMap(x, 50, dx, 0, libre, 2, 1, 100, 200, walls).x;
    expect(go(78, 10)).toBe(78);
    expect(go(122, -10)).toBe(122);
    expect(go(122, 10)).toBe(132);
  });
});

/** Deux etages cote a cote : `walls` ferme le bord entre les colonnes 0 et 1. */
function deuxEtages(bits: number): Ground {
  return { walls: new Uint8Array([bits, 0, bits, 0]), cols: 2, rows: 2, cellSize: 100 };
}

describe('les falaises et les tirs', () => {
  it('un tir s arrete au bord, dans les deux sens', () => {
    const g = deuxEtages(WALL.EAST | WALL.SHOT_EAST);
    const out = { x: 0, y: 0 };
    expect(shotStop(g, 50, 50, 150, 50, out)).toBe(true);
    expect(out.x).toBeLessThan(100);
    expect(shotStop(g, 150, 50, 50, 50, out)).toBe(true);
    expect(out.x).toBeGreaterThanOrEqual(100);
  });

  it('il passe la ou seul le pas est ferme, et ne se faufile pas en diagonale', () => {
    const out = { x: 0, y: 0 };
    expect(shotStop(deuxEtages(WALL.EAST), 50, 50, 150, 50, out)).toBe(false);
    const g = deuxEtages(WALL.EAST | WALL.SHOT_EAST);
    expect(wallBetween(g, 95, 95, 105, 105)).toBe(true);
    expect(wallBetween(g, 95, 95, 95, 105)).toBe(false);
  });

  it('un projectile pose contre la paroi s eteint, un ennemi au-dessus n a rien', () => {
    const horde = new Horde(4);
    horde.spawn({
      waveId: 1,
      spawnTick: 0,
      seed: 1,
      archetype: 0,
      formation: FORMATION.CLUSTER,
      anchorX: 180,
      anchorY: 50,
      count: 1,
    });
    horde.x[0] = 180;
    horde.y[0] = 50;
    const tirer = (terrain: Ground | null): number => {
      const p = new Projectiles(4);
      p.terrain = terrain;
      p.fireSalvoDirected(weaponOf(0), 0, 20, 50, 1, 0);
      let touches = 0;
      for (let t = 0; t < 60; t++) {
        p.step(1 / 30);
        p.collide(horde, () => touches++);
      }
      expect(p.count).toBe(0);
      return touches;
    };
    expect(tirer(null)).toBe(1);
    expect(tirer(deuxEtages(WALL.EAST | WALL.SHOT_EAST))).toBe(0);
  });

  it('la horde contourne par l ouverture au lieu de traverser le bord', () => {
    // 4 x 4 cellules, un mur vertical au milieu, ouvert sur la derniere rangee.
    const field = new FlowField(400, 100);
    const walls = new Uint8Array(16);
    for (const y of [0, 1, 2]) {
      walls[y * 4 + 1] = WALL.EAST;
    }
    applyObstacles(field, new Uint8Array(16), walls);
    field.update(350, 50);
    // Juste a gauche du mur, on descend vers l'ouverture, on n'avance pas dedans.
    const dir = new Float32Array(2);
    field.sampleDirection(150, 50, dir);
    expect(dir[1]).toBeGreaterThan(0.5);
    expect(field.dist[1]).toBeGreaterThan(4);
  });
});

describe('la horde et les acces', () => {
  /** 9 x 9 cellules, un mur horizontal sous la rangee 4, perce de deux escaliers. */
  function deuxEscaliers(): FlowField {
    const field = new FlowField(900, 100);
    const walls = new Uint8Array(81);
    for (let x = 0; x < 9; x++) {
      walls[4 * 9 + x] = x === 4 || x === 7 ? WALL.ACCESS_SOUTH : WALL.SOUTH;
    }
    applyObstacles(field, new Uint8Array(81), walls);
    return field;
  }

  /** Suit la route de cellule en cellule et rend la colonne ou elle passe le mur. */
  function colonneDePassage(field: FlowField, x: number, y: number, detour: boolean): number {
    const dir = new Float32Array(2);
    let [px, py] = [x, y];
    for (let k = 0; k < 40; k++) {
      field.sampleDirection(px, py, dir, detour);
      const ny = py + Math.sign(dir[1] ?? 0) * 100;
      if (py > 500 && ny < 500) {
        return Math.floor(px / 100);
      }
      px += Math.sign(dir[0] ?? 0) * 100;
      py = ny;
    }
    return -1;
  }

  it('la route de delestage evite l escalier que tout le monde prend', () => {
    const field = deuxEscaliers();
    field.update(450, 50);
    expect(colonneDePassage(field, 550, 850, false)).toBe(4);
    expect(colonneDePassage(field, 550, 850, true)).toBe(7);
  });

  it('sur de vraies cartes, les deux routes menent toutes les cellules libres a la cible', () => {
    for (const seed of [1, 77, 4242]) {
      const w = generateWorld(seed, 94, 94);
      const field = new FlowField(6016, 64);
      applyObstacles(field, w.blocked, w.walls);
      field.update(47.5 * 64, 47.5 * 64);
      const dir = new Float32Array(2);
      for (const detour of [false, true]) {
        for (let i = 0; i < w.blocked.length; i++) {
          if (w.blocked[i] || i === 47 * 94 + 47) {
            continue;
          }
          const x = ((i % 94) + 0.5) * 64;
          const y = (Math.floor(i / 94) + 0.5) * 64;
          field.sampleDirection(x, y, dir, detour);
          const nx = x + Math.sign(dir[0] ?? 0) * 64;
          const ny = y + Math.sign(dir[1] ?? 0) * 64;
          // Toujours plus pres, jamais a travers une falaise : ni boucle ni impasse.
          expect(field.distAt(nx, ny, detour)).toBeLessThan(field.distAt(x, y, detour));
          expect(wallBetween(field, x, y, nx, ny)).toBe(false);
        }
      }
    }
  });

  it('la cible est le joueur le plus proche a pied, pas a vol d oiseau', () => {
    // Le mur n'est ouvert qu'a droite : le joueur 0, juste derriere, est loin a pied.
    const walls = new Uint8Array(81);
    for (let x = 0; x < 8; x++) {
      walls[4 * 9 + x] = WALL.SOUTH;
    }
    walls[4 * 9 + 8] = WALL.ACCESS_SOUTH;
    const px = [150, 150];
    const py = [450, 850];
    const fields = px.map((x, p) => {
      const f = new FlowField(900, 100);
      applyObstacles(f, new Uint8Array(81), walls);
      f.update(x, py[p] ?? 0);
      return f;
    });
    const horde = new Horde(4);
    horde.spawn({
      waveId: 1,
      spawnTick: 0,
      seed: 1,
      archetype: 0,
      formation: FORMATION.POINT,
      anchorX: 150,
      anchorY: 550,
      count: 1,
    });
    horde.x[0] = 150;
    horde.y[0] = 550;
    horde.retarget(px, py);
    expect(horde.targetField[0]).toBe(0);
    horde.retarget(px, py, fields);
    expect(horde.targetField[0]).toBe(1);
  });
});
