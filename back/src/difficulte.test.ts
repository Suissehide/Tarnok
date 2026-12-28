import {
  archetypeOf,
  BOSS_ARCHETYPES,
  HEAVY_ARMOR,
  HEAVY_HP,
  LIGHT_HP,
  PORTEUR_ARCHETYPE,
  SWARM_HP,
} from '@shared/archetypes';
import { REACTION_DAMAGE, TICK_HZ, XP_PER_ORB } from '@shared/constants';
import { entityIdOf } from '@shared/horde';
import { levelHpScale } from '@shared/paliers';
import { decodeSnapshot } from '@shared/protocol';
import { describe, expect, it } from 'vitest';

import { Room } from './room';
import { isLight, RAMP_LEVELS, SOLO_LIGHT_HP, SOLO_ORB_XP, WaveDirector } from './wave-director';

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

/** Les PV de naissance de chaque archetype sorti en une minute, rapportes a ceux de la table. */
function pvRapportes(joueurs: number, level: number): Map<number, number> {
  const room = new Room(7);
  for (let id = 1; id <= joueurs; id++) {
    room.join(id);
  }
  const vus = new Map<number, number>();
  for (let i = 0; i < 90 * TICK_HZ; i++) {
    room.debugSetLevel(level);
    for (let id = 1; id <= joueurs; id++) {
      room.debugSetHp(id, room.maxHpOf(id));
    }
    room.step(DT);
    for (const ordre of room.drainWaveOrders()) {
      const slot = room.horde.slotOf(entityIdOf(ordre.waveId, 0));
      if (slot >= 0) {
        const { hp } = archetypeOf(ordre.archetype);
        vus.set(ordre.archetype, (room.horde.hp[slot] ?? 0) / (hp * levelHpScale(level)));
      }
    }
  }
  return vus;
}

describe('seul, la pietaille legere est moins nombreuse et plus resistante', () => {
  it('le directeur en envoie moitie moins, et autant de brutes', () => {
    const plein = new WaveDirector(3);
    const solo = new WaveDirector(3);
    let legeres = 0;
    let lourdes = 0;
    for (let t = 1; t <= 6 * TICK_HZ * 60; t++) {
      const a = plein.dueWave(t, [6400], [6400], 5);
      const b = solo.dueWave(t, [6400], [6400], 5, undefined, true);
      expect(b.map((o) => o.archetype)).toEqual(a.map((o) => o.archetype));
      for (const [i, o] of a.entries()) {
        const n = b[i]?.count ?? 0;
        if (isLight(o.archetype)) {
          legeres++;
          expect(Math.abs(n - o.count / 2)).toBeLessThanOrEqual(1);
        } else {
          lourdes++;
          expect(n).toBe(o.count);
        }
      }
    }
    expect(legeres).toBeGreaterThan(0);
    expect(lourdes).toBeGreaterThan(0);
  });

  it('le salon renforce les legeres, et elles seules, seul et des le niveau 2', () => {
    for (const [joueurs, level, attendu] of [
      [1, 2, SOLO_LIGHT_HP],
      [1, 1, 1],
      [2, 2, 1],
    ] as const) {
      const vus = pvRapportes(joueurs, level);
      expect([...vus.keys()].some(isLight)).toBe(true);
      expect([...vus.keys()].some((a) => !isLight(a))).toBe(true);
      for (const [archetype, rapport] of vus) {
        // Le porteur, comme le boss, se multiplie par joueur.
        if (!BOSS_ARCHETYPES.includes(archetype) && archetype !== PORTEUR_ARCHETYPE) {
          expect(rapport).toBeCloseTo(isLight(archetype) ? attendu : 1, 3);
        }
      }
    }
  });

  it('la plus fragile survit a un tir de 7 au niveau 2, une reaction tue la plus solide', () => {
    expect(SWARM_HP * SOLO_LIGHT_HP * levelHpScale(2)).toBeGreaterThan(7);
    expect(LIGHT_HP * SOLO_LIGHT_HP).toBeLessThan(REACTION_DAMAGE);
    // Pourquoi la brute n'y est pas : renforcee pareil, la reaction ne la tuerait plus.
    expect(HEAVY_HP * SOLO_LIGHT_HP).toBeGreaterThan(REACTION_DAMAGE * (1 - HEAVY_ARMOR));
  });

  it('seul, un orbe vaut double des le niveau 2 ; a deux, non', () => {
    for (const [joueurs, level, attendu] of [
      [1, 2, SOLO_ORB_XP],
      [1, 1, 1],
      [2, 2, 1],
    ] as const) {
      const room = new Room(7);
      for (let id = 1; id <= joueurs; id++) {
        room.join(id);
      }
      room.debugSetLevel(level);
      const p = room.positionOf(1);
      room.debugDropOrb(4096 * 900, p?.x ?? 0, p?.y ?? 0);
      room.step(DT);
      const trames: ArrayBuffer[] = [];
      room.snapshot({ push: (b: ArrayBuffer) => trames.push(b) });
      expect(decodeSnapshot(trames[0] as ArrayBuffer).xp).toBe(XP_PER_ORB * attendu);
    }
  });
});
