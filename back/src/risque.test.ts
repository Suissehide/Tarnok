import { BOSS_ARCHETYPE } from '@shared/archetypes';
import { CARD } from '@shared/cards';
import { SECOND_WIND_TICKS, SHIELD_CALM_TICKS, TICK_HZ } from '@shared/constants';
import { ELEMENT } from '@shared/elements';
import { entityIdOf } from '@shared/horde';
import { PASSIVES } from '@shared/passives';
import { FORMATION } from '@shared/waves';
import { EXECUTE_PER_UPGRADE, UPGRADE, WEAPONS } from '@shared/weapons';
import { describe, expect, it } from 'vitest';

import { Room } from './room';

/** Les bonus repris de Risk of Rain 2, vus du salon. */

const DT = 1 / TICK_HZ;
// Hors du cercle du monastere, qui soignerait.
const SOL = { x: 2000, y: 2000 };
const CIBLE = entityIdOf(900, 0);
const armeDe = (element: number, aspect: number): number =>
  WEAPONS.find((w) => w.element === element && w.perks.includes(aspect))?.id ?? -1;

function salon(...cartes: string[]): Room {
  const room = new Room(0x0b_0e_05);
  room.join(1);
  room.debugPlace(1, SOL.x, SOL.y);
  room.debugResetLoadout(1);
  for (const c of cartes) {
    room.grantCard(1, {
      nature: CARD.PASSIVE,
      refId: PASSIVES.find((p) => p.name === c)?.id ?? -1,
    });
  }
  return room;
}

function attendre(room: Room, ticks: number): void {
  for (let t = 0; t < ticks; t++) {
    room.horde.kill(Array.from({ length: room.horde.count }, (_, i) => room.horde.entityIdAt(i)));
    room.step(DT);
  }
}

/** Pose la cible, tire dessus jusqu'au premier impact, et rend ses PV (`0` : morte). */
function frapper(room: Room, arme: number, hp: number, archetype = 0, marque?: number): number {
  room.horde.spawn({
    waveId: 900,
    spawnTick: 0,
    seed: 1,
    archetype,
    formation: FORMATION.POINT,
    anchorX: SOL.x + 70,
    anchorY: SOL.y,
    count: 1,
  });
  const pose = room.horde.slotOf(CIBLE);
  room.horde.hp[pose] = hp;
  if (marque !== undefined) {
    room.horde.applyMark(pose, marque, 1, room.tick);
  }
  room.applyInput(1, 1, 0, 0, 127, 0);
  for (let t = 0; t < 60; t++) {
    room.step(DT);
    const slot = room.horde.slotOf(CIBLE);
    if (slot < 0) {
      return 0;
    }
    const reste = room.horde.hp[slot] ?? 0;
    if (reste < hp) {
      return reste;
    }
  }
  throw new Error(`fixture : l'arme ${arme} n'a jamais touche`);
}

describe('Egide et Second souffle recompensent l esquive', () => {
  it('le bouclier ne se remplit qu apres le calme, puis absorbe', () => {
    const room = salon('egide', 'egide');
    room.debugHurt(1, 1);
    attendre(room, SHIELD_CALM_TICKS - 5);
    expect(room.shieldOf(1)).toBe(0);
    attendre(room, 2 * TICK_HZ);
    expect(room.shieldOf(1)).toBe(16);
    const avant = room.hpOf(1);
    room.debugHurt(1, 10);
    expect(room.hpOf(1)).toBe(avant);
  });

  it('le soin vient une fois, deux secondes apres le DERNIER coup', () => {
    const room = salon('second-souffle');
    room.debugHurt(1, 20);
    attendre(room, SECOND_WIND_TICKS - 5);
    room.debugHurt(1, 20);
    attendre(room, SECOND_WIND_TICKS - 5);
    expect(room.hpOf(1)).toBe(60);
    attendre(room, 3 * SECOND_WIND_TICKS);
    expect(room.hpOf(1)).toBe(64);
  });
});

describe('Transfusion et Fracture suivent les reactions', () => {
  const GIVRE = armeDe(ELEMENT.GIVRE, UPGRADE.RELENTLESS);
  const essai = (...cartes: string[]): { pv: number; cible: number } => {
    const room = salon(...cartes);
    room.grantCard(1, { nature: CARD.WEAPON, refId: GIVRE });
    room.debugSetHp(1, 50);
    const cible = frapper(room, GIVRE, 10_000, 0, ELEMENT.FOUDRE);
    return { pv: room.hpOf(1), cible };
  };

  it('une reaction rend des PV et frappe plus fort l ennemi qui reagit', () => {
    const sans = essai();
    const avec = essai('transfusion', 'transfusion', 'fracture');
    expect(sans.pv).toBe(50);
    expect(avec.pv).toBe(52);
    expect(sans.cible - avec.cible).toBeCloseTo(120, 0);
  });
});

describe('Coup de grace', () => {
  const ARBALETE = armeDe(ELEMENT.NEUTRE, UPGRADE.EXECUTE);
  const reste = (cartes: number, archetype: number): number => {
    const room = salon();
    for (let i = 0; i <= cartes; i++) {
      room.grantCard(1, { nature: CARD.WEAPON, refId: ARBALETE, upgrade: UPGRADE.EXECUTE });
    }
    // Un ennemi dont les PV max depassent de loin le coup.
    room.debugSetLevel(60);
    return frapper(room, ARBALETE, 500, archetype);
  };

  it('acheve sous le seuil, jamais un boss, et rien sans la carte', () => {
    expect(EXECUTE_PER_UPGRADE).toBeGreaterThan(0);
    expect(reste(0, 0)).toBeGreaterThan(0);
    expect(reste(1, 0)).toBe(0);
    expect(reste(1, BOSS_ARCHETYPE)).toBeGreaterThan(0);
  });
});
