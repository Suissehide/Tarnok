// @vitest-environment jsdom
import { CHALLENGES, STATS_ZERO } from '@shared/challenges';
import { beforeEach, describe, expect, it } from 'vitest';

import indexHtml from '../../index.html?raw';
import { paintNews, renderChallenges, runNews } from './challenges';

const byId = (id: string): HTMLElement => {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`#${id} absent de index.html`);
  }
  return node;
};

beforeEach(() => {
  document.body.innerHTML = indexHtml;
});

describe('l ecran Défis', () => {
  it('montre chaque defi, son avancement borne au seuil, et ce qui est accompli', () => {
    const stats = { ...STATS_ZERO, extractions: 3, bestTicks: 9 * 60 * 30 };
    renderChallenges(byId('records'), byId('challenges'), stats);
    const cards = [...byId('challenges').children] as HTMLElement[];
    expect(cards).toHaveLength(CHALLENGES.length);
    const at = (id: string): HTMLElement | undefined =>
      cards[CHALLENGES.findIndex((c) => c.id === id)];
    expect(at('premier-butin')?.dataset.done).toBe('true');
    expect(at('premier-butin')?.textContent).toContain('1 / 1');
    expect(at('habitues')?.dataset.done).toBe('false');
    expect(at('habitues')?.textContent).toContain('3 / 10');
    expect(at('tenir')?.textContent).toContain('9:00 / 10:00');
  });

  it('sans records lisibles, le dit au lieu d afficher des zeros', () => {
    renderChallenges(byId('records'), byId('challenges'), null);
    expect(byId('records').textContent).toContain('indisponibles');
    expect(byId('challenges').children).toHaveLength(0);
  });
});

describe('le bilan', () => {
  const avant = { ...STATS_ZERO, runs: 1, bestLevel: 5, bestKills: 100 };

  it('annonce les defis franchis et les records BATTUS, pas les egales', () => {
    const news = runNews(avant, { ...avant, runs: 2, extractions: 1, bestKills: 150 });
    expect(news.challenges.map((c) => c.id)).toEqual(['premier-butin']);
    expect(news.records).toEqual([{ key: 'bestKills', value: '150' }]);
  });

  it('ne crie pas au record sur la toute premiere partie', () => {
    expect(runNews(STATS_ZERO, { ...avant }).records).toEqual([]);
  });

  const sceaux = (): (string | undefined)[] =>
    [...document.querySelectorAll<HTMLElement>('[data-record]:not(.hidden)')].map(
      (e) => e.dataset.record,
    );

  it('une ligne par defi, un sceau sous chaque chiffre battu, et se tait sinon', () => {
    const root = byId('summary-news');
    const apres = { ...avant, runs: 2, extractions: 1, bestKills: 150, bestBosses: 4 };
    paintNews(root, runNews(avant, apres));
    expect(root.classList.contains('hidden')).toBe(false);
    expect(root.querySelectorAll('.accompli')).toHaveLength(1);
    expect(root.textContent).toContain('Défi accompli');
    expect(sceaux()).toEqual(['bestKills', 'bestBosses']);
    expect(byId('summary-bosses').textContent).toBe('4');

    paintNews(root, runNews(apres, { ...apres, runs: 3 }));
    expect(root.classList.contains('hidden')).toBe(true);
    expect(sceaux()).toEqual([]);
    expect(byId('summary-bosses').parentElement?.classList.contains('hidden')).toBe(true);
  });

  it('chaque record connu a son sceau dans la page', () => {
    const tout = {
      ...avant,
      bestTicks: 1,
      bestLevel: 9,
      bestKills: 999,
      bestBosses: 1,
      bestGold: 1,
    };
    const news = runNews(avant, tout);
    paintNews(byId('summary-news'), news);
    expect(sceaux().sort()).toEqual(news.records.map((r) => r.key).sort());
  });
});
