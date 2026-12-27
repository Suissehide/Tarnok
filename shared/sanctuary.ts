import { FLOWFIELD_CELL, MAP_SIZE, TICK_HZ } from './constants';

/**
 * Le monastere du centre : un joueur entame qui entre dans son cercle soigne
 * toute l'equipe presente, puis le batiment se repose. Molettes de playtest.
 */
export const SANCTUARY_COOLDOWN_TICKS = 45 * TICK_HZ;
/** Part des PV maximum rendue a chacun dans le cercle. */
export const SANCTUARY_HEAL_RATIO = 0.5;
/** Il attend un joueur sous cette part de ses PV : une egratignure ne le vide pas. */
export const SANCTUARY_HP_RATIO = 0.8;
export const SANCTUARY_RADIUS = 150;

/** Les deux cellules que ses murs ferment, sur une carte de `cols` x `rows`. */
export function sanctuaryCells(cols: number, rows: number): readonly [number, number] {
  const i = (Math.floor(rows / 2) - 3) * cols + Math.floor(cols / 2);
  return [i - 1, i];
}

const MIDDLE = Math.floor(Math.ceil(MAP_SIZE / FLOWFIELD_CELL) / 2);
/** Son pied, en px monde : le centre du cercle. */
export const SANCTUARY = {
  x: MIDDLE * FLOWFIELD_CELL,
  y: (MIDDLE - 2) * FLOWFIELD_CELL,
} as const;

export const nearSanctuary = (x: number, y: number): boolean =>
  (x - SANCTUARY.x) ** 2 + (y - SANCTUARY.y) ** 2 <= SANCTUARY_RADIUS ** 2;
