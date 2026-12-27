import { describe, expect, it } from 'vitest';

import { CHALLENGES, foldRun, isDone, newlyDone, type RunFacts, STATS_ZERO } from './challenges';
import { CLASSES } from './classes';
import { REACTION_DEFS } from './reactions';

const RUN: RunFacts = {
  ticks: 900,
  level: 4,
  kills: 120,
  bosses: 1,
  gold: 0,
  extracted: false,
  pairs: 2,
  shared: 7,
  stays: 1,
  players: 4,
};

describe('foldRun', () => {
  it('un effacement compte la run et ses records, rien de ce qui demande de partir', () => {
    const s = foldRun(STATS_ZERO, RUN, 2);
    expect(s).toMatchObject({ runs: 1, kills: 120, bestTicks: 900, bestLevel: 4, bestShared: 7 });
    expect(s).toMatchObject({ extractions: 0, bestStays: 0, bestTeam: 0, classes: 0 });
  });

  it('un record ne baisse jamais, un total monte toujours', () => {
    const haut = foldRun(STATS_ZERO, { ...RUN, extracted: true, gold: 500 }, 0);
    const apres = foldRun(haut, { ...RUN, kills: 5, ticks: 10, extracted: true, gold: 100 }, 0);
    expect(apres).toMatchObject({ bestKills: 120, bestTicks: 900, bestGold: 500 });
    expect(apres).toMatchObject({ runs: 2, kills: 125, extractions: 2 });
  });
});

describe('CHALLENGES', () => {
  it('identifiants uniques, et aucun defi deja fait sur un compte neuf', () => {
    expect(new Set(CHALLENGES.map((c) => c.id)).size).toBe(CHALLENGES.length);
    expect(CHALLENGES.filter((c) => isDone(c, STATS_ZERO))).toEqual([]);
  });

  it('« Quatre métiers » demande une extraction avec CHAQUE classe', () => {
    let s = { ...STATS_ZERO };
    for (const c of CLASSES) {
      const avant = s;
      s = foldRun(s, { ...RUN, extracted: true }, c.id);
      // Rejouer la meme classe n'avance pas.
      expect(foldRun(s, { ...RUN, extracted: true }, c.id).classes).toBe(s.classes);
      const franchi = newlyDone(avant, s).some((d) => d.id === 'quatre-metiers');
      expect(franchi).toBe(c === CLASSES.at(-1));
    }
  });

  it('un defi franchi ne l est qu une fois', () => {
    const run = { ...RUN, extracted: true };
    const un = foldRun(STATS_ZERO, run, 0);
    expect(newlyDone(STATS_ZERO, un).map((c) => c.id)).toContain('premier-butin');
    expect(newlyDone(un, foldRun(un, run, 0))).toEqual([]);
  });

  it('« Le grand tableau » suit le nombre de reactions (le Choc thermique est hors table)', () => {
    const tableau = CHALLENGES.find((c) => c.id === 'grand-tableau');
    expect(tableau?.target).toBe(REACTION_DEFS.length + 1);
  });
});
