import type { Loadout } from './loadout';
import {
  EXECUTE_PER_UPGRADE,
  OPENING_PER_UPGRADE,
  POINT_BLANK_PER_UPGRADE,
  POINT_BLANK_RADIUS,
  RELENTLESS_MAX_HITS,
  RELENTLESS_MEMORY_TICKS,
  RELENTLESS_PER_HIT,
  UPGRADE,
  WEAPONS,
} from './weapons';

/**
 * Les aspects d'arme qui dependent de l'ennemi TOUCHE : premier coup, coups
 * d'affilee, distance. Ils se decident donc a l'impact, pas a l'emission.
 *
 * Partage : le serveur en tire les degats, le client le chiffre affiche. Chacun
 * compte ses propres impacts ; seul le serveur fait foi.
 */
export class Touches {
  /** `tireur x arme` -> ennemi -> coups d'affilee et tick du dernier. */
  readonly #suivis = new Map<number, Map<number, { coups: number; tick: number }>>();

  /**
   * Compte cet impact et rend ce qu'il multiplie. `distance` : du tireur a
   * l'ennemi.
   */
  factor(
    loadout: Loadout,
    weaponId: number,
    by: number,
    entityId: number,
    tick: number,
    distance: number,
  ): number {
    const premier = loadout.upgradesOf(weaponId, UPGRADE.OPENING);
    const affilee = loadout.upgradesOf(weaponId, UPGRADE.RELENTLESS);
    const portant = loadout.upgradesOf(weaponId, UPGRADE.POINT_BLANK);
    let bonus = distance < POINT_BLANK_RADIUS ? portant * POINT_BLANK_PER_UPGRADE : 0;
    if (premier + affilee > 0) {
      const cle = by * WEAPONS.length + weaponId;
      let suivi = this.#suivis.get(cle);
      if (!suivi) {
        suivi = new Map();
        this.#suivis.set(cle, suivi);
      }
      const vu = suivi.get(entityId);
      const coups = vu && tick - vu.tick <= RELENTLESS_MEMORY_TICKS ? vu.coups : 0;
      bonus += vu ? 0 : premier * OPENING_PER_UPGRADE;
      bonus += affilee * RELENTLESS_PER_HIT * Math.min(coups, RELENTLESS_MAX_HITS);
      suivi.set(entityId, { coups: coups + 1, tick });
    }
    return 1 + bonus;
  }

  /** Oublie les morts : sans elle, la table grossirait toute la partie. */
  forget(dead: readonly number[]): void {
    for (const suivi of this.#suivis.values()) {
      for (const id of dead) {
        suivi.delete(id);
      }
    }
  }
}

/** Part des PV max sous laquelle cette arme acheve sa cible — `0` sans la carte. */
export function executeBelow(loadout: Loadout, weaponId: number): number {
  return EXECUTE_PER_UPGRADE * loadout.upgradesOf(weaponId, UPGRADE.EXECUTE);
}
