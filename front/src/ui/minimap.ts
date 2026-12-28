import { MAP_SIZE } from '@shared/constants';
import { EVENT_KIND } from '@shared/evenements';
import { SANCTUARY } from '@shared/sanctuary';
import { TERRAIN } from '@shared/worldmap';

import type { EventView, ObstacleMap } from '../net/client';
import { playerColor } from './draft';
import { eventBrief, type GuidePlayer } from './event-guide';
import { iconUrl, PLAYER_SHAPES, playerIndex } from './icons';

/**
 * La mini-carte du HUD, ronde, coin bas droit : le voisinage du joueur.
 *
 * En `<canvas>` 2D et pas en Pixi, comme tout le reste du HUD : c'est de
 * l'interface, pas du monde (voir l'en-tete de `hud.ts`).
 *
 * ⚠️ **`draw` doit rester bon marche.** La horde compte des milliers
 * d'entites : un `fillRect` par point, aucune allocation par entite, et les
 * obstacles — fixes pour la partie — sont pre-rendus UNE fois a
 * `setObstacles`, puis recopies d'un seul `drawImage`. L'appelant cadence
 * l'appel (ex. 10 Hz), ce module ne s'en occupe pas.
 */

const WATER_RGB = [0x3f, 0x9c, 0x9b] as const;
/** Une teinte par etage, la meme que dans le monde : plus claire en montant. */
const LEVEL_RGB = [
  [0x75, 0xad, 0x63],
  [0x93, 0xbb, 0x55],
  [0xb9, 0xc4, 0x65],
  [0xd8, 0xc7, 0x78],
] as const;
const CLIFF_RGB = [0x3f, 0x5a, 0x68] as const;
/** Ce qui bloque sur l'herbe : ruines et rochers. Les arbres se traversent, ils n'y sont pas. */
const STONE_RGB = [0x4a, 0x45, 0x50] as const;
/** Les acces : ce que l'on cherche quand on est poursuivi. */
const ACCESS_RGB = [0xff, 0xf3, 0xc0] as const;
const BG = '#3f9c9b';
const ENEMY = '#e04040';
const BOSS = '#ff2020';
const PORTEUR = '#f5c542';
const HEAL = '#b8ff7a';
const HEAL_SPENT = '#7c7c86';
const OUTLINE = '#1b1a2e';
/** Demi-cote du monde montre, en px : un peu plus d'un ecran autour du joueur. */
export const VIEW_RADIUS = 1150;
/** Opacite du terrain : on devine le jeu derriere la carte. */
const TERRAIN_ALPHA = 0.6;

export interface MinimapView {
  localId: number | null;
  players: readonly { id: number; x: number; y: number; hp: number }[];
  enemies: { readonly count: number; readonly x: Float32Array; readonly y: Float32Array };
  boss: { x: number; y: number } | null;
  /** Le porteur de coffre, un point or. Absent ou `null` : rien. */
  porteur?: { x: number; y: number } | null;
  /** L'evenement : ses cibles, et le but de ce joueur. Absent ou `null` : rien. */
  event?: EventMark | null;
  /** Le monastere est pret : une croix claire, grise pendant son repos. Absent : rien. */
  sanctuaryReady?: boolean;
  /** Les tombes a relever, une croix a la couleur du joueur. Absent : rien. */
  graves?: Iterable<{ id: number; x: number; y: number }>;
  /** Les pings vivants. */
  pings: readonly { playerId: number; x: number; y: number }[];
  /** Phase du clignotement, calculee par l'appelant : `draw` ne lit pas l'horloge. */
  blinkOn: boolean;
}

/**
 * Coordonnee monde -> pixel ENTIER de la mini-carte, sur un axe.
 *
 * Par axe, et pas en couple `(x, y)` : rendre un tableau ou un objet
 * allouerait a chaque ennemi. Bornee a `[0, size - 1]` : une entite au bord
 * exact du monde (ou un peu hors, extrapolation) reste dessinee dans le cadre.
 */
export function toMinimap(v: number, worldSize: number, size: number): number {
  const p = Math.floor((v / worldSize) * size);
  return p < 0 ? 0 : p >= size ? size - 1 : p;
}

export interface EventMark {
  kind: number;
  goal: { x: number; y: number } | null;
  targets: readonly { x: number; y: number }[];
}

/** Ce que la mini-carte montre d'un evenement : son icone sur chaque cible, un halo sur le but. */
export function eventMark(
  event: EventView | null,
  players: readonly GuidePlayer[],
  localId: number | null,
): EventMark | null {
  if (!event) {
    return null;
  }
  const { goal } = eventBrief(event, players, localId);
  const end = event.kind === EVENT_KIND.CONVOI ? event.points[1] : undefined;
  return { kind: event.kind, goal: goal ?? end ?? null, targets: event.targets };
}

const AUCUN_ENNEMI: MinimapView['enemies'] = {
  count: 0,
  x: new Float32Array(0),
  y: new Float32Array(0),
};

/**
 * Pendant le noir (etape 16), la mini-carte trahirait la horde que le voile
 * cache : aucun ennemi. Sinon, la horde telle quelle.
 */
export function minimapEnemies(
  event: { kind: number } | null,
  horde: MinimapView['enemies'],
): MinimapView['enemies'] {
  return event?.kind === EVENT_KIND.NOIR ? AUCUN_ENNEMI : horde;
}

/** Le porteur de coffre est un monstre : cache pendant le noir, comme la horde. */
export function minimapPorteur(
  event: { kind: number } | null,
  porteur: MinimapView['porteur'],
): MinimapView['porteur'] {
  return event?.kind === EVENT_KIND.NOIR ? null : (porteur ?? null);
}

type Rgb = readonly [number, number, number];

/** La couleur d'une cellule : l'eau, un acces, une paroi, ce qui bloque, puis l'etage. */
export function cellColor(map: Pick<ObstacleMap, 'cols' | 'mask' | 'world'>, i: number): Rgb {
  const { world } = map;
  const x = i % map.cols;
  const y = (i - x) / map.cols;
  if (world.terrain[i] === TERRAIN.WATER) {
    return WATER_RGB;
  }
  if (
    world.stairs.some((s) => y === s.y + 1 && (x === s.x || x === s.x + 1)) ||
    world.ramps.some((r) => x === r.x + r.side && y >= r.y && y < r.y + 3)
  ) {
    return ACCESS_RGB;
  }
  if (world.terrain[i] === TERRAIN.CLIFF) {
    return CLIFF_RGB;
  }
  if (map.mask[i] === 1) {
    return STONE_RGB;
  }
  return LEVEL_RGB[world.height[i] ?? 0] ?? LEVEL_RGB[0];
}

export class Minimap {
  private readonly ctx: CanvasRenderingContext2D | null;
  private obstacles: HTMLCanvasElement | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    // null sous jsdom (pas de contexte 2D) : draw devient alors sans effet.
    this.ctx = canvas.getContext('2d');
  }

  /**
   * Pre-rend le masque a raison d'UN pixel par cellule ; `draw` l'etire a la
   * taille de la mini-carte sans lissage. Le cout est donc proportionnel au
   * nombre de cellules, une seule fois, et jamais par image.
   */
  setObstacles(map: ObstacleMap): void {
    const off = document.createElement('canvas');
    off.width = map.cols;
    off.height = map.rows;
    const octx = off.getContext('2d');
    if (!octx) {
      return;
    }
    const img = octx.createImageData(map.cols, map.rows);
    for (let i = 0; i < map.mask.length; i++) {
      const color = cellColor(map, i);
      const o = i * 4;
      img.data[o] = color[0];
      img.data[o + 1] = color[1];
      img.data[o + 2] = color[2];
      img.data[o + 3] = 255;
    }
    octx.putImageData(img, 0, 0);
    this.obstacles = off;
  }

  draw(view: MinimapView): void {
    const ctx = this.ctx;
    if (!ctx) {
      return;
    }
    const w = this.canvas.width;
    const h = this.canvas.height;
    // Le voisinage du joueur, pas l'ile entiere : a cette taille, une ile
    // complete ne montre ni un escalier, ni un allie a deux ecrans.
    const local = view.players.find((p) => p.id === view.localId) ?? null;
    const cx = local?.x ?? MAP_SIZE / 2;
    const cy = local?.y ?? MAP_SIZE / 2;
    const k = w / (2 * VIEW_RADIUS);
    const px = (x: number): number => toMinimap(x - cx + VIEW_RADIUS, 2 * VIEW_RADIUS, w);
    const py = (y: number): number => toMinimap(y - cy + VIEW_RADIUS, 2 * VIEW_RADIUS, h);

    // Le voile de l'image d'avant est translucide : sans effacer, il s'accumule.
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, w, h);

    if (this.obstacles) {
      ctx.imageSmoothingEnabled = false;
      const side = MAP_SIZE * k;
      ctx.drawImage(this.obstacles, (VIEW_RADIUS - cx) * k, (VIEW_RADIUS - cy) * k, side, side);
    }

    // Le terrain laisse voir le jeu ; les reperes, dessines apres, restent pleins.
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = `rgb(0 0 0 / ${TERRAIN_ALPHA})`;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';

    // Ennemis : 2 px, la masse compte plus que l'individu. Hors du cadre, rien.
    ctx.fillStyle = ENEMY;
    const { count, x, y } = view.enemies;
    for (let i = 0; i < count; i++) {
      const ex = x[i] ?? 0;
      const ey = y[i] ?? 0;
      if (Math.abs(ex - cx) < VIEW_RADIUS && Math.abs(ey - cy) < VIEW_RADIUS) {
        ctx.fillRect(px(ex), py(ey), 2, 2);
      }
    }

    // Ce que l'equipe cherche se colle au BORD du disque quand il en sort.
    const pin = (x: number, y: number): [number, number] => {
      const dx = (x - cx) * k;
      const dy = (y - cy) * k;
      const d = Math.hypot(dx, dy);
      const max = w / 2 - 9;
      const f = d > max ? max / d : 1;
      return [Math.round(w / 2 + dx * f), Math.round(h / 2 + dy * f)];
    };
    const square = (x: number, y: number, size: number, color: string): void => {
      const [sx, sy] = pin(x, y);
      ctx.fillStyle = color;
      ctx.fillRect(sx - (size >> 1), sy - (size >> 1), size, size);
    };
    if (view.boss) {
      square(view.boss.x, view.boss.y, 9, BOSS);
    }
    if (view.porteur) {
      square(view.porteur.x, view.porteur.y, 8, PORTEUR);
    }
    if (view.sanctuaryReady !== undefined) {
      const [sx, sy] = pin(SANCTUARY.x, SANCTUARY.y);
      for (const [color, w2, t] of [
        [OUTLINE, 9, 9],
        [view.sanctuaryReady ? HEAL : HEAL_SPENT, 7, 5],
      ] as const) {
        ctx.fillStyle = color;
        ctx.fillRect(sx - (t >> 1), sy - w2, t, w2 * 2);
        ctx.fillRect(sx - w2, sy - (t >> 1), w2 * 2, t);
      }
    }
    if (view.event) {
      this.#event(ctx, view.event, pin, view.blinkOn);
    }
    // La tombe, pas le fantome : c'est la qu'on releve.
    for (const g of view.graves ?? []) {
      const [sx, sy] = pin(g.x, g.y);
      for (const [color, w2, t] of [
        [OUTLINE, 9, 4],
        [playerColor(g.id), 7, 2],
      ] as const) {
        ctx.fillStyle = color;
        ctx.fillRect(sx - (t >> 1), sy - w2, t, w2 * 2);
        ctx.fillRect(sx - w2 + 2, sy - 4 - (t >> 1), (w2 - 2) * 2, t);
      }
    }
    // Les pings clignotent, sous les joueurs.
    if (view.blinkOn) {
      for (const p of view.pings) {
        square(p.x, p.y, 7, playerColor(p.playerId));
      }
    }

    // Allies d'abord, joueur local en DERNIER : il ne doit jamais etre masque.
    // Chacun a sa forme en plus de sa couleur.
    for (const p of view.players) {
      if (p !== local) {
        const [sx, sy] = pin(p.x, p.y);
        this.#mark(ctx, p.id, sx, sy, 0.62);
      }
    }
    if (local) {
      this.#mark(ctx, local.id, w >> 1, h >> 1, 0.78);
    }
  }

  readonly #icons = new Map<number, HTMLImageElement>();
  #event(
    ctx: CanvasRenderingContext2D,
    ev: EventMark,
    pin: (x: number, y: number) => [number, number],
    blink: boolean,
  ): void {
    let icon = this.#icons.get(ev.kind);
    if (!icon) {
      icon = new Image();
      icon.src = iconUrl(`ev-${ev.kind}`);
      this.#icons.set(ev.kind, icon);
    }
    const spots = ev.targets.length > 0 || !ev.goal ? ev.targets : [ev.goal];
    for (const t of spots) {
      const [x, y] = pin(t.x, t.y);
      const wanted = ev.goal !== null && Math.hypot(t.x - ev.goal.x, t.y - ev.goal.y) < 8;
      const r = wanted ? 14 : 11;
      for (const [color, q] of [
        [OUTLINE, r + 2],
        [wanted && blink ? '#fff0a4' : PORTEUR, r],
        ['#efe1c6', r - 3],
      ] as const) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, q, 0, Math.PI * 2);
        ctx.fill();
      }
      if (icon.complete && icon.naturalWidth > 0) {
        const s = r * 1.7;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(icon, x - s / 2, y - s / 2, s, s);
        ctx.imageSmoothingEnabled = false;
      }
    }
  }

  readonly #shapes = new Map<number, Path2D>();
  #mark(ctx: CanvasRenderingContext2D, id: number, x: number, y: number, scale: number): void {
    const i = playerIndex(id);
    let shape = this.#shapes.get(i);
    if (!shape) {
      shape = new Path2D(PLAYER_SHAPES[i]);
      this.#shapes.set(i, shape);
    }
    ctx.save();
    ctx.translate(x - 12 * scale, y - 12 * scale);
    ctx.scale(scale, scale);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 7;
    ctx.strokeStyle = OUTLINE;
    ctx.stroke(shape);
    ctx.fillStyle = playerColor(id);
    ctx.fill(shape);
    ctx.restore();
  }
}
