// @vitest-environment jsdom
import { EVENT_KIND } from '@shared/evenements';
import { describe, expect, it } from 'vitest';

import type { EventView } from '../net/client';
import { ANNOUNCE_MS, EventPanel } from './event-panel';

const convoi: EventView = {
  kind: EVENT_KIND.CONVOI,
  points: [
    { x: 1000, y: 0 },
    { x: 2500, y: 0 },
  ],
  progress: 0.4,
  secondsLeft: 32.5,
  cart: { x: 1000, y: 0 },
  cartHp: 0.7,
  solo: false,
  carrierId: 0,
  relic: null,
  startedAtMs: 0,
  targets: [],
};
const moi = [{ id: 1, x: 0, y: 0, hp: 10 }];
const nom = (): string => 'Maud';

describe('le panneau d evenement', () => {
  it('annonce en grand, puis suit en petit, puis dit le resultat', () => {
    const root = document.createElement('div');
    const p = new EventPanel(root);
    p.update(null, null, moi, 1, nom, false, 0);
    expect(root.classList.contains('hidden')).toBe(true);

    p.update(convoi, null, moi, 1, nom, false, 100);
    expect(root.classList.contains('hidden')).toBe(false);
    expect(root.dataset.mode).toBe('annonce');
    expect(root.textContent).toContain('Le convoi');
    expect(root.textContent).toContain('Récompense');
    expect(root.textContent).toContain('50 m');

    p.update(convoi, null, moi, 1, nom, false, ANNOUNCE_MS + 1);
    expect(root.dataset.mode).toBe('suivi');
    expect(root.textContent).toContain('40 %');

    p.update(null, { text: 'Le chariot est détruit', success: false }, moi, 1, nom, false, 9000);
    expect(root.dataset.mode).toBe('fin');
    expect(root.textContent).toContain('Le chariot est détruit');
  });

  it('se tait pendant un etalage', () => {
    const root = document.createElement('div');
    const p = new EventPanel(root);
    p.update(convoi, null, moi, 1, nom, true, 100);
    expect(root.classList.contains('hidden')).toBe(true);
  });
});
