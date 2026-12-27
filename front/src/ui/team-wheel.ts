import { ELEMENT } from '@shared/elements';
import { REACTION, reactionForPair } from '@shared/reactions';
import { weaponOf } from '@shared/weapons';

import { reactionHelp } from './combos';
import { type Team, wheelSvg } from './wheel';

/** Combien de temps une reaction reste nommee sous la roue du HUD. */
export const FRESH_MS = 1400;

/** Qui porte quels elements, d'apres les armes tenues. */
export function teamOf(
  players: readonly number[],
  weaponsOf: (playerId: number) => Iterable<number>,
): Team {
  return new Map(
    players.map((id) => {
      const elements = new Set([...weaponsOf(id)].map((w) => weaponOf(w).element));
      elements.delete(ELEMENT.NEUTRE);
      return [id, elements];
    }),
  );
}

/** La reaction a nommer en ce moment, ou `null`. Une paire sans effet propre est le Choc thermique. */
export function freshReaction(
  last: { pair: number; atMs: number } | null,
  nowMs: number,
): number | null {
  if (!last || nowMs - last.atMs > FRESH_MS) {
    return null;
  }
  return reactionForPair(last.pair)?.id ?? REACTION.AUCUNE;
}

/** Repeint la petite roue du HUD, seulement si l'equipe ou la reaction change. */
export function paintWheel(
  el: { wheel: HTMLElement; name: HTMLElement },
  team: Team,
  fresh: number | null,
): void {
  const key = `${[...team].map(([id, s]) => `${id}:${[...s].sort().join('')}`).join()}/${fresh}`;
  if (el.wheel.dataset.key === key) {
    return;
  }
  el.wheel.dataset.key = key;
  el.wheel.innerHTML = wheelSvg(190, team, { node: 38, fresh, back: 0.5 });
  el.name.textContent = fresh === null ? '' : reactionHelp(fresh).title;
}
