import {
  ARCHETYPES,
  archetypeIdOf,
  GUARD_BODY,
  GUARD_RING_RADIUS,
  KAMIKAZE_FUSE_S,
  KAMIKAZE_MONSTER_DAMAGE,
  KAMIKAZE_PLAYER_DAMAGE,
  KAMIKAZE_RADIUS,
  LEAP_DASH_SPEED,
  LEAP_PAUSE_SPEED,
  LEAP_PERIOD_TICKS,
  leapFactor,
  NECRO_CHILD,
  SHAMAN_AURA_RADIUS,
  SHAMAN_AURA_REDUCTION,
  SHIELD_BLOCK,
  SHOTS,
  type ShotDef,
  SPLIT_CHILD,
  SPLIT_COUNT,
  THIEF_STEAL_SHARE,
} from '@shared/archetypes';
import { CONTACT_RADIUS, PLAYER_SPEED, TICK_HZ } from '@shared/constants';
import { EnemyShots, Fuses, shotPhase, shotRays } from '@shared/enemy-shots';
import { guardAngle, Horde, pushOutOfGuards } from '@shared/horde';
import { Projectiles } from '@shared/projectiles';
import { FORMATION, type WaveOrder } from '@shared/waves';
import { WEAPONS, type Weapon } from '@shared/weapons';
import { ZoneField } from '@shared/zones';
import { describe, expect, it } from 'vitest';

import {
  appliquerDegats,
  armureA,
  type ContactPlayer,
  OrbField,
  resolveBlasts,
  resolveProjectileDamage,
} from './combat';
import { Room } from './room';

/**
 * Les comportements des monstres (bondisseur, kamikaze, chaman...). Chacun se
 * derive de ce que serveur et clients calculent deja : ces tests gardent la
 * regle, puis le cablage.
 */
const DT = 1 / TICK_HZ;
const de = (behavior: string): number => {
  const a = ARCHETYPES.find((x) => x.behavior === behavior);
  if (!a) {
    throw new Error(`aucun archetype ${behavior}`);
  }
  return a.id;
};
const KAMIKAZE = de('kamikaze');
const CHAMAN = de('chaman');
const BONDISSEUR = de('bond');

function poser(horde: Horde, waveId: number, x: number, y: number, archetype: number): number {
  const order: WaveOrder = {
    waveId,
    spawnTick: 0,
    seed: 1,
    archetype,
    formation: FORMATION.SCATTER,
    anchorX: x,
    anchorY: y,
    count: 1,
  };
  horde.spawn(order);
  const slot = horde.count - 1;
  horde.x[slot] = x;
  horde.y[slot] = y;
  return horde.entityIdAt(slot);
}

/** Fait tirer le joueur 1 sur l'entite `cible` jusqu'a sa mort ; rend vrai si elle meurt. */
function abattre(room: Room, cible: number, ticks = 4 * TICK_HZ): boolean {
  for (let t = 0; t < ticks; t++) {
    const slot = room.horde.slotOf(cible);
    const pos = room.positionOf(1) ?? { x: 0, y: 0 };
    if (slot >= 0) {
      const dx = (room.horde.x[slot] ?? 0) - pos.x;
      const dy = (room.horde.y[slot] ?? 0) - pos.y;
      const n = Math.hypot(dx, dy) || 1;
      room.applyInput(1, t + 1, 0, 0, (dx / n) * 127, (dy / n) * 127);
    }
    room.step(DT);
    if (room.drainDeaths().some((d) => d.ids.includes(cible))) {
      return true;
    }
  }
  return false;
}

describe('le bondisseur avance par bonds', () => {
  it('alterne une ruee et une pause, de facon deterministe et dephasee par entite', () => {
    const facteurs = Array.from({ length: LEAP_PERIOD_TICKS }, (_, t) => leapFactor(7, t));
    expect(facteurs).toContain(LEAP_DASH_SPEED);
    expect(facteurs).toContain(LEAP_PAUSE_SPEED);
    expect(leapFactor(7, 3)).toBe(leapFactor(7, 3 + LEAP_PERIOD_TICKS));
    // Deux entites ne bondissent pas d'un seul bloc.
    const a = Array.from({ length: LEAP_PERIOD_TICKS }, (_, t) => leapFactor(1, t));
    const b = Array.from({ length: LEAP_PERIOD_TICKS }, (_, t) => leapFactor(2, t));
    expect(a).not.toEqual(b);
  });

  it('dans la horde, son pas varie avec le bond quand un pas ordinaire reste constant', () => {
    const horde = new Horde(4);
    poser(horde, 1, 1000, 1000, BONDISSEUR);
    horde.vx[0] = 100;
    horde.vy[0] = 0;
    const pas: number[] = [];
    for (let t = 1; t <= LEAP_PERIOD_TICKS; t++) {
      const x0 = horde.x[0] ?? 0;
      // Sans champ : la vitesse tenue reste celle posee.
      horde.step(DT, [], t);
      horde.vx[0] = 100;
      pas.push((horde.x[0] ?? 0) - x0);
    }
    expect(Math.max(...pas)).toBeGreaterThan(Math.min(...pas) * 5);
  });
});

describe('l explosion du kamikaze', () => {
  it('blesse monstres et joueurs dans le rayon, epargne ceux hors du rayon', () => {
    const horde = new Horde(8);
    const proche = poser(horde, 1, 1000 + KAMIKAZE_RADIUS / 2, 1000, 1);
    const loin = poser(horde, 2, 1000 + KAMIKAZE_RADIUS * 2, 1000, 1);
    const pvProche = horde.hp[horde.slotOf(proche)] ?? 0;
    const joueurs: ContactPlayer[] = [
      { x: 1000, y: 1030, hp: 100, shield: 0, shieldCalmTicks: 0, contactInvulnTicks: 0 },
      {
        x: 1000 + KAMIKAZE_RADIUS * 3,
        y: 1000,
        hp: 100,
        shield: 0,
        shieldCalmTicks: 0,
        contactInvulnTicks: 0,
      },
    ];
    const morts = resolveBlasts(
      horde,
      new OrbField(16),
      [{ x: 1000, y: 1000 }],
      [],
      joueurs,
      0,
      new ZoneField(),
    );

    expect(joueurs[0]?.hp).toBe(100 - KAMIKAZE_PLAYER_DAMAGE);
    expect(joueurs[1]?.hp).toBe(100);
    const slot = horde.slotOf(proche);
    if (KAMIKAZE_MONSTER_DAMAGE >= pvProche) {
      expect(morts).toContain(proche);
    } else {
      expect(horde.hp[slot] ?? 0).toBeLessThan(pvProche);
    }
    expect(horde.slotOf(loin)).toBeGreaterThanOrEqual(0);
  });

  it('le kamikaze qui se fait sauter MEURT, par le lot de morts', () => {
    const horde = new Horde(8);
    const k = poser(horde, 1, 1000, 1000, KAMIKAZE);
    const morts = resolveBlasts(
      horde,
      new OrbField(16),
      [{ x: 1000, y: 1000 }],
      [k],
      [],
      0,
      new ZoneField(),
    );
    expect(morts).toContain(k);
    expect(horde.slotOf(k)).toBe(-1);
  });

  it('dans le salon, un kamikaze au contact explose : il meurt, le joueur encaisse', () => {
    const room = new Room(5);
    room.join(1);
    // Hors du cercle du monastere, qui soignerait la blessure mesuree.
    room.debugPlace(1, 2000, 2000);
    room.step(DT);
    const pos = room.positionOf(1) ?? { x: 0, y: 0 };
    const pvAvant = room.hpOf(1);
    const k = poser(room.horde, 990_001, pos.x + 20, pos.y, KAMIKAZE);
    let mort = false;
    for (let t = 0; t < 2 * TICK_HZ && !mort; t++) {
      room.step(DT);
      mort = room.drainDeaths().some((d) => d.ids.includes(k));
    }
    expect(mort).toBe(true);
    expect(room.hpOf(1)).toBeLessThan(pvAvant);
  });
});

describe('la reaction en chaine', () => {
  it('dans le salon, un kamikaze ABATTU explose aussi : le joueur dans son rayon encaisse', () => {
    const room = new Room(5);
    room.join(1);
    // Hors du cercle du monastere, qui soignerait la blessure mesuree.
    room.debugPlace(1, 2000, 2000);
    room.step(DT);
    const pos = room.positionOf(1) ?? { x: 0, y: 0 };
    // Dans le rayon de l'explosion, hors du contact : seule sa mort peut blesser.
    const k = poser(room.horde, 990_001, pos.x + 90, pos.y, KAMIKAZE);
    room.horde.hp[room.horde.slotOf(k)] = 0.001;
    const pvAvant = room.hpOf(1);
    expect(abattre(room, k)).toBe(true);
    room.step(DT);
    expect(room.hpOf(1)).toBeLessThan(pvAvant);
  });

  it('un kamikaze tue par une explosion explose a son tour, au tick suivant', () => {
    const room = new Room(5);
    room.join(1);
    room.step(DT);
    const pos = room.positionOf(1) ?? { x: 0, y: 0 };
    // Le premier touche le joueur ; le second est dans SON rayon ; le temoin
    // n'est que dans le rayon du second.
    const premier = poser(room.horde, 990_101, pos.x + 20, pos.y, KAMIKAZE);
    const second = poser(room.horde, 990_102, pos.x + 20 + KAMIKAZE_RADIUS * 0.8, pos.y, KAMIKAZE);
    const temoin = poser(room.horde, 990_103, pos.x + 20 + KAMIKAZE_RADIUS * 1.6, pos.y, 2);
    const morts: number[] = [];
    for (let t = 0; t < 2 * TICK_HZ && !morts.includes(temoin); t++) {
      // Second et temoin restent en place : on mesure l'explosion, pas leur
      // marche pendant que brule la meche du premier.
      for (const [id, rayons] of [
        [second, 0.8],
        [temoin, 1.6],
      ] as const) {
        const slot = room.horde.slotOf(id);
        if (slot >= 0) {
          room.horde.x[slot] = pos.x + 20 + KAMIKAZE_RADIUS * rayons;
          room.horde.y[slot] = pos.y;
        }
      }
      room.step(DT);
      for (const d of room.drainDeaths()) {
        morts.push(...d.ids);
      }
    }
    expect(morts).toContain(premier);
    expect(morts).toContain(second);
    expect(morts).toContain(temoin);
    expect(morts.indexOf(second)).toBeLessThan(morts.indexOf(temoin));
  });
});

describe('l aura du chaman', () => {
  it('un monstre dans l aura encaisse moins : l aura se combine a l armure', () => {
    const horde = new Horde(8);
    const protege = poser(horde, 1, 1000, 1000, 1);
    const slot = horde.slotOf(protege);
    const zones = new ZoneField();
    const sans = armureA(horde, slot, zones, 0);
    horde.aura.add(protege);
    const avec = armureA(horde, slot, zones, 0);
    expect(avec).toBeCloseTo(1 - (1 - sans) * (1 - SHAMAN_AURA_REDUCTION), 10);
    expect(avec).toBeGreaterThan(sans);
  });

  it('dans le salon, l aura protege les voisins du chaman et eux seuls', () => {
    const room = new Room(5);
    room.join(1);
    room.step(DT);
    const pos = room.positionOf(1) ?? { x: 0, y: 0 };
    // Loin du joueur, pour qu'il ne tire pas dessus.
    const cx = pos.x + 1500;
    poser(room.horde, 990_010, cx, pos.y, CHAMAN);
    const voisin = poser(room.horde, 990_011, cx + SHAMAN_AURA_RADIUS / 2, pos.y, 1);
    const isole = poser(room.horde, 990_012, cx + SHAMAN_AURA_RADIUS * 3, pos.y, 1);
    room.step(DT);
    expect(room.horde.aura.has(voisin)).toBe(true);
    expect(room.horde.aura.has(isole)).toBe(false);
    // Et l'aura se lit au seul chemin des degats.
    const slotV = room.horde.slotOf(voisin);
    const slotI = room.horde.slotOf(isole);
    const avantV = room.horde.hp[slotV] ?? 0;
    const avantI = room.horde.hp[slotI] ?? 0;
    appliquerDegats(room.horde, slotV, 4, new ZoneField(), room.tick, []);
    appliquerDegats(room.horde, slotI, 4, new ZoneField(), room.tick, []);
    expect(avantV - (room.horde.hp[slotV] ?? 0)).toBeLessThan(avantI - (room.horde.hp[slotI] ?? 0));
  });
});

describe('le tireur', () => {
  const TIREURS = Object.keys(SHOTS).map(archetypeIdOf);
  const OS = archetypeIdOf('gnoll');
  const def = (archetype: number) => SHOTS[ARCHETYPES[archetype]?.name ?? ''] as ShotDef;
  const tir = { ux: 1, uy: 0, life: 1, speed: 100, radius: 7, archetype: OS };

  it('chaque tireur a son tir, et aucun ne blesse plus par seconde que l ancien tir commun', () => {
    expect(TIREURS.length).toBe(ARCHETYPES.filter((a) => a.behavior === 'tir').length);
    for (const a of TIREURS) {
      const d = def(a);
      expect(ARCHETYPES[a]?.behavior).toBe('tir');
      expect(d.damage / d.period).toBeLessThanOrEqual(7 / 54);
      // Le tir porte au-dela de l'arret, et la visee finit avant la suivante.
      expect(d.speed * d.life).toBeGreaterThan(d.range);
      expect(d.windup * TICK_HZ).toBeLessThan(d.period);
    }
  });

  it('vise d abord, puis tire dans la direction figee, meme si sa cible a bouge', () => {
    const horde = new Horde(4);
    const id = poser(horde, 1, 1000, 1000, OS);
    const d = def(OS);
    horde.retarget([1000], [1500]);
    expect(horde.stopped[0]).toBe(0);
    horde.stopped[0] = 1;
    const shots = new EnemyShots();
    const t0 = 2 * d.period - shotPhase(id, d.period);
    shots.step(horde, t0 - 1, DT);
    expect(shots.aims).toHaveLength(0);
    shots.step(horde, t0, DT);
    expect(shots.aims).toHaveLength(1);
    expect(shots.shots).toHaveLength(0);
    // Le joueur s'ecarte pendant la visee ; un monde gele la suspend.
    horde.aimX = [1500];
    horde.aimY = [1000];
    shots.step(horde, t0 + 1, 0);
    expect(shots.aims[0]?.wait).toBe(d.windup);
    let t = t0;
    while (shots.shots.length === 0 && t < t0 + d.period) {
      shots.step(horde, ++t, DT);
    }
    expect((t - t0) * DT).toBeCloseTo(d.windup, 1);
    expect(shots.shots[0]?.ux).toBeCloseTo(0);
    expect(shots.shots[0]?.y).toBeCloseTo(1000 + d.speed * DT);
    // Il s'eteint au bout de sa portee, et le dit.
    const finis: number[] = [];
    shots.onEnd = (s) => finis.push(s.archetype);
    horde.stopped[0] = 0;
    shots.step(horde, 0, d.life);
    expect(shots.shots).toHaveLength(0);
    expect(finis).toEqual([OS]);
  });

  it('un tireur abattu pendant sa visee ne tire pas', () => {
    const horde = new Horde(4);
    const id = poser(horde, 1, 1000, 1000, OS);
    horde.retarget([1000], [1100]);
    const shots = new EnemyShots();
    shots.step(horde, 2 * def(OS).period - shotPhase(id, def(OS).period), DT);
    expect(shots.aims).toHaveLength(1);
    horde.kill([id]);
    shots.step(horde, 1, def(OS).windup);
    expect(shots.aims).toHaveLength(0);
    expect(shots.shots).toHaveLength(0);
  });

  it('l eventail s ouvre de part et d autre de la visee', () => {
    const rayons = shotRays(SHOTS['slingshot-gnome'] as ShotDef, 1, 0);
    expect(rayons).toHaveLength(3);
    expect(rayons[1]?.uy).toBeCloseTo(0);
    expect(rayons[0]?.uy).toBeCloseTo(-(rayons[2]?.uy ?? 0));
    expect(rayons[2]?.uy).toBeGreaterThan(0.2);
  });

  it('un tir qui touche un joueur disparait ; un eventail recu de pres ne compte qu une fois', () => {
    const shots = new EnemyShots();
    shots.shots.push({ ...tir, x: 100, y: 100, damage: 5 });
    shots.shots.push({ ...tir, x: 102, y: 100, damage: 8 });
    shots.shots.push({ ...tir, x: 500, y: 500, damage: 5 });
    expect(
      shots.hits(
        [
          { x: 105, y: 100 },
          { x: 0, y: 0 },
        ],
        17,
      ),
    ).toEqual([8, 0]);
    expect(shots.shots).toHaveLength(1);
  });

  it.each(TIREURS)('dans le salon, le tireur %i s arrete a distance et blesse de loin', (a) => {
    const room = new Room(5);
    room.join(1);
    // Hors du cercle du monastere, qui soignerait la blessure mesuree.
    room.debugPlace(1, 2000, 2000);
    room.step(DT);
    const pos = room.positionOf(1) ?? { x: 0, y: 0 };
    const pvAvant = room.hpOf(1);
    const t = poser(room.horde, 990_001, pos.x + def(a).range - 40, pos.y, a);
    room.horde.hp[room.horde.slotOf(t)] = 1e9;
    let pire = pvAvant;
    for (let k = 0; k < 8 * TICK_HZ; k++) {
      room.step(DT);
      pire = Math.min(pire, room.hpOf(1));
    }
    const slot = room.horde.slotOf(t);
    expect(slot).toBeGreaterThanOrEqual(0);
    const d = Math.hypot((room.horde.x[slot] ?? 0) - pos.x, (room.horde.y[slot] ?? 0) - pos.y);
    expect(d).toBeGreaterThan(def(a).range / 2);
    expect(pire).toBeLessThan(pvAvant);
  });
});

describe('la meche du kamikaze', () => {
  it('s allume au contact, ne s eteint plus, et laisse le temps de sortir du rayon', () => {
    const horde = new Horde(4);
    const id = poser(horde, 1, 1000, 1000, KAMIKAZE);
    const fuses = new Fuses();
    horde.retarget([1400], [1000]);
    expect(fuses.step(horde, DT)).toEqual([]);
    expect(fuses.left.size).toBe(0);
    horde.retarget([1010], [1000]);
    expect(horde.stopped[0]).toBe(1);
    // Le joueur fuit : il reste la, meche allumee.
    horde.retarget([1400], [1000]);
    expect(horde.stopped[0]).toBe(1);
    let ticks = 0;
    let finis: number[] = [];
    while (finis.length === 0 && ticks < 2 * TICK_HZ) {
      expect(fuses.step(horde, 0)).toEqual([]);
      finis = fuses.step(horde, DT);
      ticks++;
    }
    expect(finis).toEqual([id]);
    expect(ticks * DT).toBeCloseTo(KAMIKAZE_FUSE_S, 1);
    // Une reaction de 0,25 s comprise, on sort du rayon en marchant.
    expect((KAMIKAZE_FUSE_S - 0.25) * PLAYER_SPEED).toBeGreaterThan(KAMIKAZE_RADIUS);
    horde.kill([id]);
    fuses.step(horde, DT);
    expect(fuses.left.size).toBe(0);
  });
});

describe('le voleur, le diviseur, le porte-bouclier et le necromancien', () => {
  const VOLEUR = de('voleur');
  const DIVISEUR = de('diviseur');
  const BOUCLIER = de('bouclier');
  const NECRO = de('necro');
  const ARME = WEAPONS.find(
    (w) => w.blastRadius === 0 && w.pierce === 0 && w.projectileCount === 1 && w.damage > 0,
  ) as Weapon;

  it('le voleur qui touche son joueur s enfuit pour de bon, et recule', () => {
    const horde = new Horde(4);
    poser(horde, 1, 1000, 1000, VOLEUR);
    horde.retarget([1000 + CONTACT_RADIUS - 1], [1000]);
    expect(horde.fleeing[0]).toBe(1);
    expect(horde.stopped[0]).toBe(0);
    // Loin du joueur, il reste en fuite.
    horde.retarget([5000], [5000]);
    expect(horde.fleeing[0]).toBe(1);
    // Sans champ, `step` remet la vitesse a zero quand il la recalcule : on la
    // repose a chaque pas, comme pour le bondisseur.
    for (let t = 1; t <= 10; t++) {
      horde.vx[0] = 100;
      horde.vy[0] = 0;
      horde.step(DT, [], t);
    }
    expect(horde.x[0]).toBeLessThan(1000);
  });

  it('dans le salon, le voleur emporte de l or et le rend a sa mort', () => {
    const room = new Room(5);
    room.join(1);
    room.step(DT);
    room.debugSetGold(1000);
    const pos = room.positionOf(1) ?? { x: 0, y: 0 };
    const v = poser(room.horde, 990_001, pos.x + 10, pos.y, VOLEUR);
    room.horde.hp[room.horde.slotOf(v)] = 1e9;
    for (let t = 0; t < TICK_HZ && room.gold === 1000; t++) {
      room.step(DT);
    }
    expect(room.gold).toBe(1000 - Math.floor(1000 * THIEF_STEAL_SHARE));
    room.horde.hp[room.horde.slotOf(v)] = 0.001;
    expect(abattre(room, v)).toBe(true);
    expect(room.gold).toBeGreaterThanOrEqual(1000);
  });

  it('le diviseur laisse ses petits a l endroit de sa mort, par un ordre ordinaire', () => {
    const room = new Room(5);
    room.join(1);
    room.step(DT);
    room.drainWaveOrders();
    const pos = room.positionOf(1) ?? { x: 0, y: 0 };
    const d = poser(room.horde, 990_001, pos.x + 150, pos.y, DIVISEUR);
    room.horde.hp[room.horde.slotOf(d)] = 0.001;
    expect(abattre(room, d)).toBe(true);
    const ordres = room.drainWaveOrders().filter((o) => o.archetype === archetypeIdOf(SPLIT_CHILD));
    expect(ordres).toHaveLength(1);
    expect(ordres[0]?.count).toBe(SPLIT_COUNT);
    expect(ordres[0]?.formation).toBe(FORMATION.POINT);
    expect(
      Math.hypot((ordres[0]?.anchorX ?? 0) - pos.x - 150, (ordres[0]?.anchorY ?? 0) - pos.y),
    ).toBeLessThan(60);
  });

  it('le necromancien releve en squelettes les morts a sa portee', () => {
    const room = new Room(5);
    room.join(1);
    room.step(DT);
    room.drainWaveOrders();
    const pos = room.positionOf(1) ?? { x: 0, y: 0 };
    const n = poser(room.horde, 990_001, pos.x + 400, pos.y, NECRO);
    room.horde.hp[room.horde.slotOf(n)] = 1e9;
    const victime = poser(room.horde, 990_002, pos.x + 250, pos.y + 100, de('aucun'));
    room.horde.hp[room.horde.slotOf(victime)] = 0.001;
    expect(abattre(room, victime)).toBe(true);
    const ordres = room.drainWaveOrders().filter((o) => o.archetype === archetypeIdOf(NECRO_CHILD));
    expect(ordres).toHaveLength(1);
    expect(ordres[0]?.formation).toBe(FORMATION.POINT);
  });

  it('le porte-bouclier encaisse peu de face et tout de dos', () => {
    const coup = (vxTir: number): number => {
      const horde = new Horde(4);
      poser(horde, 1, 1000, 1000, BOUCLIER);
      horde.vx[0] = 100;
      horde.vy[0] = 0;
      horde.hp[0] = 1000;
      const p = new Projectiles(8);
      // Tire depuis la gauche (vers +x) ou la droite (vers -x) du monstre.
      p.fireSalvo(ARME, 1, 1000 - Math.sign(vxTir) * 60, 1000, horde.entityIdAt(0), horde);
      for (let t = 1; t < 10; t++) {
        resolveProjectileDamage(p, DT, horde, new OrbField(8), t, new ZoneField());
      }
      return 1000 - (horde.hp[0] ?? 0);
    };
    const deFace = coup(-600);
    const deDos = coup(600);
    expect(deDos).toBeGreaterThan(0);
    expect(deFace).toBeCloseTo(deDos * (1 - SHIELD_BLOCK));
  });
});

describe('le gardien qui encercle', () => {
  const GARDIEN = de('gardien');

  it('prend SA place sur l anneau autour de son joueur, et la tient', () => {
    const horde = new Horde(4);
    const id = poser(horde, 1, 1150, 1000, GARDIEN);
    horde.retarget([1000], [1000]);
    for (let t = 1; t <= 6 * TICK_HZ; t++) {
      horde.step(DT, [], t);
    }
    const angle = guardAngle(id);
    expect(horde.x[0]).toBeCloseTo(1000 + Math.cos(angle) * GUARD_RING_RADIUS, 0);
    expect(horde.y[0]).toBeCloseTo(1000 + Math.sin(angle) * GUARD_RING_RADIUS, 0);
  });

  it('repousse un joueur qui le chevauche, et seulement lui', () => {
    const horde = new Horde(4);
    poser(horde, 1, 1000, 1000, GARDIEN);
    poser(horde, 2, 1300, 1000, de('aucun'));
    const p = pushOutOfGuards(1010, 1000, horde, 17);
    expect(1010 + p.dx).toBeCloseTo(1000 + GUARD_BODY + 17);
    expect(p.dy).toBeCloseTo(0);
    expect(pushOutOfGuards(1290, 1000, horde, 17)).toEqual({ dx: 0, dy: 0 });
  });

  it('dans le salon, un joueur ne traverse pas un gardien', () => {
    const room = new Room(5);
    room.join(1);
    room.step(DT);
    const pos = room.positionOf(1) ?? { x: 0, y: 0 };
    const g = poser(room.horde, 990_001, pos.x + 80, pos.y, GARDIEN);
    room.horde.hp[room.horde.slotOf(g)] = 1e9;
    for (let t = 0; t < 2 * TICK_HZ; t++) {
      // Le gardien est tenu sur place : on ne mesure que le mur.
      const slot = room.horde.slotOf(g);
      room.horde.x[slot] = pos.x + 80;
      room.horde.y[slot] = pos.y;
      room.applyInput(1, t + 1, 127, 0, 0, 0);
      room.step(DT);
    }
    const apres = room.positionOf(1) ?? { x: 0, y: 0 };
    expect(apres.x).toBeLessThan(pos.x + 80);
  });
});
