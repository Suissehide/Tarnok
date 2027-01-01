import {
  ATTACK,
  attackOf,
  type BossCharge,
  chargeHoldsAt,
  chargeProgressAt,
  strikesOf,
} from '@shared/boss';
import { type Container, Graphics } from 'pixi.js';

/**
 * Ce que les attaques de boss annoncent au sol : des couloirs et des cercles.
 *
 * ⚠️ **Une seule regle pour toutes** : le contour a tout de suite sa taille
 * EXACTE, le rouge le remplit, et quand il est plein, ca frappe. Il part donc
 * d'un contour franc, jamais d'un fondu : une annonce transparente a ses debuts
 * mange le temps de reaction (l'ancienne ruee de l'ours, Leo, 01/01/2027).
 *
 * ⚠️ **Ce fichier n'invente aucune taille** : tout vient de la `BossCharge`, et
 * les cercles de `strikesOf`, les memes que ceux qui blessent au salon. Le coup
 * lui-meme, une fois parti, est dessine par `fx/foes.ts`.
 */

const DANGER = 0xe0352b;
const DANGER_DARK = 0x6e1a1c;
/** Le contour palit juste avant le coup, comme les visees des tireurs. */
const DANGER_HOT = 0xffd9c8;
const HOT_FROM = 0.85;

const ICE_BLUE = 0x7fd4ff;
const PACK_AMBER = 0xffb347;

/** Ce que dure l'eclat d'une zone qui vient de frapper, en ticks. */
const HIT_FLASH_TICKS = 4;
/** L'ecart entre deux chevrons d'un couloir, en px monde. */
const ARROW_GAP_PX = 90;

/** Un cercle au sol. */
export interface DangerZone {
  x: number;
  y: number;
  /** Le rayon EXACT qui frappe (ou, sans degats, celui du corps). */
  r: number;
  /** Le remplissage, de 0 a 1 : a 1, ca frappe. */
  fill: number;
  color: number;
  /** De 0 a 1 : la zone s'eteint une fois le coup parti. */
  alpha: number;
}

/** Les cercles que cette attaque annonce au tick `tick`. */
export function dangerZones(charge: BossCharge | null, tick: number): DangerZone[] {
  if (charge === null) {
    return [];
  }
  const strikes = strikesOf(charge);
  if (strikes.length > 0) {
    return strikes
      .filter((s) => tick >= s.from && tick < s.at + HIT_FLASH_TICKS)
      .map(({ x, y, r, from, at }) => ({
        x,
        y,
        r,
        fill: Math.min(1, (tick - from) / (at - from)),
        color: DANGER,
        alpha: tick <= at ? 1 : 1 - (tick - at) / HIT_FLASH_TICKS,
      }));
  }
  if (attackOf(charge.kind).length > 0 || !chargeHoldsAt(charge, tick)) {
    return [];
  }
  const color =
    charge.kind === ATTACK.APPEL ? PACK_AMBER : charge.kind === ATTACK.SALVE ? ICE_BLUE : DANGER;
  return [
    {
      x: charge.x,
      y: charge.y,
      r: charge.width / 2,
      fill: windupOf(charge, tick),
      color,
      alpha: 1 - chargeProgressAt(charge, tick),
    },
  ];
}

/** Un couloir : ce que le boss, ou ce qu'il lance, va parcourir. */
export interface DangerLane {
  x: number;
  y: number;
  dirX: number;
  dirY: number;
  length: number;
  width: number;
  fill: number;
  /** Le coup est parti : le couloir reste, plus discret, tant qu'on peut s'y faire prendre. */
  live: boolean;
}

/** Le couloir annonce, du chargement a la fin ; `null` pour une attaque en cercle. */
export function dangerLane(charge: BossCharge | null, tick: number): DangerLane | null {
  if (charge === null || !chargeHoldsAt(charge, tick)) {
    return null;
  }
  const def = attackOf(charge.kind);
  if (def.length === 0 || def.aimed) {
    return null;
  }
  const { x, y, dirX, dirY, length, width } = charge;
  const live = tick >= charge.startTick;
  return { x, y, dirX, dirY, length, width, fill: windupOf(charge, tick), live };
}

function windupOf(charge: BossCharge, tick: number): number {
  const windup = Math.max(1, charge.startTick - charge.windupTick);
  return Math.min(1, (tick - charge.windupTick) / windup);
}

export class ChargeRenderer {
  readonly #g = new Graphics();
  #loaded = false;

  /** Rien a charger : seulement de quoi compter parmi les calques (`Stage.layersLoaded`). */
  get loaded(): boolean {
    return this.#loaded;
  }

  load(): void {
    this.#loaded = true;
  }

  attach(parent: Container): void {
    parent.addChild(this.#g);
  }

  /** `tick` est le tick de horde du client (`GameClient.hordeTick`), celui qui deplace le boss. */
  draw(charge: BossCharge | null, tick: number): void {
    this.#g.clear();
    const lane = dangerLane(charge, tick);
    if (lane) {
      this.#lane(lane);
    }
    for (const z of dangerZones(charge, tick)) {
      this.#zone(z);
    }
  }

  #zone({ x, y, r, fill, color, alpha }: DangerZone): void {
    const g = this.#g;
    const red = color === DANGER;
    const rim = red && fill > HOT_FROM ? DANGER_HOT : color;
    g.circle(x, y, r).fill({ color, alpha: (red ? 0.24 : 0.14) * alpha });
    if (fill > 0) {
      g.circle(x, y, r * fill).fill({
        color,
        alpha: (!red ? 0.2 : fill >= 1 ? 0.6 : 0.45) * alpha,
      });
      // Le front du remplissage : c'est lui que l'oeil suit.
      g.circle(x, y, Math.max(1, r * fill - 1.5)).stroke({ color, width: 3, alpha: 0.9 * alpha });
    }
    g.circle(x, y, r - 1).stroke({
      color: red ? DANGER_DARK : color,
      width: red ? 7 : 3,
      alpha: 0.75 * alpha,
    });
    g.circle(x, y, r - 1).stroke({ color: rim, width: 3, alpha });
  }

  #lane({ x, y, dirX, dirY, length, width, fill, live }: DangerLane): void {
    const g = this.#g;
    const alpha = live ? 0.5 : 1;
    // `d` le long du couloir, `s` en travers.
    const at = (d: number, s: number): [number, number] => [
      x + dirX * d - dirY * s,
      y + dirY * d + dirX * s,
    ];
    const half = width / 2;
    const band = (to: number): number[] => [
      ...at(0, -half),
      ...at(to, -half),
      ...at(to, half),
      ...at(0, half),
    ];
    const front = length * fill;
    g.poly(band(length)).fill({ color: DANGER, alpha: 0.24 * alpha });
    if (fill > 0) {
      g.poly(band(front)).fill({ color: DANGER, alpha: 0.45 * alpha });
    }
    // Les chevrons disent le sens ; ceux que le rouge a atteints s'allument.
    const tip = width * 0.16;
    for (let d = ARROW_GAP_PX / 2; d < length - tip; d += ARROW_GAP_PX) {
      const lit = d <= front;
      g.poly(
        [...at(d - tip, -tip * 1.5), ...at(d + tip, 0), ...at(d - tip, tip * 1.5)],
        false,
      ).stroke({ color: lit ? DANGER_HOT : DANGER, width: 6, alpha: (lit ? 0.85 : 0.5) * alpha });
    }
    const edge = band(length);
    g.poly(edge).stroke({ color: DANGER_DARK, width: 7, alpha: 0.75 * alpha });
    g.poly(edge).stroke({ color: !live && fill > HOT_FROM ? DANGER_HOT : DANGER, width: 3, alpha });
    if (!live && fill > 0) {
      const [a, b] = [at(front, -half), at(front, half)];
      g.moveTo(...a)
        .lineTo(...b)
        .stroke({ color: DANGER, width: 4, alpha: 0.9 });
    }
  }

  destroy(): void {
    this.#g.destroy();
  }
}
