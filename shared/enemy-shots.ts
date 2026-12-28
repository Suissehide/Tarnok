import {
  archetypeOf,
  CHEST_RING_SHOTS,
  CHEST_RING_TICKS,
  chestOpenTicks,
  SHOOTER_PERIOD_TICKS,
  SHOT_LIFETIME_S,
  SHOT_RADIUS,
  SHOT_SPEED,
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
 * Les tirs des monstres `tir`. **Zero octet sur le fil** : un tireur arrete
 * (`stopped`, decide par `retarget` a la meme cadence des deux cotes) tire au
 * tick ou `(tick + phase) % SHOOTER_PERIOD_TICKS === 0`, vers la position
 * RETARDEE de son joueur cible (`Horde.aimX`/`aimY`, posees par `retarget`). Serveur et
 * client derivent donc les memes tirs ; seul le serveur blesse.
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
  /** L'archetype du tireur : le rendu en tire son projectile (os, gland, harpon). */
  archetype: number;
}

export function shotPhase(entityId: number): number {
  return (entityId * 13) % SHOOTER_PERIOD_TICKS;
}

export class EnemyShots {
  shots: EnemyShot[] = [];
  /** Le relief qui arrete les tirs — voir `Projectiles.terrain`. */
  terrain: Ground | null = null;
  readonly #stop = { x: 0, y: 0 };

  /** Un tick : les tireurs a leur temps tirent, puis tout avance de `dt` (deja mis a l'echelle). */
  step(horde: Horde, tick: number, dt: number, charge: BossCharge | null = null): void {
    // Monde gele : le salon ne passe pas ici, le client si, avec `dt = 0`. Sans
    // ce garde, il ferait naitre des tirs que le serveur n'a jamais tires.
    if (dt <= 0) {
      return;
    }
    this.#salve(horde, tick, charge);
    const ring = CHEST_RING_TICKS.indexOf(chestOpenTicks(tick));
    for (let i = 0; i < horde.count; i++) {
      if (ring >= 0 && archetypeOf(horde.archetype[i] ?? 0).behavior === 'porteur') {
        this.#ring(
          i,
          horde,
          horde.x[i] ?? 0,
          horde.y[i] ?? 0,
          ring,
          CHEST_RING_SHOTS,
          SHOT_LIFETIME_S,
        );
      }
      if (
        horde.stopped[i] !== 1 ||
        archetypeOf(horde.archetype[i] ?? 0).behavior !== 'tir' ||
        (tick + shotPhase(horde.entityIdAt(i))) % SHOOTER_PERIOD_TICKS !== 0
      ) {
        continue;
      }
      const cible = horde.targetField[i] ?? 0;
      const vx = (horde.aimX[cible] ?? 0) - (horde.x[i] ?? 0);
      const vy = (horde.aimY[cible] ?? 0) - (horde.y[i] ?? 0);
      const n = Math.hypot(vx, vy);
      if (n === 0) {
        continue;
      }
      this.shots.push({
        x: horde.x[i] ?? 0,
        y: horde.y[i] ?? 0,
        ux: vx / n,
        uy: vy / n,
        life: SHOT_LIFETIME_S,
        archetype: horde.archetype[i] ?? 0,
      });
    }
    for (const s of this.shots) {
      const x = s.x + s.ux * SHOT_SPEED * dt;
      const y = s.y + s.uy * SHOT_SPEED * dt;
      s.life -= dt;
      if (this.terrain && shotStop(this.terrain, s.x, s.y, x, y, this.#stop)) {
        s.life = 0;
      }
      s.x = x;
      s.y = y;
    }
    this.shots = this.shots.filter((s) => s.life > 0);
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
      this.shots.push({ x, y, ux: Math.cos(a), uy: Math.sin(a), life, archetype });
    }
  }

  /**
   * Retire les tirs qui touchent un joueur (`radius` = rayon du joueur) et rend,
   * par joueur, le nombre de tirs recus. Le serveur en tire des degats ; le
   * client s'en sert pour effacer le tir a l'impact.
   */
  hits(players: readonly { x: number; y: number }[], radius: number): number[] {
    const counts = players.map(() => 0);
    const r = radius + SHOT_RADIUS;
    this.shots = this.shots.filter((s) => {
      const p = players.findIndex((pl) => (pl.x - s.x) ** 2 + (pl.y - s.y) ** 2 <= r * r);
      if (p < 0) {
        return true;
      }
      counts[p] = (counts[p] ?? 0) + 1;
      return false;
    });
    return counts;
  }
}
