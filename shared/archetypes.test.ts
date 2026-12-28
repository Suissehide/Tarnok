import { describe, expect, it } from 'vitest';

import {
  ARCHETYPES,
  archetypeIdOf,
  archetypeOf,
  BOSS_ARCHETYPE,
  BOSS_ARCHETYPES,
  BOSS_ARMOR,
  BOSS_BODY_SCALE,
  BOSS_HP_MULTIPLE,
  BOSS_HP_PER_PLAYER,
  capArmor,
  FOOTSOLDIER_COUNT,
  HEAVY_ARMOR,
  HEAVY_HP,
  LIGHT_HP,
  MAX_ARMOR,
  PORTEUR_ARCHETYPE,
  PORTEUR_ARMOR,
  PORTEUR_BODY_SCALE,
  PORTEUR_HP,
  PORTEUR_HP_MULTIPLE,
  PORTEUR_NAME,
  PORTEUR_SPEED_FACTOR,
  PROIE_ARCHETYPE,
  PROIE_BODY_SCALE,
  PROIE_HP,
  PROIE_HP_MULTIPLE,
  PROIE_NAME,
  PROIE_SPEED_FACTOR,
  ROLE_ORDER,
  ROLES,
  type Role,
  STEP2_ARCHETYPES,
} from './archetypes';
import { MAX_PLAYERS, PLAYER_SPEED, REACTION_DAMAGE } from './constants';
import { bossHp } from './paliers';
import { weaponOf } from './weapons';

describe('ARCHETYPES', () => {
  it('indexe chaque archetype a sa position dans le tableau', () => {
    ARCHETYPES.forEach((a, i) => {
      expect(a.id).toBe(i);
    });
  });

  it('tient sur un octet, puisque le protocole encode l archetype en u8', () => {
    expect(ARCHETYPES.length).toBeLessThanOrEqual(256);
  });

  it('donne une planche et un nombre d images a chaque archetype', () => {
    for (const a of ARCHETYPES) {
      expect(a.sheet).toMatch(/\.png$/);
      expect(a.frames).toBeGreaterThan(0);
      expect(a.cell).toBeGreaterThan(0);
      expect(a.speed).toBeGreaterThan(0);
    }
  });

  it('cable les quatre premiers pour l etape 2', () => {
    expect(ARCHETYPES.slice(0, 4).map((a) => a.name)).toEqual([
      'skull',
      'gnoll',
      'spider',
      'torch-goblin',
    ]);
  });

  it("n'a que des cellules de 192 px en pietaille — c'est ce qui tient dans l'atlas", () => {
    for (let i = 0; i < FOOTSOLDIER_COUNT; i++) {
      expect(archetypeOf(i).cell).toBe(192);
    }
  });
});

describe('la reserve de points de vie (etape 5a)', () => {
  /**
   * ⚠️ Si la pietaille legere depasse les degats de la dague, elle ne meurt
   * plus en un coup au niveau 1 et tout le rythme de mise a mort change. Et si
   * elle les EGALE, le systeme est pile sur la frontiere : la premiere marche
   * de `monsterHp` (`shared/paliers.ts`) doublerait sa durabilite des le
   * niveau 2. Strictement dessous, donc — les deux nombres sont lies, pas
   * coincidents, et cette assertion les tient ensemble si la dague est
   * retouchee.
   */
  it('la pietaille legere meurt en UN coup de dague, avec de la marge : LIGHT_HP est SOUS les degats de l arme de base', () => {
    expect(LIGHT_HP).toBeLessThan(weaponOf(0).damage);
    expect(LIGHT_HP).toBeGreaterThan(0);
  });

  it('la pietaille lourde survit a trois coups de dague et meurt au quatrieme', () => {
    const degats = weaponOf(0).damage;
    expect(HEAVY_HP).toBeGreaterThan(degats * 3);
    expect(HEAVY_HP).toBeLessThanOrEqual(degats * 4);
  });

  it('donne une reserve strictement positive a chaque archetype', () => {
    for (const a of ARCHETYPES) {
      expect(a.hp).toBeGreaterThan(0);
    }
  });

  /**
   * QUATRE lourds parmi les vingt. Compte, plutot que de faire confiance a la
   * liste de noms : une faute de frappe (`'gnol'` pour `'gnoll'`) ne leve rien,
   * elle rend l'archetype leger en silence.
   */
  it('donne a chaque pietaille les PV de son role, le boss, le porteur et la proie seuls faisant exception', () => {
    expect(ARCHETYPES.filter((a) => a.hp === HEAVY_HP)).toHaveLength(4);
    for (const a of ARCHETYPES) {
      // ⚠️ **Trois exceptions, et elles sont nommees** : comparer a
      // l'identifiant dit qu'il n'y en a pas d'autre.
      const attendu = BOSS_ARCHETYPES.includes(a.id)
        ? BOSS_HP_PER_PLAYER
        : a.id === PORTEUR_ARCHETYPE
          ? PORTEUR_HP
          : a.id === PROIE_ARCHETYPE
            ? PROIE_HP
            : ROLES[a.role].hp;
      expect(a.hp, a.name).toBe(attendu);
    }
  });

  /**
   * Le contrat des roles, ordonne : la nuee est la plus rapide et
   * la plus nombreuse, le colosse le plus lent, le plus resistant et le plus
   * rare — et chaque role compte au moins un archetype tirable.
   */
  it('ordonne les roles : nuee, troupe, brute, colosse, du plus vif au plus lourd', () => {
    const tirables = STEP2_ARCHETYPES.map(archetypeOf);
    const de = (r: Role) => tirables.filter((a) => a.role === r);
    for (const r of ROLE_ORDER) {
      expect(de(r).length, r).toBeGreaterThan(0);
    }
    for (let k = 1; k < ROLE_ORDER.length; k++) {
      const vif = ROLE_ORDER[k - 1] as Role;
      const lourd = ROLE_ORDER[k] as Role;
      // Chaque archetype du role plus vif court plus vite que TOUS ceux du suivant.
      expect(Math.min(...de(vif).map((a) => a.speed))).toBeGreaterThanOrEqual(
        Math.max(...de(lourd).map((a) => a.speed)),
      );
      expect(ROLES[vif].hp).toBeLessThan(ROLES[lourd].hp);
      expect(ROLES[vif].countFactor).toBeGreaterThan(ROLES[lourd].countFactor);
    }
  });

  it('ne place aucune pietaille lourde parmi les elites : elles sont hors perimetre', () => {
    for (const a of ARCHETYPES.filter((x) => x.hp === HEAVY_HP)) {
      expect(a.id).toBeLessThan(FOOTSOLDIER_COUNT);
    }
  });

  /**
   * ⚠️ **Le piege de la fixture qui masque.** `WaveDirector` ne tire que dans
   * `STEP2_ARCHETYPES` : des lourds choisis EN DEHORS n'apparaitraient jamais
   * en jeu, et on mesurerait un rythme de mise a mort inchange en concluant a
   * tort que donner des PV ne coute rien.
   */
  it('au moins une pietaille lourde est tirable par le generateur de vagues', () => {
    const tirables = STEP2_ARCHETYPES.map((id) => archetypeOf(id));
    expect(tirables.some((a) => a.hp === HEAVY_HP)).toBe(true);
  });
});

describe('archetypeOf', () => {
  it('leve sur un identifiant inconnu plutot que de rendre undefined', () => {
    expect(() => archetypeOf(250)).toThrow(/inconnu/i);
  });
});

/**
 * ⚠️ **Ce que ces tests gardent n'est PAS « le boss a beaucoup de PV »** — ca,
 * n'importe quel nombre le satisferait. Ils gardent trois regles de conception
 * que le reste du jeu suppose sans jamais les verifier : qu'il n'y en ait
 * qu'UN, qu'il ne soit JAMAIS tire comme une vague ordinaire, et que son corps
 * ait son propre facteur au lieu de relever le plafond commun.
 */
describe("l'archetype de boss (etape 6a)", () => {
  /**
   * ⚠️ La vie du boss n'a le droit de voyager dans le snapshot QUE parce qu'il
   * est un a la fois : dix boss, ce serait de la pietaille d'elite, dont la vie
   * reste serveur seul. Trois archetypes portent ces PV, et eux seuls.
   */
  it('est porte par les boss, et par eux seuls', () => {
    expect(
      ARCHETYPES.filter((a) => a.hp === BOSS_HP_PER_PLAYER)
        .map((a) => a.name)
        .sort(),
    ).toEqual(['bear', 'minotaur', 'troll']);
    expect(archetypeOf(BOSS_ARCHETYPE).hp).toBe(BOSS_HP_PER_PLAYER);
  });

  /**
   * Le rapport est DERIVE de `HEAVY_HP`, jamais un nombre recopie : retoucher
   * la pietaille lourde deplacerait sinon le boss sans que rien ne le dise.
   *
   * ⚠️ **Le rapport se lit A EFFECTIF PLEIN** : c'est la seule lecture qui
   * rende vrais ensemble « plusieurs centaines de fois » et « croissant avec
   * le nombre de joueurs » (75 fois en solo, 300 a quatre, l'equipe visee).
   */
  it('encaisse plusieurs centaines de fois la pietaille lourde a effectif plein, comme le §4 le demande', () => {
    expect(BOSS_HP_PER_PLAYER).toBe(HEAVY_HP * BOSS_HP_MULTIPLE);
    expect(BOSS_HP_MULTIPLE * MAX_PLAYERS).toBeGreaterThanOrEqual(100);
    expect(BOSS_HP_MULTIPLE * MAX_PLAYERS).toBeLessThan(1000);
    // Et le boss d'une equipe pleine EST ce multiple-la : sans cette ligne, le
    // rapport garde ci-dessus ne serait plus celui d'aucun boss reel.
    expect(bossHp(0, MAX_PLAYERS)).toBe(HEAVY_HP * BOSS_HP_MULTIPLE * MAX_PLAYERS);
  });

  /**
   * ⚠️ Le generateur ne tire QUE dans `STEP2_ARCHETYPES` pour ses vagues
   * ordinaires (`back/src/wave-director.ts`) : si le boss s'y glissait, des
   * vagues entieres de boss tomberaient sans qu'un seul test du salon ne bouge.
   */
  it("n'est jamais tirable comme une vague ordinaire", () => {
    for (const id of BOSS_ARCHETYPES) {
      expect(STEP2_ARCHETYPES).not.toContain(id);
    }
    expect(BOSS_ARCHETYPE).toBeGreaterThanOrEqual(FOOTSOLDIER_COUNT);
  });

  /**
   * **Les deux moities**, et elles ne se couvrent pas : « le boss deborde »
   * passe tout seul avec un `bodyScale` de 3 pour tout le monde — les vingt
   * archetypes grossiraient d'un coup, ce que le plafond de `BODY_SCALE`
   * refuse justement. « La pietaille reste a 1 » passe tout seul avec un
   * `bodyScale` constant.
   */
  it('a son PROPRE facteur de corps, plus gros que tout le bestiaire', () => {
    expect(archetypeOf(BOSS_ARCHETYPE).bodyScale).toBe(BOSS_BODY_SCALE);
    expect(BOSS_BODY_SCALE).toBeGreaterThan(1);
    for (const a of ARCHETYPES) {
      if (BOSS_ARCHETYPES.includes(a.id)) {
        continue;
      }
      // Le porteur a SON facteur, lui aussi, sous celui du boss.
      const attendu =
        a.id === PORTEUR_ARCHETYPE
          ? PORTEUR_BODY_SCALE
          : a.id === PROIE_ARCHETYPE
            ? PROIE_BODY_SCALE
            : ROLES[a.role].bodyScale;
      expect(a.bodyScale, a.name).toBe(attendu);
      expect(a.bodyScale).toBeLessThan(BOSS_BODY_SCALE);
    }
  });
});

describe("l'armure (etape 5b, tache 1)", () => {
  it('donne ZERO a la pietaille legere — une entree de la table, pas un cas particulier', () => {
    // ⚠️ **Le `0` doit etre LU, pas saute.** Si la legere n'avait pas de ligne
    // dans la table, `appliquerDegats` aurait besoin d'une branche
    // `if (armor !== undefined)` — exactement ce que `ELEMENT.NEUTRE` et
    // `blastRadius: 0` existent pour eviter.
    for (const a of ARCHETYPES) {
      if (a.hp === LIGHT_HP) {
        expect(a.armor, a.name).toBe(0);
      }
    }
    // Non-vacuite : il y a bien de la pietaille legere dans la table.
    expect(ARCHETYPES.filter((a) => a.hp === LIGHT_HP).length).toBeGreaterThan(0);
  });

  it('donne a chacun l armure de son role : brutes et colosses blindes, le boss et le porteur a part', () => {
    const armures = ARCHETYPES.filter((a) => a.armor > 0);
    // Le compte, pas seulement la presence : une armure posee sur tout le
    // bestiaire passerait sinon.
    expect(armures.length).toBe(
      ARCHETYPES.filter((a) => !BOSS_ARCHETYPES.includes(a.id) && ROLES[a.role].armor > 0).length +
        BOSS_ARCHETYPES.length +
        1,
    );
    const aPart = [...BOSS_ARCHETYPES, PORTEUR_ARCHETYPE];
    for (const a of ARCHETYPES.filter((x) => !aPart.includes(x.id))) {
      expect(a.armor, a.name).toBe(ROLES[a.role].armor);
    }
    expect(ROLES.brute.armor).toBe(HEAVY_ARMOR);
    expect(archetypeOf(BOSS_ARCHETYPE).armor).toBe(BOSS_ARMOR);
  });

  it('le Choc thermique tue encore la pietaille lourde MALGRE son armure', () => {
    // ⚠️ **La relation que `HEAVY_ARMOR` doit respecter, et qui se perdrait en
    // silence** : la reaction doit tuer la pietaille lourde d'un coup. Le choc
    // passant par `appliquerDegats`, c'est le produit avec l'armure qu'il faut
    // comparer a `HEAVY_HP`.
    expect(REACTION_DAMAGE * (1 - HEAVY_ARMOR)).toBeGreaterThan(HEAVY_HP);
  });

  it('ne laisse AUCUN archetype depasser le plafond : un coup retire toujours quelque chose', () => {
    // Le plancher de degats du jeu entier, lu a l'envers : `armor <= 0,9` veut
    // dire « au moins un dixieme du brut arrive toujours aux PV ».
    expect(MAX_ARMOR).toBeLessThan(1);
    for (const a of ARCHETYPES) {
      expect(a.armor, a.name).toBeLessThanOrEqual(MAX_ARMOR);
      expect(a.armor, a.name).toBeGreaterThanOrEqual(0);
    }
  });

  it('capArmor rabat une valeur aberrante sur le plafond et laisse le reste intact', () => {
    // ⚠️ **0,97 et 0,12 ne sont AUCUNE constante de production**, et c'est le
    // point : une valeur de decor egale a une valeur de production rend la
    // borne inverifiable.
    expect(capArmor(0.97)).toBe(MAX_ARMOR);
    expect(capArmor(1)).toBe(MAX_ARMOR);
    expect(capArmor(0.12)).toBe(0.12);
    // La borne est LARGE : une armure pile au plafond est legale.
    expect(capArmor(MAX_ARMOR)).toBe(MAX_ARMOR);
  });
});

describe('etape 11 : le porteur de coffre', () => {
  const PORTEUR = archetypeOf(PORTEUR_ARCHETYPE);
  const VOLEUR = archetypeOf(archetypeIdOf('thief'));

  it('vient APRES le troll : aucun identifiant existant ne bouge', () => {
    expect(PORTEUR.name).toBe(PORTEUR_NAME);
    expect(PORTEUR_ARCHETYPE).toBe(BOSS_ARCHETYPE + 1);
    expect(ARCHETYPES[PORTEUR_ARCHETYPE - 1]?.name).toBe('troll');
    expect(ARCHETYPES).toHaveLength(PROIE_ARCHETYPE + 1);
  });

  it('a son propre comportement, et n est jamais tire au hasard', () => {
    expect(PORTEUR.behavior).toBe('porteur');
    expect(STEP2_ARCHETYPES).not.toContain(PORTEUR_ARCHETYPE);
    // Le voleur ordinaire ne change pas.
    expect(VOLEUR.behavior).toBe('voleur');
    expect(VOLEUR.id).toBe(8);
  });

  it('PV = HEAVY_HP x PORTEUR_HP_MULTIPLE par joueur, sa propre armure, role troupe', () => {
    expect(PORTEUR_HP).toBe(HEAVY_HP * PORTEUR_HP_MULTIPLE);
    expect(PORTEUR.hp).toBe(400);
    expect(PORTEUR.armor).toBe(PORTEUR_ARMOR);
    expect(PORTEUR.role).toBe('troupe');
    expect(PORTEUR.countFactor).toBe(1);
  });

  it('moins vite qu un joueur : round(PLAYER_SPEED x 0,6) = 156 px/s', () => {
    expect(PORTEUR.speed).toBe(Math.round(PLAYER_SPEED * PORTEUR_SPEED_FACTOR));
    expect(PORTEUR.speed).toBe(156);
    expect(PORTEUR.speed).toBeLessThan(PLAYER_SPEED);
  });

  it('porte la planche du voleur, 1,6 fois plus grand', () => {
    expect(PORTEUR.sheet).toBe(VOLEUR.sheet);
    expect(PORTEUR.frames).toBe(VOLEUR.frames);
    expect(PORTEUR.cell).toBe(VOLEUR.cell);
    expect(PORTEUR.bodyScale).toBe(PORTEUR_BODY_SCALE);
    expect(VOLEUR.bodyScale).toBe(1);
  });
});

describe('etape 16 : la proie de la chasse', () => {
  const PROIE = archetypeOf(PROIE_ARCHETYPE);
  const GNOLL = archetypeOf(archetypeIdOf('gnoll'));

  it('vient APRES le porteur : aucun identifiant existant ne bouge', () => {
    expect(PROIE.name).toBe(PROIE_NAME);
    expect(PROIE_ARCHETYPE).toBe(PORTEUR_ARCHETYPE + 1);
    expect(ARCHETYPES[PORTEUR_ARCHETYPE]?.name).toBe(PORTEUR_NAME);
    expect(PORTEUR_ARCHETYPE).toBe(BOSS_ARCHETYPE + 1);
  });

  it('PV = HEAVY_HP x 8 = 160, armure nulle, role troupe, jamais tiree au hasard', () => {
    expect(PROIE_HP).toBe(HEAVY_HP * PROIE_HP_MULTIPLE);
    expect(PROIE.hp).toBe(160);
    expect(PROIE.armor).toBe(0);
    expect(PROIE.role).toBe('troupe');
    expect(STEP2_ARCHETYPES).not.toContain(PROIE_ARCHETYPE);
  });

  it('round(PLAYER_SPEED x 0,75) = 195 px/s, plus lente qu un joueur', () => {
    expect(PROIE.speed).toBe(Math.round(PLAYER_SPEED * PROIE_SPEED_FACTOR));
    expect(PROIE.speed).toBe(195);
    expect(PROIE.speed).toBeLessThan(PLAYER_SPEED);
  });

  it('la planche du gnoll, 1,6 fois plus grande, le comportement proie', () => {
    expect(PROIE.sheet).toBe(GNOLL.sheet);
    expect(PROIE.frames).toBe(GNOLL.frames);
    expect(PROIE.cell).toBe(GNOLL.cell);
    expect(PROIE.bodyScale).toBe(PROIE_BODY_SCALE);
    expect(PROIE.hitScale).toBe(PROIE_BODY_SCALE);
    expect(PROIE.behavior).toBe('proie');
  });
});
