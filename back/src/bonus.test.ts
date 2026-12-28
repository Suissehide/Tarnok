import { CARD } from '@shared/cards';
import {
  ORB_PICKUP_RADIUS,
  PROJECTILE_CAPACITY,
  RETALIATION_RADIUS,
  TICK_HZ,
} from '@shared/constants';
import { ELEMENT } from '@shared/elements';
import { entityIdOf, Horde } from '@shared/horde';
import { PASSIVES } from '@shared/passives';
import { Projectiles } from '@shared/projectiles';
import { FORMATION } from '@shared/waves';
import { UPGRADE, upgradedWeapon, WEAPONS } from '@shared/weapons';
import { ZoneField } from '@shared/zones';
import { describe, expect, it } from 'vitest';

import {
  OrbField,
  resolveBeams,
  resolveHalos,
  resolveOndes,
  resolveProjectileDamage,
  Venins,
} from './combat';
import { Room } from './room';

const DT = 1 / TICK_HZ;
const passif = (name: string): number => PASSIVES.find((p) => p.name === name)?.id ?? -1;

function salon(...cartes: string[]): Room {
  const room = new Room(0x0b_0e_05);
  room.join(1);
  for (const c of cartes) {
    room.grantCard(1, { nature: CARD.PASSIVE, refId: passif(c) });
  }
  return room;
}

function pose(horde: Horde, x: number, y: number): number {
  horde.spawn({
    waveId: 1,
    spawnTick: 0,
    seed: 1,
    archetype: 0,
    formation: FORMATION.SCATTER,
    anchorX: x,
    anchorY: y,
    count: 1,
  });
  const slot = horde.count - 1;
  horde.x[slot] = x;
  horde.y[slot] = y;
  horde.hp[slot] = 10_000;
  return horde.entityIdAt(slot);
}

describe('le venin suit chaque famille d arme', () => {
  const champ = () => {
    const horde = new Horde(8);
    pose(horde, 1000, 1000);
    return { horde, orbs: new OrbField(8), zones: new ZoneField(), venins: new Venins() };
  };
  const base = { x: 1000, y: 1000, damage: 1, element: ELEMENT.NEUTRE, by: 1, venom: 0.4 };

  it('halo, frappe et invocation (pulsation), faisceau, onde', () => {
    const h = champ();
    resolveHalos([{ ...base, radius: 80 }], h.horde, h.orbs, 0, h.zones, undefined, h.venins);
    expect(h.venins.size).toBe(1);

    const b = champ();
    resolveBeams(
      [{ ...base, toX: 1200, toY: 1000, width: 20 }],
      b.horde,
      b.orbs,
      0,
      b.zones,
      undefined,
      b.venins,
    );
    expect(b.venins.size).toBe(1);

    const o = champ();
    resolveOndes(
      [{ ...base, bornTick: 0, speed: 300, maxRadius: 100, struck: new Set() }],
      o.horde,
      o.orbs,
      0,
      o.zones,
      undefined,
      o.venins,
    );
    expect(o.venins.size).toBe(1);
  });

  it('la Marmite empoisonne ce que son chaudron eclabousse', () => {
    const marmite = WEAPONS.find((w) => w.perks.includes(UPGRADE.VENOM) && w.motion === 'mortier');
    if (!marmite) {
      throw new Error('fixture : un mortier a venin');
    }
    const w = upgradedWeapon(marmite, (u) => (u === UPGRADE.VENOM ? 1 : 0));
    const f = champ();
    const tirs = new Projectiles(PROJECTILE_CAPACITY);
    tirs.fireSalvoDirected(w, 1000, 1000, 0, 1, 0);
    for (let t = 0; t <= w.projectileLifeTicks + 1; t++) {
      // La cible suit l'obus : seul compte qu'elle soit sous l'explosion.
      if (tirs.count > 0) {
        f.horde.x[0] = tirs.x[0] ?? 0;
        f.horde.y[0] = tirs.y[0] ?? 0;
      }
      resolveProjectileDamage(tirs, DT, f.horde, f.orbs, t, f.zones, undefined, f.venins);
    }
    expect(f.venins.size).toBe(1);
  });
});

describe('les nouveaux passifs, vus du salon', () => {
  it('Represailles frappe autour du joueur touche, une fois par coup', () => {
    const room = salon('represailles');
    room.debugPlace(1, 3000, 3000);
    const id = pose(room.horde, 3000 + RETALIATION_RADIUS - 60, 3000);
    room.debugHurt(1, 5);
    room.step(DT);
    room.step(DT);
    const apres = room.horde.hp[room.horde.slotOf(id)] ?? 0;
    expect(10_000 - apres).toBeCloseTo(25, 3);
  });

  it('Acier s empile sans jamais rendre invulnerable', () => {
    const perte = (n: number): number => {
      const room = salon(...Array.from({ length: n }, () => 'acier'));
      room.step(DT); // l'armure se recalcule au pas
      room.debugHurt(1, 50);
      return 100 - room.hpOf(1);
    };
    expect(perte(1)).toBeLessThan(perte(0));
    expect(perte(60)).toBeGreaterThan(0);
  });

  it('Aimant ramasse plus loin que le rayon de base', () => {
    for (const [cartes, pris] of [
      [[], false],
      [['aimant'], true],
    ] as const) {
      const room = salon(...cartes);
      room.debugPlace(1, 3000, 3000);
      room.debugDropOrb(entityIdOf(1, 0), 3000 + ORB_PICKUP_RADIUS + 15, 3000);
      const avant = room.orbCount;
      room.step(DT);
      expect(room.orbCount < avant).toBe(pris);
    }
  });
});
