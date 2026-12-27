// @vitest-environment jsdom
import { ELEMENTS } from '@shared/elements';
import { describe, expect, it } from 'vitest';

import { elementBadge, elementLabel } from './element-icons';
import { elementIcon } from './icons';

describe('icones d element', () => {
  it('chaque element a une icone, toutes distinctes', () => {
    const urls = ELEMENTS.map((e) => elementIcon(e.id));
    expect(new Set(urls).size).toBe(ELEMENTS.length);
  });

  it('refuse un element inconnu', () => {
    expect(() => elementIcon(ELEMENTS.length)).toThrow();
  });

  it('le libelle est le nom capitalise', () => {
    expect(elementLabel(1)).toBe('Braise');
    expect(ELEMENTS.map((e) => elementLabel(e.id))).toContain('Vif-argent');
  });

  it('le badge porte le nom en infobulle et l icone a la taille demandee', () => {
    for (const e of ELEMENTS) {
      const badge = elementBadge(e.id, 40);
      expect(badge.classList.contains('element-badge')).toBe(true);
      expect(badge.title).toBe(elementLabel(e.id));
      expect(badge.querySelector('img')?.width).toBe(40);
    }
  });
});
