import {
  archetypeOf,
  BOSS_ARCHETYPES,
  chestOpenTicks,
  KAMIKAZE_RADIUS,
  NECRO_RADIUS,
  SHAMAN_AURA_RADIUS,
  SHOT_RADIUS,
} from '@shared/archetypes';
import type { EnemyShot } from '@shared/enemy-shots';
import {
  CONVOI_ESCORT_RADIUS,
  CONVOI_RADIUS,
  EVENT_KIND,
  FORGE_RADIUS,
  RELIQUE_ALTAR_RADIUS,
  SCEAU_RADIUS,
  SIEGE_DEFEND_RADIUS,
} from '@shared/evenements';
import type { Horde } from '@shared/horde';
import { Container, Graphics, type Rectangle, Sprite, type Texture } from 'pixi.js';

import { type BlastFlash, type EventView, flashLifeMs } from '../net/client';
import { COIN_TINT } from './orb-renderer';
import { framesOf } from './player-renderer';

/**
 * Ce que les comportements montrent au sol : le cercle d'alerte d'un
 * kamikaze — exactement le rayon de son explosion —, l'aura d'un chaman, et les explosions elles-memes.
 * Tout est DERIVE de la horde et des morts deja recues : aucun octet de plus.
 */

export interface BehaviorShape {
  kind:
    | 'kamikaze'
    | 'chaman'
    | 'necro'
    | 'bouclier'
    | 'butin'
    | 'coffre'
    | 'explosion'
    | 'releve'
    | 'proie';
  x: number;
  y: number;
  radius: number;
  /** De 0 a 1 : l'opacite (l'explosion s'eteint). */
  alpha: number;
  /** Le bouclier : son cap, en radians. */
  angle?: number;
  /** Le coffre du porteur : ouvert, il est a decouvert. */
  open?: boolean;
}

/**
 * Le porteur de coffre : un anneau sous ses pieds — ce rayon —, acier coffre
 * ferme, or coffre ouvert, et le coffre au-dessus. Le corps reste celui d'un voleur (le
 * `ParticleContainer` ne televerse pas la couleur) : l'or est AUTOUR.
 */
export const PORTEUR_RING_RADIUS = 46;
/** Hauteur du coffre au-dessus du porteur, en px monde. */
const CHEST_LIFT = 60;
/** L'acier de l'arc du porte-bouclier : « ca encaisse », ici aussi. */
const STEEL = 0xd9e3f0;
/** Le brun du contour, du couvercle et de la serrure. */
export const CHEST_BROWN = 0x5a3a1a;
/** La proie de la chasse (etape 16, §9.2) : un anneau ROUGE sous ses pieds, en permanence. */
export const PROIE_RED = 0xe0352b;
export const PROIE_RING_RADIUS = 46;
/** La relique portee flotte a cette hauteur au-dessus de son porteur dessine. */
export const RELIC_LIFT = 48;
/** Le gris du pilier du totem. */
const TOTEM_GREY = 0x8a8f99;

/**
 * Un petit coffre procedural centre sur (x, y) : 22 x 15 px a l'echelle 1,
 * dore, contoure de brun, couvercle au tiers haut, serrure au centre. Aucun
 * fichier d'image. Partage avec la fleche de bord (`PingRenderer`). `open` : le
 * couvercle leve, le fond sombre.
 */
export function drawChest(g: Graphics, x: number, y: number, scale: number, open = false): void {
  const w = 22 * scale;
  const h = 15 * scale;
  const left = x - w / 2;
  const top = y - h / 2;
  if (open) {
    const lid = top - h * 0.55;
    g.rect(left, lid, w, h / 3)
      .fill(COIN_TINT)
      .stroke({ color: CHEST_BROWN, width: 2 });
    g.rect(left, lid + h / 3, w, top - lid).fill(0x1a0f0a);
    g.rect(left, top + h / 3, w, (h * 2) / 3)
      .fill(COIN_TINT)
      .stroke({ color: CHEST_BROWN, width: 2 });
    return;
  }
  g.rect(left, top, w, h).fill(COIN_TINT).stroke({ color: CHEST_BROWN, width: 2 });
  // `moveTo` d'abord : sans lui, Pixi relierait le couvercle a la forme precedente.
  g.moveTo(left, top + h / 3)
    .lineTo(left + w, top + h / 3)
    .stroke({ color: CHEST_BROWN, width: 2 });
  const k = 4 * scale;
  g.rect(x - k / 2, y - k / 2, k, k).fill(CHEST_BROWN);
}

/**
 * Les formes a dessiner, dans le cadre `view` (et sa marge). PURE : la horde,
 * les explosions, l'horloge — c'est elle que les tests lisent.
 */
export function behaviorShapes(
  horde: Horde,
  blasts: readonly BlastFlash[],
  view: Rectangle,
  nowMs: number,
  tick = 0,
): BehaviorShape[] {
  const out: BehaviorShape[] = [];
  const marge = SHAMAN_AURA_RADIUS;
  for (let i = 0; i < horde.count; i++) {
    const behavior = archetypeOf(horde.archetype[i] ?? 0).behavior;
    const enFuite = behavior === 'voleur' && horde.fleeing[i] === 1;
    if (
      behavior !== 'kamikaze' &&
      behavior !== 'chaman' &&
      behavior !== 'necro' &&
      behavior !== 'bouclier' &&
      behavior !== 'porteur' &&
      behavior !== 'proie' &&
      !enFuite
    ) {
      continue;
    }
    const x = horde.x[i] ?? 0;
    const y = horde.y[i] ?? 0;
    if (
      x < view.x - marge ||
      x > view.x + view.width + marge ||
      y < view.y - marge ||
      y > view.y + view.height + marge
    ) {
      continue;
    }
    if (behavior === 'kamikaze') {
      out.push({ kind: 'kamikaze', x, y, radius: KAMIKAZE_RADIUS, alpha: 1 });
    } else if (behavior === 'chaman') {
      out.push({ kind: 'chaman', x, y, radius: SHAMAN_AURA_RADIUS, alpha: 1 });
    } else if (behavior === 'necro') {
      out.push({ kind: 'necro', x, y, radius: NECRO_RADIUS, alpha: 1 });
    } else if (behavior === 'bouclier') {
      const angle = Math.atan2(horde.vy[i] ?? 0, horde.vx[i] ?? 0);
      out.push({ kind: 'bouclier', x, y, radius: 30, alpha: 1, angle });
    } else if (behavior === 'porteur') {
      // En permanence : c'est ce qui le distingue d'un voleur ordinaire d'un
      // coup d'oeil, avec sa taille.
      const open = chestOpenTicks(tick) >= 0;
      out.push({ kind: 'coffre', x, y, radius: PORTEUR_RING_RADIUS, alpha: 1, open });
    } else if (behavior === 'proie') {
      // En permanence, comme l'anneau du porteur : la cible de la chasse se lit d'un coup d'oeil.
      out.push({ kind: 'proie', x, y, radius: PROIE_RING_RADIUS, alpha: 1 });
    } else {
      out.push({ kind: 'butin', x, y: y - 42, radius: 7, alpha: 1 });
    }
  }
  for (const b of blasts) {
    const t = (nowMs - b.bornMs) / flashLifeMs(b);
    if (t < 0 || t >= 1) {
      continue;
    }
    if (b.kind === 'releve') {
      out.push({ kind: 'releve', x: b.x, y: b.y, radius: 40, alpha: 1 - t });
      continue;
    }
    out.push({
      kind: 'explosion',
      x: b.x,
      y: b.y,
      radius: KAMIKAZE_RADIUS * (0.5 + 0.6 * t),
      alpha: 1 - t,
    });
  }
  return out;
}

/** Une forme d'evenement au sol (etape 14, §7.2). */
export interface EventShape {
  kind: 'sceau' | 'forge' | 'chariot' | 'arrivee' | 'totem' | 'relique' | 'autel';
  x: number;
  y: number;
  radius: number;
  /** Sceau : un joueur vivant du SNAPSHOT s'y tient (cosmetique, derive ici). */
  occupied?: boolean;
  /** Sceau, forge, totem, autel : la progression de l'anneau, de 0 a 1. */
  progress?: number;
  /** Chariot, totem : ses PV, de 0 a 1. */
  hp?: number;
}

/** Le brun du chariot, sous le contour `CHEST_BROWN`. */
const CART_BROWN = 0x7a4e2a;
/** L'orange de la forge. */
const FORGE_ORANGE = 0xff8a3d;

/**
 * Les formes d'un evenement dans le cadre `view` (et sa marge). PURE : c'est
 * elle que les tests lisent. Le convoi montre le CHARIOT (interpole) et son
 * arrivee, jamais son depart.
 */
export function eventShapes(
  event: EventView | null,
  players: readonly { id: number; x: number; y: number; hp: number }[],
  view: Rectangle,
): EventShape[] {
  if (!event) {
    return [];
  }
  const marge = CONVOI_ESCORT_RADIUS;
  const dedans = (x: number, y: number): boolean =>
    x >= view.x - marge &&
    x <= view.x + view.width + marge &&
    y >= view.y - marge &&
    y <= view.y + view.height + marge;
  const out: EventShape[] = [];
  if (event.kind === EVENT_KIND.CHASSE || event.kind === EVENT_KIND.NOIR) {
    // Les proies sont dans `behaviorShapes` ; la nuit a son propre calque.
    return out;
  }
  if (event.kind === EVENT_KIND.SIEGE) {
    const t = event.points[0];
    if (t && dedans(t.x, t.y)) {
      out.push({
        kind: 'totem',
        x: t.x,
        y: t.y,
        radius: SIEGE_DEFEND_RADIUS,
        progress: event.progress,
        hp: event.cartHp,
      });
    }
    return out;
  }
  if (event.kind === EVENT_KIND.RELIQUE) {
    const autel = event.points[1];
    if (autel && dedans(autel.x, autel.y)) {
      out.push({
        kind: 'autel',
        x: autel.x,
        y: autel.y,
        radius: RELIQUE_ALTAR_RADIUS,
        progress: event.progress,
      });
    }
    // Au sol : sa position interpolee. Portee : au-dessus du porteur DESSINE
    // (predit si c'est soi, interpole sinon) — jamais en retard de 200 ms.
    const porteur = players.find((p) => p.id === event.carrierId);
    const r =
      event.carrierId === 0
        ? event.relic
        : porteur
          ? { x: porteur.x, y: porteur.y - RELIC_LIFT }
          : null;
    if (r && dedans(r.x, r.y)) {
      out.push({ kind: 'relique', x: r.x, y: r.y, radius: 14 });
    }
    return out;
  }
  if (event.kind === EVENT_KIND.CONVOI) {
    const arrivee = event.points[1];
    if (arrivee && dedans(arrivee.x, arrivee.y)) {
      out.push({ kind: 'arrivee', x: arrivee.x, y: arrivee.y, radius: CONVOI_RADIUS });
    }
    if (event.cart && dedans(event.cart.x, event.cart.y)) {
      out.push({
        kind: 'chariot',
        x: event.cart.x,
        y: event.cart.y,
        radius: CONVOI_ESCORT_RADIUS,
        hp: event.cartHp,
      });
    }
    return out;
  }
  const forge = event.kind === EVENT_KIND.FORGE;
  const radius = forge ? FORGE_RADIUS : SCEAU_RADIUS;
  for (const p of event.points) {
    if (!dedans(p.x, p.y)) {
      continue;
    }
    const occupied =
      !forge && players.some((j) => j.hp > 0 && Math.hypot(j.x - p.x, j.y - p.y) <= radius);
    out.push({
      kind: forge ? 'forge' : 'sceau',
      x: p.x,
      y: p.y,
      radius,
      occupied,
      progress: event.progress,
    });
  }
  return out;
}

/** L'anneau de progression autour d'une zone : un arc or, depuis midi, dans le sens horaire. */
function progressRing(g: Graphics, s: EventShape): void {
  const p = s.progress ?? 0;
  if (p <= 0) {
    return;
  }
  const r = s.radius + 10;
  const debut = -Math.PI / 2;
  // `moveTo` d'abord : sans lui, Pixi relierait l'arc a la forme precedente.
  g.moveTo(s.x + Math.cos(debut) * r, s.y + Math.sin(debut) * r);
  g.arc(s.x, s.y, r, debut, debut + Math.PI * 2 * p).stroke({ color: COIN_TINT, width: 6 });
}

/** Un cercle pointille or a 25 % : l'escorte du chariot, la defense du totem. */
function dashedCircle(g: Graphics, x: number, y: number, r: number): void {
  for (let k = 0; k < 24; k += 2) {
    const a0 = (k * Math.PI * 2) / 24;
    const a1 = ((k + 1) * Math.PI * 2) / 24;
    g.moveTo(x + Math.cos(a0) * r, y + Math.sin(a0) * r);
    g.arc(x, y, r, a0, a1).stroke({ color: COIN_TINT, width: 2, alpha: 0.25 });
  }
}

/** Une barre de PV de 48 x 5 px centree sur `x`, haut a `top` : verte, or, rouge. */
function hpBar(g: Graphics, x: number, top: number, fraction: number): void {
  const hp = Math.min(1, Math.max(0, fraction));
  g.rect(x - 24, top, 48, 5).fill(0x1a0f0a);
  g.rect(x - 24, top, 48 * hp, 5).fill(hp > 0.5 ? 0x5bd16a : hp > 0.25 ? COIN_TINT : 0xff3b2f);
}

/** Le chariot : l'escorte en pointille, les roues, la caisse, un coffre dessus, sa barre de PV. */
function drawCart(g: Graphics, s: EventShape): void {
  const { x, y } = s;
  dashedCircle(g, x, y, s.radius);
  g.circle(x - 14, y + 15, 8).fill(CHEST_BROWN);
  g.circle(x + 14, y + 15, 8).fill(CHEST_BROWN);
  g.rect(x - 24, y - 15, 48, 30)
    .fill(CART_BROWN)
    .stroke({ color: CHEST_BROWN, width: 2 });
  drawChest(g, x, y - 23, 0.8);
  hpBar(g, x, y - 41, s.hp ?? 1);
}

/**
 * Les planches du pack que ces effets jouent, par nom d'archetype pour les
 * tirs. `frame` : le cote d'une image ; `spin` : le projectile tourne en vol
 * (os, gland) plutot que de pointer sa direction (harpon, dessine a -45°).
 */
const SHOT_SHEETS: Readonly<Record<string, { path: string; frame: number; spin: boolean }>> = {
  gnoll: { path: 'Monsters/Gnoll/Gnoll_Bone.png', frame: 64, spin: true },
  'slingshot-gnome': {
    path: 'Monsters/Slingshot Gnome/Acorn_Projectile.png',
    frame: 64,
    spin: true,
  },
  'harpoon-shark': { path: 'Monsters/Harpoon Shark/Harpoon.png', frame: 64, spin: false },
};
/** `content` : le diametre du dessin au plus fort, mesure sur la planche (64 px sur 192). */
const EXPLOSION = { path: 'Particle FX/Explosion_01.png', frame: 192, content: 64 };
const HEX_CAST = { path: 'Monsters/Hex Shaman/Hex Shaman_Explosion.png', frame: 128 };
/** Le sort de transformation du pack : la bouffee qui releve un mort. */
const RAISE = {
  path: 'Monsters/Extra/Hex Shaman Transformation Spell/Hex Shaman_Explosion Spell.png',
  frame: 192,
};
const COIN = { path: 'UI Elements/UI Elements/Icons/Icon_03.png', frame: 64 };
/** Le chaman lance son sort toutes les `HEX_PERIOD_MS`, pendant `HEX_CAST_MS`. */
const HEX_PERIOD_MS = 2400;
const HEX_CAST_MS = 700;

export class BehaviorRenderer {
  readonly #root = new Container();
  readonly #graphics = new Graphics();
  readonly #sprites = new Container();
  /** Reserve de sprites reutilises d'une image a l'autre : jamais d'allocation par tir. */
  readonly #pool: Sprite[] = [];
  #used = 0;
  readonly #frames = new Map<string, Texture[]>();
  #ready = false;

  constructor(private readonly assetsBase = '') {
    this.#root.addChild(this.#graphics, this.#sprites);
  }

  attach(parent: Container): void {
    parent.addChild(this.#root);
  }

  get loaded(): boolean {
    return this.#ready;
  }

  /**
   * Pret tout de suite (cercles et repli dessines en code) ; les planches
   * arrivent en arriere-plan, et un effet sans sa planche garde son dessin.
   */
  load(): void {
    this.#ready = true;
    const all = [...Object.values(SHOT_SHEETS), EXPLOSION, HEX_CAST, RAISE, COIN];
    for (const sheet of all) {
      framesOf(`${this.assetsBase}/${encodeURI(sheet.path)}`, sheet.frame)
        .then((frames) => this.#frames.set(sheet.path, frames))
        .catch(() => undefined);
    }
  }

  #sprite(path: string, index: number): Sprite | null {
    const frames = this.#frames.get(path);
    const texture = frames?.[index % frames.length];
    if (!texture) {
      return null;
    }
    let s = this.#pool[this.#used];
    if (!s) {
      s = new Sprite();
      s.anchor.set(0.5);
      this.#pool.push(s);
      this.#sprites.addChild(s);
    }
    this.#used++;
    s.texture = texture;
    s.visible = true;
    s.alpha = 1;
    s.rotation = 0;
    // Un sprite recycle garde sinon l'echelle de son occupant precedent
    // (une explosion a 3,4, un tir a 0,7).
    s.scale.set(1);
    return s;
  }

  draw(
    horde: Horde,
    blasts: readonly BlastFlash[],
    shots: readonly EnemyShot[],
    view: Rectangle,
    nowMs: number,
    event: EventView | null = null,
    players: readonly { id: number; x: number; y: number; hp: number }[] = [],
    tick = 0,
  ): void {
    const g = this.#graphics;
    g.clear();
    this.#used = 0;
    // Les tirs ennemis : le projectile du pack de chaque tireur ; une bille
    // rouge cerclee de noir tant que sa planche n'est pas chargee.
    for (const t of shots) {
      const sheet = SHOT_SHEETS[archetypeOf(t.archetype).name];
      const sp = sheet ? this.#sprite(sheet.path, Math.floor(nowMs / 90)) : null;
      if (sp && sheet) {
        sp.position.set(t.x, t.y);
        sp.scale.set(0.7);
        sp.rotation = sheet.spin ? 0 : Math.atan2(t.uy, t.ux) + Math.PI / 4;
      } else if (BOSS_ARCHETYPES.includes(t.archetype)) {
        // L'eclat de glace d'une salve : un losange allonge dans son sens.
        const [fx, fy] = [t.ux * SHOT_RADIUS * 2, t.uy * SHOT_RADIUS * 2];
        const [sx, sy] = [-t.uy * SHOT_RADIUS, t.ux * SHOT_RADIUS];
        g.poly([t.x + fx, t.y + fy, t.x + sx, t.y + sy, t.x - fx, t.y - fy, t.x - sx, t.y - sy])
          .fill(0xbfeaff)
          .stroke({ color: 0x1c4a7a, width: 2 });
      } else {
        g.circle(t.x, t.y, SHOT_RADIUS).fill(0xff4a3d).stroke({ color: 0x1a0f0a, width: 2 });
      }
    }
    const pulse = 0.5 + 0.5 * Math.sin(nowMs / 140);
    const hexT = (nowMs % HEX_PERIOD_MS) / HEX_CAST_MS;
    for (const s of behaviorShapes(horde, blasts, view, nowMs, tick)) {
      if (s.kind === 'kamikaze') {
        // Le rayon EXACT de l'explosion, rouge et qui bat : on sait ou ne pas etre.
        g.circle(s.x, s.y, s.radius).fill({ color: 0xff3b2f, alpha: 0.07 + 0.05 * pulse });
        g.circle(s.x, s.y, s.radius).stroke({
          color: 0xff3b2f,
          width: 3,
          alpha: 0.5 + 0.4 * pulse,
        });
      } else if (s.kind === 'chaman') {
        // L'aura : un voile violet calme, qui dit « tuez-moi d'abord ».
        g.circle(s.x, s.y, s.radius).fill({ color: 0xa66bff, alpha: 0.08 });
        g.circle(s.x, s.y, s.radius).stroke({ color: 0xc9a2ff, width: 2, alpha: 0.45 });
        // Et le sort du pack, lance a intervalle regulier : c'est lui qui la nourrit.
        const n = this.#frames.get(HEX_CAST.path)?.length ?? 0;
        if (hexT < 1 && n > 0) {
          const sp = this.#sprite(HEX_CAST.path, Math.floor(hexT * n));
          sp?.position.set(s.x, s.y);
          sp?.scale.set(1.4);
        }
      } else if (s.kind === 'necro') {
        // Le rayon ou les morts se relevent : vert d'outre-tombe.
        g.circle(s.x, s.y, s.radius).fill({ color: 0x5bd16a, alpha: 0.06 });
        g.circle(s.x, s.y, s.radius).stroke({ color: 0x7cf08a, width: 2, alpha: 0.4 });
      } else if (s.kind === 'bouclier') {
        // L'arc du bouclier, devant lui : c'est le cote ou les tirs ricochent.
        const a = s.angle ?? 0;
        // `moveTo` d'abord : sans lui, Pixi relie l'arc a la fin de la forme
        // precedente — le long trait blanc vu en jeu.
        g.moveTo(s.x + Math.cos(a - 0.9) * s.radius, s.y + Math.sin(a - 0.9) * s.radius);
        g.arc(s.x, s.y, s.radius, a - 0.9, a + 0.9).stroke({
          color: STEEL,
          width: 5,
          alpha: 0.85,
        });
      } else if (s.kind === 'butin') {
        // Le voleur en fuite porte l'or vole : la piece du HUD au-dessus de la tete.
        const sp = this.#sprite(COIN.path, 0);
        if (sp) {
          sp.position.set(s.x, s.y);
          sp.scale.set(0.45);
        } else {
          g.circle(s.x, s.y, s.radius).fill(0xffd34d).stroke({ color: 0x1a0f0a, width: 2 });
        }
      } else if (s.kind === 'coffre') {
        // Ferme : un anneau d'acier, il encaisse. Ouvert : l'or bat, c'est le
        // moment de frapper.
        const color = s.open ? COIN_TINT : STEEL;
        g.circle(s.x, s.y, s.radius).fill({ color, alpha: s.open ? 0.25 + 0.25 * pulse : 0.12 });
        g.circle(s.x, s.y, s.radius).stroke({ color, width: s.open ? 6 : 4 });
        drawChest(g, s.x, s.y - CHEST_LIFT, s.open ? 1.5 : 1.2, s.open);
      } else if (s.kind === 'proie') {
        g.circle(s.x, s.y, s.radius).fill({ color: PROIE_RED, alpha: 0.15 });
        g.circle(s.x, s.y, s.radius).stroke({ color: PROIE_RED, width: 4 });
      } else if (s.kind === 'releve') {
        // Le sort de transformation, la ou les squelettes se relevent ; un
        // eclat vert en repli.
        const n = this.#frames.get(RAISE.path)?.length ?? 0;
        const t = 1 - s.alpha;
        const sp = n > 0 ? this.#sprite(RAISE.path, Math.min(n - 1, Math.floor(t * n))) : null;
        if (sp) {
          sp.position.set(s.x, s.y - 20);
        } else {
          g.circle(s.x, s.y, s.radius).fill({ color: 0x7cf08a, alpha: 0.5 * s.alpha });
        }
      } else {
        // L'explosion du pack, etiree au rayon reel ; le disque en repli.
        const n = this.#frames.get(EXPLOSION.path)?.length ?? 0;
        const t = 1 - s.alpha;
        const sp = n > 0 ? this.#sprite(EXPLOSION.path, Math.min(n - 1, Math.floor(t * n))) : null;
        // Un eclair qui couvre EXACTEMENT la zone touchee, le premier quart :
        // l'explosion du pack seule se lit mal.
        if (t < 0.25) {
          g.circle(s.x, s.y, KAMIKAZE_RADIUS).fill({
            color: 0xffb347,
            alpha: 0.45 * (1 - t / 0.25),
          });
        }
        if (sp) {
          sp.position.set(s.x, s.y);
          sp.scale.set((KAMIKAZE_RADIUS * 2) / EXPLOSION.content);
        } else {
          g.circle(s.x, s.y, s.radius).fill({ color: 0xffa21f, alpha: 0.55 * s.alpha });
          g.circle(s.x, s.y, s.radius).stroke({ color: 0xfff0b0, width: 5, alpha: s.alpha });
        }
      }
    }
    // Etape 14 : l'evenement au sol, en Graphics procedural — aucun fichier
    // d'image. L'or du porteur : « dore » veut dire « recompense » partout.
    for (const s of eventShapes(event, players, view)) {
      if (s.kind === 'sceau') {
        g.circle(s.x, s.y, s.radius).fill({ color: COIN_TINT, alpha: s.occupied ? 0.35 : 0.12 });
        g.circle(s.x, s.y, s.radius).stroke({ color: COIN_TINT, width: s.occupied ? 5 : 3 });
        progressRing(g, s);
      } else if (s.kind === 'forge') {
        g.circle(s.x, s.y, s.radius).fill({ color: FORGE_ORANGE, alpha: 0.2 });
        g.circle(s.x, s.y, s.radius).stroke({ color: COIN_TINT, width: 3 });
        // Une petite enclume : deux rectangles bruns.
        g.rect(s.x - 14, s.y - 6, 28, 8).fill(CHEST_BROWN);
        g.rect(s.x - 6, s.y + 2, 12, 10).fill(CHEST_BROWN);
        progressRing(g, s);
      } else if (s.kind === 'chariot') {
        drawCart(g, s);
      } else if (s.kind === 'totem') {
        dashedCircle(g, s.x, s.y, s.radius);
        progressRing(g, s);
        // Un pilier de 24 x 56 px, coiffe d'un losange or, sa barre de PV au-dessus.
        g.rect(s.x - 12, s.y - 56, 24, 56)
          .fill(TOTEM_GREY)
          .stroke({ color: CHEST_BROWN, width: 2 });
        g.poly([s.x, s.y - 72, s.x + 9, s.y - 63, s.x, s.y - 54, s.x - 9, s.y - 63]).fill(
          COIN_TINT,
        );
        hpBar(g, s.x, s.y - 84, s.hp ?? 1);
      } else if (s.kind === 'autel') {
        g.circle(s.x, s.y, s.radius).fill({ color: COIN_TINT, alpha: 0.12 });
        g.circle(s.x, s.y, s.radius).stroke({ color: COIN_TINT, width: 3 });
        progressRing(g, s);
      } else if (s.kind === 'relique') {
        g.circle(s.x, s.y, s.radius * 1.8).fill({ color: COIN_TINT, alpha: 0.3 });
        g.poly([s.x, s.y - s.radius, s.x + s.radius, s.y, s.x, s.y + s.radius, s.x - s.radius, s.y])
          .fill(COIN_TINT)
          .stroke({ color: CHEST_BROWN, width: 2 });
      } else {
        // L'arrivee : un fanion, un trait de 40 px et un triangle or.
        g.moveTo(s.x, s.y)
          .lineTo(s.x, s.y - 40)
          .stroke({ color: CHEST_BROWN, width: 3 });
        g.poly([s.x, s.y - 40, s.x + 22, s.y - 33, s.x, s.y - 26]).fill(COIN_TINT);
      }
    }
    for (let k = this.#used; k < this.#pool.length; k++) {
      const sp = this.#pool[k];
      if (sp) {
        sp.visible = false;
      }
    }
  }
}
