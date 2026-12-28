import { archetypeOf, ROLES, type Role, STEP2_ARCHETYPES } from '@shared/archetypes';
import { TICK_HZ, XP_PER_ORB } from '@shared/constants';
import { entityIdOf } from '@shared/horde';
import { decodeSnapshot } from '@shared/protocol';
import { describe, expect, it } from 'vitest';

import { Room } from './room';
import { RAMP_LEVELS } from './wave-director';

const DT = 1 / TICK_HZ;

/**
 * La difficulte suit le NIVEAU de l'equipe et son NOMBRE de joueurs, mesuree
 * au salon : `WaveDirector` est garde par `wave-director.test.ts`, ce fichier
 * garde le CABLAGE — `Room` lui passe-t-il vraiment son niveau et ses joueurs ?
 */
function premiereVague(joueurs: number, level: number): number {
  const room = new Room(7);
  for (let id = 1; id <= joueurs; id++) {
    room.join(id);
  }
  room.debugSetLevel(level);
  for (let i = 0; i < 20 * TICK_HZ; i++) {
    room.step(DT);
    if (room.horde.count > 0) {
      return room.horde.count;
    }
  }
  throw new Error('aucune vague en vingt secondes');
}

describe('le salon passe son niveau et ses joueurs au directeur de vagues', () => {
  it('a joueurs egaux, une equipe de plus haut niveau recoit une vague plus grande', () => {
    expect(premiereVague(1, RAMP_LEVELS)).toBeGreaterThan(premiereVague(1, 1));
  });

  it('a niveau egal, quatre joueurs recoivent une vague plus grande qu un seul', () => {
    expect(premiereVague(4, RAMP_LEVELS)).toBeGreaterThan(premiereVague(1, RAMP_LEVELS));
  });
});

/** L'experience d'UN orbe laisse par le premier ennemi d'une vague de ce role. */
function xpDunOrbe(role: Role): number {
  const room = new Room(7);
  room.join(1);
  // Assez haut pour qu'aucun orbe ne fasse monter : `xp` se lit tel quel.
  for (let i = 0; i < 180 * TICK_HZ; i++) {
    room.debugSetLevel(20);
    room.debugSetHp(1, room.maxHpOf(1));
    room.step(DT);
    const ordre = room
      .drainWaveOrders()
      .find(
        (o) => STEP2_ARCHETYPES.includes(o.archetype) && archetypeOf(o.archetype).role === role,
      );
    if (ordre) {
      const xp = (): number => {
        const trames: ArrayBuffer[] = [];
        room.snapshot({ push: (b: ArrayBuffer) => trames.push(b) });
        return decodeSnapshot(trames[0] as ArrayBuffer).xp;
      };
      const avant = xp();
      const p = room.positionOf(1);
      room.debugDropOrb(entityIdOf(ordre.waveId, 0), p?.x ?? 0, p?.y ?? 0);
      room.step(DT);
      return xp() - avant;
    }
  }
  throw new Error(`aucune vague de ${role}`);
}

describe('la masse fragile d un cote, les robustes peu nombreux de l autre', () => {
  const ordre: Role[] = ['nuee', 'troupe', 'brute', 'colosse'];

  it('plus un role est resistant, moins il est nombreux et plus il paie', () => {
    for (const [i, role] of ordre.entries()) {
      const avant = ROLES[ordre[i - 1] ?? role];
      if (i > 0) {
        expect(ROLES[role].hp).toBeGreaterThan(avant.hp * 2);
        expect(ROLES[role].countFactor).toBeLessThan(avant.countFactor);
        expect(ROLES[role].xp).toBeGreaterThan(avant.xp);
      }
      // L'XP voyage en entier.
      expect(Number.isInteger(XP_PER_ORB * ROLES[role].xp)).toBe(true);
    }
  });

  it('un orbe paie le role de l ennemi qui l a laisse', () => {
    for (const role of ordre) {
      expect(xpDunOrbe(role)).toBe(XP_PER_ORB * ROLES[role].xp);
    }
  });
});
