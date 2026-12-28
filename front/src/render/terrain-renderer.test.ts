import { describe, expect, it } from 'vitest';

import { covers } from './terrain-renderer';

describe('covers — un arbre s estompe au-dessus d un corps', () => {
  const arbre = { x: 500, y: 500, height: 120 };

  it('derriere le tronc ou juste devant : couvert', () => {
    expect(covers(arbre, [500, 440])).toBe(true);
    expect(covers(arbre, [530, 510])).toBe(true);
    expect(covers(arbre, [0, 0, 500, 440])).toBe(true);
  });

  it('a cote, loin devant, au-dessus de la cime, ou personne : opaque', () => {
    expect(covers(arbre, [560, 440])).toBe(false);
    expect(covers(arbre, [500, 540])).toBe(false);
    expect(covers(arbre, [500, 370])).toBe(false);
    expect(covers(arbre, [])).toBe(false);
  });
});
