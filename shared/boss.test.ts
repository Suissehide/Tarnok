import { describe, expect, it } from 'vitest';

import { BOSS_ARCHETYPES, BOSS_BODY_SCALE } from './archetypes';
import {
  ATTACK,
  ATTACKS,
  attackOf,
  BOSS_CHARGE_COOLDOWN_TICKS,
  BOSS_CHARGE_LENGTH_PX,
  BOSS_CHARGE_TICKS,
  BOSS_CHARGE_WIDTH_PX,
  BOSS_CHARGE_WINDUP_TICKS,
  BOSS_PATTERNS,
  type BossCharge,
  chargeHoldsAt,
  chargeHurtsAt,
  chargePointAt,
  chargeProgressAt,
  chargeWindsUpAt,
  FROST_SPEED_FACTOR,
  FROST_TICKS,
  frostFactorAt,
  hurtCirclesAt,
  makeBossCharge,
  missileAt,
  nextAttack,
  SALVE_RINGS,
  SALVE_SHOTS,
  strikesOf,
} from './boss';
import { PLAYER_SPEED, PROJECTILE_HIT_RADIUS, TICK_HZ } from './constants';
import { EnemyShots } from './enemy-shots';
import { Horde } from './horde';
import { FORMATION } from './waves';

const BOSS_ID = 8193;
const ANNOUNCE = 500;

/** Une charge vers l'est, annoncee au tick `ANNOUNCE` depuis (1000, 2000). */
function charge(): BossCharge {
  return makeBossCharge(BOSS_ID, 1000, 2000, 4000, 2000, ANNOUNCE);
}

describe('la charge du boss : une valeur, et des fonctions du tick', () => {
  it('fige la direction au chargement, vers la cible visee', () => {
    const c = charge();
    expect(c.dirX).toBe(1);
    expect(c.dirY).toBe(0);
    expect(c.x).toBe(1000);
    expect(c.y).toBe(2000);
  });

  /**
   * ⚠️ **Le couloir vise, mais il ne SUIT pas.** C'est ce qui rend l'esquive
   * possible : un couloir qui suivrait sa cible serait une taxe, pas une
   * attaque. La valeur ne porte aucune cible : rien ne peut la relire.
   */
  it('ne retient aucune cible : rien ne peut plus la recorriger', () => {
    expect(Object.keys(charge()).sort()).toEqual([
      'dirX',
      'dirY',
      'endTick',
      'entityId',
      'kind',
      'length',
      'startTick',
      'width',
      'windupTick',
      'x',
      'y',
    ]);
  });

  it('date le depart apres le chargement, et la fin apres la traversee', () => {
    const c = charge();
    expect(c.windupTick).toBe(ANNOUNCE);
    expect(c.startTick).toBe(ANNOUNCE + BOSS_CHARGE_WINDUP_TICKS);
    expect(c.endTick).toBe(c.startTick + BOSS_CHARGE_TICKS);
  });

  it('porte la longueur et la largeur du couloir, la largeur etant celle du corps', () => {
    const c = charge();
    expect(c.length).toBe(BOSS_CHARGE_LENGTH_PX);
    // La constante n'est pas recopiee : elle est DERIVEE de la hitbox du boss,
    // et c'est cette derivation-la qu'on garde — voir `BOSS_CHARGE_WIDTH_PX`.
    expect(c.width).toBe(2 * PROJECTILE_HIT_RADIUS * BOSS_BODY_SCALE);
  });

  it('normalise la direction, quel que soit l eloignement de la cible', () => {
    const proche = makeBossCharge(BOSS_ID, 0, 0, 30, 40, 0);
    const loin = makeBossCharge(BOSS_ID, 0, 0, 3000, 4000, 0);
    expect(proche.dirX).toBeCloseTo(0.6, 4);
    expect(proche.dirY).toBeCloseTo(0.8, 4);
    expect(loin.dirX).toBe(proche.dirX);
    expect(loin.dirY).toBe(proche.dirY);
  });

  it('choisit une direction par defaut quand la cible est confondue avec l origine', () => {
    const c = makeBossCharge(BOSS_ID, 700, 700, 700, 700, 0);
    expect(c.dirX).toBe(1);
    expect(c.dirY).toBe(0);
  });

  /**
   * ⚠️ **La position se DERIVE des ticks, et de rien d'autre.** C'est toute la
   * parade : zero octet apres l'annonce, meme position partout, par
   * construction.
   */
  it('tient le boss immobile a l origine pendant tout le chargement', () => {
    const c = charge();
    const out = new Float32Array(2);
    for (let t = c.windupTick; t <= c.startTick; t++) {
      chargePointAt(c, t, out);
      expect(chargeProgressAt(c, t), `tick ${t}`).toBe(0);
      expect(out[0], `tick ${t}`).toBe(c.x);
      expect(out[1], `tick ${t}`).toBe(c.y);
    }
  });

  it('avance le long du couloir, strictement, jusqu au bout exactement', () => {
    const c = charge();
    const out = new Float32Array(2);
    let previous = -1;
    for (let t = c.startTick; t <= c.endTick; t++) {
      chargePointAt(c, t, out);
      expect(out[0] ?? 0, `tick ${t}`).toBeGreaterThan(previous);
      previous = out[0] ?? 0;
      // Le couloir est droit : l'axe transverse ne bouge jamais.
      expect(out[1], `tick ${t}`).toBe(c.y);
    }
    expect(previous).toBeCloseTo(c.x + c.length, 3);
  });

  it('borne la progression aux deux bouts', () => {
    const c = charge();
    expect(chargeProgressAt(c, c.windupTick - 100)).toBe(0);
    expect(chargeProgressAt(c, c.endTick + 100)).toBe(1);
    expect(chargeProgressAt(c, (c.startTick + c.endTick) / 2)).toBeCloseTo(0.5, 6);
  });

  it('pilote la position du chargement a la fin de la traversee, et pas au-dela', () => {
    const c = charge();
    expect(chargeHoldsAt(c, c.windupTick - 1)).toBe(false);
    expect(chargeHoldsAt(c, c.windupTick)).toBe(true);
    expect(chargeHoldsAt(c, c.startTick)).toBe(true);
    expect(chargeHoldsAt(c, c.endTick)).toBe(true);
    expect(chargeHoldsAt(c, c.endTick + 1)).toBe(false);
  });

  /**
   * ⚠️ **RIEN NE FAIT MAL PENDANT LE CHARGEMENT.** C'est ce qui rend le
   * telegraphe sur, et c'est ce qui donne au joueur sa fenetre de reaction : le
   * temps de chargement EST cette fenetre. La borne basse est stricte — au tick
   * du depart, le corps n'a pas encore bouge d'un pixel.
   */
  it('ne fait mal a AUCUN tick du chargement, ni au tick du depart', () => {
    const c = charge();
    for (let t = c.windupTick; t <= c.startTick; t++) {
      expect(chargeHurtsAt(c, t), `tick ${t}`).toBe(false);
    }
    expect(chargeHurtsAt(c, c.startTick + 1)).toBe(true);
    expect(chargeHurtsAt(c, c.endTick)).toBe(true);
    expect(chargeHurtsAt(c, c.endTick + 1)).toBe(false);
  });

  /**
   * Le TROISIEME temps : ni « il se passe quelque chose »
   * ni « ca fait mal », mais « ca n'est pas encore parti ». Le rendu en a besoin
   * pour ne lancer l'animation d'attaque qu'au dash.
   *
   * ⚠️ **La borne haute est STRICTE, en miroir exact de la borne basse de
   * `chargeHurtsAt`.** Au tick de depart le corps n'a pas encore bouge — donc
   * rien ne fait mal — mais le dash EST parti, donc l'animation s'elance. Les
   * deux predicats se rencontrent a ce tick precis sans se recouvrir, et c'est
   * la seule chose que ce test ait a garder.
   */
  it("n'arme que pendant le chargement, et relache exactement au tick du depart", () => {
    const c = charge();
    expect(chargeWindsUpAt(c, c.windupTick - 1)).toBe(false);
    for (let t = c.windupTick; t < c.startTick; t++) {
      expect(chargeWindsUpAt(c, t), `tick ${t}`).toBe(true);
    }
    expect(chargeWindsUpAt(c, c.startTick)).toBe(false);
    expect(chargeWindsUpAt(c, c.endTick)).toBe(false);
    expect(chargeWindsUpAt(c, c.endTick + 1)).toBe(false);
    // Non-vacuite : la fenetre existe, elle n'est pas vide.
    expect(c.startTick).toBeGreaterThan(c.windupTick);
  });

  /**
   * La moitie haute du couple : sans elle, un `chargeHurtsAt` qui rendrait
   * toujours `false` passerait le test precedent et la charge ne toucherait
   * jamais personne.
   */
  it('fait mal a chaque tick de la traversee ou le corps bouge', () => {
    const c = charge();
    const hurting: number[] = [];
    for (let t = c.windupTick; t <= c.endTick + 1; t++) {
      if (chargeHurtsAt(c, t)) {
        hurting.push(t);
      }
    }
    expect(hurting).toHaveLength(BOSS_CHARGE_TICKS);
  });

  it('rend la meme position pour le meme tick, appelee deux fois', () => {
    // Le socle de la replication : la fonction est PURE, elle ne tient aucun
    // etat entre deux appels — deux cotes du fil peuvent l'appeler dans
    // n'importe quel ordre.
    const c = charge();
    const a = new Float32Array(2);
    const b = new Float32Array(2);
    chargePointAt(c, c.endTick, a);
    chargePointAt(c, c.startTick + 3, b);
    chargePointAt(c, c.endTick, b);
    expect([...b]).toEqual([...a]);
  });

  /**
   * ⚠️ **`Room#stepBossCharge` repose sur cette propriete** : sa seule garde
   * pour annoncer une nouvelle charge est `tick >= #nextChargeTick`, qui vaut
   * `endTick + BOSS_CHARGE_COOLDOWN_TICKS`. Elle ne couvre la charge en cours
   * que si ce delai est **non nul** ; a zero, une seconde charge pourrait
   * s'annoncer au tick meme ou la premiere finit, et deux couloirs se
   * disputeraient la position d'un seul boss. Le delai est un REGLAGE : la
   * borne se garde ici, sur la propriete, jamais par une valeur recopiee.
   */
  it('separe deux charges par un delai NON NUL — la propriete qui autorise une seule garde', () => {
    expect(BOSS_CHARGE_COOLDOWN_TICKS).toBeGreaterThan(0);
  });

  it('couvre la meme largeur que le corps qui la traverse', () => {
    expect(BOSS_CHARGE_WIDTH_PX).toBeGreaterThan(0);
    expect(charge().width).toBe(BOSS_CHARGE_WIDTH_PX);
  });
});

describe('les attaques des boss', () => {
  it("s'esquivent toutes en marchant : le chargement suffit pour sortir de la zone", () => {
    for (const [kind, def] of Object.entries(ATTACKS)) {
      if (def.damage > 0) {
        expect((PLAYER_SPEED * def.windup) / TICK_HZ, `attaque ${kind}`).toBeGreaterThan(
          def.width / 2,
        );
      }
      // `Room` n'a que ce delai pour ne pas annoncer deux charges a la fois.
      expect(def.cooldown).toBeGreaterThan(0);
    }
    // L'attaque suivante remplace la charge, donc le sol gele : il doit avoir fondu.
    expect(attackOf(ATTACK.GIVRE).cooldown).toBeGreaterThanOrEqual(FROST_TICKS);
  });

  it('les nouveaux sorts laissent 0,4 s pour reagir, marche deduite', () => {
    for (const kind of [
      ATTACK.RUEE,
      ATTACK.GOURDIN,
      ATTACK.SEISME,
      ATTACK.MARTEAU,
      ATTACK.PLUIE,
      ATTACK.BOND,
      ATTACK.ROCHER,
    ]) {
      const c = makeBossCharge(BOSS_ID, 1000, 2000, 1400, 2000, ANNOUNCE, kind);
      const zones = strikesOf(c);
      const delais = zones.length > 0 ? zones.map((z) => z.at - z.from) : [attackOf(kind).windup];
      const marche = c.width / 2 / PLAYER_SPEED;
      expect(Math.min(...delais) / TICK_HZ - marche, `attaque ${kind}`).toBeGreaterThan(0.4);
    }
  });

  it('une zone blesse a son heure, ni avant ni longtemps apres, et la ou etait le joueur', () => {
    for (const kind of [ATTACK.SEISME, ATTACK.MARTEAU, ATTACK.PLUIE, ATTACK.BOND]) {
      const c = makeBossCharge(BOSS_ID, 1000, 2000, 1300, 2400, ANNOUNCE, kind);
      const at = Math.min(...strikesOf(c).map((z) => z.at));
      for (let t = ANNOUNCE; t <= at; t++) {
        expect(hurtCirclesAt(c, t), `attaque ${kind}, tick ${t}`).toEqual([]);
      }
      expect(hurtCirclesAt(c, at + 1).length).toBeGreaterThan(0);
      // Le delai avant l'attaque suivante couvre la derniere zone : elle frappe toujours.
      expect(hurtCirclesAt(c, c.endTick + attackOf(kind).cooldown)).toEqual([]);
      if (kind !== ATTACK.SEISME) {
        expect(strikesOf(c)[0]?.x).toBeCloseTo(1300, 0);
        expect(strikesOf(c)[0]?.y).toBeCloseTo(2400, 0);
      }
    }
  });

  it('les trous de la pluie se traversent : aucune zone n en touche une autre', () => {
    const zones = strikesOf(makeBossCharge(BOSS_ID, 0, 0, 300, 0, ANNOUNCE, ATTACK.PLUIE));
    for (const a of zones) {
      for (const b of zones) {
        if (a !== b) {
          expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r + 40);
        }
      }
    }
  });

  it('le gourdin revient a la main, le rocher s arrete au bout du couloir, le boss ne bouge pas', () => {
    const gourdin = makeBossCharge(BOSS_ID, 1000, 2000, 1400, 2000, ANNOUNCE, ATTACK.GOURDIN);
    const milieu = (gourdin.startTick + gourdin.endTick) / 2;
    expect(missileAt(gourdin, gourdin.startTick)).toBeNull();
    expect(missileAt(gourdin, milieu)?.x).toBeCloseTo(1000 + gourdin.length, 6);
    expect(missileAt(gourdin, gourdin.endTick)?.x).toBeCloseTo(1000, 6);
    // Raccourci par une falaise, comme le fait `Room`.
    const rocher = {
      ...makeBossCharge(BOSS_ID, 1000, 2000, 1400, 2000, ANNOUNCE, ATTACK.ROCHER),
      length: 400,
    };
    for (let t = rocher.startTick; t <= rocher.endTick; t++) {
      expect(missileAt(rocher, t)?.x ?? 0).toBeLessThanOrEqual(1400);
    }
    const out = new Float32Array(2);
    for (const c of [gourdin, rocher]) {
      chargePointAt(c, c.endTick, out);
      expect([...out]).toEqual([1000, 2000]);
    }
  });

  it('l ours retombe sur le point vise, jamais plus loin que sa portee', () => {
    const out = new Float32Array(2);
    const pres = makeBossCharge(BOSS_ID, 1000, 2000, 1000, 2300, ANNOUNCE, ATTACK.BOND);
    chargePointAt(pres, pres.endTick, out);
    expect(out[1]).toBeCloseTo(2300, 0);
    const loin = makeBossCharge(BOSS_ID, 1000, 2000, 1000, 9000, ANNOUNCE, ATTACK.BOND);
    expect(loin.length).toBe(attackOf(ATTACK.BOND).reach);
  });

  it('le marteau gele le sol ou il tombe, pas sous le minotaure', () => {
    const c = makeBossCharge(BOSS_ID, 1000, 2000, 1400, 2000, ANNOUNCE, ATTACK.MARTEAU);
    expect(frostFactorAt(c, 1400, 2000, c.endTick)).toBe(1);
    expect(frostFactorAt(c, 1400, 2000, c.endTick + 1)).toBe(FROST_SPEED_FACTOR);
    expect(frostFactorAt(c, 1000, 2000, c.endTick + 1)).toBe(1);
    expect(attackOf(ATTACK.MARTEAU).cooldown).toBeGreaterThanOrEqual(FROST_TICKS);
  });

  it('chaque boss enchaine au moins deux attaques, et de loin il avance', () => {
    for (const id of BOSS_ARCHETYPES) {
      const pattern = BOSS_PATTERNS[id] ?? [];
      expect(new Set(pattern).size).toBeGreaterThanOrEqual(2);
      const deLoin = nextAttack(id, 0, 1e6);
      expect(attackOf(deLoin?.kind ?? -1).length).toBeGreaterThan(0);
    }
  });

  it('un mur entre le boss et sa cible interdit les charges, pas les attaques sur place', () => {
    for (const id of BOSS_ARCHETYPES) {
      expect(nextAttack(id, 0, 1e6, false)).toBeNull();
      expect(attackOf(nextAttack(id, 0, 200, false)?.kind ?? -1).length).toBe(0);
    }
  });

  it('une attaque sur place tient le boss a son origine et ne blesse qu un instant', () => {
    const c = makeBossCharge(BOSS_ID, 1000, 2000, 1100, 2000, ANNOUNCE, ATTACK.FRAPPE);
    const out = new Float32Array(2);
    chargePointAt(c, c.endTick, out);
    expect([out[0], out[1]]).toEqual([1000, 2000]);
    expect(chargeHurtsAt(c, c.startTick)).toBe(false);
    expect(chargeHurtsAt(c, c.startTick + 1)).toBe(true);
    expect(chargeHurtsAt(c, c.endTick)).toBe(false);
  });

  it('le sol gele ralentit dedans, pas dehors, ni avant la frappe, ni apres la fonte', () => {
    const c = makeBossCharge(BOSS_ID, 1000, 2000, 1100, 2000, ANNOUNCE, ATTACK.GIVRE);
    const r = c.width / 2;
    expect(frostFactorAt(c, 1000 + r, 2000, c.startTick + 1)).toBe(FROST_SPEED_FACTOR);
    expect(frostFactorAt(c, 1001 + r, 2000, c.startTick + 1)).toBe(1);
    expect(frostFactorAt(c, 1000, 2000, c.startTick)).toBe(1);
    expect(frostFactorAt(c, 1000, 2000, c.endTick + FROST_TICKS)).toBe(FROST_SPEED_FACTOR);
    expect(frostFactorAt(c, 1000, 2000, c.endTick + FROST_TICKS + 1)).toBe(1);
    expect(frostFactorAt(charge(), 1000, 2000, c.startTick + 1)).toBe(1);
    expect(frostFactorAt(null, 1000, 2000, c.startTick + 1)).toBe(1);
  });

  it('la salve tire toutes ses couronnes, seulement si le boss vit et si le monde avance', () => {
    const horde = new Horde(4);
    horde.spawn({
      waveId: 1,
      spawnTick: 0,
      seed: 1,
      archetype: BOSS_ARCHETYPES[1] ?? 0,
      formation: FORMATION.POINT,
      anchorX: 1000,
      anchorY: 2000,
      count: 1,
    });
    const tirs = (entityId: number, dt: number): number => {
      const c = makeBossCharge(entityId, 1000, 2000, 1100, 2000, 0, ATTACK.SALVE);
      const shots = new EnemyShots();
      for (let t = 0; t <= c.endTick; t++) {
        shots.step(horde, t, dt, c);
      }
      return shots.shots.length;
    };
    const boss = horde.entityIdAt(0);
    expect(tirs(boss, 1 / TICK_HZ)).toBe(SALVE_RINGS * SALVE_SHOTS);
    expect(tirs(boss + 1, 1 / TICK_HZ)).toBe(0);
    expect(tirs(boss, 0)).toBe(0);
  });
});
