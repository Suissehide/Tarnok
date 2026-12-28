import { FLOWFIELD_CELL } from '@shared/constants';
import { EVENT_KIND } from '@shared/evenements';
import { generateWorld, TERRAIN } from '@shared/worldmap';
import { Container, type Sprite } from 'pixi.js';
import { describe, expect, it } from 'vitest';

import type { EventView } from '../net/client';
import { buildingsOf, EventBuildings } from './event-buildings';

const siege: EventView = {
  kind: EVENT_KIND.SIEGE,
  points: [{ x: 300, y: 300 }],
  progress: 0,
  secondsLeft: 60,
  cart: null,
  cartHp: 1,
  solo: false,
  carrierId: 0,
  relic: null,
  startedAtMs: 0,
  targets: [],
};

describe('les batiments des evenements', () => {
  it('un par sceau ; a l arrivee seulement pour le convoi et la relique ; aucun sans lieu', () => {
    const points = [
      { x: 1000, y: 1000 },
      { x: 2000, y: 1000 },
    ];
    const noms = (kind: number): string[] => buildingsOf({ kind, points }, null).map((b) => b.name);
    expect(noms(EVENT_KIND.SCEAUX)).toEqual(['guet', 'guet']);
    expect(buildingsOf({ kind: EVENT_KIND.RELIQUE, points }, null)).toEqual([
      { name: 'chateau', x: 2000, y: 970 },
    ]);
    expect(buildingsOf({ kind: EVENT_KIND.CONVOI, points }, null).every((b) => b.x > 1900)).toBe(
      true,
    );
    expect(noms(EVENT_KIND.CHASSE)).toEqual([]);
    expect(noms(EVENT_KIND.NOIR)).toEqual([]);
  });

  it('s ecarte d un mur, sauf la tour que la horde abime', () => {
    const world = generateWorld(4242, 94, 94);
    world.terrain.fill(TERRAIN.GRASS);
    world.height.fill(0);
    world.blocked.fill(0);
    const p = { x: 40.5 * FLOWFIELD_CELL, y: 40 * FLOWFIELD_CELL + 10 };
    const at = (kind: number) => buildingsOf({ kind, points: [p] }, world)[0];
    const libre = at(EVENT_KIND.FORGE);
    world.blocked.fill(1, 39 * 94, 40 * 94);
    expect(libre).toMatchObject({ x: p.x, y: p.y - 24 });
    expect(at(EVENT_KIND.FORGE)?.y).toBeGreaterThan(p.y);
    expect(at(EVENT_KIND.SIEGE)).toMatchObject({ x: p.x, y: p.y + 14 });
  });

  it('apparait, s efface devant un corps cache, puis disparait ; une tour detruite laisse sa ruine', () => {
    const vie = (cartHp: number): number[] => {
      const parent = new Container();
      const b = new EventBuildings(parent, '');
      b.update(siege, [], 0);
      b.update({ ...siege, cartHp }, [], 5000);
      const plein = (parent.children[0] as Sprite).alpha;
      b.update({ ...siege, cartHp }, [300, 270], 10_000);
      const couvert = (parent.children[0] as Sprite).alpha;
      b.update(null, [], 10_016);
      b.update(null, [], 12_000);
      const apres = parent.children.length;
      b.update(null, [], 20_000);
      return [plein, couvert, apres, parent.children.length];
    };
    const [plein, couvert, ...reste] = vie(1);
    expect(plein).toBeCloseTo(1);
    expect(couvert).toBeCloseTo(0.6);
    expect(reste).toEqual([0, 0]);
    expect(vie(0.05).slice(2)).toEqual([1, 0]);
  });
});
