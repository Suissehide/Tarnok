import { type Container, Graphics, Sprite, Text, Texture } from 'pixi.js';

import type { EventBrief } from '../ui/event-guide';
import { iconUrl } from '../ui/icons';
import { COIN_TINT } from './orb-renderer';

/**
 * Le repere d'un evenement, en coordonnees ECRAN : une pastille a son icone,
 * collee au bord quand le but est hors champ, avec la distance et une pointe
 * vers lui. Il ne se confond ni avec la fleche d'un allie ni avec le coffre du
 * porteur : lui seul porte une icone, un nombre et un cadran.
 */

const NIGHT = 0x1b1a2e;
const DANGER = 0xe0574c;
const RADIUS = 27;

export interface Pin {
  x: number;
  y: number;
  angle: number;
}

/**
 * Ce que le HUD occupe, en px : le chrono et la consigne en haut, la barre de
 * vie en bas, la roue et la mini-carte dans les coins de droite.
 */
const INSET = { left: 58, right: 58, top: 176, bottom: 118 } as const;
/** Le coin de la roue, en haut a droite. */
const CORNER = 276;
/** Le repere garde cet ecart avec la mini-carte : sa pastille et sa distance. */
const MAP_GAP = 38;

/**
 * Ou coller la pastille d'une cible hors champ ; `null` si la cible se voit
 * deja. Le bord suit ce que le HUD laisse libre, et les deux coins de droite
 * sont evites : une pastille sous la mini-carte ne guide personne. `map` : la
 * place que la mini-carte prend depuis le bas de l'ecran, 0 si elle est cachee.
 */
export function edgePin(
  w: number,
  h: number,
  tx: number,
  ty: number,
  scale = 1,
  map = 0,
): Pin | null {
  const left = INSET.left * scale;
  const right = w - INSET.right * scale;
  const top = Math.min(INSET.top * scale, h * 0.3);
  const bottom = h - INSET.bottom * scale;
  if (tx >= left && tx <= right && ty >= top && ty <= bottom) {
    return null;
  }
  const cx = w / 2;
  const cy = h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  const kx = dx === 0 ? Infinity : ((dx > 0 ? right : left) - cx) / dx;
  const ky = dy === 0 ? Infinity : ((dy > 0 ? bottom : top) - cy) / dy;
  const k = Math.min(kx, ky);
  let x = cx + dx * k;
  let y = cy + dy * k;
  const wheel = CORNER * scale;
  const low = map > 0 ? map + MAP_GAP * scale : INSET.bottom * scale;
  if (h - low > wheel) {
    if (x > w - wheel) {
      y = Math.max(wheel, y);
    }
    if (x > w - low) {
      y = Math.min(h - low, y);
    }
  } else if (y > h - low) {
    // Une grande carte sur un petit ecran : rien ne tient entre les deux coins,
    // la pastille passe a gauche.
    x = Math.min(x, w - low);
  }
  return { x, y, angle: Math.atan2(ty - y, tx - x) };
}

export class EventMarker {
  readonly #g = new Graphics();
  readonly #icon = new Sprite(Texture.EMPTY);
  readonly #label = new Text({
    text: '',
    style: {
      fontFamily: 'Jersey 15, sans-serif',
      fontSize: 24,
      fill: 0xffffff,
      stroke: { color: NIGHT, width: 5, join: 'round' },
    },
  });
  #kind = -1;
  readonly #textures = new Map<number, Texture>();

  attachScreen(parent: Container): void {
    this.#icon.anchor.set(0.5);
    this.#label.anchor.set(0.5);
    parent.addChild(this.#g, this.#icon, this.#label);
    this.#hide();
  }

  #hide(): void {
    this.#g.clear();
    this.#icon.visible = false;
    this.#label.visible = false;
  }

  /** Combien de reperes a cette image : le but de ce joueur, puis les autres cibles. */
  pins = 0;
  /** La hauteur prise par la mini-carte, en px d'ecran : elle se regle dans les options. */
  mapSize = 0;

  draw(
    brief: EventBrief | null,
    targets: readonly { x: number; y: number }[],
    toScreen: (x: number, y: number) => { x: number; y: number },
    w: number,
    h: number,
    nowMs: number,
  ): void {
    this.#hide();
    this.pins = 0;
    if (!brief) {
      return;
    }
    const g = this.#g;
    const scale = Math.min(1, Math.max(0.7, h / 900));
    const hot = brief.tone === 'alerte' || brief.seconds <= 10;
    const color = hot ? DANGER : COIN_TINT;
    // Les autres cibles : une simple pointe, pour ne pas disputer l'attention.
    for (const t of targets) {
      if (brief.goal && Math.hypot(t.x - brief.goal.x, t.y - brief.goal.y) < 8) {
        continue;
      }
      const s = toScreen(t.x, t.y);
      const pin = edgePin(w, h, s.x, s.y, scale, this.mapSize);
      if (pin) {
        this.pins++;
        tip(g, pin.x, pin.y, pin.angle, 0, 13 * scale, COIN_TINT);
      }
    }
    if (!brief.goal) {
      return;
    }
    const s = toScreen(brief.goal.x, brief.goal.y);
    const pin = edgePin(w, h, s.x, s.y, scale, this.mapSize);
    if (!pin) {
      return;
    }
    this.pins++;
    const beat = 1 + 0.05 * Math.sin(nowMs / (hot ? 110 : 240));
    const r = RADIUS * scale * beat;
    tip(g, pin.x, pin.y, pin.angle, r + 2, 17 * scale, color);
    g.circle(pin.x, pin.y, r + 3).fill(NIGHT);
    g.circle(pin.x, pin.y, r - 3).fill(0xefe1c6);
    // Le cadran : le temps qui reste, depuis midi.
    const from = -Math.PI / 2;
    g.moveTo(pin.x + Math.cos(from) * r, pin.y + Math.sin(from) * r);
    g.arc(pin.x, pin.y, r, from, from + Math.PI * 2 * Math.max(0.001, brief.time)).stroke({
      color,
      width: 5 * scale,
    });
    this.#setKind(brief.kind);
    const icon = this.#icon;
    icon.visible = true;
    icon.position.set(pin.x, pin.y);
    icon.scale.set((r * 1.42) / Math.max(1, icon.texture.width));
    const label = this.#label;
    label.visible = brief.meters !== null;
    const text = `${brief.meters ?? 0} m`;
    if (label.text !== text) {
      label.text = text;
    }
    label.scale.set(scale);
    // Sous la pastille ; au-dessus quand elle est collee en bas.
    label.position.set(pin.x, pin.y + (pin.y > h * 0.7 ? -1 : 1) * (r + 17 * scale));
  }

  #setKind(kind: number): void {
    if (kind === this.#kind) {
      return;
    }
    this.#kind = kind;
    this.#icon.texture = this.#textures.get(kind) ?? Texture.EMPTY;
    if (this.#textures.has(kind) || typeof Image === 'undefined') {
      return;
    }
    const img = new Image();
    img.onload = (): void => {
      const t = Texture.from(img);
      this.#textures.set(kind, t);
      if (this.#kind === kind) {
        this.#icon.texture = t;
      }
    };
    img.src = iconUrl(`ev-${kind}`);
  }
}

/** Une pointe a `gap` du centre, vers `angle`. */
function tip(
  g: Graphics,
  x: number,
  y: number,
  angle: number,
  gap: number,
  size: number,
  color: number,
): void {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const at = (d: number, side: number): number[] => [x + c * d - s * side, y + s * d + c * side];
  g.poly([...at(gap + size * 1.25, 0), ...at(gap - 5, -size), ...at(gap - 5, size)]).fill(NIGHT);
  g.poly([
    ...at(gap + size * 0.92, 0),
    ...at(gap - 2, -size * 0.66),
    ...at(gap - 2, size * 0.66),
  ]).fill(color);
}
