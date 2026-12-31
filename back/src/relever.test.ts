import {
  PLAYER_MAX_HP,
  REVIVE_HP_RATIO,
  REVIVE_RADIUS,
  REVIVE_TICKS,
  TICK_HZ,
} from '@shared/constants';
import { dropsOrb } from '@shared/horde';
import { decode, decodeDowned, encodeDowned, type Grave, MSG } from '@shared/protocol';
import { describe, expect, it } from 'vitest';

import { Room } from './room';

const DT = 1 / TICK_HZ;
/** Du sol plat, sans falaise sur un millier de px vers l'est (graine de `chute`). */
const TOMBE = { x: 3200, y: 5728 };

/** Le joueur 1 tombe a `TOMBE` ; le 2, vivant, est a `distance` px. */
function chute(distance: number): Room {
  const room = new Room(0x0d_ea_0011);
  room.join(1);
  room.join(2);
  room.debugPlace(1, TOMBE.x, TOMBE.y);
  room.debugPlace(2, TOMBE.x + distance, TOMBE.y);
  room.debugKill(1);
  avance(room, 1);
  return room;
}

/** Avance sans que la horde s'en mele : le vivant est resoigne avant chaque pas. */
function avance(room: Room, ticks: number): void {
  for (let i = 0; i < ticks; i++) {
    room.debugSetHp(2, PLAYER_MAX_HP);
    room.step(DT);
  }
}

function lire(room: Room): { hp: number; x: number; graves: Grave[] | null } {
  const sent: ArrayBuffer[] = [];
  room.snapshot({ push: (b) => sent.push(b) });
  let hp = -1;
  let x = -1;
  let graves: Grave[] | null = null;
  for (const buf of sent) {
    const msg = decode(buf);
    if (msg.type === MSG.SNAPSHOT) {
      const p = msg.players.find((q) => q.id === 1);
      hp = p?.hp ?? -1;
      x = p?.x ?? -1;
    } else if (msg.type === MSG.DOWNED) {
      graves = msg.graves;
    }
  }
  return { hp, x, graves };
}

describe('relever un allie', () => {
  it('un allie dans le cercle releve en REVIVE_TICKS, sur la tombe, a mi-vie', () => {
    const room = chute(REVIVE_RADIUS - 5);
    // Le fantome s'eloigne : la tombe, elle, ne bouge pas.
    room.applyInput(1, 1, 127, 0);
    avance(room, REVIVE_TICKS - 2);
    const avant = lire(room);
    expect(avant.hp).toBe(0);
    expect(avant.x).toBeGreaterThan(TOMBE.x + 500);
    expect(avant.graves).toMatchObject([{ id: 1, ...TOMBE }]);
    room.applyInput(1, 2, 0, 0);
    avance(room, 1);
    expect(lire(room)).toEqual({
      hp: PLAYER_MAX_HP * REVIVE_HP_RATIO,
      x: TOMBE.x,
      graves: null,
    });
  });

  it('hors du cercle, rien ; et le cercle quitte se vide', () => {
    const room = chute(REVIVE_RADIUS + 5);
    avance(room, REVIVE_TICKS);
    expect(lire(room).graves?.[0]?.progress).toBe(0);
    room.debugPlace(2, TOMBE.x, TOMBE.y);
    avance(room, 60);
    const plein = lire(room).graves?.[0]?.progress ?? 0;
    expect(plein).toBeGreaterThan(0.3);
    room.debugPlace(2, TOMBE.x + 1000, TOMBE.y);
    avance(room, 30);
    const apres = lire(room).graves?.[0]?.progress ?? 0;
    expect(apres).toBeLessThan(plein);
    expect(apres).toBeGreaterThan(0);
  });

  it('un allie absent, ou un autre fantome, ne releve personne', () => {
    const room = chute(0);
    room.setAbsent(1, true);
    avance(room, REVIVE_TICKS);
    expect(lire(room).hp).toBe(0);
    room.setAbsent(1, false);
    room.join(3);
    room.debugPlace(3, TOMBE.x, TOMBE.y);
    room.debugKill(3);
    room.debugPlace(2, TOMBE.x + 1000, TOMBE.y);
    avance(room, REVIVE_TICKS);
    expect(lire(room).hp).toBe(0);
  });

  it('un fantome ramasse les orbes', () => {
    const room = chute(1000);
    room.drainPickups();
    // Toutes les identites ne laissent pas d'orbe (`leavesDrop`).
    let orbe = 1;
    while (!dropsOrb(orbe)) {
      orbe++;
    }
    room.debugDropOrb(orbe, TOMBE.x, TOMBE.y);
    avance(room, 1);
    expect(room.drainPickups().flatMap((p) => p.ids)).toContain(orbe);
  });

  it('toute l equipe a terre : la run finit, personne ne releve personne', () => {
    const room = chute(0);
    room.debugKill(2);
    room.step(DT);
    expect(room.runOver).toBe(true);
  });

  it('DOWNED : aller-retour, et un en-tete menteur est refuse', () => {
    const graves = [{ id: 3, x: -12, y: 5900, progress: 1 }];
    const buf = encodeDowned(graves);
    expect(buf.byteLength).toBe(8);
    expect(decode(buf)).toEqual({ type: MSG.DOWNED, graves });
    expect(() => decodeDowned(buf.slice(0, 6))).toThrow();
  });
});
