import { ATTACK, ATTACKS, type BossCharge, hurtCirclesAt, makeBossCharge } from '@shared/boss';
import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';

import { ChargeRenderer, dangerLane, dangerZones } from './charge-renderer';

const make = (kind: number): BossCharge => makeBossCharge(8193, 1000, 2000, 1300, 2400, 100, kind);

describe('ce que les attaques de boss annoncent au sol', () => {
  it('toute attaque qui blesse s annonce des son premier tick, et rien d autre avant', () => {
    for (const [kind, def] of Object.entries(ATTACKS)) {
      const c = make(Number(kind));
      const drawn = (t: number): number => dangerZones(c, t).length + (dangerLane(c, t) ? 1 : 0);
      expect(drawn(c.windupTick - 1), `attaque ${kind}`).toBe(0);
      expect(drawn(c.windupTick), `attaque ${kind}`).toBe(def.damage > 0 ? 1 : drawn(c.windupTick));
      expect(drawn(c.endTick + 200), `attaque ${kind}`).toBe(0);
    }
  });

  it('un cercle est plein au tick ou il frappe, et il dit le rayon exact', () => {
    for (const kind of [ATTACK.SEISME, ATTACK.MARTEAU, ATTACK.PLUIE, ATTACK.BOND]) {
      const c = make(kind);
      for (let t = c.windupTick; t < c.endTick + 10; t++) {
        for (const hit of hurtCirclesAt(c, t)) {
          const z = dangerZones(c, t).find((d) => d.x === hit.x && d.y === hit.y);
          expect(z, `attaque ${kind}, tick ${t}`).toMatchObject({ r: hit.r, fill: 1 });
        }
      }
    }
  });

  it('le couloir part du boss, se remplit pendant le chargement, reste pendant la traversee', () => {
    const c = make(ATTACK.ROCHER);
    const fill = (t: number): number | undefined => dangerLane(c, t)?.fill;
    expect(fill(c.windupTick)).toBe(0);
    expect(fill((c.windupTick + c.startTick) / 2)).toBeCloseTo(0.5, 6);
    expect(dangerLane(c, c.startTick)).toMatchObject({
      x: c.x,
      y: c.y,
      length: c.length,
      width: c.width,
      fill: 1,
      live: true,
    });
    expect(dangerLane(c, c.endTick)).not.toBeNull();
    expect(dangerLane(c, c.endTick + 1)).toBeNull();
  });

  it('dessine pendant l attaque, puis efface', () => {
    const world = new Container();
    const renderer = new ChargeRenderer();
    renderer.attach(world);
    const c = make(ATTACK.CHARGE);
    renderer.draw(c, c.windupTick + 5);
    expect(world.getLocalBounds().width).toBeGreaterThan(c.width);
    renderer.draw(c, c.endTick + 1);
    expect(world.getLocalBounds().width).toBe(0);
  });
});
