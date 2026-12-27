import { CLASSES } from '@shared/classes';
import { PASSIVES } from '@shared/passives';
import { SHOP_ITEMS } from '@shared/shop';
import { WEAPONS } from '@shared/weapons';
import { describe, expect, it } from 'vitest';

import { COMBO_IDS, reactionHelp } from './combos';
import { avatar, bonusIcon, passiveIcon, reactionIcon, verbIcon, weaponIcon } from './icons';

describe('avatar — la tete de l unite, dans la couleur du joueur', () => {
  it('change avec la classe, pas seulement avec le slot', () => {
    // Joueur 1 jaune (rangee 11-15) : Archer, Warrior, Lancer, Monk.
    expect([0, 1, 2, 3].map((c) => avatar(1, c).slice(-6, -4))).toEqual(['13', '11', '12', '14']);
  });
  it('suit la couleur du joueur : bleu, rouge, violet', () => {
    expect([2, 3, 4].map((p) => avatar(p, 1).slice(-6, -4))).toEqual(['01', '06', '16']);
  });
});

describe('les icones du jeu : une par chose, toutes dans le depot', () => {
  it('chaque arme, element, bonus, passif et verbe a la sienne', () => {
    const armes = WEAPONS.map((w) => weaponIcon(w.id));
    expect(new Set(armes).size).toBe(WEAPONS.length);
    const passifs = PASSIVES.map(passiveIcon);
    expect(new Set(passifs).size).toBe(PASSIVES.length);
    expect(new Set(SHOP_ITEMS.map((i) => bonusIcon(i.bonusKind))).size).toBe(SHOP_ITEMS.length);
    expect(new Set(CLASSES.map((c) => verbIcon(c.verb))).size).toBe(CLASSES.length);
  });

  it('chaque reaction a son sceau, quel que soit l ordre du couple', () => {
    const sceaux = COMBO_IDS.map((id) => {
      const { a, b } = reactionHelp(id);
      expect(reactionIcon(b, a)).toBe(reactionIcon(a, b));
      return reactionIcon(a, b);
    });
    expect(new Set(sceaux).size).toBe(15);
  });
});
