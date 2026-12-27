import { describe, expect, it } from 'vitest';

import { COMBO_IDS, reactionHelp } from './combos';
import { coveredCombos, wheelSvg } from './wheel';

const team = new Map([
  [1, new Set([1, 4])],
  [2, new Set([2])],
]);

describe('la roue des reactions', () => {
  it('ne couvre une reaction que si l equipe porte ses deux elements', () => {
    const paires = coveredCombos(team).map((id) => {
      const { a, b } = reactionHelp(id);
      return [a, b].sort().join('-');
    });
    expect(paires.sort()).toEqual(['1-2', '1-4', '2-4']);
    expect(coveredCombos(new Map())).toEqual([]);
  });

  it('dessine un trait par reaction, et annonce le compte', () => {
    const svg = wheelSvg(600, team, { pick: true });
    expect(svg.match(/role="button"/g)).toHaveLength(COMBO_IDS.length);
    expect(svg).toContain('Réactions couvertes : 3 sur 15');
  });

  it('la reaction fraiche s affiche au centre, meme sans la couvrir', () => {
    expect(wheelSvg(190, new Map(), { fresh: COMBO_IDS[0] ?? 0 })).toContain('class="pulse"');
    expect(wheelSvg(190, new Map())).not.toContain('class="pulse"');
  });
});
