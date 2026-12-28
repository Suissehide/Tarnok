import { MAX_HEIGHT } from '@shared/worldmap';

import forgeMeta from '../assets/fx/forge.json';
import forgeUrl from '../assets/fx/forge.png';
import {
  groundTiles,
  hash01,
  type Layout,
  PROPS,
  type Prop,
  type PropName,
  TILE,
  type TileRef,
} from '../render/terrain-layout';
import { composeTileset, FPS, TERRAIN_SHEETS } from '../render/terrain-renderer';
import { ASSETS_BASE } from './config';

/**
 * Les decors des menus : la meme ile, a quatre moments — le menu, le salon,
 * la defaite (la nuit) et l'extraction (le jour, le coffre ouvert).
 *
 * ⚠️ **Dessines dans le navigateur, jamais livres en image** : ils sont faits
 * des tuiles du pack, que la licence interdit de redistribuer. Le meme
 * habillage que la carte du jeu (`terrain-layout.ts`), sur un plan ecrit a la
 * main. Une planche absente laisse la mer, sans erreur.
 */
interface Plan {
  /** Une lettre par tuile de 32 px : `.` herbe, un chiffre le sous-bois. */
  land: readonly string[];
  /** L'etage de chaque tuile, 0 a `MAX_HEIGHT`. */
  high: readonly string[];
  /** Coin de chaque escalier de quatre tuiles. */
  stairs: readonly (readonly number[])[];
  props: readonly (readonly [string, number, number, number?])[];
}

export type SceneName = keyof typeof PLANS;

export const PLANS = {
  menu: {
    land: [
      '',
      '               .......   ...',
      '             ............... .',
      '             ................',
      '            .................',
      '           ..................',
      '           ....111...........',
      '            ..11111.........',
      '             .11111.....333.',
      '             ..111.....33333.',
      '            ..........3333333',
      '           ............33333.',
      '           ..................',
      '            ................',
      '              ......  ......',
      '               ...      ...',
    ],
    high: [
      '',
      '0000000000000000111111100011',
      '00000000000000011111111111111',
      '0000000000000001222222222111',
      '00000000000000112333333321111',
      '00000000000000112333333321111',
      '00000000000000111222222222211',
      '00000000000000111222222222211',
      '0000000000000011111111111111',
      '0000000000000011111111111111',
    ],
    stairs: [
      [18, 6],
      [20, 8],
      [16, 10],
    ],
    props: [
      ['chateau', 656, 186, 0.6],
      ['tour', 520, 276],
      ['t2', 470, 130],
      ['t4', 520, 112],
      ['t4', 498, 150],
      ['t2', 476, 214],
      ['t4', 560, 140],
      ['t4', 600, 130],
      ['r2', 820, 170],
      ['t3', 900, 390],
      ['t4', 850, 412],
      ['t3', 884, 436],
      ['t1', 400, 196],
      ['mouton', 470, 420, 0.42],
      ['mouton', 512, 436, 0.42],
      ['t2', 392, 440],
      ['t1', 426, 440],
      ['b2', 470, 462],
      ['r1', 820, 450],
      ['r3', 846, 456],
      ['b4', 560, 300],
      ['d01', 620, 470],
      ['d03', 540, 452],
      ['w2', 360, 300],
      ['w4', 944, 210],
      ['w1', 560, 508],
      ['w3', 330, 150],
      ['canard', 640, 500],
    ],
  },
  salon: {
    land: [
      '',
      '',
      '',
      '     ......      ..',
      '    ...............',
      '   ...222........11',
      '   ..22222.......11',
      '   ..22222.........',
      '   ................',
      '    ...............',
      '      .......    ..',
    ],
    high: [],
    stairs: [],
    props: [
      ['t2', 118, 186],
      ['t1', 178, 122],
      ['tour', 470, 166],
      ['t3', 556, 150],
      ['t4', 526, 140],
      ['b1', 240, 132],
      ['r1', 300, 140],
      ['s1', 150, 140],
      ['b4', 400, 140],
      ['d17', 350, 150],
      ['w2', 20, 260],
      ['w4', 610, 120],
    ],
  },
  defaite: {
    land: [
      '',
      '   .........      ........',
      '  ...............1111......',
      ' ...3333.........11111......',
      ' ..3333333.......111111......',
      '...33333333..................',
      '...33333333...........333....',
      '....333333...........33333...',
      '.....................33333...',
      '.............................',
      '..1111.......................',
      '..11111..........1111........',
      '...111..........111111.......',
      '................11111........',
      ' ............................',
      ' ............................',
      '  ...........................',
    ],
    high: [
      '',
      '',
      '00000111111111111111111111',
      '000011122222222222222221111',
      '000011122222333333222221111',
      '000011122222333333222221111',
      '000011122222222222222221111',
      '000011111222222222222111111',
      '000011111111111111111111111',
    ],
    stairs: [
      [13, 6],
      [8, 8],
      [18, 8],
      [13, 9],
    ],
    props: [
      ['chateau', 480, 186, 0.6],
      ['tour', 300, 212],
      ['tour', 664, 206],
      ['maison', 760, 252],
      ['r2', 400, 230],
      ['r3', 560, 226],
      ['s1', 180, 150],
      ['s2', 150, 250],
      ['s3', 820, 150],
      ['t4', 96, 150],
      ['t2', 866, 180],
      ['d14', 330, 270],
      ['d15', 620, 262],
      ['d14', 540, 280],
      ['r2', 820, 276],
      ['r4', 200, 286],
      ['d15', 430, 300],
      ['w2', 30, 20],
      ['w4', 930, 30],
    ],
  },
  victoire: {
    land: [
      '',
      '   .........      ........',
      '  ...............1111......',
      ' ...3333.........11111......',
      ' ..3333333.......111111......',
      '...33333333..................',
      '...33333333...........333....',
      '....333333...........33333...',
      '.....................33333...',
      '.............................',
      '..1111.......................',
      '..11111..........1111........',
      '...111..........111111.......',
      '................11111........',
      ' ............................',
      ' ............................',
      '  ...........................',
    ],
    high: [
      '',
      '',
      '00000111111111111111111111',
      '000011122222222222222221111',
      '000011122222333333222221111',
      '000011122222333333222221111',
      '000011122222222222222221111',
      '000011111222222222222111111',
      '000011111111111111111111111',
    ],
    stairs: [
      [13, 6],
      [8, 8],
      [18, 8],
      [13, 9],
    ],
    props: [
      ['tour', 664, 206],
      ['t2', 240, 168],
      ['t4', 270, 150],
      ['t4', 700, 150],
      ['t2', 736, 180],
      ['t1', 96, 150],
      ['t2', 120, 190],
      ['t3', 60, 200],
      ['t3', 850, 150],
      ['t1', 870, 190],
      ['b1', 216, 276],
      ['b3', 742, 280],
      ['b2', 150, 284],
      ['b4', 800, 276],
      ['mouton', 200, 250, 0.42],
      ['mouton', 236, 262, 0.42],
      ['mouton', 770, 250, 0.42],
      ['d01', 400, 276],
      ['d03', 560, 274],
      ['w2', 30, 20],
      ['w4', 930, 30],
      ['canard', 900, 30],
    ],
  },
} as const satisfies Record<string, Plan>;

/** Le cadre des ecrans, en px monde : le canevas de 1920 x 1080 a deux texels par px. */
const WIDTH = 960;
const HEIGHT = 540;
/** Marge du plan autour du cadre, en tuiles : un rivage de bord a besoin de voisins. */
const PAD = 2;

export function sceneLayout(plan: Plan): Layout {
  const size = 36;
  const cells = size * size;
  const layer = (): Uint8Array => new Uint8Array(cells);
  const l: Layout = {
    size,
    land: layer(),
    shade: layer(),
    tops: Array.from({ length: MAX_HEIGHT + 1 }, layer),
    stairs: layer(),
    ramps: Array.from({ length: MAX_HEIGHT + 1 }, layer),
    props: [],
  };
  const each = (rows: readonly string[], put: (ch: string, q: number) => void): void => {
    for (const [y, row] of rows.entries()) {
      for (const [x, ch] of [...row].entries()) {
        put(ch, (y + PAD) * size + x + PAD);
      }
    }
  };
  each(plan.land, (ch, q) => {
    if (ch !== ' ') {
      l.land[q] = 1;
      l.shade[q] = ch === '.' ? 0 : 1;
    }
  });
  each(plan.high, (ch, q) => {
    for (let k = 1; k <= Number(ch); k++) {
      const top = l.tops[k];
      if (top) {
        top[q] = 1;
      }
    }
  });
  for (const [x = 0, y = 0] of plan.stairs) {
    for (let i = 0; i < 4; i++) {
      l.stairs[(y + PAD) * size + x + PAD + i] = 1 + i;
    }
  }
  l.props = plan.props
    .map(([name, x, y, scale]): Prop => {
      const flat = /^d(0|1[2-5])/.test(name);
      const wet = /^w\d|canard/.test(name);
      return {
        name: name as PropName,
        x,
        y,
        scale: scale ?? 0.5,
        layer: wet ? 'water' : flat ? 'flat' : 'tall',
        phase: Math.floor(hash01(x, y, 9) * 97),
      };
    })
    .sort((a, b) => Number(b.layer === 'flat') - Number(a.layer === 'flat') || a.y - b.y);
  return l;
}

const images = new Map<string, Promise<HTMLImageElement>>();
function image(url: string): Promise<HTMLImageElement> {
  let p = images.get(url);
  if (!p) {
    const img = new Image();
    img.src = url;
    p = img.decode().then(() => img);
    images.set(url, p);
  }
  return p;
}

let tileset: Promise<HTMLCanvasElement> | null = null;
function sharedTileset(): Promise<HTMLCanvasElement> {
  tileset ??= Promise.all([
    Promise.all(TERRAIN_SHEETS.tilesets.map((p) => image(`${ASSETS_BASE}/${p}`))),
    image(`${ASSETS_BASE}/${TERRAIN_SHEETS.stairs}`),
  ]).then(([sheets, stairs]) => composeTileset(sheets, stairs));
  return tileset;
}

/** Ces decors bougent : l'ecume bat le rivage, les arbres se balancent. Les fins de partie sont fixes. */
const ANIMATED: ReadonlySet<SceneName> = new Set(['menu', 'salon']);

/** Les arbres changent d'image trois fois moins souvent que l'ecume : une brise, pas une bourrasque. */
const TREE_SLOWDOWN = 3;

/** Dessine `name` sur `canvas` (1920 x 1080). Ne leve jamais : sans planches, reste la mer. */
export async function paintScene(canvas: HTMLCanvasElement, name: SceneName): Promise<void> {
  const g = canvas.getContext('2d');
  if (!g) {
    return;
  }
  try {
    const plan: Plan = PLANS[name];
    const layout = sceneLayout(plan);
    const names = [...new Set(layout.props.map((p) => p.name))];
    const [tiles, foam, shadow, sheets, forge] = await Promise.all([
      sharedTileset(),
      image(`${ASSETS_BASE}/${TERRAIN_SHEETS.foam}`),
      image(`${ASSETS_BASE}/${TERRAIN_SHEETS.shadow}`),
      Promise.all(names.map((n) => image(`${ASSETS_BASE}/${PROPS[n][0]}`))),
      image(forgeUrl),
    ]);
    const sprites = new Map(names.map((n, i) => [n, sheets[i]]));
    canvas.width = WIDTH * 2;
    canvas.height = HEIGHT * 2;
    // Le sol ne bouge pas : dessine une fois a part, puis pose sur l'ecume a chaque image.
    const still = document.createElement('canvas');
    still.width = canvas.width;
    still.height = canvas.height;
    const land = still.getContext('2d');
    if (!land) {
      return;
    }
    g.imageSmoothingEnabled = false;
    land.imageSmoothingEnabled = false;
    land.setTransform(2, 0, 0, 2, -PAD * TILE * 2, -PAD * TILE * 2);
    const tile = (t: TileRef): void => {
      land.drawImage(tiles, t.sx * 64, t.sy * 64, 64, 64, t.tx * TILE, t.ty * TILE, TILE, TILE);
    };
    const prop = (p: Prop, frame: number): void => {
      const img = sprites.get(p.name);
      if (!img) {
        return;
      }
      const [, w, foot] = PROPS[p.name];
      const n = Math.max(1, Math.floor(img.width / w));
      const step = Math.floor((frame + p.phase) / (/^t\d/.test(p.name) ? TREE_SLOWDOWN : 1));
      g.drawImage(
        img,
        (step % n) * w,
        0,
        w,
        img.height,
        p.x + PAD * TILE - (w / 2) * p.scale,
        p.y + PAD * TILE - foot * p.scale,
        w * p.scale,
        img.height * p.scale,
      );
    };
    const ground = groundTiles(layout);
    ground.base.forEach(tile);
    for (const l of ground.levels) {
      for (const c of l.shadows) {
        land.drawImage(shadow, (c.tx - 1) * TILE, c.ty * TILE + 12, 96, 96);
      }
      l.tiles.forEach(tile);
    }
    const paint = (frame: number): void => {
      g.setTransform(2, 0, 0, 2, -PAD * TILE * 2, -PAD * TILE * 2);
      g.fillStyle = '#47aba9';
      g.fillRect(PAD * TILE, PAD * TILE, WIDTH, HEIGHT);
      for (const c of ground.foam) {
        const k = Math.floor(frame + hash01(c.tx, c.ty, 3) * 16) % 16;
        g.drawImage(foam, k * 192, 0, 192, 192, (c.tx - 1) * TILE, (c.ty - 1) * TILE, 96, 96);
      }
      for (const p of layout.props) {
        if (p.layer === 'water') {
          prop(p, frame);
        }
      }
      g.drawImage(still, PAD * TILE, PAD * TILE, WIDTH, HEIGHT);
      for (const p of layout.props) {
        if (p.layer !== 'water') {
          prop(p, frame);
        }
      }
    };
    paint(0);
    if (ANIMATED.has(name) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      let frame = 0;
      window.setInterval(() => {
        // Ecran cache, en partie surtout : rien a peindre.
        if (!document.hidden && canvas.offsetParent !== null) {
          paint(++frame);
        }
      }, 1000 / FPS);
    }
    if (name === 'victoire') {
      // Le coffre de l'equipe, ouvert au sommet.
      const [x, y, w, h, , ax, ay] = forgeMeta.cof as number[] as FrameTuple;
      g.drawImage(forge, x + 3 * w, y, w, h, 480 + 64 - ax / 2, 186 + 64 - ay / 2, w / 2, h / 2);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (name === 'defaite') {
      nightfall(canvas, g);
    }
  } catch (cause) {
    console.warn(`[scenes] ${name} : planches indisponibles`, cause);
  }
}

/** Un pan d'herbe, pour poser une demonstration : la meme que sur la carte. Muet si les planches manquent. */
export async function paintGrass(canvas: HTMLCanvasElement): Promise<void> {
  const g = canvas.getContext('2d');
  if (!g) {
    return;
  }
  g.fillStyle = '#99a94f';
  g.fillRect(0, 0, canvas.width, canvas.height);
  try {
    const size = 24;
    const deco: Plan['props'] = [
      ['d01', 118, 116],
      ['d03', 330, 150],
      ['d14', 60, 236],
      ['d15', 420, 250],
    ];
    const plan: Plan = {
      land: Array.from({ length: size }, () => '.'.repeat(size)),
      high: [],
      stairs: [],
      props: deco,
    };
    const layout = sceneLayout(plan);
    const names = [...new Set(layout.props.map((p) => p.name))];
    const [tiles, sheets] = await Promise.all([
      sharedTileset(),
      Promise.all(names.map((n) => image(`${ASSETS_BASE}/${PROPS[n][0]}`))),
    ]);
    g.imageSmoothingEnabled = false;
    const off = (PAD + 1) * TILE;
    g.setTransform(2, 0, 0, 2, -off * 2, -off * 2);
    for (const t of groundTiles(layout).base) {
      g.drawImage(tiles, t.sx * 64, t.sy * 64, 64, 64, t.tx * TILE, t.ty * TILE, TILE, TILE);
    }
    for (const p of layout.props) {
      const img = sheets[names.indexOf(p.name)];
      const [, w, foot] = PROPS[p.name];
      if (img) {
        g.drawImage(
          img,
          0,
          0,
          w,
          img.height,
          p.x + off - w / 4,
          p.y + off - foot / 2,
          w / 2,
          img.height / 2,
        );
      }
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
  } catch (cause) {
    console.warn('[scenes] herbe : planches indisponibles', cause);
  }
}
type FrameTuple = [number, number, number, number, number, number, number];

/** La lune sur le sommet et les deux tours : `[x, y, rayon]`, en px monde. */
const MOON = [
  [480, 170, 230],
  [300, 200, 110],
  [664, 196, 110],
] as const;
const MOON_STEPS = 8;

/** La nuit tombe : tout bleuit, sauf des flaques de lune en paliers francs. */
function nightfall(canvas: HTMLCanvasElement, g: CanvasRenderingContext2D): void {
  const { width, height } = canvas;
  const lit = document.createElement('canvas');
  lit.width = width;
  lit.height = height;
  const m = lit.getContext('2d');
  if (!m) {
    return;
  }
  m.drawImage(canvas, 0, 0);
  m.globalCompositeOperation = 'multiply';
  m.fillStyle = 'rgb(184 219 255)';
  m.fillRect(0, 0, width, height);
  g.globalCompositeOperation = 'multiply';
  g.fillStyle = 'rgb(102 107 184)';
  g.fillRect(0, 0, width, height);
  g.globalCompositeOperation = 'lighter';
  g.fillStyle = 'rgb(8 6 22)';
  g.fillRect(0, 0, width, height);
  g.globalCompositeOperation = 'source-over';
  for (let i = 1; i <= MOON_STEPS; i++) {
    g.save();
    g.beginPath();
    for (const [x, y, r] of MOON) {
      const q = r * 2 * (1 - i / (MOON_STEPS + 1));
      g.moveTo(x * 2 + q, y * 2);
      g.ellipse(x * 2, y * 2, q, q / 1.35, 0, 0, Math.PI * 2);
    }
    g.clip();
    g.globalAlpha = 1 / (MOON_STEPS + 1 - i);
    g.drawImage(lit, 0, 0);
    g.restore();
  }
}
