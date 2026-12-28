import type { EventView } from '../net/client';
import { EVENT_REWARD, type EventBrief, eventBrief, type GuidePlayer } from './event-guide';
import { iconImg, iconUrl } from './icons';

/**
 * L'evenement au HUD, en trois temps : l'ANNONCE (qui c'est, quoi faire, ce
 * qu'on gagne, ou aller), le SUIVI (la meme consigne en petit, a jour), puis le
 * RESULTAT. Rien derriere : du texte cerne, comme le reste du combat.
 */

/** L'annonce reste en grand ce temps-la : une phrase se lit en se battant. */
export const ANNOUNCE_MS = 6500;

type Mode = 'annonce' | 'suivi' | 'fin';

export class EventPanel {
  readonly #icon: HTMLImageElement;
  readonly #title = document.createElement('b');
  readonly #value = document.createElement('span');
  readonly #task = document.createElement('p');
  readonly #reward = document.createElement('p');
  readonly #where = document.createElement('span');
  readonly #arrow = document.createElement('i');
  readonly #meters = document.createElement('span');
  readonly #time = document.createElement('b');
  readonly #bar = gauge('jau s or');
  readonly #hp = gauge('jau s vert');

  constructor(private readonly root: HTMLElement) {
    this.#icon = iconImg('ev-0', 64);
    const badge = document.createElement('span');
    badge.className = 'evt-badge';
    badge.append(this.#icon, this.#time);
    this.#time.className = 'num ol';
    this.#title.className = 'titre ol';
    this.#value.className = 'num ol';
    this.#task.className = 'evt-task ol';
    this.#reward.className = 'evt-reward ol';
    this.#where.className = 'evt-where num ol';
    this.#where.append(this.#arrow, this.#meters);
    const head = document.createElement('span');
    head.className = 'evt-head';
    head.append(this.#title, this.#value, this.#where);
    const bars = document.createElement('span');
    bars.className = 'evt-bars';
    bars.append(this.#bar, this.#hp);
    const body = document.createElement('div');
    body.className = 'evt-body';
    body.append(head, this.#task, bars, this.#reward);
    root.replaceChildren(badge, body);
  }

  update(
    event: EventView | null,
    result: { text: string; success: boolean } | null,
    players: readonly GuidePlayer[],
    localId: number | null,
    nameOf: (id: number) => string,
    /** Un etal est ouvert : le bandeau se tait. */
    muted: boolean,
    nowMs: number,
  ): void {
    const { root } = this;
    root.classList.toggle('hidden', muted || (!event && !result));
    if (event) {
      const brief = eventBrief(event, players, localId, nameOf);
      const fresh = nowMs - event.startedAtMs < ANNOUNCE_MS;
      this.#paint(fresh ? 'annonce' : 'suivi', brief, players, localId);
    } else if (result) {
      this.#mode('fin', result.success ? 'agir' : 'alerte');
      write(this.#title, result.text);
      write(this.#task, result.success ? 'Choisis ta carte épique ou légendaire' : '');
    }
  }

  #mode(mode: Mode, tone: string): void {
    this.root.dataset.mode = mode;
    this.root.dataset.tone = tone;
  }

  #paint(mode: Mode, b: EventBrief, players: readonly GuidePlayer[], localId: number | null): void {
    this.#mode(mode, b.tone);
    const src = iconUrl(`ev-${b.kind}`);
    if (this.#icon.getAttribute('src') !== src) {
      this.#icon.src = src;
    }
    write(this.#title, b.title);
    write(this.#value, b.value);
    write(this.#task, b.task);
    write(this.#reward, EVENT_REWARD);
    write(this.#time, `${b.seconds}`);
    this.root.dataset.late = b.seconds <= 10 ? 'true' : 'false';
    this.root.style.setProperty('--t', b.time.toFixed(3));
    this.#bar.style.setProperty('--v', b.progress.toFixed(3));
    this.#hp.classList.toggle('hidden', b.hp === null);
    this.#hp.style.setProperty('--v', (b.hp ?? 0).toFixed(3));
    const me = players.find((p) => p.id === localId);
    this.#where.classList.toggle('hidden', b.meters === null);
    if (b.goal && me) {
      const a = Math.atan2(b.goal.y - me.y, b.goal.x - me.x);
      this.#arrow.style.rotate = `${Math.round((a * 180) / Math.PI)}deg`;
      write(this.#meters, `${b.meters} m`);
    }
  }
}

function gauge(className: string): HTMLElement {
  const g = document.createElement('span');
  g.className = className;
  g.append(document.createElement('i'));
  return g;
}

/** N'ecrit que ce qui change : le lecteur d'ecran relirait tout a chaque image. */
function write(node: HTMLElement, text: string): void {
  if (node.textContent !== text) {
    node.textContent = text;
  }
}
