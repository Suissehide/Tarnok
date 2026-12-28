import { EVENT_KIND, SCEAU_RADIUS } from '@shared/evenements';
import { describe, expect, it } from 'vitest';

import type { EventView } from '../net/client';
import { eventBrief, type GuidePlayer } from './event-guide';

const base: EventView = {
  kind: EVENT_KIND.FORGE,
  points: [{ x: 1000, y: 0 }],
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
const at = (id: number, x: number, y = 0, hp = 10): GuidePlayer => ({ id, x, y, hp });
const nom = (id: number): string => `J${id}`;

describe('la consigne d un evenement', () => {
  it('loin : ou aller et a quelle distance ; dedans : quoi faire, plus de but', () => {
    const loin = eventBrief(base, [at(1, 0)], 1, nom);
    expect(loin.tone).toBe('aller');
    expect(loin.goal).toEqual({ x: 1000, y: 0 });
    expect(loin.meters).toBe(50);
    const dedans = eventBrief(base, [at(1, 1010)], 1, nom);
    expect(dedans.tone).toBe('agir');
    expect(dedans.goal).toBeNull();
    expect(dedans.task).toBe('Reste immobile dans le cercle');
  });

  it('les sceaux : chacun est envoye vers un sceau LIBRE, le plus proche', () => {
    const sceaux = {
      ...base,
      kind: EVENT_KIND.SCEAUX,
      points: [
        { x: 400, y: 0 },
        { x: 1200, y: 0 },
      ],
    };
    const seul = eventBrief(sceaux, [at(1, 0), at(2, 9000)], 1, nom);
    expect(seul.goal).toEqual({ x: 400, y: 0 });
    // L'allie tient le plus proche : on va a l'autre.
    const pris = eventBrief(sceaux, [at(1, 0), at(2, 400 + SCEAU_RADIUS)], 1, nom);
    expect(pris.goal).toEqual({ x: 1200, y: 0 });
    expect(eventBrief(sceaux, [at(1, 400), at(2, 9000)], 1, nom).task).toContain('1 sur 2');
    expect(eventBrief(sceaux, [at(1, 400), at(2, 1200)], 1, nom).task).toContain('Tous');
  });

  it('la relique : la ramasser, la porter a l autel, ou proteger celui qui la porte', () => {
    const relique = {
      ...base,
      kind: EVENT_KIND.RELIQUE,
      points: [
        { x: 1000, y: 0 },
        { x: 3000, y: 0 },
      ],
      relic: { x: 1000, y: 0 },
    };
    const equipe = [at(1, 0), at(2, 900)];
    expect(eventBrief(relique, equipe, 1, nom).goal).toEqual({ x: 1000, y: 0 });
    const portee = { ...relique, relic: null, carrierId: 2 };
    expect(eventBrief(portee, equipe, 2, nom).goal).toEqual({ x: 3000, y: 0 });
    expect(eventBrief(portee, equipe, 1, nom).task).toBe('Rejoins J2, qui porte la relique');
  });

  it('ce qu on protege va tomber : l alerte passe devant la consigne', () => {
    const siege = { ...base, kind: EVENT_KIND.SIEGE, cartHp: 0.2 };
    expect(eventBrief(siege, [at(1, 0)], 1, nom).tone).toBe('alerte');
    expect(eventBrief({ ...siege, cartHp: 0.9 }, [at(1, 0)], 1, nom).tone).toBe('aller');
  });

  it('la nuit : hors de la lumiere, on est rappele vers le porteur', () => {
    const nuit = { ...base, kind: EVENT_KIND.NOIR, points: [], carrierId: 2 };
    const perdu = eventBrief(nuit, [at(1, 0), at(2, 2000)], 1, nom);
    expect(perdu.tone).toBe('alerte');
    expect(perdu.goal).toMatchObject({ x: 2000 });
    expect(eventBrief(nuit, [at(1, 1900), at(2, 2000)], 1, nom).goal).toBeNull();
    expect(eventBrief(nuit, [at(1, 0), at(2, 2000)], 2, nom).task).toContain('lanterne');
  });

  it('un joueur a terre garde la consigne, sans but ni distance', () => {
    const b = eventBrief(base, [at(1, 0, 0, 0)], 1, nom);
    expect(b.goal).toBeNull();
    expect(b.meters).toBeNull();
    expect(b.task).not.toBe('');
  });
});
