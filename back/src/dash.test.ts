import { PLAYER_SPEED, TICK_HZ } from '@shared/constants';
import {
  DASH_COOLDOWN_GRACE_TICKS,
  DASH_COOLDOWN_TICKS,
  DASH_SPEED_FACTOR,
  DASH_TICKS,
} from '@shared/dash';
import { decode, encodeDash, encodeDashed, MSG } from '@shared/protocol';
import { moveOnMap, PLAYER_BODY_RADIUS } from '@shared/worldmap';
import { describe, expect, it } from 'vitest';

import { PredictedPlayer } from '../../front/src/net/prediction';
import { Room } from './room';

const DT = 1 / TICK_HZ;

function salon(): Room {
  const room = new Room(1);
  room.join(1);
  room.step(DT);
  return room;
}

const ou = (room: Room): { x: number; y: number } => room.positionOf(1) ?? { x: 0, y: 0 };

function avance(room: Room, ticks: number): void {
  for (let i = 0; i < ticks; i++) {
    room.step(DT);
  }
}

describe('le dash', () => {
  it('garde sa direction malgre l entree, puis rend la main', () => {
    const room = salon();
    const depart = ou(room);
    room.applyInput(1, 1, 0, 127, 0, 0);
    expect(room.dash(1, 127, 0)).toBe(true);
    avance(room, DASH_TICKS);
    const fin = ou(room);
    const attendu = PLAYER_SPEED * DASH_SPEED_FACTOR * DASH_TICKS * DT;
    expect(fin.x - depart.x).toBeCloseTo(attendu, 3);
    expect(fin.y).toBeCloseTo(depart.y, 3);
    avance(room, 1);
    expect(ou(room).x).toBeCloseTo(fin.x, 3);
    expect(ou(room).y).toBeGreaterThan(fin.y);
  });

  it('se refuse pendant la recharge, a la gigue pres', () => {
    const room = salon();
    expect(room.dash(1, 1, 0)).toBe(true);
    avance(room, DASH_COOLDOWN_TICKS - DASH_COOLDOWN_GRACE_TICKS - 1);
    expect(room.dash(1, 1, 0)).toBe(false);
    avance(room, 1);
    expect(room.dash(1, 1, 0)).toBe(true);
    expect(room.drainDashes()).toEqual([1, 1]);
  });

  it('se refuse sans direction, a un mort, a un absent, a un inconnu', () => {
    const room = salon();
    room.join(2);
    expect(room.dash(1, 0, 0)).toBe(false);
    expect(room.dash(9, 1, 0)).toBe(false);
    room.setAbsent(2, true);
    expect(room.dash(2, 1, 0)).toBe(false);
    room.debugKill(1);
    expect(room.dash(1, 1, 0)).toBe(false);
  });

  it('n offre aucune invulnerabilite', () => {
    const room = salon();
    room.dash(1, 1, 0);
    expect(room.intangibleTicksOf(1)).toBe(0);
  });

  it('le client predit la meme distance, a toute cadence', () => {
    const room = salon();
    const depart = ou(room);
    room.dash(1, 90, 90);
    avance(room, DASH_TICKS);
    for (const fps of [30, 60, 144]) {
      const p = new PredictedPlayer(depart.x, depart.y);
      p.dash(90, 90);
      for (let i = 0; i < fps / 2; i++) {
        p.predict(0, 0, 1 / fps);
      }
      expect(p.simX).toBeCloseTo(ou(room).x, 2);
      expect(p.simY).toBeCloseTo(ou(room).y, 2);
    }
  });
});

describe('moveOnMap a grand pas', () => {
  const cols = 10;
  const mur = new Uint8Array(cols * cols);
  for (let cy = 0; cy < cols; cy++) {
    mur[cy * cols + 4] = 1;
  }

  it('ne saute pas un mur d une cellule, et s arrete tout contre', () => {
    const { x } = moveOnMap(100, 320, 400, 0, mur, cols, cols, 64, 640);
    expect(x).toBeLessThanOrEqual(4 * 64 - PLAYER_BODY_RADIUS);
    expect(x).toBeGreaterThan(4 * 64 - PLAYER_BODY_RADIUS - 17);
  });
});

it('le protocole du dash fait l aller-retour', () => {
  expect(decode(encodeDash(-127, 64))).toEqual({ type: MSG.DASH, dirX: -127, dirY: 64 });
  expect(decode(encodeDashed(3))).toEqual({ type: MSG.DASHED, playerId: 3 });
});
