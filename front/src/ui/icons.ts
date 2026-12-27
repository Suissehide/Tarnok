import type { VerbKind } from '@shared/classes';
import type { Passive, PassiveKind } from '@shared/passives';
import type { BonusKind } from '@shared/shop';

import { unitSheets } from '../render/player-renderer';
import { ASSETS_BASE } from './config';

/**
 * Les images de l'interface : les icones du jeu, dessinees pour lui
 * (`assets/icons/`, dans le depot), et les portraits du pack, servis tels
 * quels sous `/tinyswords/`.
 *
 * Une icone par CHOSE — arme, element, reaction, verbe, bonus — et la meme
 * partout : au salon, a l'etal, en jeu, dans le guide.
 */
const FILES = import.meta.glob<string>('../assets/icons/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
});

/** L'adresse de l'icone `name` (`arme-3`, `re-1-2`, `bonus-echo`…). Leve si elle manque. */
export function iconUrl(name: string): string {
  const url = FILES[`../assets/icons/${name}.png`];
  if (url === undefined) {
    throw new Error(`icone absente : ${name}`);
  }
  return url;
}

/** Cote natif d'une icone, en pixels dessines. */
export const ICON_PX = 104;

/** Une icone prete a poser. Un multiple de `ICON_PX` reste en pixels francs, le reste est lisse. */
export function iconImg(name: string, size: number, alt = ''): HTMLImageElement {
  const img = document.createElement('img');
  img.src = iconUrl(name);
  img.width = size;
  img.height = size;
  img.alt = alt;
  if (size % ICON_PX === 0) {
    img.className = 'px';
  }
  return img;
}

export const weaponIcon = (weaponId: number): string => iconUrl(`arme-${weaponId}`);
export const elementIcon = (elementId: number): string => iconUrl(`el-${elementId}`);
/** Le sceau d'une reaction, par son couple d'elements. */
export const reactionIcon = (a: number, b: number): string =>
  iconUrl(`re-${Math.min(a, b)}-${Math.max(a, b)}`);
export const bonusIcon = (kind: BonusKind | PassiveKind): string => iconUrl(`bonus-${kind}`);

const VERB_ORDER: readonly VerbKind[] = ['amorce', 'rempart', 'appat', 'relais'];
export const verbIcon = (verb: VerbKind): string => iconUrl(`verbe-${VERB_ORDER.indexOf(verb)}`);

/** Les cartes dont la cle de bonus ne dit pas l'identite : deux regles, quatre pactes, l'acier. */
const PASSIVE_ICONS: Readonly<Record<string, string>> = {
  acier: 'bonus-steel',
  contagion: 'regle-contagion',
  transcendance: 'regle-transcendance',
  fournaise: 'regle-fournaise',
  'hate-funeste': 'regle-hate-funeste',
  demesure: 'regle-demesure',
  nuee: 'regle-nuee',
};

/** L'icone d'une carte de passif : la sienne, sinon celle de son bonus. */
export const passiveIcon = (passive: Passive): string =>
  iconUrl(PASSIVE_ICONS[passive.name] ?? `bonus-${passive.kind}`);

/**
 * Les portraits du pack vont par cinq, une couleur par rangee : bleu, rouge,
 * jaune, violet, noir. La rangee de chaque joueur, dans l'ordre de `UNIT_COLORS`
 * (jaune, bleu, rouge, violet).
 */
const AVATAR_ROW_OF_PLAYER = [2, 0, 1, 3] as const;
/** Le portrait de chaque classe dans sa rangee, comme `UNIT_OF_CLASS` : Archer, Warrior, Lancer, Monk. */
const AVATAR_OF_CLASS = [2, 0, 1, 3] as const;

/** Le portrait d'un joueur : la tete de son unite, dans sa couleur — le meme partout (salon, HUD, bilan). */
export const avatar = (playerId: number, classId: number): string => {
  const row = AVATAR_ROW_OF_PLAYER[(playerId - 1 + 4) % 4] ?? 0;
  const n = row * 5 + (AVATAR_OF_CLASS[classId] ?? AVATAR_OF_CLASS[0]) + 1;
  return `/tinyswords/UI%20Elements/UI%20Elements/Human%20Avatars/Avatars_${String(n).padStart(2, '0')}.png`;
};

/** Les couleurs des quatre joueurs, celles de leurs unites, eclaircies pour l'interface. */
export const PLAYER_COLORS = ['#e3c93f', '#5cb3c6', '#e2706a', '#b98acb'] as const;
/** Une forme par joueur, en plus de sa couleur : rond, losange, carre, triangle. */
export const PLAYER_SHAPES = [
  'M12 2A10 10 0 1 1 11.9 2Z',
  'M12 1L23 12 12 23 1 12Z',
  'M3 3H21V21H3Z',
  'M12 2L23 21H1Z',
] as const;
/** La couleur du petit ruban de chaque joueur (`.srib`). */
export const PLAYER_RIBBON = ['s1', 's2', 's3', 's4'] as const;

export const playerIndex = (playerId: number): number => (((playerId - 1) % 4) + 4) % 4;

/** Le jeton de forme d'un joueur, en SVG. */
export function shapeSvg(playerId: number, size: number): string {
  const i = playerIndex(playerId);
  return `<svg class="forme" width="${size}" height="${size}" viewBox="-2 -2 28 28" aria-hidden="true"><path d="${PLAYER_SHAPES[i]}" fill="${PLAYER_COLORS[i]}" stroke="#1b1a2e" stroke-width="3.4" stroke-linejoin="round"/></svg>`;
}

/** L'unite animee d'un joueur, posee par son coin haut-gauche (cadre de 192 px). */
export function unitSprite(playerId: number, classId: number): HTMLElement {
  const u = unitSheets(playerId, classId);
  const el = document.createElement('div');
  el.className = 'u';
  el.style.setProperty('--w', `${u.frame}px`);
  el.style.setProperty('--n', `${UNIT_FRAMES[classId] ?? UNIT_FRAMES[0]}`);
  el.style.setProperty('--i', `url("${ASSETS_BASE}/${u.idle}")`);
  return el;
}
/** Images de la planche au repos de chaque classe : Archer, Warrior, Lancer, Monk. */
const UNIT_FRAMES = [6, 8, 12, 6] as const;

/**
 * Un objet possede : sa silhouette et son nombre d'exemplaires, sans case —
 * l'interface de combat ne pose rien derriere.
 */
export function item(
  className: string,
  content: { src: string; count: number | null; title: string },
  size: number,
): HTMLElement {
  const box = document.createElement('span');
  box.className = `nu ${className}`.trim();
  box.title = content.title;
  const img = document.createElement('img');
  img.src = content.src;
  img.alt = content.title;
  img.width = size;
  img.height = size;
  box.append(img);
  if (content.count !== null) {
    const count = document.createElement('b');
    count.className = 'slot__count num ol';
    count.textContent = `${content.count}`;
    box.append(count);
  }
  return box;
}
