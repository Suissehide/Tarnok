import { FLOWFIELD_CELL, MAP_SIZE, PLAYER_MAX_HP, TICK_HZ } from '@shared/constants';
import { decode, decodeSanctuary, encodeSanctuary, MSG } from '@shared/protocol';
import {
  SANCTUARY,
  SANCTUARY_COOLDOWN_TICKS,
  SANCTUARY_HEAL_RATIO,
  SANCTUARY_HP_RATIO,
  SANCTUARY_RADIUS,
  sanctuaryCells,
} from '@shared/sanctuary';
import { describe, expect, it } from 'vitest';

import { Room } from './room';

const DT = 1 / TICK_HZ;
const SOIN = PLAYER_MAX_HP * SANCTUARY_HEAL_RATIO;

/** Le joueur 1 au pied du monastere, le 2 a `distance` px, tous deux a `hp`. */
function salon(distance: number, hp: number): Room {
  const room = new Room(0x5a_1c_70);
  for (const id of [1, 2]) {
    room.join(id);
    room.debugSetHp(id, hp);
  }
  room.debugPlace(1, SANCTUARY.x, SANCTUARY.y + 10);
  room.debugPlace(2, SANCTUARY.x + distance, SANCTUARY.y);
  return room;
}

function lire(room: Room): { hp: number[]; readyTick: number | null } {
  let hp: number[] = [];
  let readyTick: number | null = null;
  room.snapshot({
    push: (buf) => {
      const msg = decode(buf);
      if (msg.type === MSG.SNAPSHOT) {
        hp = msg.players.map((p) => p.hp);
      } else if (msg.type === MSG.SANCTUARY) {
        readyTick = msg.readyTick;
      }
    },
  });
  return { hp, readyTick };
}

describe('le monastere', () => {
  it('soigne ceux de son cercle, pas les autres, et l annonce', () => {
    const room = salon(SANCTUARY_RADIUS + 5, 20);
    room.step(DT);
    expect(lire(room)).toEqual({ hp: [20 + SOIN, 20], readyTick: 1 + SANCTUARY_COOLDOWN_TICKS });
  });

  it('se repose, puis resoigne', () => {
    const room = salon(50, 20);
    room.step(DT);
    room.debugSetHp(1, 20);
    for (let i = 1; i < SANCTUARY_COOLDOWN_TICKS; i++) {
      room.debugSetHp(2, PLAYER_MAX_HP);
      room.debugSetHp(1, 20);
      room.step(DT);
    }
    expect(lire(room).hp[0]).toBeLessThanOrEqual(20);
    room.debugSetHp(1, 20);
    room.step(DT);
    expect(lire(room).hp[0]).toBe(20 + SOIN);
  });

  it('une egratignure, ou un mort seul, ne le declenche pas', () => {
    const room = salon(1000, PLAYER_MAX_HP * SANCTUARY_HP_RATIO + 1);
    room.step(DT);
    expect(lire(room).readyTick).toBeNull();
    room.debugKill(1);
    room.step(DT);
    expect(lire(room)).toMatchObject({ readyTick: null });
    expect(lire(room).hp[0]).toBe(0);
  });

  it('ne depasse jamais les PV max', () => {
    const room = salon(50, PLAYER_MAX_HP * SANCTUARY_HP_RATIO);
    room.step(DT);
    expect(lire(room).hp).toEqual([PLAYER_MAX_HP, PLAYER_MAX_HP]);
  });

  it('SANCTUARY : aller-retour, et un message tronque est refuse', () => {
    const buf = encodeSanctuary(70_000);
    expect(buf.byteLength).toBe(5);
    expect(decode(buf)).toEqual({ type: MSG.SANCTUARY, readyTick: 70_000 });
    expect(() => decodeSanctuary(buf.slice(0, 4))).toThrow();
  });

  it('son cercle touche ses murs', () => {
    const cols = Math.ceil(MAP_SIZE / FLOWFIELD_CELL);
    const [gauche, droite] = sanctuaryCells(cols, cols);
    expect(droite).toBe(gauche + 1);
    expect(droite % cols).toBe(SANCTUARY.x / FLOWFIELD_CELL);
    expect(Math.floor(droite / cols) + 1).toBe(SANCTUARY.y / FLOWFIELD_CELL);
  });
});
