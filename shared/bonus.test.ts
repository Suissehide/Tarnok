import { describe, expect, it } from 'vitest';

import { PLAYER_SPEED, PROJECTILE_CAPACITY, TICK_HZ } from './constants';
import { armedWeapon, critOf, MIN_DAMAGE_FACTOR, shotDamage, strikeCrit } from './firing';
import { Loadout, moveSpeedOf } from './loadout';
import { ONDE_ECHO_TICKS, type Onde, ondeIsAlive, ondeIsOver } from './onde-frappe';
import { PASSIVES } from './passives';
import { Projectiles } from './projectiles';
import {
  beamAims,
  GROWTH_PER_UPGRADE,
  isAimed,
  SHARDS_PER_UPGRADE,
  UPGRADE,
  upgradedWeapon,
  WEAPONS,
  type Weapon,
} from './weapons';

const passif = (name: string): number => {
  const p = PASSIVES.find((x) => x.name === name);
  if (!p) {
    throw new Error(`fixture : ${name}`);
  }
  return p.id;
};
const avec = (name: string, n = 1): Loadout => {
  const l = new Loadout();
  for (let i = 0; i < n; i++) {
    l.addPassive(passif(name));
  }
  return l;
};
const arme = (kind: string): Weapon => WEAPONS.find((w) => w.kind === kind) as Weapon;

describe('les passifs d aspect ne servent que les armes qu on vise', () => {
  const visees = WEAPONS.filter(isAimed);
  const autour = WEAPONS.filter((w) => !isAimed(w));

  it('les armes autour du joueur sont le halo, l invocation, l onde, l orbite et la mine', () => {
    expect(autour.map((w) => w.name)).toEqual([
      'Couronne d’épines',
      'Encensoir noir',
      'Crâne de chaux',
      'Cloche d’albâtre',
      'Homoncule en bocal',
    ]);
  });

  it('Demesure agrandit le rayon, ou les projectiles d une arme qui n en a pas', () => {
    for (const w of visees) {
      const a = armedWeapon(avec('demesure'), w.id);
      const zone = a.blastRadius / (w.blastRadius || 1);
      const taille = a.projectileScale / w.projectileScale;
      expect(w.blastRadius > 0 ? zone : taille, w.name).toBeCloseTo(1.6, 5);
      expect(w.blastRadius > 0 ? taille : a.blastRadius, w.name).toBe(w.blastRadius > 0 ? 1 : 0);
    }
  });

  it('Nuee multiplie la salve, Pestilence empoisonne, Rebond ajoute son cran', () => {
    for (const w of visees) {
      expect(armedWeapon(avec('nuee'), w.id).projectileCount, w.name).toBeGreaterThan(
        w.projectileCount,
      );
      expect(armedWeapon(avec('pestilence'), w.id).venom, w.name).toBeGreaterThan(0);
      expect(armedWeapon(avec('rebond'), w.id).bounces, w.name).toBe(w.bounces + 1);
    }
  });

  it('les autres ressortent telles quelles, et gardent les cartes de l arme', () => {
    for (const w of autour) {
      for (const name of ['demesure', 'nuee', 'pestilence', 'rebond']) {
        expect(armedWeapon(avec(name), w.id), `${name} ${w.name}`).toBe(w);
      }
      const l = avec('demesure');
      l.addWeapon(w.id);
      l.addWeapon(w.id, w.perks[0]);
      expect(armedWeapon(l, w.id), w.name).not.toBe(w);
    }
  });

  it('aucune pile de malus ne rend un tir soignant ni un joueur immobile', () => {
    const w = arme('tir');
    expect(shotDamage(w, avec('nuee', 20), 0, 100)).toBeCloseTo(w.damage * MIN_DAMAGE_FACTOR, 5);
    expect(moveSpeedOf(avec('demesure', 20), 0)).toBeGreaterThan(0);
    expect(moveSpeedOf(avec('fougue'), 10)).toBe(PLAYER_SPEED + 25);
  });
});

describe('strikeCrit', () => {
  it('ne touche pas aux tirs, dont chaque projectile a deja le sien', () => {
    for (let t = 0; t < 200; t++) {
      expect(strikeCrit(arme('tir'), avec('precision', 30), t, 1)).toBe(1);
    }
  });

  it('suit la chance et le multiplicateur du tireur, au meme tirage pour un meme tick', () => {
    const l = avec('precision', 5);
    l.addPassive(passif('ferocite'));
    const { chance, multiplier } = critOf(l);
    let n = 0;
    for (let t = 0; t < 4000; t++) {
      const f = strikeCrit(arme('halo'), l, t, 2);
      expect(f).toBe(strikeCrit(arme('halo'), l, t, 2));
      expect([1, multiplier]).toContain(f);
      n += f > 1 ? 1 : 0;
    }
    expect(n / 4000).toBeCloseTo(chance, 1);
  });
});

describe('les nouveaux aspects', () => {
  it('eclats : le projectile consomme en projette, en fin de course', () => {
    const w = upgradedWeapon(arme('tir'), (u) => (u === UPGRADE.SHARDS ? 1 : 0));
    const p = new Projectiles(PROJECTILE_CAPACITY);
    p.fireSalvoDirected(w, 0, 0, 0, 1, 0);
    for (let i = 0; i < w.projectileLifeTicks; i++) {
      p.step(1 / TICK_HZ);
    }
    expect(p.count).toBe(SHARDS_PER_UPGRADE);
  });

  it('croissance : la carte vaut autant en fin de course sur une vie courte ou longue', () => {
    for (const w of WEAPONS.filter((x) => x.perks.includes(UPGRADE.GROWTH))) {
      const a = upgradedWeapon(w, (u) => (u === UPGRADE.GROWTH ? 1 : 0));
      const gain = (((a.growth ?? 0) - (w.growth ?? 0)) * a.projectileLifeTicks) / TICK_HZ;
      expect(gain, w.name).toBeCloseTo(GROWTH_PER_UPGRADE, 5);
    }
  });

  it('rayons : le premier reste dans la visee, les autres s ouvrent de part et d autre', () => {
    const w = { ...arme('faisceau'), projectileCount: 3 };
    const [a, b, c] = beamAims(w, 100, 0);
    expect(a?.x).toBeCloseTo(100);
    expect(a?.y).toBeCloseTo(0);
    expect(b?.y).toBeGreaterThan(0);
    expect(c?.y).toBeCloseTo(-(b?.y ?? 0), 5);
    expect(Math.hypot(b?.x ?? 0, b?.y ?? 0)).toBeCloseTo(100, 5);
  });

  it('onde : un anneau a venir ne frappe pas encore, et ne s oublie pas', () => {
    const o: Onde = {
      x: 0,
      y: 0,
      bornTick: ONDE_ECHO_TICKS,
      speed: 300,
      maxRadius: 50,
      damage: 1,
      element: 0,
      by: 1,
      struck: new Set(),
    };
    expect(ondeIsAlive(o, 0)).toBe(false);
    expect(ondeIsOver(o, 0)).toBe(false);
    expect(ondeIsOver(o, ONDE_ECHO_TICKS)).toBe(false);
    expect(ondeIsOver(o, ONDE_ECHO_TICKS + 60)).toBe(true);
  });
});
