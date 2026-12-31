import {
  archetypeOf,
  BOSS_ARCHETYPES,
  HEAVY_HP,
  LIGHT_HP,
  PORTEUR_ARCHETYPE,
  ROLES,
  STEP2_ARCHETYPES,
} from '@shared/archetypes';
import {
  FLOWFIELD_CELL,
  MAP_SIZE,
  MAX_ENTITIES,
  MAX_PLAYERS,
  TICK_HZ,
  WAVES_PER_PALIER,
} from '@shared/constants';
import { EVENT_DURATION_TICKS } from '@shared/evenements';
import { FlowField } from '@shared/flowfield';
import { Horde } from '@shared/horde';
import { bossHp, monsterHp, waveCountScale } from '@shared/paliers';
import { columnHeading, FORMATION, formationPositions, type WaveOrder } from '@shared/waves';
import { describe, expect, it } from 'vitest';

import {
  APPROACH_MIN_DISTANCE,
  BOSS_GAP_WAVES,
  CALM_WAVES,
  EVENT_FIRST_WAVE,
  EVENT_MIN_GAP_WAVES,
  EVENT_WAVE_IN_PALIER,
  FORMATION_OF,
  PEAK_WAVES,
  PORTEUR_MIN_GAP_WAVES,
  PORTEUR_SPAWN_DISTANCE,
  PORTEUR_WAVE_IN_PALIER,
  playerShare,
  WaveDirector,
  waveCountBounds,
  waveSlot,
} from './wave-director';

describe('WaveDirector', () => {
  it('ne sort rien avant la premiere echeance', () => {
    const d = new WaveDirector(1234);

    expect(d.due(0, [3000], [3000])).toBeNull();
  });

  it('sort une vague a la cadence prevue', () => {
    const d = new WaveDirector(1234);
    let vagues = 0;
    for (let tick = 0; tick < TICK_HZ * 60; tick++) {
      if (d.due(tick, [3000], [3000])) {
        vagues++;
      }
    }

    // Une vague toutes les ~6 s sur une minute.
    expect(vagues).toBeGreaterThanOrEqual(8);
    expect(vagues).toBeLessThanOrEqual(12);
  });

  it('numerote les vagues sans jamais reutiliser un identifiant', () => {
    const d = new WaveDirector(1);
    const ids: number[] = [];
    for (let tick = 0; tick < TICK_HZ * 120; tick++) {
      const o = d.due(tick, [3000], [3000]);
      if (o) {
        ids.push(o.waveId);
      }
    }

    expect(new Set(ids).size).toBe(ids.length);
  });

  /** Tous les ordres ordinaires de `graines` runs de cinq minutes. */
  function ordres(graines: number, xs: number[], ys: number[], sol?: FlowField): WaveOrder[] {
    const out: WaveOrder[] = [];
    for (let seed = 1; seed <= graines; seed++) {
      const d = new WaveDirector(seed);
      for (let tick = 0; tick < TICK_HZ * 300; tick++) {
        out.push(...d.dueWave(tick, xs, ys, 1 + tick / 900, sol));
      }
    }
    return out.filter(
      (o) => !BOSS_ARCHETYPES.includes(o.archetype) && o.archetype !== PORTEUR_ARCHETYPE,
    );
  }

  it('donne une formation a chaque monstre des vagues, et a eux seuls', () => {
    const noms = STEP2_ARCHETYPES.map((id) => archetypeOf(id).name);
    expect(Object.keys(FORMATION_OF).sort()).toEqual([...noms].sort());
  });

  it('au milieu d une carte vide, chaque monstre vient dans SA formation', () => {
    const vus = new Set<number>();
    for (const o of ordres(5, [3000], [3000])) {
      expect(o.formation).toBe(FORMATION_OF[archetypeOf(o.archetype).name]);
      vus.add(o.formation);
    }
    expect([...vus].sort()).toEqual([FORMATION.COLUMN, FORMATION.CLUSTER, FORMATION.ENCIRCLE]);
  });

  /**
   * ⚠️ Colonne et grappes s'etalent autour de leur ancre : posees sur le joueur,
   * elles naitraient dans ses jambes. L'encerclement, lui, n'a de sens QUE sur lui.
   */
  it('ancre l encerclement SUR un joueur, le reste hors de l ecran de TOUS', () => {
    const xs = [3000, 2500];
    const ys = [3000, 3300];
    let decales = 0;
    for (const o of ordres(5, xs, ys)) {
      if (o.formation === FORMATION.ENCIRCLE) {
        expect(xs.some((x, p) => x === o.anchorX && ys[p] === o.anchorY)).toBe(true);
        continue;
      }
      decales++;
      const px = new Float32Array(o.count);
      const py = new Float32Array(o.count);
      formationPositions(o, px, py);
      let pres = Number.POSITIVE_INFINITY;
      for (let i = 0; i < o.count; i++) {
        for (let p = 0; p < xs.length; p++) {
          pres = Math.min(
            pres,
            Math.hypot((px[i] ?? 0) - (xs[p] ?? 0), (py[i] ?? 0) - (ys[p] ?? 0)),
          );
        }
      }
      expect(pres).toBeGreaterThanOrEqual(APPROACH_MIN_DISTANCE);
    }
    expect(decales).toBeGreaterThan(40);
  });

  it('la colonne pointe vers son joueur', () => {
    const colonnes = ordres(5, [3000], [3000]).filter((o) => o.formation === FORMATION.COLUMN);
    expect(colonnes.length).toBeGreaterThan(20);
    for (const o of colonnes) {
      const versJoueur = Math.atan2(3000 - o.anchorY, 3000 - o.anchorX);
      expect(Math.abs(Math.sin(versJoueur - columnHeading(o.seed)))).toBeLessThan(0.01);
    }
  });

  it('sans terre ferme autour, retombe sur l encerclement plutot que de noyer la vague', () => {
    const mer = new FlowField(MAP_SIZE, FLOWFIELD_CELL);
    mer.blocked.fill(1);
    const sortis = ordres(2, [3000], [3000], mer);
    expect(sortis.length).toBeGreaterThan(40);
    expect(sortis.every((o) => o.formation === FORMATION.ENCIRCLE)).toBe(true);
  });

  it('est deterministe pour une meme graine', () => {
    const a = new WaveDirector(5);
    const b = new WaveDirector(5);
    for (let tick = 0; tick < TICK_HZ * 30; tick++) {
      expect(a.due(tick, [3000], [3000])).toEqual(b.due(tick, [3000], [3000]));
    }
  });
});

describe('la part de pietaille lourde dans les vagues (etape 5a)', () => {
  /** Les `n` premiers ordres produits par une graine donnee. */
  function vagues(seed: number, n: number): WaveOrder[] {
    const d = new WaveDirector(seed);
    const out: WaveOrder[] = [];
    for (let tick = 0; out.length < n && tick < TICK_HZ * 6 * (n + 5); tick++) {
      const o = d.due(tick, [3000], [3000]);
      if (o) {
        out.push(o);
      }
    }
    return out;
  }

  const estLourde = (o: WaveOrder): boolean => archetypeOf(o.archetype).hp === HEAVY_HP;

  /**
   * ⚠️ **La fixture qui masque.** Si aucun archetype tirable
   * n'etait lourd, TOUTES les assertions de ce bloc passeraient sans rien
   * prouver : « aucune vague lourde avant la vague 6 » serait vrai parce
   * qu'aucune vague n'est lourde du tout, jamais.
   */
  it('a bien au moins un archetype lourd a tirer — sinon rien de ce qui suit ne prouve quoi que ce soit', () => {
    expect(STEP2_ARCHETYPES.some((id) => archetypeOf(id).hp === HEAVY_HP)).toBe(true);
  });

  it('ne lache aucune vague lourde avant la sixieme, sur toutes les graines essayees', () => {
    // Le joueur n'a que la dague avant son premier draft : une vague lourde
    // des le debut lui coute quatre fois plus de tirs et fait s'accumuler la
    // horde. Voir `HEAVY_FIRST_WAVE`.
    for (let seed = 1; seed <= 40; seed++) {
      const cinq = vagues(seed, 5);
      expect(cinq).toHaveLength(5);
      expect(cinq.filter(estLourde)).toEqual([]);
    }
  });

  it('en lache ensuite, en minorite : ni jamais, ni tout le temps', () => {
    // Attrape `HEAVY_WAVE_SHARE = 0` (plus rien a marquer d'un element) et
    // `HEAVY_WAVE_SHARE = 1` (le rythme de mise a mort s'effondre). Balayage de
    // graines : la part est un tirage, une graine seule pourrait n'en produire aucune.
    let lourdes = 0;
    let total = 0;
    for (let seed = 1; seed <= 40; seed++) {
      for (const o of vagues(seed, 30).slice(5)) {
        total++;
        if (estLourde(o)) {
          lourdes++;
        }
      }
    }
    expect(total).toBeGreaterThan(500); // sanity : l'echantillon existe
    expect(lourdes).toBeGreaterThan(0);
    expect(lourdes / total).toBeLessThan(0.5);
  });
});

describe('waveCountBounds', () => {
  /**
   * Forme, pas valeurs : les bornes ne BAISSENT jamais quand le numero de vague
   * augmente, et `min <= max` a chaque vague. Aucune valeur n'est epinglee.
   */
  it('ne redescend jamais quand le numero de vague augmente', () => {
    let prevMin = Number.NEGATIVE_INFINITY;
    let prevMax = Number.NEGATIVE_INFINITY;
    for (let wave = 1; wave <= 60; wave++) {
      const { min, max } = waveCountBounds(wave);
      expect(min).toBeLessThanOrEqual(max);
      expect(min).toBeGreaterThanOrEqual(prevMin);
      expect(max).toBeGreaterThanOrEqual(prevMax);
      prevMin = min;
      prevMax = max;
    }
  });

  /**
   * La premiere vague doit rester strictement en dessous du regime etabli :
   * des bornes constantes passeraient le test de monotonie ci-dessus. C'est
   * cette comparaison qui verrouille qu'il y a une MONTEE et pas un plateau.
   */
  it('la premiere vague est nettement plus petite que le regime etabli, loin dans la run', () => {
    const first = waveCountBounds(1);
    const late = waveCountBounds(1000);
    expect(first.min).toBeLessThan(late.min);
    expect(first.max).toBeLessThan(late.max);
  });

  /**
   * Bornee par `MAX_ENTITIES` (le plafond dur du salon), meme a un numero de
   * vague extreme. Le regime etabli actuel est tres en dessous : c'est la garde
   * `Math.min(..., MAX_ENTITIES)` qui compte ici, pas la valeur de reglage.
   */
  it('reste bornee par MAX_ENTITIES, meme a un numero de vague extreme', () => {
    const { min, max } = waveCountBounds(1_000_000);
    expect(max).toBeLessThanOrEqual(MAX_ENTITIES);
    expect(min).toBeLessThanOrEqual(max);
  });
});

/**
 * Ce bloc vit dans `back/` et pas dans `shared/paliers.test.ts` : il a besoin
 * de `waveCountBounds` (`back/src/wave-director.ts`), et `shared/` ne peut pas
 * importer `back/`.
 */
describe("la divergence du palier sur le nombre d'ennemis", () => {
  /**
   * Le compte le plus haut qu'une vague puisse valoir au palier `k` : la borne
   * haute en regime etabli, mise a l'echelle du palier.
   *
   * ⚠️ **`waveCountBounds` plafonne AVANT la mise a l'echelle**, donc son
   * `Math.min(..., MAX_ENTITIES)` n'est PAS ce qui protege ici. Ce qui protege,
   * c'est la marge entre le regime etabli (320) et `MAX_ENTITIES` (4000).
   */
  function plafondAuPalier(k: number): number {
    return waveCountBounds(1_000_000).max * waveCountScale(k);
  }

  /** Le plafond TIENT sur dix paliers ; le test le remesure a chaque execution. */
  it('reste sous MAX_ENTITIES sur les dix paliers que le §7 de la spec fait simuler', () => {
    for (let k = 0; k <= 10; k++) {
      expect(plafondAuPalier(k)).toBeLessThan(MAX_ENTITIES);
    }
  });

  /**
   * ⚠️ **La moitie qui empeche le test precedent de passer pour rien.** Une
   * echelle nulle (`PALIER_COUNT_SCALE = 0`) le passerait aussi bien : la
   * pression doit MONTER, et le plafond doit finir par ceder — sinon la
   * formule est plate et la run n'a pas de fin.
   *
   * Le palier ou elle cede est **derive, jamais ecrit** : c'est un rapport
   * entre trois constantes qui bougeront toutes. On verifie seulement qu'il
   * existe, et qu'il est loin devant les dix paliers mesures.
   */
  it('finit malgre tout par ceder, et le dit : il existe un palier ou la vague deborde', () => {
    let premierDebordement = -1;
    for (let k = 0; k <= 1000 && premierDebordement < 0; k++) {
      if (plafondAuPalier(k) >= MAX_ENTITIES) {
        premierDebordement = k;
      }
    }

    process.stdout.write(
      `palier ou la borne haute d'une vague atteint MAX_ENTITIES : ${premierDebordement}\n`,
    );

    expect(premierDebordement).toBeGreaterThan(10);
    expect(premierDebordement).toBeLessThan(1000);
  });

  // ⚠️ **Au-dela, ce n'est pas un plantage : `Horde.spawn` tronque deja** a
  // `capacity` et `MAX_PER_WAVE`, et `Room.step` compte la troncature dans
  // `RoomMetrics.truncatedSpawns`. Pas de seconde garde qui ne se declencherait
  // jamais ; le plafond de `waveCountBounds` est garde plus haut.

  /**
   * ⚠️ **La difficulte diverge-t-elle ?** Depuis l'etape 15, les PV suivent le
   * NIVEAU d'equipe (`monsterHp`) et le nombre suit le palier : la charge se
   * lit en faisant avancer les deux ensemble, un niveau par palier, ce qui est
   * la cadence la plus LENTE qu'une equipe qui tue ses boss puisse tenir.
   *
   * Ce test garde la FORME de la charge d'un palier (4 vagues + le boss) — elle
   * monte, et ne s'emballe pas — pas ses valeurs (mesurees par `bench/boss.bench.ts`).
   */
  it('fait monter la charge d un palier sans l emballer, sur dix paliers', () => {
    const moyen = (waveCountBounds(1_000_000).min + waveCountBounds(1_000_000).max) / 2;
    /** PV a abattre dans un palier `k`, au niveau `k + 1` : 4 vagues au mix du generateur, plus le boss. */
    function chargeDuPalier(k: number): number {
      const niveau = k + 1;
      const effectif = moyen * waveCountScale(k);
      const parVague =
        effectif *
        (0.8 * ROLES.troupe.countFactor * monsterHp(LIGHT_HP, niveau) +
          0.2 * ROLES.brute.countFactor * monsterHp(HEAVY_HP, niveau));
      // ⚠️ **A effectif PLEIN** : les PV du boss dependent du nombre de
      // joueurs, la charge d'un palier n'a donc pas de valeur unique. Celle-ci
      // est celle d'une equipe de quatre.
      return WAVES_PER_PALIER * parVague + bossHp(niveau, MAX_PLAYERS);
    }

    for (let k = 0; k < 10; k++) {
      expect(chargeDuPalier(k + 1)).toBeGreaterThan(chargeDuPalier(k));
    }
    const facteur = chargeDuPalier(10) / chargeDuPalier(0);
    process.stdout.write(
      `charge d'un palier : x${facteur.toFixed(2)} entre le palier 0 et le 10\n`,
    );
    // ⚠️ **Les deux sens comptent** : trop plate, la run n'a
    // pas de fin ; trop raide, le palier 8 est un mur. Une bande large, parce
    // que ce qui est garde ici est un ORDRE DE GRANDEUR — le reglage fin se
    // juge en jeu, pas ici.
    // Les armes suivent : `LEVEL_HP_SCALE` et `WEAPON_MASTERY` montent ensemble.
    expect(facteur).toBeGreaterThan(2);
    expect(facteur).toBeLessThan(18);
  });

  /**
   * Si le palier 8 depassait `MAX_ENTITIES`, c'est `waveCountBounds` qui
   * plafonnerait : ce test l'ecrit plutot que de le laisser decouvrir, et il
   * PARLE, parce que la valeur interessante est le rapport, pas le booleen.
   */
  it('dit ou en est le palier 8 vis-a-vis de MAX_ENTITIES', () => {
    const auPalier8 = plafondAuPalier(8);
    process.stdout.write(
      `palier 8 : borne haute d'une vague ${Math.round(auPalier8)} / MAX_ENTITIES ${MAX_ENTITIES} ` +
        `(${Math.round((100 * auPalier8) / MAX_ENTITIES)} %)\n`,
    );
    expect(auPalier8).toBeLessThan(MAX_ENTITIES / 2);
  });
});

describe('le palier structure la run (etape 6a, tache 2)', () => {
  /** Un ordre emis, avec le palier qui avait cours a cet instant. */
  interface Emission {
    order: WaveOrder;
    palier: number;
    boss: boolean;
    /** Le niveau d'equipe passe a `due` pour cet ordre. */
    level: number;
  }

  /**
   * Fait tourner un directeur pendant `ticks` ticks et rend ses emissions.
   *
   * `tuerLeBoss` modelise l'equipe : `false`, personne ne tue le boss et le
   * palier ne bouge jamais ; `true`, il tombe a l'instant meme ou il apparait.
   * Les deux cas sont necessaires — voir les deux moities plus bas.
   */
  const QUATRE = [3000, 3100, 3200, 3300];

  function emissions(seed: number, ticks: number, tuerLeBoss: boolean): Emission[] {
    const d = new WaveDirector(seed);
    const out: Emission[] = [];
    for (let tick = 0; tick < ticks; tick++) {
      // Quatre joueurs (part pleine) et un niveau qui monte d'un cran toutes
      // les trois vagues : le decor traverse toute la rampe.
      const level = 1 + Math.floor(out.length / 3);
      const order = d.due(tick, QUATRE, QUATRE, level);
      if (!order) {
        continue;
      }
      const boss = d.bossWaveId === order.waveId;
      out.push({ order, palier: d.palier, boss, level });
      if (boss && tuerLeBoss) {
        d.bossDefeated();
      }
    }
    return out;
  }

  const MINUTE = TICK_HZ * 60;

  it('demande un boss apres WAVES_PER_PALIER vagues ordinaires, puis encore, meme si le premier vit', () => {
    const emis = emissions(1234, 12 * MINUTE, false);

    // ⚠️ **Le decor produit-il ce qu'il pretend mesurer ?** Toute la suite lit
    // « une vague d'UNE entite » comme « le boss ». Ca ne veut rien dire si les
    // vagues ordinaires pouvaient elles aussi n'avoir qu'une entite — la borne
    // basse de `waveCountBounds` vaut 10, mais c'est un reglage, pas une loi.
    const ordinaires = emis.filter((e) => !e.boss);
    expect(ordinaires.length).toBeGreaterThan(5);
    expect(ordinaires.every((e) => e.order.count > 1)).toBe(true);

    const premieres = emis.slice(0, WAVES_PER_PALIER);
    expect(premieres).toHaveLength(WAVES_PER_PALIER);
    expect(premieres.every((e) => !e.boss)).toBe(true);

    const premier = emis[WAVES_PER_PALIER];
    expect(premier?.boss).toBe(true);
    expect(premier?.order.count).toBe(1);

    // ⚠️ **Pas de verrou** : personne ne l'a tue, et un boss revient quand
    // meme, apres un ecart qui VARIE dans `BOSS_GAP_WAVES`.
    const indices = emis.flatMap((e, i) => (e.boss ? [i] : []));
    expect(indices.length).toBeGreaterThan(1);
    const ecarts = indices.slice(1).map((i, k) => i - (indices[k] ?? 0) - 1);
    for (const e of ecarts) {
      expect(BOSS_GAP_WAVES).toContain(e);
    }
    expect(new Set(ecarts).size).toBeGreaterThan(1);
  });

  /**
   * ⚠️ **Les deux moities.** « Le boss a l'archetype de boss » passe tout seul
   * avec un generateur qui ne saurait plus produire QUE des boss ; « les vagues
   * ordinaires ne l'ont pas » passe tout seul avec un generateur qui ne
   * produirait jamais de boss du tout. Il faut compter les deux populations, et
   * les compter non vides.
   */
  it('donne l archetype de boss au boss, et a lui seul', () => {
    const emis = emissions(1234, 10 * MINUTE, true);
    const boss = emis.filter((e) => e.boss);
    const ordinaires = emis.filter((e) => !e.boss);

    expect(boss.length).toBeGreaterThan(1);
    expect(ordinaires.length).toBeGreaterThan(WAVES_PER_PALIER);

    expect(boss.every((e) => BOSS_ARCHETYPES.includes(e.order.archetype))).toBe(true);
    expect(ordinaires.every((e) => !BOSS_ARCHETYPES.includes(e.order.archetype))).toBe(true);
  });

  it('varie les boss : jamais deux fois le meme de suite, et tous finissent par venir', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const vus = emissions(seed, 20 * MINUTE, true)
        .filter((e) => e.boss)
        .map((e) => e.order.archetype);
      expect(vus.length).toBeGreaterThan(5);
      vus.forEach((a, i) => {
        expect(a).not.toBe(vus[i - 1]);
      });
      expect(new Set(vus)).toEqual(new Set(BOSS_ARCHETYPES));
    }
  });

  it('ne cesse PAS de lacher des vagues pendant le combat de boss', () => {
    // ⚠️ **Ce test existe pour empecher une « correction » future.**
    // L'intuition « le boss, seul, en duel » est tentante et fausse pour ce
    // genre : un bullet heaven ou la horde disparait est un jeu qui s'arrete.
    // Sans cette assertion, geler les
    // vagues pendant le boss passerait tous les autres tests de ce fichier.
    const emis = emissions(1234, 2 * MINUTE, false);
    const indexBoss = emis.findIndex((e) => e.boss);

    expect(indexBoss).toBeGreaterThanOrEqual(0);
    // Juste apres le boss, des vagues ordinaires pleines, avant le suivant.
    const apres = emis.slice(indexBoss + 1, indexBoss + 1 + WAVES_PER_PALIER);
    expect(apres).toHaveLength(WAVES_PER_PALIER);
    expect(apres.every((e) => !e.boss && e.order.count > 1)).toBe(true);
  });

  it('ne fait PAS avancer le palier avec le temps : sans mort de boss, il reste a zero', () => {
    // La premiere moitie. Un palier date par tick punirait l'equipe qui peine
    // et ennuierait celle qui domine.
    const emis = emissions(1234, 10 * MINUTE, false);

    expect(emis.length).toBeGreaterThan(50);
    expect(emis.every((e) => e.palier === 0)).toBe(true);
  });

  it('fait avancer le palier a la MORT du boss, une fois par boss tombe', () => {
    // La seconde moitie. Sans elle, un palier fige a zero passerait le test
    // precedent sans rien prouver du tout.
    const emis = emissions(1234, 10 * MINUTE, true);
    const bosses = emis.filter((e) => e.boss);

    expect(bosses.length).toBeGreaterThan(3);
    // Le boss du palier `k` tombe alors que le palier vaut encore `k` : les
    // paliers observes sur les boss sont donc 0, 1, 2, ... sans trou.
    expect(bosses.map((e) => e.palier)).toEqual(bosses.map((_, i) => i));

    // Et chaque palier comporte bien son ecart de vagues ordinaires
    // avant son boss, puisque l'equipe le tue a l'apparition.
    const ordinairesParPalier = new Map<number, number>();
    for (const e of emis.filter((x) => !x.boss)) {
      ordinairesParPalier.set(e.palier, (ordinairesParPalier.get(e.palier) ?? 0) + 1);
    }
    for (const [palier, n] of ordinairesParPalier) {
      if (palier < bosses.length - 1) {
        expect(palier === 0 ? [WAVES_PER_PALIER] : BOSS_GAP_WAVES).toContain(n);
      }
    }
  });

  it('redemande le boss si la horde etait pleine quand son ordre est tombe', () => {
    // ⚠️ **Sans `bossMissing`, le verrou ne se relacherait jamais.** Le
    // directeur refuse un second boss tant que le premier n'est pas resolu ; un
    // boss tronque a l'apparition (`Horde.spawn` plafonne a `capacity`) n'est ni
    // vivant ni mort, et le palier resterait fige pour le reste de la run.
    const d = new WaveDirector(1234);
    let premierBoss: WaveOrder | null = null;
    let secondBoss: WaveOrder | null = null;
    for (let tick = 0; tick < 2 * MINUTE; tick++) {
      const order = d.due(tick, [3000], [3000]);
      if (!order || d.bossWaveId !== order.waveId) {
        continue;
      }
      if (premierBoss === null) {
        premierBoss = order;
        d.bossMissing();
      } else {
        secondBoss = order;
        break;
      }
    }

    expect(premierBoss).not.toBeNull();
    expect(secondBoss).not.toBeNull();
    expect(secondBoss?.waveId).not.toBe(premierBoss?.waveId);
    // ⚠️ Et le palier n'a PAS avance : un boss jamais apparu n'est pas un boss
    // vaincu. C'est ce qui distingue `bossMissing` de `bossDefeated` — sans
    // cette ligne, les deux methodes seraient interchangeables.
    expect(d.palier).toBe(0);
  });

  it('grossit les vagues avec le palier, et pas seulement en debut de run', () => {
    let debordements = 0;
    let ordinaires = 0;

    for (let seed = 1; seed <= 20; seed++) {
      const d = new WaveDirector(seed);
      let creneau = 0;
      let premier = true;
      let niveau = 1;
      for (let tick = 0; tick < 10 * MINUTE; tick++) {
        const groupe = d.dueWave(tick, QUATRE, QUATRE, niveau);
        if (groupe.length === 0) {
          continue;
        }
        if (d.bossWaveId === groupe[0]?.waveId) {
          creneau = 0;
          premier = false;
          d.bossDefeated();
          continue;
        }
        ordinaires++;
        // L'ecart en cours ne se lit pas de dehors : on prend le plus petit et le
        // plus grand creneau possibles.
        const tailles = BOSS_GAP_WAVES.map((g) => waveSlot(creneau, g, d.waveNumber, premier).size);
        const petit = Math.min(...tailles);
        const grand = Math.max(...tailles);
        creneau++;
        const { min, max } = waveCountBounds(d.waveNumber);
        const echelle = waveCountScale(d.palier);
        // L'effectif de la vague ENTIERE, chaque ordre ramene a son role
        // (la nuee deborde, le colosse vient presque seul).
        const poids = groupe.reduce(
          (n, o) => n + o.count / archetypeOf(o.archetype).countFactor,
          0,
        );
        // Tolerance d'arrondi : un compte d'au moins 1, arrondi, par ordre.
        const marge = groupe.length * 8;
        expect(poids).toBeGreaterThanOrEqual(min * echelle * petit - marge);
        expect(poids).toBeLessThanOrEqual(max * echelle * grand + marge);
        // ⚠️ **La moitie qui compte** : des vagues qui DEPASSENT la borne brute
        // (hors creneau), ce qu'aucune vague du palier 0 ne peut faire.
        if (d.palier > 0 && poids > max * grand + marge) {
          debordements++;
        }
        niveau = 1 + Math.floor(ordinaires / 3);
      }
    }

    expect(ordinaires).toBeGreaterThan(500);
    expect(debordements).toBeGreaterThan(0);
  });

  /** L'effectif d'une vague entiere, chaque ordre ramene a son role. */
  const taille = (g: WaveOrder[]): number =>
    g.reduce((n, o) => n + o.count / archetypeOf(o.archetype).countFactor, 0);

  it('boss, pic, relache, montee : la pression culmine, retombe, puis remonte', () => {
    // Moyenne de quarante graines, au rang de chaque vague apres le premier boss.
    const parRang: number[][] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const d = new WaveDirector(seed);
      let rang = -1;
      let boss = 0;
      for (let tick = 0; tick < 6 * MINUTE; tick++) {
        const g = d.dueWave(tick, QUATRE, QUATRE, 8);
        if (g.length === 0) {
          continue;
        }
        if (d.bossWaveId === g[0]?.waveId) {
          boss++;
          rang = 0;
          continue;
        }
        // Le deuxieme boss : la rampe du debut ne pese presque plus.
        if (boss === 2) {
          parRang[rang] = [...(parRang[rang] ?? []), taille(g)];
        }
        rang++;
      }
    }
    const moyen = (de: number, a: number): number => {
      const v = parRang.slice(de, a).flat();
      return v.reduce((x, y) => x + y, 0) / v.length;
    };
    const pic = moyen(0, PEAK_WAVES);
    const relache = moyen(PEAK_WAVES, PEAK_WAVES + CALM_WAVES);
    const debut = moyen(PEAK_WAVES + CALM_WAVES, PEAK_WAVES + CALM_WAVES + 2);
    const fin = moyen(Math.min(...BOSS_GAP_WAVES) - 2, Math.min(...BOSS_GAP_WAVES));
    expect(pic).toBeGreaterThan(5 * relache);
    expect(debut).toBeGreaterThan(relache);
    expect(fin).toBeGreaterThan(debut);
    expect(pic).toBeGreaterThan(fin);
  });

  it('chaque ecart de boss laisse une vraie montee, qui finit au meme sommet', () => {
    for (const gap of BOSS_GAP_WAVES) {
      const montee = Array.from({ length: gap }, (_, i) => waveSlot(i, gap, 50, false)).filter(
        (s) => s.phase === 'montee',
      );
      expect(montee).toHaveLength(gap - PEAK_WAVES - CALM_WAVES);
      montee.slice(1).forEach((s, i) => {
        expect(s.size).toBeGreaterThan(montee[i]?.size ?? 0);
      });
      expect(montee.at(-1)?.size).toBeCloseTo(waveSlot(11, 12, 50, false).size);
    }
  });

  it('les pics grandissent avec le temps de jeu, jusqu a un plafond', () => {
    const pic = (vague: number): number => waveSlot(0, 16, vague, false).size;
    expect(pic(50)).toBeGreaterThan(pic(10));
    expect(pic(90)).toBeGreaterThan(pic(50));
    expect(pic(10_000)).toBe(pic(5_000));
  });

  it('melange les roles, et fait naitre une vague entiere au meme tick', () => {
    const d = new WaveDirector(9);
    const groupes: WaveOrder[][] = [];
    for (let tick = 0; tick < 4 * MINUTE; tick++) {
      const g = d.dueWave(tick, QUATRE, QUATRE, 8);
      if (g.length > 0) {
        // ⚠️ L'ordre du porteur a SON ancre, a 1 500 px : il n'est
        // pas une escorte, et ce test parle des vagues ordinaires.
        groupes.push(g.filter((o) => o.archetype !== PORTEUR_ARCHETYPE));
      }
    }
    const role = (o: WaveOrder | undefined): string => archetypeOf(o?.archetype ?? 0).role;
    expect(role(groupes[0]?.[0])).toBe('nuee');
    expect(role(groupes[1]?.[0])).toBe('troupe');
    expect(groupes[WAVES_PER_PALIER]).toHaveLength(1);
    expect(BOSS_ARCHETYPES).toContain(groupes[WAVES_PER_PALIER]?.[0]?.archetype);
    // Les vagues ordinaires MELANGENT : une escorte d'un autre role.
    const melangees = groupes.filter((g) => g.length === 2 && role(g[0]) !== role(g[1]));
    expect(melangees.length).toBeGreaterThan(3);
    // Tous les ordres d'une vague naissent au meme tick.
    for (const g of groupes) {
      for (const o of g) {
        expect(o.spawnTick).toBe(g[0]?.spawnTick);
      }
    }
  });
});

describe('la difficulte suit le temps et le nombre de joueurs', () => {
  /** La taille du premier ordre ordinaire d'un directeur neuf, a `players` joueurs et `level`. */
  function premiereVague(players: number, level: number): number {
    const d = new WaveDirector(42);
    const xs = Array.from({ length: players }, (_, i) => 3000 + 100 * i);
    for (let tick = 1; tick < 10_000; tick++) {
      const order = d.due(tick, xs, xs, level);
      if (order) {
        return order.count;
      }
    }
    throw new Error('aucune vague');
  }

  /** L'effectif cumule des `n` premieres vagues, au niveau 10. */
  function vagueA(players: number, n: number): number {
    const d = new WaveDirector(42);
    const xs = Array.from({ length: players }, (_, i) => 3000 + 100 * i);
    let total = 0;
    for (let tick = 1; d.waveNumber < n; tick++) {
      total += d.dueWave(tick, xs, xs, 10).reduce((t, o) => t + o.count, 0);
    }
    return total;
  }

  it('la part monte de 40 % seul a 100 % a quatre, jamais au-dela', () => {
    expect([1, 2, 3, 4].map(playerShare)).toEqual([0.4, 0.6, 0.8, 1]);
    expect(playerShare(0)).toBe(0.4);
  });

  it('en haut de la rampe, la meme graine fait une vague plus petite seul qu a quatre', () => {
    expect(vagueA(1, 30)).toBeLessThan(vagueA(4, 30));
  });

  it('la premiere vague, reglee au banc pour le joueur seul, ne depend pas du nombre de joueurs', () => {
    expect(premiereVague(1, 1)).toBe(premiereVague(4, 1));
    expect(waveCountBounds(1, playerShare(1))).toEqual(waveCountBounds(1));
  });

  it('monter de niveau ne grossit pas les vagues', () => {
    expect(premiereVague(4, 30)).toBe(premiereVague(4, 2));
  });
});

describe('etape 11 : le directeur demande le porteur de coffre', () => {
  const estPorteur = (o: WaveOrder): boolean => o.archetype === PORTEUR_ARCHETYPE;

  /** FNV-1a 32 bits : une empreinte du flux des ordres. */
  function fnv1a(s: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h;
  }

  /**
   * Les `vagues` premiers groupes d'un directeur. Le boss tombe a son
   * apparition ; le porteur rend la main (`porteurGone`) a la sienne si `rendre`.
   */
  function groupes(
    seed: number,
    vagues: number,
    rendre: boolean,
    xs: readonly number[] = [3000],
    ys: readonly number[] = [3000],
  ): WaveOrder[][] {
    const d = new WaveDirector(seed);
    const out: WaveOrder[][] = [];
    for (let tick = 0; out.length < vagues; tick++) {
      const g = d.dueWave(tick, xs, ys);
      if (g.length === 0) {
        continue;
      }
      out.push(g);
      if (d.bossWaveId === g[0]?.waveId) {
        d.bossDefeated();
      }
      if (rendre && g.some(estPorteur)) {
        d.porteurGone();
      }
    }
    return out;
  }

  it('un porteur a la 2e vague du palier 0, en dernier : POINT, count 1, a PORTEUR_SPAWN_DISTANCE de son joueur', () => {
    expect(PORTEUR_WAVE_IN_PALIER).toBe(2);
    const g = groupes(5, 2, true);
    expect(g[0]?.some(estPorteur)).toBe(false);
    const groupe = g[1] ?? [];
    const p = groupe[groupe.length - 1];
    if (!p || !estPorteur(p)) {
      throw new Error('le porteur doit etre le DERNIER ordre de la 2e vague');
    }
    expect(groupe.filter(estPorteur)).toHaveLength(1);
    expect(p.formation).toBe(FORMATION.POINT);
    expect(p.count).toBe(1);
    expect(p.spawnTick).toBe(groupe[0]?.spawnTick);
    expect(p.seed).toBe(((groupe[0]?.seed ?? 0) ^ 0x5f3a_c0f1) >>> 0);
    // L'ancre arrondie au pixel : a moins d'un pixel de 1 500.
    expect(
      Math.abs(Math.hypot(p.anchorX - 3000, p.anchorY - 3000) - PORTEUR_SPAWN_DISTANCE),
    ).toBeLessThan(1);
  });

  it('un par palier, jamais deux a moins de PORTEUR_MIN_GAP_WAVES vagues : la premiere 2e vague de palier apres', () => {
    // Le boss tombe a chaque apparition : un palier dure un ecart de boss. Le
    // plancher de 50 ecarte toutes les 2e vagues d'avant la 52e.
    expect(PORTEUR_MIN_GAP_WAVES).toBe(50);
    const g = groupes(5, 120, true);
    const numeros = g.flatMap((gr, i) => (gr.some(estPorteur) ? [i + 1] : []));
    expect(numeros).toEqual([2, 58, 109]);
  });

  it('pas de second porteur tant que porteurGone n est pas venu', () => {
    const g = groupes(5, 120, false);
    expect(g.flatMap((gr, i) => (gr.some(estPorteur) ? [i + 1] : []))).toEqual([2]);
  });

  /**
   * ⚠️ **Le porteur ne consomme aucun tirage** : l'empreinte des ordres
   * ORDINAIRES — tick, graine, archetype, effectif ; ni `waveId`, ni la formation
   * et l'ancre, reglees depuis par monstre — est celle d'un directeur sans porteur, avec exactement ce decor.
   * Un porteur qui consommerait un seul `rng()` la ferait mentir. Relevee a
   * nouveau, `#avecPorteur` coupe, quand le cycle de tension est arrive.
   */
  it('les ordres ordinaires sont bit-identiques a ceux d avant l etape', () => {
    const d = new WaveDirector(5);
    const rows: number[][] = [];
    let porteurs = 0;
    for (let tick = 0; tick < TICK_HZ * 600; tick++) {
      const g = d.dueWave(tick, [3000, 2000], [3000, 4000], 1 + Math.floor(rows.length / 3));
      if (g.length > 0 && d.bossWaveId === g[0]?.waveId) {
        d.bossDefeated();
      }
      if (g.some(estPorteur)) {
        porteurs++;
        d.porteurGone();
      }
      for (const o of g.filter((x) => !estPorteur(x))) {
        rows.push([o.spawnTick, o.seed, o.archetype, o.count]);
      }
    }
    // Non-vacuite : des porteurs sont bien sortis pendant la mesure.
    expect(porteurs).toBeGreaterThanOrEqual(2);
    expect(rows).toHaveLength(171);
    expect(fnv1a(JSON.stringify(rows))).toBe(2_838_797_897);
  });

  it('pres d un coin, l ancre peut sortir de la carte, mais le porteur nait dedans', () => {
    let dehors = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const p = groupes(seed, 2, true, [50], [50])[1]?.find(estPorteur);
      if (!p) {
        throw new Error(`graine ${seed} : pas de porteur a la 2e vague`);
      }
      // L'ancre voyage en int16 (`shared/protocol.ts`).
      expect(p.anchorX).toBeGreaterThanOrEqual(-32_768);
      expect(p.anchorX).toBeLessThanOrEqual(32_767);
      if (p.anchorX < 0 || p.anchorY < 0) {
        dehors++;
      }
      const h = new Horde(4);
      h.spawn(p);
      expect(h.count).toBe(1);
      expect(h.x[0]).toBeGreaterThanOrEqual(0);
      expect(h.x[0]).toBeLessThanOrEqual(MAP_SIZE);
      expect(h.y[0]).toBeGreaterThanOrEqual(0);
      expect(h.y[0]).toBeLessThanOrEqual(MAP_SIZE);
    }
    // Non-vacuite : le cas « hors carte » s'est bien presente.
    expect(dehors).toBeGreaterThan(0);
  });
});

describe('etape 14 : le directeur marque les evenements, sans tirage de plus', () => {
  const estPorteur = (o: WaveOrder): boolean => o.archetype === PORTEUR_ARCHETYPE;

  /** FNV-1a 32 bits : une empreinte du flux, comparee a celle relevee sur main. */
  function fnv1a(s: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h;
  }

  interface Marque {
    /** Numero de la vague (1 pour la premiere). */
    numero: number;
    tick: number;
    graine: number;
    /** Graine de l'ordre principal de la vague. */
    principal: number;
  }

  /**
   * Les `vagues` premieres vagues d'un directeur, boss abattu a son
   * apparition, porteur rendu a la sienne : les evenements marques. Hors
   * vague, `takeEventSeed` doit rendre `null`.
   */
  function marques(seed: number, vagues: number): Marque[] {
    const d = new WaveDirector(seed);
    const out: Marque[] = [];
    let n = 0;
    for (let tick = 0; n < vagues; tick++) {
      const g = d.dueWave(tick, [3000], [3000]);
      if (g.length === 0) {
        expect(d.takeEventSeed()).toBeNull();
        continue;
      }
      n++;
      if (d.bossWaveId === g[0]?.waveId) {
        d.bossDefeated();
      }
      if (g.some(estPorteur)) {
        d.porteurGone();
      }
      const graine = d.takeEventSeed();
      if (graine !== null) {
        out.push({ numero: n, tick, graine, principal: g[0]?.seed ?? 0 });
      }
    }
    return out;
  }

  it('les constantes de la spec, le seuil de 2 min ecrit en formule', () => {
    expect(EVENT_WAVE_IN_PALIER).toBe(3);
    expect(EVENT_MIN_GAP_WAVES).toBe(40);
    expect(EVENT_FIRST_WAVE).toBe(20);
  });

  /**
   * Le boss tombe a son apparition : un palier dure un ecart de boss. Rien
   * avant la 20e vague, puis la premiere 3e vague de palier, puis rien avant 40
   * vagues.
   */
  it('une 3e vague de palier : jamais avant la 20e, jamais a moins de 40 vagues', () => {
    expect(marques(5, 120).map((m) => m.numero)).toEqual([25, 80]);
  });

  it('la graine se DERIVE de l ordre principal, par un autre masque que le porteur', () => {
    const ms = marques(5, 70);
    expect(ms.length).toBeGreaterThan(0);
    for (const m of ms) {
      expect(m.graine).toBe((m.principal ^ 0x2c9e_7d43) >>> 0);
      expect(m.graine).not.toBe((m.principal ^ 0x5f3a_c0f1) >>> 0);
    }
  });

  it('takeEventSeed rend la graine une fois, null a la seconde lecture', () => {
    const d = new WaveDirector(5);
    let vues = 0;
    for (let tick = 0; vues === 0 && tick < 200 * TICK_HZ; tick++) {
      const g = d.dueWave(tick, [3000], [3000]);
      if (g.length > 0 && d.bossWaveId === g[0]?.waveId) {
        d.bossDefeated();
      }
      if (g.some(estPorteur)) {
        d.porteurGone();
      }
      if (d.takeEventSeed() !== null) {
        vues++;
        expect(d.takeEventSeed()).toBeNull();
      }
    }
    expect(vues).toBe(1);
  });

  /**
   * ⚠️ **Au plus un a la fois, par le seul plancher** (§2.1) : un evenement
   * dure au plus `EVENT_DURATION_TICKS` ticks vivants, et les vagues ne
   * tombent que sur des ticks vivants (pas pendant un gel). Deux marques
   * sont donc toujours separees de plus que cette duree.
   */
  it('deux evenements sont separes de plus d EVENT_DURATION_TICKS ticks : jamais deux en jeu', () => {
    const ms = marques(5, 200);
    expect(ms.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < ms.length; i++) {
      expect((ms[i]?.tick ?? 0) - (ms[i - 1]?.tick ?? 0)).toBeGreaterThan(EVENT_DURATION_TICKS);
    }
  });

  /**
   * ⚠️ **Aucun tirage, aucun `waveId` de plus** (§2.1) : l'empreinte de TOUS
   * les ordres — `waveId` et porteur compris, formation et ancre exceptees — est
   * celle qu'on releve evenements coupes (`#marquerEvenement`), avec exactement ce decor (celui du test d'empreinte de
   * l'etape 11, qui, lui, laisse le `waveId` de cote).
   */
  it('tous les ordres, waveId compris, sont bit-identiques a ceux d avant l etape', () => {
    const d = new WaveDirector(5);
    const rows: number[][] = [];
    let ordinaires = 0;
    let evenements = 0;
    for (let tick = 0; tick < TICK_HZ * 600; tick++) {
      const g = d.dueWave(tick, [3000, 2000], [3000, 4000], 1 + Math.floor(ordinaires / 3));
      if (g.length > 0 && d.bossWaveId === g[0]?.waveId) {
        d.bossDefeated();
      }
      if (g.some(estPorteur)) {
        d.porteurGone();
      }
      if (d.takeEventSeed() !== null) {
        evenements++;
      }
      for (const o of g) {
        rows.push([o.waveId, o.spawnTick, o.seed, o.archetype, o.count]);
      }
      ordinaires += g.filter((o) => !estPorteur(o)).length;
    }
    // Non-vacuite : des evenements sont bien sortis pendant la mesure.
    expect(evenements).toBeGreaterThanOrEqual(2);
    expect(rows).toHaveLength(173);
    expect(fnv1a(JSON.stringify(rows))).toBe(3_569_732_512);
  });
});
