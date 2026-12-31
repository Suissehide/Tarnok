import { ASSETS_BASE } from '../../ui/config';

/**
 * Fumees, flammes, explosions et sorts : les feuilles d'effets du pack,
 * reteintes sur la rampe de chaque matiere.
 *
 * ⚠️ **Reteintes AU CHARGEMENT, jamais dans le depot** : une feuille reteinte
 * reste une image du pack, et le depot est public. Sans le pack, il manque les
 * fumees ; les formes dessinees (`armes.webp`) restent.
 */

/** `[fichier, cote d'une image, nombre d'images, palette source]`. Une palette vide : la feuille garde ses couleurs. */
const FIRE = ['ffffff', 'ffdc00', 'cf8935', '955c3c', '484444'];
const DUST = ['ffffff', 'ced9e0', 'a7abb4', '7c7c86'];
const WATER = ['c6f0db', '67c8b2', '', '458597'];
const SPELL = ['ffffff', 'fdb2fc', 'a479cd'];
export const SHEETS = {
  e1: ['Particle%20FX/Explosion_01', 192, 8, FIRE],
  e2: ['Particle%20FX/Explosion_02', 192, 10, FIRE],
  f1: ['Particle%20FX/Fire_01', 64, 8, FIRE],
  f2: ['Particle%20FX/Fire_02', 64, 10, FIRE],
  f3: ['Particle%20FX/Fire_03', 64, 12, FIRE],
  d1: ['Particle%20FX/Dust_01', 64, 8, DUST],
  d2: ['Particle%20FX/Dust_02', 64, 10, DUST],
  w: ['Particle%20FX/Water%20Splash', 192, 9, WATER],
  /** Le feu qui brule sur place. */
  feu: ['Effects/Fire/Fire', 128, 7, ['ffffff', 'ffe325', 'd08c41', 'b16c4d', '161c2e']],
  boum: [
    'Effects/Explosion/Explosions',
    192,
    9,
    ['ffffff', 'f4e341', 'c38759', '846357', '394243'],
  ],
  /** Le crane que laisse un chevalier. */
  mort: ['Factions/Knights/Troops/Dead/Dead', 128, 14, []],
  magie: ['Monsters/Hex%20Shaman/Hex%20Shaman_Explosion', 128, 9, SPELL],
  nova: [
    'Monsters/Extra/Hex%20Shaman%20Transformation%20Spell/Hex%20Shaman_Explosion%20Spell',
    192,
    10,
    SPELL,
  ],
  /** Le cercle et les croix du moine. */
  soin: [
    'Units/Purple%20Units/Monk/Heal_Effect',
    192,
    11,
    ['ffffff', 'b8ff00', '82d259', '385655'],
  ],
} as const satisfies Record<string, readonly [string, number, number, readonly string[]]>;
export type Sheet = keyof typeof SHEETS;

/** Le coin d'une image dans sa feuille : une seule (`mort`) tient sur deux rangs. */
export const cellOf = (sheet: Sheet, frame: number): readonly [number, number] => {
  const side = SHEETS[sheet][1];
  const perRow = sheet === 'mort' ? 7 : 99;
  return [(frame % perRow) * side, Math.floor(frame / perRow) * side];
};

/** Quatre tons par matiere : eclat, clair, corps, ombre. */
export const RAMPS = {
  acier: ['ffffff', 'dfe8f0', '9fb2c4', '566580'],
  neutre: ['ffffff', 'f7e3b0', 'e0a84a', '8a5a2e'],
  sang: ['ffe3ea', 'ff7a9c', 'e0315f', '7d1840'],
  violet: ['ffffff', 'd9c2ff', '9a5cff', '4f2c9c'],
  rose: ['ffffff', 'ffb8ea', 'f04fc0', '8c2478'],
  braise: ['fff6c8', 'ffc53a', 'ff7a3c', 'b32d1c'],
  givre: ['ffffff', 'c6f3ff', '7ad8ff', '2f74c4'],
  foudre: ['ffffff', 'fff7a0', 'f3e94b', 'c78a1a'],
  poix: ['e8a848', '8a5428', '53331d', '2b1c14'],
  /** La fumee d'encens : la poix qui brule, claire sur l'herbe. */
  encens: ['fff0c0', 'f2b550', 'b8742f', '5a3320'],
  chaux: ['ffffff', 'f7f1e0', 'e8dcc0', 'ab946e'],
  vif: ['ffffff', 'e2dfff', 'b9b4ff', '6a61b8'],
  suie: ['8d8a94', '5d5b68', '44424f', '2c2a38'],
  fumee: ['f4f1ea', 'cfcbc6', '8d8a94', '4a4857'],
  vert: ['ffffff', 'd2f7a6', '7fd069', '2f7d5a'],
  or: ['fffbe0', 'ffe27a', 'e9b44c', '96622a'],
} as const satisfies Record<string, readonly string[]>;
export type Ramp = keyof typeof RAMPS;

export const tone = (ramp: Ramp, i: 0 | 1 | 2 | 3): number => Number.parseInt(RAMPS[ramp][i], 16);

const rgb = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex, 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};

const sources = new Map<Sheet, HTMLImageElement>();
const tinted = new Map<string, HTMLCanvasElement>();

/** Charge les feuilles. Une feuille absente ne bloque pas les autres. */
export async function loadParticles(): Promise<void> {
  await Promise.all(
    (Object.keys(SHEETS) as Sheet[]).map(async (name) => {
      if (sources.has(name)) {
        return;
      }
      const img = new Image();
      img.src = `${ASSETS_BASE}/${SHEETS[name][0]}.png`;
      try {
        await img.decode();
        sources.set(name, img);
      } catch {
        console.warn(`[effets] feuille ${SHEETS[name][0]} indisponible`);
      }
    }),
  );
}

/** Une feuille a la rampe voulue, cuite a la premiere demande ; `null` si elle manque. */
export function tintedSheet(name: Sheet, ramp: Ramp): HTMLCanvasElement | null {
  const key = `${name}/${ramp}`;
  const done = tinted.get(key);
  if (done) {
    return done;
  }
  const img = sources.get(name);
  if (!img) {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const g = canvas.getContext('2d');
  if (!g) {
    return null;
  }
  g.drawImage(img, 0, 0);
  if (SHEETS[name][3].length === 0) {
    tinted.set(key, canvas);
    return canvas;
  }
  const data = g.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  const from = SHEETS[name][3].map((h) => (h ? rgb(h) : null));
  const dark = rgb(RAMPS[ramp][3]);
  const soot: [number, number, number] =
    ramp === 'braise' || ramp === 'neutre' || ramp === 'or'
      ? rgb('484444')
      : [dark[0] >> 1, dark[1] >> 1, dark[2] >> 1];
  const to = [...RAMPS[ramp].map(rgb), soot];
  // Les feuilles n'ont qu'une poignee de couleurs : une reponse par couleur.
  const seen = new Map<number, number>();
  for (let i = 0; i < px.length; i += 4) {
    if ((px[i + 3] ?? 0) <= 100) {
      px[i + 3] = 0;
      continue;
    }
    const [r = 0, v = 0, b = 0] = [px[i], px[i + 1], px[i + 2]];
    const id = (r << 16) | (v << 8) | b;
    let best = seen.get(id);
    if (best === undefined) {
      best = 0;
      let bd = Number.POSITIVE_INFINITY;
      for (const [j, c] of from.entries()) {
        const d = c ? Math.abs(c[0] - r) + Math.abs(c[1] - v) + Math.abs(c[2] - b) : bd;
        if (d < bd) {
          bd = d;
          best = j;
        }
      }
      seen.set(id, best);
    }
    const c = to[best] ?? dark;
    px[i] = c[0];
    px[i + 1] = c[1];
    px[i + 2] = c[2];
    px[i + 3] = 255;
  }
  g.putImageData(data, 0, 0);
  tinted.set(key, canvas);
  return canvas;
}
