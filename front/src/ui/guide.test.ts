// @vitest-environment jsdom
import { CLASSES } from '@shared/classes';
import { PASSIVES, passiveOf } from '@shared/passives';
import { WEAPONS, weaponOf } from '@shared/weapons';
import { describe, expect, it } from 'vitest';

// `?raw` de Vite, comme `shop.test.ts` : le vrai `index.html` entre dans le
// bundle de test, donc c'est le CABLAGE qu'on verifie (les `id` et les
// `data-panel` que `guide.ts` cherche existent reellement) et pas seulement la
// logique d'affichage.
import indexHtml from '../../index.html?raw';
import { COMBO_IDS } from './combos';
import { BONUS_PER_PAGE, bonusPages, GUIDE_FIRST_TAB, weaponTraits, wireGuide } from './guide';

function ecran(): HTMLElement {
  document.body.innerHTML = indexHtml;
  const root = document.querySelector<HTMLElement>('#guide-screen');
  if (!root) {
    throw new Error('#guide-screen absent de index.html');
  }
  wireGuide(root);
  return root;
}

describe('le Guide', () => {
  it('cable les cinq panneaux du HTML, et ouvre les bases', () => {
    const root = ecran();
    const panneaux = [...root.querySelectorAll<HTMLElement>('[data-panel]')];
    expect(panneaux.map((p) => p.dataset.panel)).toEqual([
      'bases',
      'armes',
      'passifs',
      'combinaisons',
      'classes',
    ]);
    // Un onglet par panneau, ni plus ni moins : un onglet orphelin n'ouvrirait rien.
    expect([...root.querySelectorAll<HTMLElement>('[data-tab]')].map((b) => b.dataset.tab)).toEqual(
      panneaux.map((p) => p.dataset.panel),
    );
    for (const p of panneaux) {
      expect(p.classList.contains('hidden')).toBe(p.dataset.panel !== GUIDE_FIRST_TAB);
    }
  });

  it('montre TOUT le catalogue : chaque arme, chaque passif, chaque combinaison, chaque classe', () => {
    const root = ecran();
    const ids = (sel: string, attr: string): string[] =>
      [...root.querySelectorAll<HTMLElement>(sel)].map((e) => e.dataset[attr] ?? '');
    expect(new Set(ids('#guide-weapons [data-weapon-id]', 'weaponId'))).toEqual(
      new Set(WEAPONS.map((w) => String(w.id))),
    );
    expect(new Set(ids('#guide-passives [data-passive-id]', 'passiveId'))).toEqual(
      new Set(PASSIVES.map((p) => String(p.id))),
    );
    // Les quinze reactions, plus la ligne du neutre.
    expect(ids('#guide-combos [data-reaction]', 'reaction')).toEqual([
      ...COMBO_IDS.map(String),
      'neutre',
    ]);
    expect(new Set(ids('#guide-classes [data-classe]', 'classe'))).toEqual(
      new Set(CLASSES.map((c) => String(c.id))),
    );
  });

  it('aucune entree vide : un intitule et au moins une ligne de fond partout', () => {
    const root = ecran();
    const entrees = [...root.querySelectorAll<HTMLElement>('.guide-entry')];
    expect(entrees.length).toBeGreaterThan(0);
    for (const e of entrees) {
      expect(e.querySelector('.guide-entry__head')?.textContent?.trim()).toBeTruthy();
      expect(e.querySelectorAll('.guide-entry__line').length).toBeGreaterThan(0);
      for (const ligne of e.querySelectorAll('.guide-entry__line')) {
        expect(ligne.textContent?.trim()).toBeTruthy();
      }
    }
  });

  /**
   * ⚠️ **Le reglage du catalogue doit traverser jusqu'a l'ecran** : les
   * degats affiches sortent de la table, jamais d'une recopie.
   */
  it('les degats affiches sont ceux de la table, arme par arme', () => {
    const root = ecran();
    for (const w of WEAPONS) {
      const entree = root.querySelector<HTMLElement>(`[data-weapon-id="${w.id}"]`);
      expect(entree?.textContent).toContain(`${w.damage} dégâts`);
      expect(entree?.textContent).toContain(w.name);
    }
  });

  /**
   * Pour un halo, un faisceau ou une invocation, `blastRadius` est la
   * PORTEE : « explose » le dirait projectile alors que rien ne part.
   */
  it('seul un tir peut annoncer une explosion', () => {
    for (const w of WEAPONS) {
      if (w.kind !== 'tir') {
        expect(weaponTraits(w).join(' ')).not.toContain('Explose');
      }
    }
    const grenade = WEAPONS.find((w) => w.kind === 'tir' && w.blastRadius > 0);
    expect(grenade).toBeDefined();
    expect(weaponTraits(weaponOf(grenade?.id ?? 0)).join(' ')).toContain('Explose');
  });
});

describe('les pages de bonus', () => {
  it('chaque bonus est sur UNE page, et aucune page ne deborde', () => {
    const pages = bonusPages();
    const ids = pages.flatMap((p) => p.passives.map((x) => x.id));
    expect([...ids].sort((a, b) => a - b)).toEqual(PASSIVES.map((p) => p.id));
    for (const p of pages) {
      expect(p.passives.length).toBeLessThanOrEqual(BONUS_PER_PAGE);
    }
  });

  it('un theme trop long se coupe en pages numerotees', () => {
    const copies = Array.from({ length: BONUS_PER_PAGE + 1 }, (_, id) => ({ ...passiveOf(0), id }));
    expect(bonusPages(copies).map((p) => [p.title, p.passives.length])).toEqual([
      ['Survie et ramassage 1', BONUS_PER_PAGE],
      ['Survie et ramassage 2', 1],
    ]);
  });

  it('une legendaire dit toujours son cout, par un malus ou par sa regle', () => {
    for (const p of PASSIVES.filter((x) => x.tier === 'legendaire')) {
      expect(p.malus ?? p.rule).toBeTruthy();
    }
  });

  it('les fleches tournent les pages, seulement quand l onglet est ouvert', () => {
    const root = ecran();
    const titre = (): string =>
      root.querySelector('.guide-page:not(.hidden) h2')?.textContent ?? '';
    const touche = (key: string): boolean =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key }));
    root.classList.remove('hidden');
    touche('ArrowRight');
    expect(titre()).toBe('Attaque');
    root.querySelector<HTMLElement>('[data-tab="passifs"]')?.click();
    touche('ArrowRight');
    expect(titre()).toBe('Survie et ramassage');
    root.querySelector<HTMLElement>('[aria-label="Page précédente"]')?.click();
    touche('ArrowLeft');
    expect(titre()).toBe('Légendaires');
    expect(root.querySelector('.guide-pages [aria-pressed="true"]')?.textContent).toBe(
      'Légendaires',
    );
  });
});
