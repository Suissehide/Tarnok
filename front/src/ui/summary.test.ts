// @vitest-environment jsdom
import { WIPE_GOLD_KEPT } from '@shared/constants';
import { Loadout } from '@shared/loadout';
import { VOTE_CHOICE } from '@shared/protocol';
import { describe, expect, it } from 'vitest';

import indexHtml from '../../index.html?raw';
import { paintSummary, summaryTone } from './summary';

describe('summaryTone : deux fins, un ecran', () => {
  it('un depart vote est une extraction, et l or acquis est celui du portail', () => {
    expect(summaryTone(VOTE_CHOICE.LEAVE, 900, 300)).toEqual({
      victory: true,
      title: 'L’or est à vous',
      goldLabel: 'Or sécurisé',
      gold: 900,
    });
  });

  it('sans depart (aucun portail, ou « rester » puis effacement), c est une defaite', () => {
    expect(summaryTone(null, 0, 0).victory).toBe(false);
    const reste = summaryTone(VOTE_CHOICE.STAY, 900, 12);
    expect(reste.victory).toBe(false);
  });

  it('a la defaite, l ecran dit l or PERDU, pas une cagnotte securisee', () => {
    // `RUN_OVER` arrive AVANT le snapshot qui porte l'or efface : `gold` est
    // encore la cagnotte entiere.
    const perdu = 1200 - Math.round(1200 * WIPE_GOLD_KEPT);
    expect(summaryTone(null, 0, 1200)).toMatchObject({ goldLabel: 'Or perdu', gold: perdu });
    expect(summaryTone(VOTE_CHOICE.STAY, 900, 1200)).toMatchObject({
      goldLabel: 'Or perdu',
      gold: perdu,
    });
  });
});

describe('le cablage du bilan vers index.html', () => {
  it('trouve les deux boutons que main.ts branche : menu principal et rejouer ensemble', () => {
    document.body.innerHTML = indexHtml;
    for (const id of ['summary-restart', 'summary-replay', 'summary-players']) {
      expect(document.getElementById(id), id).not.toBeNull();
    }
  });

  it('« Rejouer ensemble » a plusieurs, « Rejouer » seul', () => {
    document.body.innerHTML = indexHtml;
    const el = (id: string): HTMLElement => {
      const found = document.getElementById(id);
      if (!found) {
        throw new Error(id);
      }
      return found;
    };
    const elements = {
      root: el('summary'),
      title: el('summary-title'),
      time: el('summary-time'),
      level: el('summary-level'),
      kills: el('summary-kills'),
      reactions: el('summary-reactions'),
      gold: el('summary-gold'),
      goldLabel: el('summary-gold-label'),
      scene: document.createElement('canvas'),
      actors: el('summary-actors'),
      players: el('summary-players'),
      wheel: el('summary-wheel'),
      replay: el('summary-replay-label'),
    };
    const joueur = (id: number) => ({ id, classId: 0, name: `J${id}`, loadout: new Loadout() });
    const texte = (n: number): string | null => {
      const joueurs = Array.from({ length: n }, (_, i) => joueur(i + 1));
      const fin = { survivedTicks: 300, level: 2, kills: 5 };
      paintSummary(elements, fin, summaryTone(null, 0, 0), joueurs, new Map());
      return el('summary-replay').textContent;
    };
    expect(texte(2)).toBe('Rejouer ensemble');
    expect(texte(1)).toBe('Rejouer');
  });
});
