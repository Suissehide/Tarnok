import type { FlowField } from './flowfield';
import { makeRandom } from './random';
import { sanctuaryCells } from './sanctuary';

/**
 * La carte : une ile en quatre etages, ses falaises, ses escaliers et ses
 * rampes, des ruines, des bois et des rochers — regeneree a l'identique de
 * chaque cote depuis `mapSeed`.
 *
 * ⚠️ **On marche SUR les hauteurs.** Deux cellules libres de hauteurs
 * differentes se touchent sans communiquer : le masque `blocked` ne suffit
 * donc plus, il faut lire aussi `walls` (les cotes fermes). Seuls un escalier
 * (de face) et une rampe (de cote) relient deux etages.
 *
 * Le client **regenere** la carte depuis la graine, il ne la recoit pas : une
 * carte de 7040 px a 64 px par cellule fait 12 100 cellules, et les envoyer
 * couterait plus cher que tout le reste du protocole reuni.
 *
 * Le champ de flux ne concorde entre serveur et client que si les deux murent
 * exactement les memes cellules. Les JOUEURS aussi butent sur ces cellules
 * (`moveOnMap`) : le serveur et la prediction doivent lire le meme masque.
 *
 * ⚠️ **L'ordre des tirages EST la carte.** Tout tirage ajoute ou deplace
 * change toutes les cartes ; les deux cotes executent ce meme code, donc
 * rien ne diverge, mais une graine ne designe plus la meme ile.
 *
 * ⚠️ **Rien que des operations exactes** (+, -, *, /, comparaisons, hachage
 * entier) dans le relief : `Math.hypot` et `Math.sin` ne sont pas garantis au
 * bit pres d'un moteur JS a l'autre, et une seule cellule d'ecart entre Node
 * et Safari suffirait a separer deux hordes.
 */

/** Le sol d'une cellule. `CLIFF` : la paroi au pied d'un etage, jamais praticable. */
export const TERRAIN = { WATER: 0, GRASS: 1, CLIFF: 2 } as const;

/** Ce qui pousse dessus. Les rochers bloquent, les arbres et les buissons non. */
export const DECO = { NONE: 0, TREE: 1, ROCK: 2, BUSH: 3, PLACE: 4 } as const;

/**
 * Les cotes fermes d'une cellule. Chaque cote est porte par la cellule de
 * GAUCHE ou du DESSUS : `EAST` ferme le passage vers `cx + 1`, `SOUTH` vers
 * `cy + 1`. Les deux derniers ne concernent que les tirs, qui passent au-dessus
 * des rochers et de l'eau mais s'arretent aux falaises.
 *
 * `ACCESS_EAST` et `ACCESS_SOUTH` ne ferment rien : ils signalent un cote OUVERT
 * entre deux etages, escalier ou rampe. `FlowField` y repartit la horde.
 */
export const WALL = {
  EAST: 1,
  SOUTH: 2,
  SHOT_EAST: 4,
  SHOT_SOUTH: 8,
  ACCESS_EAST: 16,
  ACCESS_SOUTH: 32,
} as const;

/** Le plus haut etage de l'ile. La plaine est a 0. */
export const MAX_HEIGHT = 3;

/** Un escalier de face : deux cellules de large, `(x, y)` et `(x + 1, y)` en haut. */
export interface Stair {
  x: number;
  y: number;
  /** L'etage du HAUT. */
  level: number;
}

/** Une rampe de cote : trois cellules de haut a partir de `(x, y)`, qui descend vers `x + side`. */
export interface Ramp extends Stair {
  side: -1 | 1;
}

/** Les lieux qui servent de repere : des ruines. Seul le monastere du centre tient debout (`sanctuary.ts`). */
export type PlaceKind = 'chateau' | 'tour' | 'maison' | 'pierres' | 'pre';

/** Un lieu de quatre cellules de large et `depth` de haut ; seule sa derniere rangee bloque. */
export interface Place {
  x: number;
  y: number;
  kind: PlaceKind;
  depth: number;
}

export interface WorldMap {
  cols: number;
  rows: number;
  terrain: Uint8Array;
  /** L'etage de chaque cellule, de 0 a `MAX_HEIGHT`. */
  height: Uint8Array;
  deco: Uint8Array;
  /** 1 = infranchissable, pour la horde (champ de flux) comme pour les joueurs. */
  blocked: Uint8Array;
  /** Les cotes fermes de chaque cellule — voir `WALL`. */
  walls: Uint8Array;
  stairs: Stair[];
  ramps: Ramp[];
  places: Place[];
}

/** Rayon, en cellules, de la zone laissee libre au centre, monastere excepte. */
const SPAWN_CLEARANCE = 4;

/** Toujours au moins `COAST_MIN` cellules d'eau au bord de la carte. */
const COAST_MIN = 3;
/**
 * Le rivage : un carre arrondi (super-ellipse d'exposant 4) de rayon
 * `COAST_RADIUS` en part de la demi-carte, ronge par le bruit jusqu'a
 * `COAST_NOISE` de plus. Plus de bruit, des baies plus profondes.
 */
const COAST_RADIUS = 0.92;
const COAST_NOISE = 0.24;
/** Pas du bruit du rivage, en cellules : plus grand, des caps plus larges. */
const COAST_LATTICE = 7;

/** Aucune hauteur a moins de cette distance du centre, en cellules. */
const RELIEF_CLEARANCE = 9.5;
/** Essais de relief : on garde le premier qui n'enferme presque rien, sinon le meilleur. */
const RELIEF_TRIES = 12;
const RELIEF_CLOSED_OK = 110;
/** Seuils du bruit au-dela desquels une cellule monte, par etage. */
const RAISE_AT = [0, 0.5, 0.5, 0.52] as const;
/** Taille minimale d'un massif, en cellules, par etage. */
const MASSIF_MIN = [0, 16, 10, 8] as const;
/**
 * Un acces par tranche de `CELLS_PER_ACCESS` cellules, `ACCESS_MAX` au plus :
 * un massif est un abri, mais aussi un piege.
 */
const CELLS_PER_ACCESS = 9;
const ACCESS_MAX = 24;
/**
 * La place de manoeuvre, en cellules : largeur d'une corniche autour de l'etage
 * du dessus, et plage laissee entre un massif et la mer. A 2 cellules, un sixieme
 * des hauteurs etait un cul-de-sac (mesure sur 30 iles) ; agrandir la carte seule
 * n'y changeait rien.
 */
const LEDGE = 4;
/** La plus petite langue d'un etage, et le plus grand creux qu'on comble ou elargit, en cellules. */
const TONGUE_W = 5;
const TONGUE_H = 4;
const GAP_Y = 6;
const GAP_X = 5;
/** Ecart minimal entre deux acces d'un meme massif, en cellules. */
const ACCESS_SPACING = 4;
const PONDS = 5;

/** Un nombre de [0, 1[ stable par `(a, b, c)` : hachage entier, exact partout. */
function hash01(a: number, b: number, c = 0): number {
  let h = (a * 374761393 + b * 668265263 + c * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Bruit de valeur lisse, a l'echelle de `lattice` cellules. */
function reliefNoise(x: number, y: number, lattice: number, salt: number): number {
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

/**
 * Les cartes deja generees, la plus recente en dernier. Un salon et ses tests
 * demandent plusieurs fois la meme graine, et le relief coute quelques dizaines
 * de millisecondes. ⚠️ Les tableaux sont PARTAGES : personne ne les ecrit.
 */
const cache = new Map<string, WorldMap>();
const CACHE_MAX = 4;

export function generateWorld(mapSeed: number, cols: number, rows: number): WorldMap {
  const key = `${mapSeed}:${cols}:${rows}`;
  const known = cache.get(key);
  if (known) {
    return known;
  }
  const coast = generateCoast(mapSeed, cols, rows);
  const seed = mapSeed % 1_000_003;
  let best: { world: WorldMap; closed: number } | null = null;
  for (let k = 0; k < RELIEF_TRIES; k++) {
    const tried = raiseRelief(coast, cols, rows, seed + k * 7919);
    if (!best || tried.closed < best.closed) {
      best = tried;
    }
    if (best.closed < RELIEF_CLOSED_OK) {
      break;
    }
  }
  const world = (best ?? raiseRelief(coast, cols, rows, seed)).world;
  cache.set(key, world);
  if (cache.size > CACHE_MAX) {
    cache.delete(cache.keys().next().value ?? key);
  }
  return world;
}

/** Le contour de l'ile : 1 la terre, 0 l'eau. */
function generateCoast(mapSeed: number, cols: number, rows: number): Uint8Array {
  const rng = makeRandom(mapSeed);
  const terrain = new Uint8Array(cols * rows);
  const centreX = Math.floor(cols / 2);
  const centreY = Math.floor(rows / 2);
  const at = (cx: number, cy: number): number => cy * cols + cx;

  // Le rivage : un bruit de valeur grossier (un tirage par noeud du
  // reseau, TOUS tires, dans l'ordre), interpole, decide de la largeur d'eau.
  const lcols = Math.ceil(cols / COAST_LATTICE) + 1;
  const lrows = Math.ceil(rows / COAST_LATTICE) + 1;
  const lattice = Array.from({ length: lcols * lrows }, () => rng());
  const noise = (cx: number, cy: number): number => {
    const fx = cx / COAST_LATTICE;
    const fy = cy / COAST_LATTICE;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const v = (x: number, y: number): number => lattice[y * lcols + x] ?? 0;
    const top = v(x0, y0) * (1 - tx) + v(x0 + 1, y0) * tx;
    const bottom = v(x0, y0 + 1) * (1 - tx) + v(x0 + 1, y0 + 1) * tx;
    return top * (1 - ty) + bottom * ty;
  };
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const edge = Math.min(cx, cy, cols - 1 - cx, rows - 1 - cy);
      const nx = Math.abs(cx - centreX) / (cols / 2);
      const ny = Math.abs(cy - centreY) / (rows / 2);
      const r = (nx ** 4 + ny ** 4) ** 0.25;
      const water = edge < COAST_MIN || r > COAST_RADIUS - noise(cx, cy) * COAST_NOISE;
      terrain[at(cx, cy)] = water ? TERRAIN.WATER : TERRAIN.GRASS;
    }
  }
  return terrain;
}

/** Une cellule et le sens d'un acces : 0 de face, -1 ou 1 de cote. */
type Access = readonly [x: number, y: number, side: -1 | 0 | 1];

/**
 * Monte l'ile en quatre etages, perce les acces, pose les lieux et la
 * vegetation. `closed` compte les cellules libres que le centre n'atteint pas
 * et qu'il a fallu murer : moins il y en a, meilleur est l'essai.
 */
function raiseRelief(
  coast: Uint8Array,
  cols: number,
  rows: number,
  seed: number,
): { world: WorldMap; closed: number } {
  const n = cols * rows;
  const land = Uint8Array.from(coast);
  const height = new Uint8Array(n);
  /** Cellules gardees libres autour des acces. */
  const kept = new Uint8Array(n);
  const deco = new Uint8Array(n);
  const sanctuary = sanctuaryCells(cols, rows);
  for (const i of sanctuary) {
    deco[i] = DECO.PLACE;
  }
  const stairs: Stair[] = [];
  const ramps: Ramp[] = [];
  const places: Place[] = [];
  const mx = cols / 2;
  const my = rows / 2;
  let draws = 0;
  const rnd = (): number => hash01(++draws, seed, 77);
  const at = (x: number, y: number): number => y * cols + x;
  const isLand = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < cols && y < rows && land[at(x, y)] === 1;
  /** L'etage, ou -1 dans l'eau. */
  const h = (x: number, y: number): number => (isLand(x, y) ? (height[at(x, y)] ?? 0) : -1);
  /** Distance au centre, AU CARRE : une racine n'est pas utile, et pas exacte partout. */
  const centre2 = (x: number, y: number): number => (x + 0.5 - mx) ** 2 + (y + 0.5 - my) ** 2;
  /** La paroi : la rangee juste au sud d'un etage plus haut. */
  const cliff = (x: number, y: number): boolean => isLand(x, y) && h(x, y - 1) > h(x, y);
  const flatAt = (x: number, y: number, l: number): boolean => h(x, y) === l && !cliff(x, y);
  const isKept = (x: number, y: number): boolean => kept[at(x, y)] === 1;
  const keep = (x: number, y: number): void => {
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        if (isLand(x + i, y + j)) {
          kept[at(x + i, y + j)] = 1;
        }
      }
    }
  };

  // Ou un acces tient-il ? De face : deux cellules de large dans la paroi.
  const fitsStair = (x: number, y: number, l: number): boolean => {
    for (const a of [0, 1]) {
      if (
        !flatAt(x + a, y, l) ||
        h(x + a, y + 1) !== l - 1 ||
        !flatAt(x + a, y + 2, l - 1) ||
        isKept(x + a, y + 1) ||
        isKept(x + a, y + 2)
      ) {
        return false;
      }
    }
    return (
      h(x - 1, y) === l &&
      h(x + 2, y) === l &&
      h(x - 1, y + 1) === l - 1 &&
      h(x + 2, y + 1) === l - 1
    );
  };
  // De cote : trois cellules de haut le long du bord.
  const fitsRamp = (x: number, y: number, s: -1 | 1, l: number): boolean => {
    for (const b of [0, 1, 2]) {
      if (
        !flatAt(x, y + b, l) ||
        !flatAt(x + s, y + b, l - 1) ||
        !flatAt(x + 2 * s, y + b, l - 1) ||
        isKept(x + s, y + b)
      ) {
        return false;
      }
    }
    return h(x, y - 1) === l && flatAt(x + s, y - 1, l - 1) && h(x + s, y + 3) === l - 1;
  };
  const fits = (a: Access, l: number): boolean =>
    a[2] === 0 ? fitsStair(a[0], a[1], l) : fitsRamp(a[0], a[1], a[2], l);
  const openAccess = ([x, y, s]: Access, level: number): void => {
    if (s === 0) {
      stairs.push({ x, y, level });
      keep(x, y + 1);
      keep(x + 1, y + 1);
      return;
    }
    ramps.push({ x, y, side: s, level });
    for (let b = 0; b < 3; b++) {
      keep(x + s, y + b);
      keep(x, y + b);
    }
  };

  // 1. Les etages, du plus bas au plus haut.
  for (let l = 1; l <= MAX_HEIGHT; l++) {
    const up = growLevel(l);
    const massifs = groupsOf(up, cols, rows);
    for (const cells of massifs) {
      for (const i of cells) {
        height[i] = l;
      }
    }
    // Massif par massif : il ne reste debout que s'il a au moins un acces.
    for (const cells of massifs) {
      if (!pierceMassif(cells, l)) {
        for (const i of cells) {
          height[i] = l - 1;
        }
      }
    }
  }

  function growLevel(l: number): Uint8Array {
    const ok = new Uint8Array(n);
    const m = new Uint8Array(n);
    for (let y = 2; y < rows - 2; y++) {
      for (let x = 2; x < cols - 2; x++) {
        const i = at(x, y);
        if (!isLand(x, y) || centre2(x, y) < RELIEF_CLEARANCE ** 2 || kept[i]) {
          continue;
        }
        if (l === 1) {
          // Une plage tout autour : on fait le tour d'un massif sans buter sur la mer.
          if (ROOM_AROUND.some(([a, b]) => !isLand(x + a, y + b))) {
            continue;
          }
        } else if (cliff(x, y) || ROOM_AROUND.some(([a, b]) => h(x + a, y + b) < l - 1)) {
          continue;
        }
        ok[i] = 1;
        const f =
          reliefNoise(x, y, 15, seed * 3 + 5) * 0.62 +
          reliefNoise(x, y, 6, seed * 3 + 6 + l) * 0.38;
        if (f > (RAISE_AT[l] ?? 1)) {
          m[i] = 1;
        }
      }
    }
    smoothLevel(m, ok, cols, rows);
    return m;
  }

  /** Perce les acces d'un massif. Rend `false` s'il est trop petit ou sans acces possible. */
  function pierceMassif(cells: readonly number[], l: number): boolean {
    if (cells.length < (MASSIF_MIN[l] ?? 0)) {
      return false;
    }
    const front: Access[] = [];
    const sides: Access[] = [];
    for (const i of cells) {
      const x = i % cols;
      const y = (i - x) / cols;
      if (fitsStair(x, y, l)) {
        front.push([x, y, 0]);
      }
      for (const s of [-1, 1] as const) {
        if (fitsRamp(x, y, s, l)) {
          sides.push([x, y, s]);
        }
      }
    }
    const placed: Access[] = [];
    const goal = Math.min(ACCESS_MAX, 2 + Math.floor(cells.length / CELLS_PER_ACCESS));
    // Une face, un cote, une face : `turn` alterne a chaque pose, et toutes les
    // douze tentatives pour ne pas s'obstiner sur un bord deja plein.
    let turn = 0;
    for (let e = 0; e < 160 && placed.length < goal; e++) {
      const wanted = turn % 2 === 1 ? sides : front;
      const pool = wanted.length > 0 ? wanted : wanted === front ? sides : front;
      const k = Math.floor(rnd() * pool.length);
      const pick = pool[k];
      if (!pick) {
        break;
      }
      if (
        placed.some((p) => (p[0] - pick[0]) ** 2 + (p[1] - pick[1]) ** 2 <= ACCESS_SPACING ** 2)
      ) {
        if (e % 12 === 11) {
          turn++;
        }
        continue;
      }
      if (!fits(pick, l)) {
        pool.splice(k, 1);
        continue;
      }
      turn++;
      placed.push(pick);
      openAccess(pick, l);
    }
    return placed.length > 0;
  }

  // 2. Ce qui bloque, et ce qui communique.
  const blocked = new Uint8Array(n);
  const walls = new Uint8Array(n);
  const cliffs = new Uint8Array(n);
  const levels = new Uint8Array(n);
  const stairCells = new Set<number>();
  const rampEdges = new Set<number>();
  const paint = (): void => {
    stairCells.clear();
    rampEdges.clear();
    for (const s of stairs) {
      stairCells.add(at(s.x, s.y + 1));
      stairCells.add(at(s.x + 1, s.y + 1));
    }
    for (const r of ramps) {
      for (let j = 0; j < 3; j++) {
        rampEdges.add(at(Math.min(r.x, r.x + r.side), r.y + j));
      }
    }
    // Des tableaux plats plutot que `h` et `cliff` cellule par cellule : cette
    // passe se rejoue a chaque acces ouvert, et une partie en cours attend.
    for (let i = 0; i < n; i++) {
      const wet = land[i] !== 1;
      const face = !wet && i >= cols && land[i - cols] === 1 && !stairCells.has(i);
      cliffs[i] = face && (height[i - cols] ?? 0) > (height[i] ?? 0) ? 1 : 0;
      levels[i] = wet ? 0 : (height[i] ?? 0);
      blocked[i] = wet || cliffs[i] || deco[i] === DECO.ROCK ? 1 : 0;
    }
    for (const p of places) {
      for (const i of PLACE_FOOT[p.kind]) {
        blocked[at(p.x + i, p.y + p.depth - 1)] = 1;
      }
    }
    for (const i of sanctuary) {
      blocked[i] = 1;
    }
    for (let i = 0; i < n; i++) {
      let w = 0;
      if (i % cols < cols - 1) {
        if (levels[i] !== levels[i + 1] && !rampEdges.has(i)) {
          w |= WALL.EAST | WALL.SHOT_EAST;
        } else if (levels[i] !== levels[i + 1]) {
          w |= WALL.ACCESS_EAST;
        } else if (cliffs[i] !== cliffs[i + 1]) {
          // La paroi elle-meme arrete un tir venu d'en bas, de face comme de biais.
          w |= WALL.SHOT_EAST;
        }
      }
      if (i + cols < n) {
        if (levels[i] !== levels[i + cols] && !stairCells.has(i + cols)) {
          w |= WALL.SOUTH | WALL.SHOT_SOUTH;
        } else if (levels[i] !== levels[i + cols]) {
          w |= WALL.ACCESS_SOUTH;
        } else if (cliffs[i] !== cliffs[i + cols]) {
          w |= WALL.SHOT_SOUTH;
        }
      }
      walls[i] = w;
    }
  };
  const centre = at(Math.floor(mx), Math.floor(my));
  const reach = (): Uint8Array => reachable(centre, blocked, walls, cols, rows);

  // 3. Reunir : tant qu'un morceau d'ile reste coupe du centre, on ouvre un
  // acces de plus vers lui.
  for (let e = 0; e < 30; e++) {
    paint();
    const seen = reach();
    const candidates: Access[] = [];
    for (let y = 3; y < rows - 4; y++) {
      for (let x = 3; x < cols - 4; x++) {
        const l = height[at(x, y)] ?? 0;
        if (l === 0) {
          continue;
        }
        for (const s of [0, -1, 1] as const) {
          const other = s === 0 ? at(x, y + 2) : at(x + s, y + 1);
          if (seen[at(x, y)] !== seen[other] && fits([x, y, s], l)) {
            candidates.push([x, y, s]);
          }
        }
      }
    }
    const pick = candidates[Math.floor(rnd() * candidates.length)];
    if (!pick) {
      break;
    }
    openAccess(pick, height[at(pick[0], pick[1])] ?? 1);
  }

  /** Un rectangle d'un seul tenant a l'etage `l`, marge comprise, loin du centre. */
  const isFlat = (
    x: number,
    y: number,
    w: number,
    d: number,
    margin: number,
    l: number,
  ): boolean => {
    for (let j = -margin; j < d + margin; j++) {
      for (let i = -margin; i < w + margin; i++) {
        if (!flatAt(x + i, y + j, l) || isKept(x + i, y + j) || deco[at(x + i, y + j)]) {
          return false;
        }
      }
    }
    return Math.max(Math.abs(x + w / 2 - mx) - w / 2, Math.abs(y + d / 2 - my) - d / 2) > 7;
  };

  // 4. Les etangs, dans la plaine.
  for (let e = 0, made = 0; e < 500 && made < PONDS; e++) {
    const a = 2 + rnd() * 2.2;
    const b = 1.6 + rnd() * 1.4;
    const x = Math.floor(rnd() * cols);
    const y = Math.floor(rnd() * rows);
    const r = Math.ceil(a) + 1;
    if (!isFlat(x - r, y - r, r * 2, r * 2, 1, 0)) {
      continue;
    }
    for (let j = -r; j <= r; j++) {
      for (let i = -r; i <= r; i++) {
        const d = (i / a) ** 2 + (j / b) ** 2;
        if (d < 1 + 0.5 * (reliefNoise(x + i, y + j, 2, seed) - 0.5)) {
          land[at(x + i, y + j)] = 0;
        }
      }
    }
    made++;
  }

  // 5. Les lieux : les ruines sur les hauteurs d'abord.
  for (const [kind, wanted] of PLACE_PLAN) {
    placeOne(kind, wanted);
  }
  function placeOne(kind: PlaceKind, wanted: number): void {
    for (let l = wanted; l >= 0; l--) {
      const depth = l > 1 ? 2 : 3;
      for (let e = 0; e < 420; e++) {
        const x = Math.floor(rnd() * cols);
        const y = Math.floor(rnd() * rows);
        if (
          !isFlat(x, y, 4, depth, l > 1 ? 0 : 1, l) ||
          places.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 < 81)
        ) {
          continue;
        }
        places.push({ x, y, kind, depth });
        for (let j = 0; j < depth; j++) {
          for (let i = 0; i < 4; i++) {
            deco[at(x + i, y + j)] = DECO.PLACE;
          }
        }
        return;
      }
    }
  }

  // 6. La vegetation change avec l'altitude : bois en bas, bosquets au premier,
  // roche en haut.
  for (let y = 2; y < rows - 2; y++) {
    for (let x = 2; x < cols - 2; x++) {
      const i = at(x, y);
      if (!isLand(x, y) || deco[i] || kept[i] || cliff(x, y)) {
        continue;
      }
      const l = height[i] ?? 0;
      const c = centre2(x, y);
      const q = hash01(x, y, seed + 40);
      if (c < 49 || nearSpawn(x, y)) {
        if (c > 16 && q > 0.95) {
          deco[i] = DECO.BUSH;
        }
        continue;
      }
      const f = reliefNoise(x, y, 8, seed + 31);
      if (f > (WOOD_AT[l] ?? 1) && q < (f - (WOOD_FROM[l] ?? 1)) * 3) {
        deco[i] = DECO.TREE;
      } else if (q > (ROCK_AT[l] ?? 1)) {
        deco[i] = DECO.ROCK;
      } else if (f > 0.5 && q > 0.86) {
        deco[i] = DECO.BUSH;
      }
    }
  }
  function nearSpawn(x: number, y: number): boolean {
    return (
      Math.abs(x - Math.floor(mx)) <= SPAWN_CLEARANCE + 1 &&
      Math.abs(y - Math.floor(my)) <= SPAWN_CLEARANCE + 1
    );
  }

  // 7. Un rocher ne ferme jamais un passage : on retire celui qui coupe la route.
  let seen: Uint8Array = new Uint8Array(n);
  paint();
  for (let e = 0; e < 60; e++) {
    seen = reach();
    let cleared = false;
    for (let i = cols; i < n - cols; i++) {
      if (deco[i] !== DECO.ROCK) {
        continue;
      }
      let inside = false;
      let outside = false;
      for (const o of [1, -1, cols, -cols]) {
        if (height[i + o] !== height[i] || blocked[i + o]) {
          continue;
        }
        if (seen[i + o]) {
          inside = true;
        } else {
          outside = true;
        }
      }
      if (inside && outside) {
        deco[i] = DECO.NONE;
        blocked[i] = 0;
        cleared = true;
      }
    }
    if (!cleared) {
      break;
    }
  }

  // Un acces que personne n'atteint redevient une falaise : pas d'escalier qui
  // mene a une poche fermee.
  const useful = (a: Stair, side: number): boolean =>
    seen[at(a.x, a.y)] === 1 && seen[side === 0 ? at(a.x, a.y + 1) : at(a.x + side, a.y)] === 1;
  const keptStairs = stairs.filter((s) => useful(s, 0));
  const keptRamps = ramps.filter((r) => useful(r, r.side));
  if (keptStairs.length < stairs.length || keptRamps.length < ramps.length) {
    stairs.splice(0, stairs.length, ...keptStairs);
    ramps.splice(0, ramps.length, ...keptRamps);
    paint();
    seen = reach();
  }

  // 8. Aucune poche : toute cellule libre que le centre n'atteint pas est
  // muree, et un rocher dit pourquoi on n'y entre pas (jamais un arbre : on le
  // traverse).
  let closed = 0;
  for (let i = 0; i < n; i++) {
    if (!seen[i] && !blocked[i]) {
      blocked[i] = 1;
      closed++;
      if (deco[i] !== DECO.PLACE) {
        deco[i] = DECO.ROCK;
      }
    }
  }

  const terrain = new Uint8Array(n);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = at(x, y);
      terrain[i] = !isLand(x, y)
        ? TERRAIN.WATER
        : cliff(x, y) && !stairCells.has(i)
          ? TERRAIN.CLIFF
          : TERRAIN.GRASS;
      if (!isLand(x, y)) {
        height[i] = 0;
      }
    }
  }
  return {
    world: { cols, rows, terrain, height, deco, blocked, walls, stairs, ramps, places },
    closed,
  };
}

/**
 * Ce qu'un etage laisse autour de lui sur l'etage du dessous : un disque de
 * `LEDGE` cellules, une rangee de plus au sud pour la paroi.
 */
const ROOM_AROUND: readonly (readonly [number, number])[] = Array.from(
  { length: (2 * LEDGE + 1) * (2 * LEDGE + 2) },
  (_, k): readonly [number, number] => [
    (k % (2 * LEDGE + 1)) - LEDGE,
    Math.floor(k / (2 * LEDGE + 1)) - LEDGE,
  ],
).filter(([a, b]) => a * a + (b > 0 ? b - 1 : b) ** 2 <= LEDGE * LEDGE);

/** Les cellules (de 0 a 3, derniere rangee) qu'un lieu bloque. */
const PLACE_FOOT: Record<PlaceKind, readonly number[]> = {
  chateau: [0, 1, 2, 3],
  tour: [1, 2],
  maison: [1, 2],
  pierres: [0, 1, 2, 3],
  pre: [],
};

/** Les lieux d'une ile, et l'etage ou chacun se tente d'abord. */
const PLACE_PLAN: readonly (readonly [PlaceKind, number])[] = [
  ['chateau', 3],
  ['pierres', 3],
  ['chateau', 2],
  ['tour', 2],
  ['pre', 1],
  ['tour', 1],
  ['pierres', 2],
  ['maison', 0],
  ['pre', 0],
  ['chateau', 1],
  ['maison', 1],
  ['pre', 0],
];

/** Seuils de la vegetation, par etage. */
const WOOD_AT = [0.585, 0.64, 0.7, 0.8] as const;
const WOOD_FROM = [0.51, 0.56, 0.61, 0.7] as const;
const ROCK_AT = [0.994, 0.99, 0.985, 0.98] as const;

/**
 * Nettoie un etage : pas de langue plus fine que `TONGUE_W` x `TONGUE_H`, pas de creux
 * trop etroit pour la paroi et un passage.
 */
function smoothLevel(m: Uint8Array, ok: Uint8Array, cols: number, rows: number): void {
  const at = (x: number, y: number): number => y * cols + x;
  const PASSES = 14;
  for (let e = 0; e < PASSES; e++) {
    let changed = false;
    const old = m.slice();
    const covered = (x: number, y: number): boolean => {
      for (let b = 1 - TONGUE_H; b <= 0; b++) {
        for (let a = 1 - TONGUE_W; a <= 0; a++) {
          let full = true;
          for (let j = 0; j < TONGUE_H && full; j++) {
            for (let i = 0; i < TONGUE_W && full; i++) {
              full = old[at(x + a + i, y + b + j)] === 1;
            }
          }
          if (full) {
            return true;
          }
        }
      }
      return false;
    };
    for (let y = 2; y < rows - 2; y++) {
      for (let x = 2; x < cols - 2; x++) {
        if (old[at(x, y)] && !covered(x, y)) {
          m[at(x, y)] = 0;
          changed = true;
        }
      }
    }
    // Un creux se comble tant qu'on peut ; passe la moitie des essais, c'est
    // l'autre bord qui recule.
    const fill = e < PASSES / 2;
    const closeGap = (start: number, step: number, from: number, to: number): void => {
      for (let q = from; q <= to; q++) {
        if (!m[start + q * step]) {
          continue;
        }
        let canFill = fill;
        for (let j = 1; j < q; j++) {
          canFill = canFill && ok[start + j * step] === 1;
        }
        for (let j = canFill ? 1 : q; canFill ? j < q : j <= to; j++) {
          m[start + j * step] = canFill ? 1 : 0;
        }
        changed = true;
        return;
      }
    };
    for (let x = 2; x < cols - 2; x++) {
      for (let y = 2; y < rows - GAP_Y - 2; y++) {
        if (m[at(x, y)] && !m[at(x, y + 1)]) {
          closeGap(at(x, y), cols, 2, GAP_Y);
        }
      }
    }
    for (let y = 2; y < rows - 2; y++) {
      for (let x = 2; x < cols - GAP_X - 2; x++) {
        if (m[at(x, y)] && !m[at(x + 1, y)]) {
          closeGap(at(x, y), 1, 2, GAP_X);
        }
      }
    }
    if (!changed) {
      return;
    }
  }
}

/** Les groupes 4-connexes des cellules a 1. */
function groupsOf(m: Uint8Array, cols: number, rows: number): number[][] {
  const seen = new Uint8Array(cols * rows);
  const out: number[][] = [];
  for (let start = 0; start < m.length; start++) {
    if (!m[start] || seen[start]) {
      continue;
    }
    const cells = [start];
    seen[start] = 1;
    // `for...of` lit la liste pendant qu'elle grandit : un parcours en largeur.
    for (const i of cells) {
      for (const o of [1, -1, cols, -cols]) {
        if (m[i + o] && !seen[i + o]) {
          seen[i + o] = 1;
          cells.push(i + o);
        }
      }
    }
    out.push(cells);
  }
  return out;
}

/** Les cellules libres atteintes depuis `start`, cotes fermes compris. */
export function reachable(
  start: number,
  blocked: Uint8Array,
  walls: Uint8Array,
  cols: number,
  rows: number,
): Uint8Array {
  const seen = new Uint8Array(cols * rows);
  seen[start] = 1;
  const queue = [start];
  const visit = (i: number): void => {
    if (!seen[i] && !blocked[i]) {
      seen[i] = 1;
      queue.push(i);
    }
  };
  for (const i of queue) {
    const x = i % cols;
    if (x < cols - 1 && !((walls[i] ?? 0) & WALL.EAST)) {
      visit(i + 1);
    }
    if (x > 0 && !((walls[i - 1] ?? 0) & WALL.EAST)) {
      visit(i - 1);
    }
    if (i + cols < seen.length && !((walls[i] ?? 0) & WALL.SOUTH)) {
      visit(i + cols);
    }
    if (i >= cols && !((walls[i - cols] ?? 0) & WALL.SOUTH)) {
      visit(i - cols);
    }
  }
  return seen;
}

/** Ce qu'il faut pour savoir si l'on passe d'un point a un autre. `FlowField` le satisfait. */
export interface Ground {
  readonly walls: Uint8Array;
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
}

/**
 * Vrai si un cote ferme separe les cellules de deux points VOISINS (moins d'une
 * cellule d'ecart). En diagonale, les quatre cotes du coin doivent etre
 * ouverts : on ne se faufile pas par l'angle d'une falaise.
 *
 * `shot` : la regle des tirs, qui passent au-dessus des arbres et de l'eau.
 */
export function wallBetween(
  g: Ground,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  shot = false,
): boolean {
  const { cols, rows, cellSize, walls } = g;
  const x0 = Math.floor(ax / cellSize);
  const y0 = Math.floor(ay / cellSize);
  const x1 = Math.floor(bx / cellSize);
  const y1 = Math.floor(by / cellSize);
  if (x0 === x1 && y0 === y1) {
    return false;
  }
  if (
    x0 < 0 ||
    y0 < 0 ||
    x1 < 0 ||
    y1 < 0 ||
    x0 >= cols ||
    x1 >= cols ||
    y0 >= rows ||
    y1 >= rows
  ) {
    return false;
  }
  const east = shot ? WALL.SHOT_EAST : WALL.EAST;
  const south = shot ? WALL.SHOT_SOUTH : WALL.SOUTH;
  const mx = Math.min(x0, x1);
  const my = Math.min(y0, y1);
  const a = walls[my * cols + mx] ?? 0;
  if (y0 === y1) {
    return (a & east) !== 0;
  }
  if (x0 === x1) {
    return (a & south) !== 0;
  }
  return (
    (a & (east | south)) !== 0 ||
    ((walls[(my + 1) * cols + mx] ?? 0) & east) !== 0 ||
    ((walls[my * cols + mx + 1] ?? 0) & south) !== 0
  );
}

/**
 * Avance un tir de `a` vers `b` et rend le dernier point libre avant une
 * falaise, dans `out` ; `false` si rien ne l'arrete. Parcouru par quarts de
 * cellule : un projectile rapide ne saute pas une paroi.
 */
export function shotStop(
  g: Ground,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  out: { x: number; y: number },
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / (g.cellSize / 4)));
  let px = ax;
  let py = ay;
  for (let k = 1; k <= n; k++) {
    const qx = ax + (dx * k) / n;
    const qy = ay + (dy * k) / n;
    if (wallBetween(g, px, py, qx, qy, true)) {
      out.x = px;
      out.y = py;
      return true;
    }
    px = qx;
    py = qy;
  }
  return false;
}

/** Le masque d'obstacles seul — ce que lisent le champ de flux et les vagues. */
export function generateObstacles(mapSeed: number, cols: number, rows: number): Uint8Array {
  return generateWorld(mapSeed, cols, rows).blocked;
}

/**
 * Reporte un masque d'obstacles, et les cotes fermes s'il y en a, dans un
 * champ, en effacant les precedents.
 */
export function applyObstacles(field: FlowField, mask: Uint8Array, walls?: Uint8Array): void {
  field.blocked.fill(0);
  field.blocked.set(mask);
  field.setWalls(walls);
}

/**
 * Le rayon de collision d'un joueur contre le decor, en px monde. Le centre du
 * joueur s'arrete a ce rayon d'une cellule bloquee : le personnage ne mord pas
 * dans l'eau ni dans le tronc.
 */
export const PLAYER_BODY_RADIUS = 20;

/**
 * Au-dela, `moveOnMap` decoupe le pas : un dash s'arreterait sinon a plus de
 * 30 px d'un mur, et un pas plus long qu'une cellule en sauterait une.
 */
const MAX_MOVE_STEP = 16;

/**
 * Avance un joueur de `(dx, dy)` sur la carte, axe par axe : bloque sur un axe,
 * il glisse encore sur l'autre — le long d'une falaise plutot que colle a elle.
 *
 * ⚠️ **Appelee des DEUX cotes** — `Room.step` et `PredictedPlayer.predict`. Une
 * regle de collision differente d'un cote ferait reconcilier le joueur a
 * chaque snapshot contre un mur que sa prediction traverse.
 *
 * Un joueur DEJA dans une cellule bloquee (une teleportation, une carte
 * changee) se deplace librement jusqu'a en sortir : jamais d'enfermement.
 *
 * `walls` : les cotes fermes (bord d'un etage). Sans eux, seules les cellules
 * bloquees arretent.
 */
export function moveOnMap(
  x: number,
  y: number,
  dx: number,
  dy: number,
  mask: Uint8Array,
  cols: number,
  rows: number,
  cellSize: number,
  mapSize: number,
  walls?: Uint8Array,
): { x: number; y: number } {
  const parts = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / MAX_MOVE_STEP);
  if (parts > 1) {
    let pos = { x, y };
    for (let i = 0; i < parts; i++) {
      pos = moveOnMap(
        pos.x,
        pos.y,
        dx / parts,
        dy / parts,
        mask,
        cols,
        rows,
        cellSize,
        mapSize,
        walls,
      );
    }
    return pos;
  }
  const blockedAt = (px: number, py: number): boolean => {
    const cx = Math.floor(px / cellSize);
    const cy = Math.floor(py / cellSize);
    return cx >= 0 && cy >= 0 && cx < cols && cy < rows && mask[cy * cols + cx] === 1;
  };
  const ground = walls ? { walls, cols, rows, cellSize } : null;
  // Le corps depasse le centre : c'est son BORD qui ne doit pas franchir la falaise.
  const stops = (ax: number, ay: number, bx: number, by: number): boolean =>
    blockedAt(bx, by) || (ground !== null && wallBetween(ground, ax, ay, bx, by));
  const clampMap = (v: number): number => (v < 0 ? 0 : v > mapSize ? mapSize : v);
  if (blockedAt(x, y)) {
    return { x: clampMap(x + dx), y: clampMap(y + dy) };
  }
  let nx = x;
  let ny = y;
  if (dx !== 0) {
    const tx = clampMap(x + dx);
    if (!stops(nx, ny, tx + Math.sign(dx) * PLAYER_BODY_RADIUS, ny)) {
      nx = tx;
    }
  }
  if (dy !== 0) {
    const ty = clampMap(y + dy);
    if (!stops(nx, ny, nx, ty + Math.sign(dy) * PLAYER_BODY_RADIUS)) {
      ny = ty;
    }
  }
  return { x: nx, y: ny };
}
