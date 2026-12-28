import { classOf } from '@shared/classes';
import { WIPE_GOLD_KEPT } from '@shared/constants';
import type { Loadout } from '@shared/loadout';
import { PASSIVES } from '@shared/passives';
import { packElementPair, VOTE_CHOICE } from '@shared/protocol';

import type { RunOverSummary } from '../net/client';
import { formatSummary } from '../render/stage';
import { COMBO_IDS, reactionHelp } from './combos';
import { ASSETS_BASE } from './config';
import { passiveTitle } from './draft';
import { paintWeapons } from './hud';
import {
  avatar,
  item,
  PLAYER_RIBBON,
  passiveIcon,
  playerIndex,
  shapeSvg,
  unitSprite,
} from './icons';
import { formatGold } from './portal';
import { paintScene } from './scenes';
import { wheelSvg } from './wheel';

/** Les cases de l'ecran de fin de run, cherchees une fois par `main.ts`. */
export interface SummaryElements {
  root: HTMLElement;
  title: HTMLElement;
  time: HTMLElement;
  level: HTMLElement;
  kills: HTMLElement;
  reactions: HTMLElement;
  gold: HTMLElement;
  goldLabel: HTMLElement;
  /** Le decor (`ui/scenes.ts`), les figurants poses dessus. */
  scene: HTMLCanvasElement;
  actors: HTMLElement;
  /** Une fiche par joueur. */
  players: HTMLElement;
  /** La roue des reactions jouees. */
  wheel: HTMLElement;
  /** Le texte du bouton qui relance une partie. */
  replay: HTMLElement;
}

/** Un joueur au bilan : qui il est, et l'arsenal avec lequel il finit. */
export interface SummaryPlayer {
  id: number;
  classId: number;
  name: string;
  loadout: Loadout;
}

/**
 * Ce que la fin de run doit dire. **Deux fins, un seul ecran** : l'equipe a vote « partir » au dernier portail — extraction reussie,
 * l'or est acquis (`portalGold`, multiplicateur compris) — ou elle est tombee,
 * et seule la part que l'effacement laisse part sur les comptes.
 *
 * ⚠️ **`gold` est la cagnotte AVANT l'effacement** : `RUN_OVER` arrive avant
 * le snapshot qui porte l'or efface. On applique donc ici la meme regle que
 * `Room#checkRunOver` : a la defaite, l'ecran dit ce qui est PERDU.
 *
 * Le bonus « Fortune » de chacun s'ajoute ensuite, au versement (`Session`),
 * il n'est pas compte ici.
 */
export function summaryTone(
  decision: number | null,
  portalGold: number,
  gold: number,
): { victory: boolean; title: string; goldLabel: string; gold: number } {
  if (decision === VOTE_CHOICE.LEAVE) {
    return {
      victory: true,
      title: 'L’or est à vous',
      goldLabel: 'Or sécurisé',
      gold: portalGold,
    };
  }
  // ponytail: la part gardee (`WIPE_GOLD_KEPT` > 0) ne s'affiche pas, une
  // seconde ligne « Or sécurisé » le jour ou ce reglage quitte 0.
  return {
    victory: false,
    title: 'La horde a tenu l’île',
    goldLabel: 'Or perdu',
    gold: gold - Math.round(gold * WIPE_GOLD_KEPT),
  };
}

/**
 * Peint la fin de partie : le decor (la nuit et la horde, ou le jour et le
 * coffre), le ruban, les chiffres de l'equipe, une fiche par joueur, l'or.
 *
 * `reactions` : combien de fois chaque couple d'elements a reagi
 * (`GameClient.reactionTally`).
 */
export function paintSummary(
  el: SummaryElements,
  result: RunOverSummary,
  tone: ReturnType<typeof summaryTone>,
  players: readonly SummaryPlayer[],
  reactions: ReadonlyMap<number, number>,
): void {
  const info = formatSummary(result);
  el.root.dataset.victory = `${tone.victory}`;
  void paintScene(el.scene, tone.victory ? 'victoire' : 'defaite');
  el.actors.replaceChildren(...(tone.victory ? [chest(), ...heroes(players)] : horde()));
  const titre = document.createElement('span');
  titre.className = 'ol';
  titre.textContent = tone.title;
  el.title.replaceChildren(titre);
  el.title.classList.toggle('rib-r', !tone.victory);
  el.title.classList.toggle('rib-j', tone.victory);
  el.time.textContent = info.time;
  const total = [...reactions.values()].reduce((a, b) => a + b, 0);
  countUp(el.level, info.level);
  countUp(el.kills, info.kills);
  countUp(el.reactions, total);
  el.goldLabel.textContent = tone.goldLabel;
  el.replay.textContent = players.length > 1 ? 'Rejouer ensemble' : 'Rejouer';
  countUp(el.gold, tone.gold, tone.victory ? '+ ' : '− ');
  el.players.replaceChildren(...players.map((p, i) => sheet(p, i)));
  el.wheel.innerHTML = wheelSvg(150, playedTeam(reactions), {
    node: 34,
    width: 4,
    pips: false,
    back: 1,
  });
  el.root.classList.remove('hidden');
}

/** La roue du bilan montre les reactions JOUEES : une equipe d'elements par couple. */
function playedTeam(reactions: ReadonlyMap<number, number>): ReadonlyMap<number, Set<number>> {
  const elements = new Set<number>();
  for (const id of COMBO_IDS) {
    const { a, b } = reactionHelp(id);
    if (reactions.has(packElementPair(a, b))) {
      elements.add(a).add(b);
    }
  }
  return new Map([[1, elements]]);
}

/** Une fiche de joueur : portrait, nom, classe, armes et leurs exemplaires. */
function sheet(p: SummaryPlayer, index: number): HTMLElement {
  const fiche = document.createElement('div');
  fiche.className = 'rouleau deroule fiche';
  fiche.style.setProperty('--d', `${0.35 + index * 0.16}s`);
  const tete = document.createElement('img');
  tete.className = 'fiche__tete';
  tete.src = avatar(p.id, p.classId);
  tete.alt = '';
  const ruban = document.createElement('div');
  ruban.className = `srib ${PLAYER_RIBBON[playerIndex(p.id)] ?? ''}`;
  const nom = document.createElement('span');
  nom.className = 'ol row';
  nom.innerHTML = shapeSvg(p.id, 26);
  nom.append(p.name);
  ruban.append(nom);
  const classe = document.createElement('b');
  classe.className = 'fiche__classe';
  classe.textContent = classOf(p.classId)?.label ?? '';
  const armes = document.createElement('div');
  armes.className = 'row fiche__armes';
  paintWeapons(armes, p.loadout, 60);
  const bonus = document.createElement('div');
  bonus.className = 'row fiche__bonus';
  for (const passive of PASSIVES) {
    const n = p.loadout.stacksOf(passive.id);
    if (n > 0) {
      bonus.append(
        item('', { src: passiveIcon(passive), count: n, title: passiveTitle(passive, n) }, 40),
      );
    }
  }
  fiche.append(tete, ruban, classe, armes, bonus);
  return fiche;
}

/** Le coffre de l'equipe, ouvert au sommet (`tools/gen_chest.py`). */
function chest(): HTMLElement {
  const c = document.createElement('div');
  c.className = 'coffre';
  return c;
}

/** A l'extraction, l'equipe salue autour du coffre. */
const HERO_X = [650, 1078, 540, 1188] as const;
function heroes(players: readonly SummaryPlayer[]): HTMLElement[] {
  return players.map((p, i) => {
    const u = unitSprite(p.id, p.classId);
    u.style.left = `${HERO_X[i % HERO_X.length]}px`;
    u.style.top = '250px';
    return u;
  });
}

/** A la defaite, la horde tient les marches : `[planche, x, y, sens]`. */
const HORDE = [
  ['Torch%20Goblin/Torch%20Goblin_Run.png', 560, 250, 1],
  ['Skull/Skull_Run.png', 200, 330, 1],
  ['Gnome/Gnome_Run.png', 700, 262, 1],
  ['Torch%20Goblin/Torch%20Goblin_Run.png', 1180, 250, -1],
  ['Skull/Skull_Run.png', 1010, 262, -1],
  ['Gnome/Gnome_Run.png', 90, 200, 1],
  ['Torch%20Goblin/Torch%20Goblin_Run.png', 1680, 360, -1],
] as const;
function horde(): HTMLElement[] {
  return HORDE.map(([file, x, y, side], i) => {
    const m = document.createElement('div');
    m.className = 'u';
    m.style.cssText = `--n:6;--d:.8s;left:${x}px;top:${y}px;scale:${side} 1;animation-delay:-${(i * 0.17).toFixed(2)}s`;
    m.style.setProperty('--i', `url("${ASSETS_BASE}/Monsters/${file}")`);
    return m;
  });
}

/** Les chiffres montent en douze paliers, une fois ; tout de suite si l'on refuse les animations. */
const COUNT_STEPS = 12;
function countUp(root: HTMLElement, value: number, prefix = ''): void {
  const write = (v: number): void => {
    root.textContent = `${prefix}${formatGold(v)}`;
  };
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches !== false) {
    write(value);
    return;
  }
  let k = 0;
  const tick = (): void => {
    write((value * k) / COUNT_STEPS);
    if (k++ < COUNT_STEPS) {
      window.setTimeout(tick, 50);
    }
  };
  tick();
}
