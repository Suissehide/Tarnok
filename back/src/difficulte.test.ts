import { archetypeOf, ROLES, type Role, STEP2_ARCHETYPES } from '@shared/archetypes';
import { TICK_HZ, XP_PER_ORB } from '@shared/constants';
import { entityIdOf } from '@shared/horde';
import { grosHpScale, monsterHp } from '@shared/paliers';
import { decodeSnapshot } from '@shared/protocol';
import { describe, expect, it, vi } from 'vitest';

import { Room } from './room';
import { WaveDirector } from './wave-director';

const DT = 1 / TICK_HZ;

/**
 * Les vagues suivent le TEMPS et le NOMBRE de joueurs, mesurees au salon :
 * `WaveDirector` est garde par `wave-director.test.ts`, ce fichier garde le
 * CABLAGE — `Room` lui passe-t-il vraiment ses joueurs ?
 */
function effectif(joueurs: number, level: number, vagues: number): number {
  const room = new Room(7);
  for (let id = 1; id <= joueurs; id++) {
    room.join(id);
  }
  room.debugSetLevel(level);
  let total = 0;
  let vues = 0;
  for (let i = 0; i < 60 * TICK_HZ && vues < vagues; i++) {
    for (let id = 1; id <= joueurs; id++) {
      room.debugSetHp(id, room.maxHpOf(id));
    }
    room.step(DT);
    const ordres = room.drainWaveOrders();
    total += ordres.reduce((n, o) => n + o.count, 0);
    vues += ordres.length > 0 ? 1 : 0;
  }
  expect(vues).toBe(vagues);
  return total;
}

describe('le salon passe ses joueurs au directeur de vagues', () => {
  it('monter de niveau ne grossit pas la premiere vague', () => {
    expect(effectif(1, 10, 1)).toBe(effectif(1, 2, 1));
  });

  it('quatre joueurs recoivent plus d ennemis qu un seul', () => {
    expect(effectif(4, 10, 5)).toBeGreaterThan(effectif(1, 10, 5));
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

/** Les PV de la premiere brute que voit une equipe de `joueurs`, au niveau 1. */
function pvDeBrute(joueurs: number): number {
  const room = new Room(7);
  for (let id = 1; id <= joueurs; id++) {
    room.join(id);
  }
  for (let i = 0; i < 180 * TICK_HZ; i++) {
    room.debugSetLevel(1);
    for (let id = 1; id <= joueurs; id++) {
      room.debugSetHp(id, room.maxHpOf(id));
    }
    room.step(DT);
    const ordre = room.drainWaveOrders().find((o) => archetypeOf(o.archetype).role === 'brute');
    if (ordre) {
      return room.horde.hp[room.horde.slotOf(entityIdOf(ordre.waveId, 0))] ?? 0;
    }
  }
  throw new Error('aucune vague de brutes');
}

/** Les PV perdus sur un coup de 10, au palier `palier`. */
function perte(palier: number): number {
  const lu = vi.spyOn(WaveDirector.prototype, 'palier', 'get').mockReturnValue(palier);
  try {
    const room = new Room(7);
    room.join(1);
    room.step(DT);
    const avant = room.hpOf(1);
    room.debugHurt(1, 10);
    return avant - room.hpOf(1);
  } finally {
    lu.mockRestore();
  }
}

describe('plus difficile avec le temps et l equipe (Leo, 31/12/2026)', () => {
  it('une brute porte les PV de l equipe', () => {
    const base = monsterHp(ROLES.brute.hp, 1);
    expect(pvDeBrute(1)).toBeCloseTo(base, 3);
    expect(pvDeBrute(4)).toBeCloseTo(base * grosHpScale('brute', 4), 3);
  });

  it('chaque boss tue rend les coups plus durs, le debut ne bouge pas', () => {
    expect(perte(0)).toBeCloseTo(10, 5);
    expect(perte(4)).toBeCloseTo(20, 5);
  });
});
