import { SANCTUARY } from '@shared/sanctuary';
import { DECO, MAX_HEIGHT, TERRAIN, type WorldMap } from '@shared/worldmap';

/**
 * L'habillage de la carte : ou se pose chaque tuile, chaque arbre, chaque
 * ruine. PUR — ni Pixi ni canevas —, donc testable sans navigateur ;
 * `terrain-renderer.ts` le dessine et `minimap.ts` en tire son plan.
 *
 * ⚠️ **Le dessin suit `WorldMap`, jamais l'inverse.** Ce fichier ne decide
 * d'aucun obstacle, il habille ceux qui existent.
 */

/** Une tuile vaut la MOITIE d'une cellule : la densite de texels des unites (`UNIT_SCALE`). */
export const TILE = 32;
export const CELL = 64;

/** Hachage stable dans [0, 1[ : la meme ile se dessine pareil chez chacun. */
export function hash01(a: number, b: number, c = 0): number {
  let h = (a * 374761393 + b * 668265263 + c * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, lattice: number, salt: number): number {
  const fx = x / lattice;
  const fy = y / lattice;
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  const u = fx - i;
  const v = fy - j;
  const a = u * u * (3 - 2 * u);
  const b = v * v * (3 - 2 * v);
  const top = hash01(i, j, salt) * (1 - a) + hash01(i + 1, j, salt) * a;
  const bottom = hash01(i, j + 1, salt) * (1 - a) + hash01(i + 1, j + 1, salt) * a;
  return top * (1 - b) + bottom * b;
}

/** Les sprites du decor : fichier, largeur d'une image, et le bas de son encre (son pied). */
export const PROPS = {
  t1: ['Terrain/Resources/Wood/Trees/Tree1.png', 192, 241],
  t2: ['Terrain/Resources/Wood/Trees/Tree2.png', 192, 249],
  t3: ['Terrain/Resources/Wood/Trees/Tree3.png', 192, 170],
  t4: ['Terrain/Resources/Wood/Trees/Tree4.png', 192, 168],
  b1: ['Terrain/Decorations/Bushes/Bushe1.png', 128, 79],
  b2: ['Terrain/Decorations/Bushes/Bushe2.png', 128, 76],
  b3: ['Terrain/Decorations/Bushes/Bushe3.png', 128, 84],
  b4: ['Terrain/Decorations/Bushes/Bushe4.png', 128, 79],
  r1: ['Terrain/Decorations/Rocks/Rock1.png', 64, 51],
  r2: ['Terrain/Decorations/Rocks/Rock2.png', 64, 53],
  r3: ['Terrain/Decorations/Rocks/Rock3.png', 64, 52],
  r4: ['Terrain/Decorations/Rocks/Rock4.png', 64, 56],
  w1: ['Terrain/Decorations/Rocks%20in%20the%20Water/Water%20Rocks_01.png', 64, 54],
  w2: ['Terrain/Decorations/Rocks%20in%20the%20Water/Water%20Rocks_02.png', 64, 56],
  w3: ['Terrain/Decorations/Rocks%20in%20the%20Water/Water%20Rocks_03.png', 64, 55],
  w4: ['Terrain/Decorations/Rocks%20in%20the%20Water/Water%20Rocks_04.png', 64, 59],
  s1: ['Terrain/Resources/Wood/Trees/Stump%201.png', 192, 240],
  s2: ['Terrain/Resources/Wood/Trees/Stump%202.png', 192, 245],
  s3: ['Terrain/Resources/Wood/Trees/Stump%203.png', 192, 232],
  chateau: ['Factions/Knights/Buildings/Castle/Castle_Destroyed.png', 320, 254],
  tour: ['Factions/Knights/Buildings/Tower/Tower_Destroyed.png', 128, 230],
  maison: ['Factions/Knights/Buildings/House/House_Destroyed.png', 128, 166],
  monastere: ['Buildings/Blue%20Buildings/Monastery.png', 192, 306],
  mouton: ['Terrain/Resources/Meat/Sheep/Sheep_Grass.png', 128, 84],
  canard: ['Terrain/Decorations/Rubber%20Duck/Rubber%20duck.png', 32, 28],
  d01: ['Deco/01.png', 64, 43],
  d02: ['Deco/02.png', 64, 47],
  d03: ['Deco/03.png', 64, 49],
  d14: ['Deco/14.png', 64, 47],
  d15: ['Deco/15.png', 64, 44],
  d17: ['Deco/17.png', 64, 105],
} as const satisfies Record<string, readonly [string, number, number]>;

export type PropName = keyof typeof PROPS;

/** Un objet pose sur la carte, par son pied. */
export interface Prop {
  name: PropName;
  x: number;
  y: number;
  scale: number;
  /** `water` flotte sous les rivages, `flat` est couche au sol, `tall` se trie avec les corps. */
  layer: 'water' | 'flat' | 'tall';
  /** Decalage d'animation, pour que deux arbres voisins ne battent pas ensemble. */
  phase: number;
}

/** Ce que porte une tuile de l'ile. */
export interface Layout {
  /** Cote de la carte, en tuiles. */
  size: number;
  /** 1 l'ile, 2 un ilot du large, 0 l'eau. */
  land: Uint8Array;
  /** Le sous-bois : une herbe plus sombre, dans la plaine. */
  shade: Uint8Array;
  /** Par etage (1 a `MAX_HEIGHT`) : les tuiles du dessus, une de plus vers le sud. */
  tops: Uint8Array[];
  /** Escaliers : 1 a 4, la colonne de l'escalier, sur la rangee de la paroi. */
  stairs: Uint8Array;
  /** Rampes, par etage : elles prolongent le dessus. */
  ramps: Uint8Array[];
  props: Prop[];
}

const at = (m: Uint8Array | undefined, i: number): number => m?.[i] ?? 0;

export function layoutOf(world: WorldMap): Layout {
  const { cols, rows, terrain, height } = world;
  const size = Math.max(cols, rows) * 2;
  const cells = size * size;
  // Un sel stable par carte : la disposition depend de l'ile, pas du client.
  let salt = 7;
  for (let i = 0; i < terrain.length; i++) {
    salt = Math.imul(salt ^ ((terrain[i] ?? 0) + (height[i] ?? 0) * 3 + i), 16777619) >>> 0;
  }
  const seed = salt % 100_003;
  const isLand = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < cols && y < rows && terrain[y * cols + x] !== TERRAIN.WATER;
  const level = (x: number, y: number): number => (isLand(x, y) ? (height[y * cols + x] ?? 0) : 0);

  const land = new Uint8Array(cells);
  const shade = new Uint8Array(cells);
  const stairs = new Uint8Array(cells);
  const tops = Array.from({ length: MAX_HEIGHT + 1 }, () => new Uint8Array(cells));
  const ramps = Array.from({ length: MAX_HEIGHT + 1 }, () => new Uint8Array(cells));
  const props: Prop[] = [];
  const add = (
    name: PropName,
    x: number,
    y: number,
    scale = 0.5,
    layer: Prop['layer'] = 'tall',
  ): void => {
    props.push({ name, x, y, scale, layer, phase: Math.floor(hash01(x | 0, y | 0, 9) * 97) });
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      land[y * size + x] = isLand(x >> 1, y >> 1) ? 1 : 0;
    }
  }
  roundCoast();
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      for (let l = 1; l <= level(x, y); l++) {
        const top = tops[l];
        for (let j = 0; top && j < 3; j++) {
          for (let i = 0; i < 2; i++) {
            top[(y * 2 + j) * size + x * 2 + i] = 1;
          }
        }
      }
    }
  }
  for (const s of world.stairs) {
    for (let i = 0; i < 4; i++) {
      stairs[(s.y * 2 + 3) * size + s.x * 2 + i] = 1 + i;
    }
    // Un panneau au pied de l'escalier : on le cherche des yeux en courant.
    add('d17', s.x * CELL - 12, (s.y + 2) * CELL + 34, 0.42);
  }
  for (const r of world.ramps) {
    const map = ramps[r.level];
    for (let j = 0; map && j < 6; j++) {
      map[(r.y * 2 + j) * size + (r.side < 0 ? r.x * 2 - 1 : r.x * 2 + 2)] = 1;
    }
  }
  islets();
  underwood();
  placeProps();
  vegetation();
  seaProps();
  return { size, land, shade, tops, stairs, ramps, props };

  /** Coupe les coins du rivage : une demi-cellule d'herbe dans chaque angle rentrant. */
  function roundCoast(): void {
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) {
        if (isLand(x, y)) {
          continue;
        }
        for (const [i, j] of [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ] as const) {
          if (
            isLand(x + i, y) &&
            isLand(x, y + j) &&
            !level(x + i, y) &&
            !level(x, y + j) &&
            !level(x, y - 1)
          ) {
            land[(y * 2 + (j > 0 ? 1 : 0)) * size + x * 2 + (i > 0 ? 1 : 0)] = 1;
          }
        }
      }
    }
  }

  /** De petits ilots au large, sans effet sur le jeu. */
  function islets(): void {
    const low = tops[1];
    const free = (x: number, y: number, r: number): boolean => {
      for (let j = -r; j <= r; j++) {
        for (let i = -r; i <= r; i++) {
          const X = x + i;
          const Y = y + j;
          if (X < 0 || Y < 0 || X >= size || Y >= size) {
            return false;
          }
          if (land[Y * size + X] || at(low, Y * size + X)) {
            return false;
          }
        }
      }
      return true;
    };
    for (let k = 0, made = 0; k < 900 && made < 14; k++) {
      const x = Math.floor(hash01(k, seed, 1) * size);
      const y = Math.floor(hash01(seed, k, 2) * size);
      const w = 2 + Math.floor(hash01(k, seed, 3) * 4);
      const h = 2 + Math.floor(hash01(k, seed, 4) * 2);
      if (!free(x + 1, y + 1, 6) || x + w >= size - 1 || y + h >= size - 1) {
        continue;
      }
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          land[(y + j) * size + x + i] = 2;
        }
      }
      const cx = (x + w / 2) * TILE;
      const foot = (y + h) * TILE - 12;
      switch (made % 5) {
        case 0:
          add('t1', cx, foot);
          add('b3', cx + 26, foot + 3);
          break;
        case 1:
          add('r2', cx - 8, foot);
          if (w > 3) {
            add('t4', cx + 40, foot + 4);
          }
          break;
        case 2:
          add('t2', cx, foot);
          add('b2', cx + 24, foot + 4);
          break;
        case 3:
          add('r4', cx, foot, 0.8);
          add('b1', cx + 24, foot + 4);
          break;
        default:
          add('tour', cx, foot);
      }
      made++;
    }
  }

  function underwood(): void {
    const low = tops[1];
    const open = (x: number, y: number): boolean => {
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const X = x + i;
          const Y = y + j;
          if (X < 0 || Y < 1 || X >= size || Y >= size) {
            return false;
          }
          const q = Y * size + X;
          if (land[q] !== 1 || at(low, q) || at(low, q - size)) {
            return false;
          }
        }
      }
      return true;
    };
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const a =
          valueNoise(x, y, 17, seed * 7 + 1) * 0.68 + valueNoise(x, y, 6, seed * 7 + 21) * 0.32;
        if (a > 0.585 && open(x, y)) {
          shade[y * size + x] = 1;
        }
      }
    }
    // Pas de lisiere d'une seule tuile : le jeu de tuiles n'a pas de quoi la dessiner.
    for (let k = 0; k < 4; k++) {
      for (let y = 1; y < size - 1; y++) {
        for (let x = 1; x < size - 1; x++) {
          const q = y * size + x;
          if (
            shade[q] &&
            ((!shade[q - 1] && !shade[q + 1]) || (!shade[q - size] && !shade[q + size]))
          ) {
            shade[q] = 0;
          }
        }
      }
    }
  }

  function placeProps(): void {
    add('monastere', SANCTUARY.x, SANCTUARY.y - 6);
    for (const p of world.places) {
      const x = p.x * CELL;
      const y = (p.y + p.depth) * CELL - 6;
      switch (p.kind) {
        case 'chateau':
          add('chateau', x + 128, y);
          add('r2', x + 20, y - 6, 0.6);
          add('b4', x + 232, y - 2);
          break;
        case 'tour':
          add('tour', x + 128, y);
          add('r3', x + 176, y - 2, 0.7);
          add('b1', x + 82, y + 2);
          break;
        case 'maison':
          add('maison', x + 128, y - 4);
          add('s1', x + 60, y - 20);
          add('d14', x + 200, y - 14, 0.5, 'flat');
          break;
        case 'pierres':
          add('r3', x + 34, y - 2, 0.92);
          add('r1', x + 92, y - 26, 0.8);
          add('r4', x + 150, y - 22, 0.86);
          add('r2', x + 210, y - 2, 0.92);
          add('b3', x + 122, y + 2);
          add('s2', x + 64, y + 4);
          break;
        default:
          add('b2', x + 20, y);
      }
    }
  }

  function vegetation(): void {
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        if (!isLand(x, y)) {
          continue;
        }
        const d = world.deco[i];
        const r = hash01(x, y, seed);
        const X = x * CELL + 32;
        const Y = y * CELL + 58;
        if (d === DECO.TREE) {
          const kinds = TREES[level(x, y)] ?? TREES[0];
          const jx = (hash01(x, y, seed + 8) - 0.5) * 34;
          const jy = hash01(y, x, seed + 9) * 16;
          const taille = TREE_SCALE_MIN + hash01(x, y, seed + 10) * TREE_SCALE_SPAN;
          add(kinds?.[Math.floor(r * 4)] ?? 't1', X + jx, Y - jy, taille);
          if (r > 0.6) {
            add(pick(BUSHES, r * 39), X + 24 + jx, Y + 5 - jy);
          } else if (r < 0.2) {
            add(pick(STUMPS, r * 50), X - 26 + jx, Y + 5 - jy);
          }
        } else if (d === DECO.ROCK) {
          add(pick(ROCKS, r * 4), X - 8, Y - 16, 0.72);
          add(pick(ROCKS, r * 40), X + 14, Y - 4, 0.62);
          add(pick(ROCKS, r * 400), X - 16, Y, 0.44);
        } else if (d === DECO.BUSH) {
          add(pick(BUSHES, r * 4), X, Y);
        } else if (terrain[i] === TERRAIN.CLIFF) {
          if (r > 0.8) {
            const rock = r > 0.9;
            add(pick(rock ? ROCKS : BUSHES, r * 400), X, Y + 8, rock ? 0.46 : 0.4);
          }
        } else if (d === DECO.NONE && !world.blocked[i] && r > 0.95) {
          add(pick(DETAILS, hash01(y, x, seed) * 8), X + (r - 0.97) * 700, Y - 10, 0.5, 'flat');
        }
      }
    }
  }

  function seaProps(): void {
    const low = tops[1];
    let duck = false;
    for (let y = 2; y < size - 3; y++) {
      for (let x = 2; x < size - 2; x++) {
        const q = y * size + x;
        if (land[q] || at(low, q) || at(low, q - size) || at(low, q - 2 * size)) {
          continue;
        }
        const near = !!land[q + 2] || !!land[q - 2] || !!land[q + 2 * size] || !!land[q - 2 * size];
        const r = hash01(x, y, seed + 5);
        if (r > (near ? 0.93 : 0.9935)) {
          add(pick(SEA_ROCKS, r * 9999), x * TILE + 16, y * TILE + 26, 0.5, 'water');
        } else if (near && !duck && r < 0.004) {
          duck = true;
          add('canard', x * TILE + 16, y * TILE + 20, 0.5, 'water');
        }
      }
    }
  }
}

/** Des arbres un peu plus petits ou plus grands que la demi-echelle des unites. */
const TREE_SCALE_MIN = 0.42;
const TREE_SCALE_SPAN = 0.17;

/** Les essences par etage : sapins en bas, arbres d'or en haut. */
const TREES: readonly (readonly PropName[])[] = [
  ['t1', 't2', 't1', 't3'],
  ['t2', 't1', 't2', 't4'],
  ['t4', 't2', 't4', 't4'],
  ['t4', 't4', 't4', 't4'],
];
const BUSHES: readonly PropName[] = ['b1', 'b2', 'b3', 'b4'];
const ROCKS: readonly PropName[] = ['r1', 'r2', 'r3', 'r4'];
const STUMPS: readonly PropName[] = ['s1', 's2', 's3'];
const SEA_ROCKS: readonly PropName[] = ['w1', 'w2', 'w3', 'w4'];
const DETAILS: readonly PropName[] = ['d01', 'd02', 'd03', 'd14', 'd15', 'd01', 'd02', 'd03'];

function pick(from: readonly PropName[], v: number): PropName {
  return from[Math.floor(v) % from.length] ?? from[0] ?? 'b1';
}

/** Une tuile a dessiner : la case du jeu de tuiles compose (`composeTileset`), et sa place. */
export interface TileRef {
  sx: number;
  sy: number;
  /** Coin haut-gauche, en tuiles. */
  tx: number;
  ty: number;
}

/** Les teintes d'herbe du jeu compose, dans l'ordre ou `composeTileset` les empile. */
export const GRASS_OF_LEVEL = [0, 1, 2, 3] as const;
export const SHADE_BLOCK = 4;
/** Hauteur d'un bloc de teinte dans le jeu compose, en tuiles. */
export const BLOCK_ROWS = 5;
/** Colonnes du jeu compose : l'herbe plate, le dessus d'un etage, la lisiere, les rampes. */
export const COL = { FLAT: 0, TOP: 4, EDGE: 8, RAMP: 12 } as const;

/** L'index 0-3 d'un bord dans un bloc 4 x 4 : 0 debut, 1 milieu, 2 fin, 3 isole. */
function edge(before: boolean, after: boolean): number {
  if (before && after) {
    return 1;
  }
  if (after) {
    return 0;
  }
  return before ? 2 : 3;
}

/**
 * Les tuiles du sol, dans l'ordre de dessin : l'herbe et le sous-bois, puis
 * chaque etage du plus bas au plus haut. `shadows` : les tuiles ou poser
 * l'ombre d'un etage, et `foam` celles d'ou deborde l'ecume.
 */
export function groundTiles(l: Layout): {
  base: TileRef[];
  levels: { tiles: TileRef[]; shadows: { tx: number; ty: number }[] }[];
  foam: { tx: number; ty: number }[];
} {
  const { size, land } = l;
  const base: TileRef[] = [];
  const foam: { tx: number; ty: number }[] = [];
  const on = (m: Uint8Array | undefined, x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < size && y < size && at(m, y * size + x) > 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!on(land, x, y)) {
        continue;
      }
      const w = on(land, x - 1, y);
      const e = on(land, x + 1, y);
      const n = on(land, x, y - 1);
      const s = on(land, x, y + 1);
      base.push({ sx: COL.FLAT + edge(w, e), sy: edge(n, s), tx: x, ty: y });
      if (!(w && e && n && s)) {
        foam.push({ tx: x, ty: y });
      }
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (on(l.shade, x, y)) {
        base.push({
          sx: COL.EDGE + edge(on(l.shade, x - 1, y), on(l.shade, x + 1, y)),
          sy: SHADE_BLOCK * BLOCK_ROWS + edge(on(l.shade, x, y - 1), on(l.shade, x, y + 1)),
          tx: x,
          ty: y,
        });
      }
    }
  }
  const levels: { tiles: TileRef[]; shadows: { tx: number; ty: number }[] }[] = [];
  for (let k = 1; k <= MAX_HEIGHT; k++) {
    const m = l.tops[k];
    const r = l.ramps[k];
    const row = (GRASS_OF_LEVEL[k] ?? 0) * BLOCK_ROWS;
    const tiles: TileRef[] = [];
    const shadows: { tx: number; ty: number }[] = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const q = y * size + x;
        if (on(m, x, y)) {
          const w = on(m, x - 1, y);
          const e = on(m, x + 1, y);
          const s = on(m, x, y + 1);
          if (!(w && e && s)) {
            if (on(land, x, y)) {
              shadows.push({ tx: x, ty: y });
            } else if (!s) {
              foam.push({ tx: x, ty: y + 1 });
            }
          }
          tiles.push({
            sx: COL.TOP + edge(w || on(r, x - 1, y), e || on(r, x + 1, y)),
            sy: row + edge(on(m, x, y - 1), s || on(l.stairs, x, y + 1)),
            tx: x,
            ty: y,
          });
        } else if (on(m, x, y - 1)) {
          const step = at(l.stairs, q);
          if (step) {
            tiles.push({ sx: COL.EDGE + ([0, 0, 1, 1, 2][step] ?? 0), sy: row + 4, tx: x, ty: y });
            continue;
          }
          const w = on(m, x - 1, y - 1) && !on(l.stairs, x - 1, y);
          const e = on(m, x + 1, y - 1) && !on(l.stairs, x + 1, y);
          // La paroi, au sec ou les pieds dans l'eau.
          const dry = on(land, x, y) ? COL.FLAT : COL.TOP;
          tiles.push({ sx: dry + edge(w, e), sy: row + 4, tx: x, ty: y });
        }
      }
    }
    // Les rampes par-dessus : chaque pas recouvre le bas du precedent.
    for (let x = 0; x < size; x++) {
      for (let y = 0; y < size; y++) {
        if (!on(r, x, y)) {
          continue;
        }
        const left = on(m, x + 1, y);
        for (const j of [0, 1]) {
          tiles.push({ sx: COL.RAMP + (left ? 0 : 1), sy: row + j, tx: x, ty: y + j });
        }
      }
    }
    levels.push({ tiles, shadows });
  }
  return { base, levels, foam };
}
