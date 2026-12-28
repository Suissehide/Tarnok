import { FLOWFIELD_CELL } from '@shared/constants';
import { EVENT_KIND } from '@shared/evenements';
import { TERRAIN, type WorldMap } from '@shared/worldmap';
import { Assets, type Container, Sprite, type Texture } from 'pixi.js';

import type { EventView } from '../net/client';
import { covers, FPS, frames } from './terrain-renderer';

/**
 * Les batiments du pack qui marquent les lieux des evenements : une tour de
 * guet par sceau, une caserne pour la forge, un hameau ou arrive le convoi, une
 * tour a defendre, un chateau ou livrer la relique. Tous JAUNES : l'or dit
 * « evenement », et rien ne se confond avec le monastere bleu qui soigne.
 *
 * ⚠️ Un pur dessin, que la simulation ignore : on les traverse. Comme le
 * terrain, les planches sont lues a l'execution — jamais dans le depot.
 *
 * La chasse et le noir n'ont pas de lieu, donc pas de batiment.
 */

/** Fichier, largeur d'une image, bas de son encre (son pied), et demi-largeur DESSINEE. */
export const SHEETS = {
  guet: ['Factions/Goblins/Buildings/Wood_Tower/Wood_Tower_Yellow.png', 256, 171, 30],
  caserne: ['Buildings/Yellow%20Buildings/Barracks.png', 192, 240, 46],
  maison1: ['Buildings/Yellow%20Buildings/House1.png', 128, 170, 30],
  maison2: ['Buildings/Yellow%20Buildings/House2.png', 128, 174, 32],
  maison3: ['Buildings/Yellow%20Buildings/House3.png', 128, 168, 30],
  tour: ['Buildings/Yellow%20Buildings/Tower.png', 128, 226, 30],
  ruine: ['Factions/Knights/Buildings/Tower/Tower_Destroyed.png', 128, 230, 31],
  chateau: ['Buildings/Yellow%20Buildings/Castle.png', 320, 248, 78],
} as const satisfies Record<string, readonly [string, number, number, number]>;

type SheetName = keyof typeof SHEETS;

export interface Building {
  name: SheetName;
  /** Son pied. */
  x: number;
  y: number;
}

/** Un lieu : ses batiments autour d'un point, et la largeur de sol qu'ils demandent. */
interface Site {
  parts: readonly (readonly [SheetName, number, number])[];
  width: number;
  /** Au point exact, quoi qu'il y ait dessous : c'est lui que la horde abime. */
  fixed?: boolean;
}

/** Le pied est au nord du point : le joueur se tient devant la porte. */
const SITES: Readonly<Record<number, Site>> = {
  [EVENT_KIND.SCEAUX]: { parts: [['guet', 0, -20]], width: 64 },
  [EVENT_KIND.FORGE]: { parts: [['caserne', 0, -24]], width: 96 },
  [EVENT_KIND.CONVOI]: {
    parts: [
      ['maison3', 0, -58],
      ['maison1', -50, -40],
      ['maison2', 50, -40],
    ],
    width: 160,
  },
  [EVENT_KIND.SIEGE]: { parts: [['tour', 0, 14]], width: 60, fixed: true },
  [EVENT_KIND.RELIQUE]: { parts: [['chateau', 0, -30]], width: 150 },
};

/** Les decalages essayes, du prefere au plus lointain : un batiment ne mord ni la falaise ni l'eau. */
const NUDGES: readonly (readonly [number, number])[] = [
  [0, 0],
  [60, 0],
  [-60, 0],
  [0, -30],
  [0, 60],
  [60, 50],
  [-60, 50],
  [90, 20],
  [-90, 20],
];

/** Une base de `width` px, pied en (x, y), tient-elle sur l'etage du point (px, py) ? */
function fits(
  world: WorldMap,
  x: number,
  y: number,
  width: number,
  px: number,
  py: number,
): boolean {
  const cell = (cx: number, cy: number): number =>
    Math.floor(cy / FLOWFIELD_CELL) * world.cols + Math.floor(cx / FLOWFIELD_CELL);
  const level = world.height[cell(px, py)];
  for (const cy of [y - 30, y]) {
    for (let k = 0; k <= 4; k++) {
      const i = cell(x + width * (k / 4 - 0.5), cy);
      if (world.terrain[i] !== TERRAIN.GRASS || world.height[i] !== level || world.blocked[i]) {
        return false;
      }
    }
  }
  return true;
}

/** Les batiments d'un evenement. PURE ; sans place libre, le premier decalage. */
export function buildingsOf(
  event: Pick<EventView, 'kind' | 'points'>,
  world: WorldMap | null,
): Building[] {
  const site = SITES[event.kind];
  if (!site) {
    return [];
  }
  // Convoi et relique : le second point, l'arrivee.
  const arrival = event.kind === EVENT_KIND.CONVOI || event.kind === EVENT_KIND.RELIQUE;
  const foot = Math.max(...site.parts.map(([, , dy]) => dy));
  return (arrival ? event.points.slice(1, 2) : event.points).flatMap((p) => {
    const [dx, dy] = (!site.fixed &&
      world &&
      NUDGES.find(([nx, ny]) => fits(world, p.x + nx, p.y + foot + ny, site.width, p.x, p.y))) || [
      0, 0,
    ];
    return site.parts.map(([name, x, y]) => ({ name, x: p.x + dx + x, y: p.y + dy + y }));
  });
}

/** Les unites et le decor du pack se dessinent a cette echelle. */
const SCALE = 0.5;
/** Un batiment qui couvre un corps : moins efface qu'un arbre, c'est le but a trouver. */
const COVER_ALPHA = 0.6;
const FADE_MS = 140;
/** La ruine de la tour reste un moment avant de s'effacer. */
const RUIN_MS = 4000;
/**
 * ponytail: aucun `EVENT_STATE` ne porte la mort de la tour, seulement son
 * dernier etat : un lot de coups (40 PV sur 600) au plus la separait de zero.
 * Un siege gagne d'aussi pres montrerait la ruine ; lire l'issue si ca se voit.
 */
const DOOMED_HP = 18 / 255;

interface Placed {
  sprite: Sprite;
  building: Building;
  /** L'instant ou il commence a s'effacer ; infini tant que l'evenement dure. */
  goneAtMs: number;
}

/** Pose les batiments dans `parent`, tries avec les joueurs et les arbres par leur pied. */
export class EventBuildings {
  readonly #textures = new Map<SheetName, Texture[]>();
  #placed: Placed[] = [];
  /** Les points de l'evenement montre : leur identite change a chaque depart. */
  #points: EventView['points'] | null = null;
  #lastHp = 1;
  #lastMs = 0;
  /** Le sol, pour ne pas batir sur une falaise. */
  world: WorldMap | null = null;

  constructor(
    private readonly parent: Container,
    private readonly assetsBase: string,
  ) {}

  /** En arriere-plan ; un batiment sans sa planche ne se voit pas, le cercle au sol reste. */
  load(): void {
    for (const name of Object.keys(SHEETS) as SheetName[]) {
      const [file, width] = SHEETS[name];
      Assets.load<Texture>(`${this.assetsBase}/${file}`)
        .then((sheet) => {
          sheet.source.scaleMode = 'nearest';
          this.#textures.set(name, frames(sheet, width, sheet.height));
        })
        .catch(() => undefined);
    }
  }

  /** `bodies` alterne x et y : voir `covers`. */
  update(event: EventView | null, bodies: readonly number[], nowMs: number): void {
    const points = event?.points ?? null;
    if (points !== this.#points) {
      this.#points = points;
      for (const p of this.#placed) {
        const ruined = p.building.name === 'tour' && this.#lastHp <= DOOMED_HP;
        if (ruined) {
          p.building.name = 'ruine';
        }
        p.goneAtMs = Math.min(p.goneAtMs, nowMs + (ruined ? RUIN_MS : 0));
      }
      for (const building of event ? buildingsOf(event, this.world) : []) {
        const sprite = new Sprite();
        sprite.scale.set(SCALE);
        sprite.alpha = 0;
        sprite.position.set(building.x, building.y);
        sprite.zIndex = building.y;
        this.parent.addChild(sprite);
        this.#placed.push({ sprite, building, goneAtMs: Number.POSITIVE_INFINITY });
      }
    }
    this.#lastHp = event?.cartHp ?? 1;
    const ease = 1 - Math.exp(-Math.max(0, nowMs - this.#lastMs) / FADE_MS);
    this.#lastMs = nowMs;
    this.#placed = this.#placed.filter(({ sprite, building, goneAtMs }) => {
      const [, , foot, halfWidth] = SHEETS[building.name];
      const set = this.#textures.get(building.name);
      const texture = set?.[Math.floor((nowMs / 1000) * FPS) % set.length];
      if (texture) {
        sprite.texture = texture;
        sprite.anchor.set(0.5, foot / texture.height);
      }
      const gone = nowMs >= goneAtMs;
      const hides = covers(
        { x: building.x, y: building.y, height: foot * SCALE },
        bodies,
        halfWidth,
      );
      sprite.alpha += ((gone ? 0 : hides ? COVER_ALPHA : 1) - sprite.alpha) * ease;
      if (gone && sprite.alpha < 0.02) {
        sprite.destroy();
        return false;
      }
      return true;
    });
  }
}
