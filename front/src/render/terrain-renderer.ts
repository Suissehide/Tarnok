import type { WorldMap } from '@shared/worldmap';
import { Assets, Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js';

import {
  BLOCK_ROWS,
  groundTiles,
  layoutOf,
  PROPS,
  type PropName,
  SHADE_BLOCK,
  TILE,
  type TileRef,
} from './terrain-layout';

/**
 * La carte dessinee avec le pack Tiny Swords : l'eau et son ecume, l'ile et ses
 * etages, leurs falaises, les arbres et les ruines.
 *
 * ⚠️ **Rien n'est cuit ni ecrit** : les planches sont lues a l'execution sous
 * `ASSETS_BASE`, et le jeu de tuiles est recompose dans le navigateur
 * (`composeTileset`) — la licence interdit d'en faire entrer un derive dans le
 * depot.
 *
 * ⚠️ **Le dessin suit `WorldMap`, jamais l'inverse** (`terrain-layout.ts`).
 */

/** La couleur de `Water Background color.png`. */
export const WATER_COLOR = 0x47aba9;

/** Cote d'un morceau de carte, en tuiles : ce qui est hors de l'ecran n'est pas dessine. */
const CHUNK = 16;
/** Marge autour de l'ecran, en px : la hauteur d'un arbre. */
const CULL_PX = 192;
/** Images par seconde des arbres et de l'ecume. */
export const FPS = 9;

/** Opacite d'un arbre qui couvre un joueur ou un monstre. */
export const COVER_ALPHA = 0.4;
/** Duree caracteristique du fondu, en ms : pas de clignotement au passage d'une horde. */
const COVER_FADE_MS = 90;
/** Demi-largeur du feuillage plus celle d'un corps, en px. */
const COVER_HALF_WIDTH = 50;
/** La horde se dessine SOUS les arbres : un monstre juste devant le tronc est couvert aussi. */
const COVER_FRONT = 24;

/**
 * Un corps est-il sous le feuillage de cet arbre ? `tree.y` est son pied,
 * `height` sa hauteur dessinee. `bodies` alterne x et y.
 *
 * ponytail: arbres a l'ecran x corps a l'ecran ; une grille si le profil le montre.
 */
export function covers(
  tree: { x: number; y: number; height: number },
  bodies: readonly number[],
  halfWidth = COVER_HALF_WIDTH,
): boolean {
  for (let i = 0; i < bodies.length; i += 2) {
    const dx = (bodies[i] ?? 0) - tree.x;
    const dy = (bodies[i + 1] ?? 0) - tree.y;
    if (Math.abs(dx) < halfWidth && dy < COVER_FRONT && dy > -tree.height) {
      return true;
    }
  }
  return false;
}

const TILESETS = [1, 2, 3, 4, 5].map((i) => `Terrain/Tileset/Tilemap_color${i}.png`);
const STAIRS = 'Terrain/Ground/Tilemap_Elevation.png';
const FOAM = 'Terrain/Tileset/Water%20Foam.png';
const SHADOW = 'Terrain/Tileset/Shadow.png';

/** Les planches du sol, pour qui le dessine ailleurs (`ui/scenes.ts`). */
export const TERRAIN_SHEETS = { tilesets: TILESETS, stairs: STAIRS, foam: FOAM, shadow: SHADOW };

/** Toutes les planches du terrain, chemins relatifs a `ASSETS_BASE`. */
export function terrainSheets(): string[] {
  return [...TILESETS, STAIRS, FOAM, SHADOW, ...Object.values(PROPS).map(([file]) => file)];
}

/**
 * Precharge des planches dans le cache d'`Assets` — appele en salle d'attente,
 * pour que `buildTerrain` (et les unites) les trouvent deja la au depart.
 * `onProgress` recoit le nombre charge sur le total, a chaque planche ; une
 * planche absente compte quand meme, l'echec se dira au moment de dessiner.
 */
export function preloadSheets(
  assetsBase: string,
  sheets: readonly string[],
  onProgress: (loaded: number, total: number) => void = () => undefined,
): Promise<void> {
  let loaded = 0;
  onProgress(0, sheets.length);
  return Promise.all(
    sheets.map((p) =>
      Assets.load(`${assetsBase}/${p}`)
        .catch(() => undefined)
        .then(() => {
          loaded++;
          onProgress(loaded, sheets.length);
        }),
    ),
  ).then(() => undefined);
}

/**
 * L'herbe de chaque etage : la planche du pack et un reglage de sa lumiere.
 * Plus on monte, plus elle est claire et chaude ; le sous-bois est plus sombre.
 */
const GRASS: Readonly<Record<number, { sheet: number; tone: readonly [number, number, number] }>> =
  {
    0: { sheet: 0, tone: [1, 1, 1] },
    1: { sheet: 2, tone: [1.1, 1.05, 0.92] },
    2: { sheet: 1, tone: [1, 1, 1] },
    3: { sheet: 3, tone: [1.22, 1.14, 1] },
    [SHADE_BLOCK]: { sheet: 0, tone: [0.84, 0.9, 0.86] },
  };

/**
 * Recompose un jeu de tuiles unique : par teinte, l'herbe plate, le dessus
 * d'un etage, sa paroi, une lisiere sans contour (pour le sous-bois), l'escalier
 * de face et la rampe de cote. Tuiles de 64 px, cinq rangees par teinte.
 */
export function composeTileset(
  sheets: readonly CanvasImageSource[],
  stairs: CanvasImageSource,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 14 * 64;
  canvas.height = 5 * BLOCK_ROWS * 64;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) {
    throw new Error('canvas 2d indisponible');
  }
  for (const [block, { sheet, tone }] of Object.entries(GRASS)) {
    const src = sheets[sheet];
    if (!src) {
      continue;
    }
    const y = Number(block) * BLOCK_ROWS * 64;
    g.drawImage(src, 0, 0, 256, 256, 0, y, 256, 256);
    g.drawImage(src, 320, 0, 256, 256, 256, y, 256, 256);
    g.drawImage(src, 320, 256, 256, 64, 0, y + 256, 256, 64);
    g.drawImage(src, 320, 320, 256, 64, 256, y + 256, 256, 64);
    g.drawImage(src, 0, 256, 64, 128, 768, y, 64, 128);
    g.drawImage(src, 192, 256, 64, 128, 832, y, 64, 128);
    if (tone.some((v) => v !== 1)) {
      const img = g.getImageData(0, y, 896, 320);
      toneGrass(img.data, tone);
      g.putImageData(img, 0, y);
    }
    // La lisiere : la meme herbe, sans le trait clair du rivage.
    const flat = g.getImageData(0, y, 256, 256);
    dropRim(flat);
    g.putImageData(flat, 512, y);
    g.drawImage(stairs, 0, 448, 256, 64, 512, y + 256, 256, 64);
  }
  return canvas;
}

/** Regle la lumiere de l'herbe seule : la pierre et le trait gardent la leur. */
function toneGrass(px: Uint8ClampedArray, tone: readonly [number, number, number]): void {
  for (let i = 0; i < px.length; i += 4) {
    if ((px[i + 1] ?? 0) > (px[i + 2] ?? 0) * 1.15) {
      for (let k = 0; k < 3; k++) {
        px[i + k] = (px[i + k] ?? 0) * (tone[k] ?? 1);
      }
    }
  }
}

/** Ne garde que les pixels aux couleurs de la tuile de milieu. */
function dropRim(img: ImageData): void {
  const { data, width } = img;
  const grass = new Set<number>();
  for (let y = 64; y < 128; y++) {
    for (let x = 64; x < 128; x++) {
      const o = (y * width + x) * 4;
      grass.add(((data[o] ?? 0) << 16) | ((data[o + 1] ?? 0) << 8) | (data[o + 2] ?? 0));
    }
  }
  const palette = [...grass].map((c) => [c >> 16, (c >> 8) & 255, c & 255] as const);
  const known = new Map<number, boolean>();
  for (let o = 0; o < data.length; o += 4) {
    const r = data[o] ?? 0;
    const g = data[o + 1] ?? 0;
    const b = data[o + 2] ?? 0;
    const key = (r << 16) | (g << 8) | b;
    let near = known.get(key);
    if (near === undefined) {
      near = palette.some(
        ([pr, pg, pb]) => Math.abs(pr - r) + Math.abs(pg - g) + Math.abs(pb - b) < 40,
      );
      known.set(key, near);
    }
    data[o + 3] = near && (data[o + 3] ?? 0) > 0 ? 255 : 0;
  }
}

/** Coupe une bande horizontale d'animation en images de `w x h`. */
export function frames(sheet: Texture, w: number, h: number): Texture[] {
  return Array.from(
    { length: Math.max(1, Math.floor(sheet.width / w)) },
    (_, i) => new Texture({ source: sheet.source, frame: new Rectangle(i * w, 0, w, h) }),
  );
}

interface Moving {
  sprite: Sprite;
  frames: readonly Texture[];
  phase: number;
}

/** Un morceau de carte : ses calques au sol, ses objets hauts, ce qui y bouge. */
interface Chunk {
  x: number;
  y: number;
  layers: Container[];
  tall: Sprite[];
  trees: { sprite: Sprite; x: number; y: number; height: number }[];
  moving: Moving[];
  visible: boolean;
}

/** Ce que la scene pose et anime. */
export interface Terrain {
  /** Sous tous les calques du monde. */
  ground: Container;
  /** Les objets hauts, a trier avec les joueurs par la hauteur de leurs pieds (`zIndex`). */
  tall: Sprite[];
  /**
   * Montre les morceaux a l'ecran, cache les autres, avance leurs animations,
   * et estompe les arbres qui couvrent un des `bodies` (x et y alternes).
   * `shadeAt` assombrit les objets hauts pendant le noir : ils se dessinent
   * au-dessus du voile, avec les joueurs, et brilleraient en pleine nuit.
   */
  update(
    view: { x: number; y: number; width: number; height: number },
    timeMs: number,
    bodies: readonly number[],
    shadeAt: (x: number, y: number) => number,
  ): void;
}

/** Les calques du sol, du fond vers le dessus. Chaque etage a son ombre, puis ses tuiles. */
const Z = { Foam: 0, Water: 1, Base: 2, Levels: 3 } as const;

/** Rejette si une planche manque : l'appelant garde alors l'ancien dessin des obstacles. */
export async function buildTerrain(world: WorldMap, assetsBase: string): Promise<Terrain> {
  const load = (p: string): Promise<Texture> => Assets.load<Texture>(`${assetsBase}/${p}`);
  const names = Object.keys(PROPS) as PropName[];
  const [tilesets, stairs, foamSheet, shadow, sheets] = await Promise.all([
    Promise.all(TILESETS.map(load)),
    load(STAIRS),
    load(FOAM),
    load(SHADOW),
    Promise.all(names.map((n) => load(PROPS[n][0]))),
  ]);
  for (const tex of [foamSheet, shadow, ...sheets]) {
    tex.source.scaleMode = 'nearest';
  }
  const image = (t: Texture): CanvasImageSource => t.source.resource as CanvasImageSource;
  const tileset = Texture.from(composeTileset(tilesets.map(image), image(stairs)));
  tileset.source.scaleMode = 'nearest';

  const layout = layoutOf(world);
  const { base, levels, foam } = groundTiles(layout);
  const depth = Z.Levels + levels.length * 2 + 1;
  // ⚠️ **Le sol a son propre groupe de rendu.** Les calques du dessus changent
  // de structure presque a chaque image ; dans le meme groupe, Pixi reparcourt
  // alors les milliers de tuiles du sol a chaque fois (mesure : 10,4 ms contre
  // 3,8 ms par image a quatre joueurs).
  const ground = new Container({ isRenderGroup: true });
  const span = layout.size * TILE;
  // L'eau deborde largement : la camera peut montrer au-dela du bord.
  ground.addChild(new Graphics().rect(-span, -span, 3 * span, 3 * span).fill(WATER_COLOR));
  const layers = Array.from({ length: depth }, () => {
    const c = new Container();
    ground.addChild(c);
    return c;
  });

  const chunks = new Map<number, Chunk>();
  const wide = Math.ceil(layout.size / CHUNK) + 2;
  const chunkAt = (tx: number, ty: number): Chunk => {
    const x = Math.floor(tx / CHUNK);
    const y = Math.floor(ty / CHUNK);
    const key = (y + 1) * wide + x + 1;
    let c = chunks.get(key);
    if (!c) {
      c = { x, y, layers: [], tall: [], trees: [], moving: [], visible: false };
      chunks.set(key, c);
    }
    return c;
  };
  const put = (chunk: Chunk, z: number, sprite: Sprite): void => {
    let layer = chunk.layers[z];
    if (!layer) {
      layer = new Container();
      layer.visible = false;
      chunk.layers[z] = layer;
      layers[z]?.addChild(layer);
    }
    layer.addChild(sprite);
  };

  const cut = new Map<number, Texture>();
  const tile = (t: TileRef, z: number): void => {
    const key = t.sy * 16 + t.sx;
    let tex = cut.get(key);
    if (!tex) {
      tex = new Texture({
        source: tileset.source,
        frame: new Rectangle(t.sx * 64, t.sy * 64, 64, 64),
      });
      cut.set(key, tex);
    }
    const s = new Sprite(tex);
    s.scale.set(TILE / 64);
    s.position.set(t.tx * TILE, t.ty * TILE);
    put(chunkAt(t.tx, t.ty), z, s);
  };

  const foamFrames = frames(foamSheet, 192, 192);
  for (const [i, c] of foam.entries()) {
    const s = new Sprite(foamFrames[0]);
    s.anchor.set(0.5);
    s.scale.set(0.5);
    s.position.set((c.tx + 0.5) * TILE, (c.ty + 0.5) * TILE);
    const chunk = chunkAt(c.tx, c.ty);
    put(chunk, Z.Foam, s);
    chunk.moving.push({ sprite: s, frames: foamFrames, phase: (i * 7) % 16 });
  }
  for (const t of base) {
    tile(t, Z.Base);
  }
  for (const [k, l] of levels.entries()) {
    for (const c of l.shadows) {
      const s = new Sprite(shadow);
      s.anchor.set(0.5);
      s.scale.set(0.5);
      // Elle deborde sous la paroi : c'est elle qui donne sa hauteur a l'etage.
      s.position.set((c.tx + 0.5) * TILE, (c.ty + 1.5) * TILE + 12);
      put(chunkAt(c.tx, c.ty), Z.Levels + 2 * k, s);
    }
    for (const t of l.tiles) {
      tile(t, Z.Levels + 2 * k + 1);
    }
  }

  const cells = new Map(names.map((n, i) => [n, propFrames(sheets[i], PROPS[n][1])]));
  const tall: Sprite[] = [];
  for (const p of layout.props) {
    const set = cells.get(p.name);
    const first = set?.[0];
    if (!set || !first) {
      continue;
    }
    const s = new Sprite(first);
    s.anchor.set(0.5, PROPS[p.name][2] / first.height);
    s.scale.set(p.scale);
    s.position.set(p.x, p.y);
    const chunk = chunkAt(p.x / TILE, p.y / TILE);
    if (set.length > 1) {
      chunk.moving.push({ sprite: s, frames: set, phase: p.phase });
    }
    if (p.layer === 'tall') {
      s.zIndex = p.y;
      s.visible = false;
      chunk.tall.push(s);
      tall.push(s);
      if (/^t\d$/.test(p.name)) {
        chunk.trees.push({ sprite: s, x: p.x, y: p.y, height: PROPS[p.name][2] * p.scale });
      }
    } else {
      put(chunk, p.layer === 'water' ? Z.Water : depth - 1, s);
    }
  }

  let lastFrame = -1;
  let lastMs = 0;
  return {
    ground,
    tall,
    update(view, timeMs, bodies, shadeAt) {
      const ease = 1 - Math.exp(-Math.max(0, timeMs - lastMs) / COVER_FADE_MS);
      lastMs = timeMs;
      const frame = Math.floor((timeMs / 1000) * FPS);
      const px = CHUNK * TILE;
      for (const c of chunks.values()) {
        const x = c.x * px;
        const y = c.y * px;
        const visible =
          x + px + CULL_PX > view.x &&
          y + px + CULL_PX > view.y &&
          x - CULL_PX < view.x + view.width &&
          y - CULL_PX < view.y + view.height;
        if (visible !== c.visible) {
          c.visible = visible;
          for (const l of c.layers) {
            if (l) {
              l.visible = visible;
            }
          }
          for (const s of c.tall) {
            s.visible = visible;
          }
        }
        if (visible) {
          for (const s of c.tall) {
            // Au pied : l'arbre est eclaire quand son tronc est dans la lumiere.
            s.tint = 0x010101 * Math.round(255 * (1 - shadeAt(s.x, s.y)));
          }
          for (const t of c.trees) {
            t.sprite.alpha += ((covers(t, bodies) ? COVER_ALPHA : 1) - t.sprite.alpha) * ease;
          }
        }
        if (visible && frame !== lastFrame) {
          for (const m of c.moving) {
            m.sprite.texture = m.frames[(frame + m.phase) % m.frames.length] ?? m.sprite.texture;
          }
        }
      }
      lastFrame = frame;
    },
  };
}

function propFrames(sheet: Texture | undefined, w: number): Texture[] {
  return sheet ? frames(sheet, w, sheet.height) : [];
}
