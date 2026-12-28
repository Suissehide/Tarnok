import { describe, expect, it } from 'vitest';

import { Loadout } from './loadout';
import { executeBelow, Touches } from './touche';
import {
  EXECUTE_PER_UPGRADE,
  isAimed,
  OPENING_PER_UPGRADE,
  POINT_BLANK_PER_UPGRADE,
  POINT_BLANK_RADIUS,
  RELENTLESS_MAX_HITS,
  RELENTLESS_MEMORY_TICKS,
  RELENTLESS_PER_HIT,
  UPGRADE,
  WEAPONS,
} from './weapons';

/** Un joueur qui tient une arme a cet aspect, `n` cartes prises dessus. */
function avec(aspect: number, n = 1): { l: Loadout; arme: number } {
  const arme = WEAPONS.find((w) => w.perks.includes(aspect))?.id ?? -1;
  const l = new Loadout();
  for (let i = 0; i <= n; i++) {
    l.addWeapon(arme, aspect);
  }
  return { l, arme };
}
const LOIN = POINT_BLANK_RADIUS + 1;

describe('les aspects qui dependent de l ennemi touche', () => {
  it('premier coup : une fois par ennemi, meme longtemps apres, et de nouveau apres sa mort', () => {
    const { l, arme } = avec(UPGRADE.OPENING, 2);
    const t = new Touches();
    expect(t.factor(l, arme, 1, 7, 0, LOIN)).toBe(1 + 2 * OPENING_PER_UPGRADE);
    expect(t.factor(l, arme, 1, 7, 9999, LOIN)).toBe(1);
    expect(t.factor(l, arme, 1, 8, 0, LOIN)).toBeGreaterThan(1);
    // Un autre joueur a son propre premier coup.
    expect(t.factor(l, arme, 2, 7, 0, LOIN)).toBeGreaterThan(1);
    t.forget([7]);
    expect(t.factor(l, arme, 1, 7, 10_000, LOIN)).toBeGreaterThan(1);
  });

  it('acharnement : monte coup apres coup, plafonne en coups, repart de zero apres la pause', () => {
    const { l, arme } = avec(UPGRADE.RELENTLESS);
    const t = new Touches();
    for (let k = 0; k < RELENTLESS_MAX_HITS + 5; k++) {
      expect(t.factor(l, arme, 1, 7, k, LOIN)).toBeCloseTo(
        1 + RELENTLESS_PER_HIT * Math.min(k, RELENTLESS_MAX_HITS),
        5,
      );
    }
    // Un autre ennemi ne profite pas de l'elan.
    expect(t.factor(l, arme, 1, 8, 20, LOIN)).toBe(1);
    expect(t.factor(l, arme, 1, 7, 20 + RELENTLESS_MEMORY_TICKS, LOIN)).toBe(1);
  });

  it('bout portant : de pres seulement', () => {
    const { l, arme } = avec(UPGRADE.POINT_BLANK);
    const t = new Touches();
    expect(t.factor(l, arme, 1, 7, 0, POINT_BLANK_RADIUS - 1)).toBe(1 + POINT_BLANK_PER_UPGRADE);
    expect(t.factor(l, arme, 1, 7, 0, POINT_BLANK_RADIUS)).toBe(1);
  });

  it('ne vaut que pour l arme qui porte la carte', () => {
    const { l, arme } = avec(UPGRADE.EXECUTE, 2);
    expect(executeBelow(l, arme)).toBeCloseTo(2 * EXECUTE_PER_UPGRADE, 5);
    expect(executeBelow(l, arme + 1)).toBe(0);
  });

  // Decides a l'impact d'un projectile, et jamais offerts a une aura : le
  // joueur ne doit pas gagner sans viser.
  it('ne sortent que sur des armes a projectiles sans souffle, qu on vise', () => {
    const aspects = [UPGRADE.OPENING, UPGRADE.RELENTLESS, UPGRADE.POINT_BLANK, UPGRADE.EXECUTE];
    for (const aspect of aspects) {
      const armes = WEAPONS.filter((w) => w.perks.includes(aspect));
      expect(armes.length).toBeGreaterThan(1);
      for (const w of armes) {
        expect(isAimed(w) && w.kind === 'tir' && w.blastRadius === 0, w.name).toBe(true);
      }
    }
  });
});
