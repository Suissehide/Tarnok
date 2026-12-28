import { CARD } from '@shared/cards';
import { LIFESTEAL_DPS_CAP, PLAYER_MAX_HP, TICK_HZ } from '@shared/constants';
import { entityIdOf, Horde } from '@shared/horde';
import { PASSIVES } from '@shared/passives';
import { decode, MSG } from '@shared/protocol';
import { FORMATION, type WaveOrder } from '@shared/waves';
import { WEAPONS } from '@shared/weapons';
import { ZoneField } from '@shared/zones';
import { describe, expect, it } from 'vitest';

import { type Dealt, OrbField, resolveHalos } from './combat';
import { Room } from './room';

const SOL = { x: 2000, y: 2000 };
const VOL = PASSIVES.find((p) => p.kind === 'lifesteal')?.id ?? -1;
const HALO = WEAPONS.find((w) => w.kind === 'halo')?.id ?? -1;

const ordre = (waveId: number, x: number, count = 1): WaveOrder => ({
  waveId,
  spawnTick: 1,
  archetype: 0,
  formation: FORMATION.POINT,
  anchorX: x,
  anchorY: SOL.y,
  count,
  seed: waveId,
});

/** Les PV rendus en `secondes` a un joueur blesse dont le halo frappe une cible increvable. */
function rendus(cartes: number, secondes: number, cible = true): number {
  const room = new Room(0x0e_9e_0003);
  room.join(1);
  room.debugPlace(1, SOL.x, SOL.y);
  room.debugResetLoadout(1);
  room.grantCard(1, { nature: CARD.WEAPON, refId: HALO });
  for (let i = 0; i < cartes; i++) {
    room.grantCard(1, { nature: CARD.PASSIVE, refId: VOL });
  }
  // Sans visee, aucune arme ne part.
  room.applyInput(1, 1, 0, 0, 127, 0);
  room.debugSetHp(1, 20);
  const id = entityIdOf(900, 0);
  if (cible) {
    room.horde.spawn(ordre(900, SOL.x + 60));
  }
  for (let t = 0; t < secondes * TICK_HZ; t++) {
    const autres = Array.from({ length: room.horde.count }, (_, i) => room.horde.entityIdAt(i));
    room.horde.kill(autres.filter((e) => e !== id));
    const slot = room.horde.slotOf(id);
    if (slot >= 0) {
      room.horde.hp[slot] = 1e6;
      room.horde.x[slot] = SOL.x + 60;
      room.horde.y[slot] = SOL.y;
    }
    room.step(1 / TICK_HZ);
  }
  let hp = -1;
  room.snapshot({
    push: (buf) => {
      const msg = decode(buf);
      if (msg.type === MSG.SNAPSHOT) {
        hp = msg.players[0]?.hp ?? -1;
      }
    },
  });
  return hp - 20;
}

describe('le vol de vie', () => {
  it('rend une part des degats infliges, et rien sans carte ou sans cible', () => {
    expect(rendus(0, 10)).toBe(0);
    expect(rendus(1, 10, false)).toBe(0);
    expect(rendus(4, 10)).toBeGreaterThan(rendus(1, 10));
  });

  it('ne rend jamais plus que le debit plafonne', () => {
    const cartes = 10;
    const max = LIFESTEAL_DPS_CAP * (PASSIVES[VOL]?.magnitude ?? 0) * cartes * 3;
    expect(max).toBeLessThan(PLAYER_MAX_HP - 20);
    expect(rendus(cartes, 3)).toBeLessThanOrEqual(max);
  });

  it('un coup mortel ne compte que les PV qui restaient, au credit de son auteur', () => {
    const horde = new Horde(10);
    horde.spawn(ordre(1, SOL.x, 3));
    horde.hp.fill(4, 0, 3);
    const dealt: Dealt = new Map();
    resolveHalos(
      [{ ...SOL, radius: 400, damage: 1000, element: 0, by: 2 }],
      horde,
      new OrbField(4),
      1,
      new ZoneField(),
      undefined,
      undefined,
      dealt,
    );
    expect(dealt).toEqual(new Map([[2, 12]]));
  });
});
