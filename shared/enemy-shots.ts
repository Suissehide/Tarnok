import {
  archetypeOf,
  CHEST_RING_LIFE_S,
  CHEST_RING_SHOTS,
  CHEST_RING_TICKS,
  chestOpenTicks,
  KAMIKAZE_FUSE_S,
  SHOT_DAMAGE,
  SHOT_RADIUS,
  SHOT_SPEED,
  type ShotDef,
  shotOf,
} from './archetypes';
import {
  ATTACK,
  type BossCharge,
  SALVE_LIFETIME_S,
  SALVE_RING_TICKS,
  SALVE_RINGS,
  SALVE_SHOTS,
} from './boss';
import type { Horde } from './horde';
import { type Ground, shotStop } from './worldmap';

/**
 * Les tirs des monstres `tir` (`SHOTS`). **Zero octet sur le fil** : un tireur
 * arrete (`stopped`, decide par `retarget` a la meme cadence des deux cotes) vise
 * au tick ou `(tick + phase) % period === 0`, vers la position RETARDEE de son
 * joueur cible (`Horde.aimX`/`aimY`, posees par `retarget`), puis tire dans cette
 * direction-la au bout de `windup`. Serveur et client derivent donc les memes
 * tirs ; seul le serveur blesse.
 *
 * ⚠️ **La direction est figee des le debut de la visee** : c'est ce que le sol
 * annonce, et ce qui rend le tir esquivable. Un tireur mort ne tire pas.
 *
 * ⚠️ **Le client n'avance les tirs qu'au tick PRESENT, jamais pendant un
 * rejeu** (`HordeHistory`) : chaque tick ne passe qu'une fois ici, donc pas
 * d'historique a garder. Un tir parti d'un monstre que le rejeu fait mourir
 * plus tot reste a l'ecran — derive visuelle seulement, le serveur tranche.
 *
 * ponytail: un objet par tir (quelques dizaines au pire) ; tableaux types si
 * le profil le demande un jour.
 */
export interface EnemyShot {
  x: number;
  y: number;
  ux: number;
  uy: number;
  /** Secondes de vol restantes (echelle de temps de la horde). */
  life: number;
  speed: number;
  radius: number;
  damage: number;
  /** L'archetype du tireur : le rendu en tire son projectile (os, gland, harpon). */
  archetype: number;
}

/** Une visee en cours : le tir partira du tireur, dans cette direction. */
export interface Aim {
  entityId: number;
  ux: number;
  uy: number;
  /** Secondes avant le tir (echelle de temps de la horde : le gel la suspend). */
  wait: number;
  def: ShotDef;
}

export function shotPhase(entityId: number, period: number): number {
  return (entityId * 13) % period;
}

/** Les directions d'un tir : `count` rayons centres sur (ux, uy), l'eventail compris. */
export function shotRays(def: ShotDef, ux: number, uy: number): { ux: number; uy: number }[] {
  return Array.from({ length: def.count }, (_, k) => {
    const a = (k - (def.count - 1) / 2) * def.spread;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    return { ux: ux * c - uy * s, uy: ux * s + uy * c };
  });
}

export class EnemyShots {
  shots: EnemyShot[] = [];
  aims: Aim[] = [];
  /** Le relief qui arrete les tirs — voir `Projectiles.terrain`. */
  terrain: Ground | null = null;
  /** Un tir vient de finir (mur, joueur ou bout de course) : le client y joue son impact. */
  onEnd: ((shot: EnemyShot) => void) | null = null;
  readonly #stop = { x: 0, y: 0 };

  /** Un tick : les tireurs a leur temps visent, les visees mures tirent, puis tout avance de `dt` (deja mis a l'echelle). */
  step(horde: Horde, tick: number, dt: number, charge: BossCharge | null = null): void {
    // Monde gele : le salon ne passe pas ici, le client si, avec `dt = 0`. Sans
    // ce garde, il ferait naitre des tirs que le serveur n'a jamais tires.
    if (dt <= 0) {
      return;
    }
    this.#salve(horde, tick, charge);
    this.#fire(horde, dt);
    const ring = CHEST_RING_TICKS.indexOf(chestOpenTicks(tick));
    for (let i = 0; i < horde.count; i++) {
      if (ring >= 0 && archetypeOf(horde.archetype[i] ?? 0).behavior === 'porteur') {
        const [x, y] = [horde.x[i] ?? 0, horde.y[i] ?? 0];
        this.#ring(i, horde, x, y, ring, CHEST_RING_SHOTS, CHEST_RING_LIFE_S);
      }
      const def = shotOf(horde.archetype[i] ?? 0);
      const entityId = horde.entityIdAt(i);
      if (
        !def ||
        horde.stopped[i] !== 1 ||
        (tick + shotPhase(entityId, def.period)) % def.period !== 0
      ) {
        continue;
      }
      const cible = horde.targetField[i] ?? 0;
      const vx = (horde.aimX[cible] ?? 0) - (horde.x[i] ?? 0);
      const vy = (horde.aimY[cible] ?? 0) - (horde.y[i] ?? 0);
      const n = Math.hypot(vx, vy);
      if (n > 0) {
        this.aims.push({ entityId, ux: vx / n, uy: vy / n, wait: def.windup, def });
      }
    }
    for (const s of this.shots) {
      const x = s.x + s.ux * s.speed * dt;
      const y = s.y + s.uy * s.speed * dt;
      s.life -= dt;
      if (this.terrain && shotStop(this.terrain, s.x, s.y, x, y, this.#stop)) {
        s.life = 0;
      }
      s.x = x;
      s.y = y;
    }
    this.shots = this.shots.filter((s) => {
      if (s.life > 0) {
        return true;
      }
      this.onEnd?.(s);
      return false;
    });
  }

  /** Les visees mures partent, d'ou se tient leur tireur ; celles d'un mort s'effacent. */
  #fire(horde: Horde, dt: number): void {
    this.aims = this.aims.filter((a) => {
      const slot = horde.slotOf(a.entityId);
      if (slot < 0) {
        return false;
      }
      a.wait -= dt;
      if (a.wait > 0) {
        return true;
      }
      const { life, speed, radius, damage } = a.def;
      for (const ray of shotRays(a.def, a.ux, a.uy)) {
        this.shots.push({
          x: horde.x[slot] ?? 0,
          y: horde.y[slot] ?? 0,
          ...ray,
          life,
          speed,
          radius,
          damage,
          archetype: horde.archetype[slot] ?? 0,
        });
      }
      return false;
    });
  }

  /**
   * Les couronnes d'une `SALVE` de boss, derivees de l'annonce comme sa
   * position : zero octet de plus.
   */
  #salve(horde: Horde, tick: number, charge: BossCharge | null): void {
    if (charge?.kind !== ATTACK.SALVE) {
      return;
    }
    const ring = (tick - charge.startTick) / SALVE_RING_TICKS;
    const slot = horde.slotOf(charge.entityId);
    if (!Number.isInteger(ring) || ring < 0 || ring >= SALVE_RINGS || slot < 0) {
      return;
    }
    this.#ring(slot, horde, charge.x, charge.y, ring, SALVE_SHOTS, SALVE_LIFETIME_S);
  }

  /** Une couronne de `count` tirs autour de `(x, y)`, decalee d'un demi-pas par rang `ring`. */
  #ring(
    slot: number,
    horde: Horde,
    x: number,
    y: number,
    ring: number,
    count: number,
    life: number,
  ): void {
    for (let k = 0; k < count; k++) {
      const a = ((k + ring / 2) / count) * Math.PI * 2;
      const archetype = horde.archetype[slot] ?? 0;
      this.shots.push({
        x,
        y,
        ux: Math.cos(a),
        uy: Math.sin(a),
        life,
        speed: SHOT_SPEED,
        radius: SHOT_RADIUS,
        damage: SHOT_DAMAGE,
        archetype,
      });
    }
  }

  /**
   * Retire les tirs qui touchent un joueur (`radius` = rayon du joueur) et rend,
   * par joueur, les degats du PLUS FORT d'entre eux — un eventail recu de pres ne
   * compte qu'une fois. Le serveur en tire des degats ; le client s'en sert pour
   * effacer le tir a l'impact.
   */
  hits(players: readonly { x: number; y: number }[], radius: number): number[] {
    const worst = players.map(() => 0);
    this.shots = this.shots.filter((s) => {
      const r = radius + s.radius;
      const p = players.findIndex((pl) => (pl.x - s.x) ** 2 + (pl.y - s.y) ** 2 <= r * r);
      if (p < 0) {
        return true;
      }
      worst[p] = Math.max(worst[p] ?? 0, s.damage);
      this.onEnd?.(s);
      return false;
    });
    return worst;
  }
}

/**
 * Les meches des kamikazes : allumee quand il s'arrete au contact (`stopped`,
 * qu'il ne quitte plus), elle brule `KAMIKAZE_FUSE_S`. Derivee des deux cotes
 * comme les tirs ; seul le salon fait exploser.
 */
export class Fuses {
  /** Secondes restantes, par identite. */
  readonly left = new Map<number, number>();

  /** Un pas ; rend les identites dont la meche vient de finir. */
  step(horde: Horde, dt: number): number[] {
    if (dt <= 0) {
      return [];
    }
    for (const id of this.left.keys()) {
      if (horde.slotOf(id) < 0) {
        this.left.delete(id);
      }
    }
    const done: number[] = [];
    for (let i = 0; i < horde.count; i++) {
      if (horde.stopped[i] !== 1 || archetypeOf(horde.archetype[i] ?? 0).behavior !== 'kamikaze') {
        continue;
      }
      const id = horde.entityIdAt(i);
      const left = (this.left.get(id) ?? KAMIKAZE_FUSE_S) - dt;
      this.left.set(id, left);
      if (left <= 0) {
        done.push(id);
      }
    }
    return done;
  }
}
