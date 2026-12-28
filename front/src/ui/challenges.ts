import {
  type AccountStats,
  CHALLENGES,
  type Challenge,
  isDone,
  newlyDone,
} from '@shared/challenges';

import { formatTimer } from '../render/stage';
import { iconImg } from './icons';
import { formatGold } from './portal';

/** Les records affiches, dans l'ordre : le meilleur d'une seule partie. */
const RECORDS: readonly { label: string; key: keyof AccountStats; time?: boolean }[] = [
  { label: 'Temps survécu', key: 'bestTicks', time: true },
  { label: 'Niveau', key: 'bestLevel' },
  { label: 'Ennemis abattus', key: 'bestKills' },
  { label: 'Boss abattus', key: 'bestBosses' },
  { label: 'Or emporté', key: 'bestGold' },
];
const TOTALS: readonly { label: string; key: keyof AccountStats }[] = [
  { label: 'Parties finies', key: 'runs' },
  { label: 'Parties gagnées', key: 'extractions' },
  { label: 'Ennemis abattus', key: 'kills' },
];

const format = (value: number, time?: boolean): string =>
  time ? formatTimer(value) : formatGold(value);

function line(label: string, value: string): HTMLElement {
  const row = document.createElement('div');
  row.className = 'lig';
  const b = document.createElement('b');
  b.textContent = value;
  row.append(label, b);
  return row;
}

function heading(text: string): HTMLElement {
  const h = document.createElement('h3');
  h.className = 'titre defis__titre';
  h.textContent = text;
  return h;
}

function card(c: Challenge, stats: AccountStats): HTMLElement {
  const done = isDone(c, stats);
  const value = Math.min(c.progress(stats), c.target);
  const box = document.createElement('div');
  box.className = 'fente defi';
  box.dataset.done = `${done}`;

  const name = document.createElement('h3');
  name.className = 'defi__nom';
  name.textContent = c.label;
  const prime = document.createElement('span');
  prime.className = 'row defi__prime';
  if (done) {
    prime.textContent = 'Accompli';
  } else {
    const gold = document.createElement('b');
    gold.className = 'num';
    gold.textContent = formatGold(c.gold);
    prime.append(iconImg('bonus-gold', 30, 'Prime en or'), gold);
  }
  const head = document.createElement('div');
  head.className = 'row defi__haut';
  head.append(name, prime);

  const text = document.createElement('p');
  text.className = 'defi__texte';
  text.textContent = c.text;

  const bar = document.createElement('div');
  bar.className = done ? 'jau or' : 'jau vert';
  const fill = document.createElement('i');
  fill.style.setProperty('--v', `${value / c.target}`);
  const count = document.createElement('b');
  count.className = 'ol';
  count.textContent = `${format(value, c.time)} / ${format(c.target, c.time)}`;
  bar.append(fill, count);

  box.append(head, text, bar);
  return box;
}

/** Peint l'ecran « Défis » : les records a gauche, les defis a droite. `null` : illisibles. */
export function renderChallenges(
  records: HTMLElement,
  grid: HTMLElement,
  stats: AccountStats | null,
): void {
  if (!stats) {
    records.replaceChildren('Records indisponibles pour le moment.');
    grid.replaceChildren();
    return;
  }
  const done = CHALLENGES.filter((c) => isDone(c, stats)).length;
  records.replaceChildren(
    heading('Mes records'),
    ...RECORDS.map((r) => line(r.label, format(stats[r.key], r.time))),
    heading('Depuis le début'),
    ...TOTALS.map((t) => line(t.label, format(stats[t.key]))),
    line('Défis accomplis', `${done} / ${CHALLENGES.length}`),
  );
  grid.replaceChildren(...CHALLENGES.map((c) => card(c, stats)));
}

/** Un record battu : sa cle, et sa valeur telle qu'elle s'affiche. */
export interface NewRecord {
  key: keyof AccountStats;
  value: string;
}
export interface RunNews {
  challenges: Challenge[];
  records: NewRecord[];
}

/**
 * Ce que la partie finie a change, a annoncer au bilan : les defis accomplis
 * et les records battus.
 *
 * ⚠️ **Aucun record sur la premiere partie d'un compte** : tous le seraient.
 */
export function runNews(before: AccountStats, after: AccountStats): RunNews {
  return {
    challenges: newlyDone(before, after),
    records:
      before.runs > 0
        ? RECORDS.filter((r) => after[r.key] > before[r.key]).map((r) => ({
            key: r.key,
            value: format(after[r.key], r.time),
          }))
        : [],
  };
}

/** Un defi accompli : sa medaille, son nom, sa prime. */
function doneRow(c: Challenge): HTMLElement {
  const li = document.createElement('li');
  li.className = 'accompli';
  li.title = c.text;
  const medal = document.createElement('i');
  medal.className = 'medaille';
  const name = document.createElement('span');
  name.className = 'accompli__nom';
  name.textContent = c.label;
  const prime = document.createElement('b');
  prime.className = 'num accompli__prime';
  prime.textContent = `+ ${formatGold(c.gold)}`;
  li.append(medal, name, prime, iconImg('bonus-gold', 38, 'or'));
  return li;
}

/**
 * Les annonces du bilan : une ligne par defi dans le rouleau `#summary-news`,
 * et un sceau « Nouveau record » sous chaque chiffre battu, la ou il est deja
 * ecrit (`data-record`). Les boss n'ont de chiffre a l'ecran que battus.
 */
export function paintNews(root: HTMLElement, news: RunNews): void {
  root.querySelector('.accomplis')?.replaceChildren(...news.challenges.map(doneRow));
  const title = root.querySelector('h3');
  if (title) {
    title.textContent = news.challenges.length > 1 ? 'Défis accomplis' : 'Défi accompli';
  }
  root.classList.toggle('hidden', news.challenges.length === 0);
  for (const seal of document.querySelectorAll<HTMLElement>('[data-record]')) {
    seal.classList.toggle('hidden', !news.records.some((r) => r.key === seal.dataset.record));
  }
  const bosses = news.records.find((r) => r.key === 'bestBosses');
  const count = document.getElementById('summary-bosses');
  if (count) {
    count.textContent = bosses?.value ?? '';
    count.parentElement?.classList.toggle('hidden', !bosses);
  }
}
