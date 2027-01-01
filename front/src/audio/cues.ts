/** Les effets sonores : ce que chacun joue sur l'orchestre (`band.ts`). */

import type { Cue } from './audio';
import type { Band } from './band';

/** Re mineur pentatonique : une note d'XP tombe juste sur toutes les musiques. */
const PENTATONIC = [74, 77, 79, 81, 84, 86, 89, 91, 93] as const;

/**
 * Un choc : une peau qui tombe de `from` a `to` Hz, un frottement, et parfois un
 * second choc ou un tintement. Durees en secondes.
 */
interface Impact {
  thud: readonly [from: number, to: number, dur: number, gain: number];
  hiss: readonly [from: number, to: number, dur: number, gain: number];
  /** Second choc, plus faible : [retard, hauteur de depart, hauteur d'arrivee]. */
  echo?: readonly [at: number, from: number, to: number];
  /** Tintement de lame : note MIDI. */
  ring?: number;
}

/** Les coups portes. Brefs et mats : c'est le son le plus frequent du jeu. */
const HITS: readonly Impact[] = [
  // Une claque sur du cuir.
  { thud: [420, 180, 0.07, 0.15], hiss: [2600, 1200, 0.05, 0.18] },
  // Un coup sourd, dans le gras.
  { thud: [230, 95, 0.1, 0.22], hiss: [900, 500, 0.05, 0.14] },
  // Du bois sec.
  { thud: [760, 430, 0.05, 0.13], hiss: [1700, 1300, 0.03, 0.12] },
  // Une lame qui entaille.
  { thud: [330, 160, 0.05, 0.1], hiss: [3400, 5600, 0.08, 0.17] },
  // Une lame qui touche du fer.
  { thud: [380, 210, 0.05, 0.12], hiss: [4200, 3000, 0.03, 0.12], ring: 95 },
  // Deux chocs serres.
  { thud: [480, 220, 0.05, 0.12], hiss: [2000, 900, 0.04, 0.13], echo: [0.035, 300, 140] },
];

/** Les morts. Plus graves et plus longues qu'un coup : on doit les distinguer. */
const KILLS: readonly Impact[] = [
  // La chute d'un corps.
  { thud: [240, 70, 0.16, 0.28], hiss: [1400, 350, 0.14, 0.16] },
  // Un corps lourd, qui rebondit.
  { thud: [170, 52, 0.2, 0.34], hiss: [700, 220, 0.16, 0.18], echo: [0.1, 130, 60] },
  // Un craquement d'os.
  { thud: [520, 120, 0.1, 0.22], hiss: [2400, 700, 0.07, 0.2], echo: [0.05, 640, 260] },
  // Un eclatement mouille, dont le souffle descend puis s'etale.
  { thud: [300, 60, 0.13, 0.26], hiss: [500, 1500, 0.12, 0.24] },
  // Un nuage de poussiere.
  { thud: [200, 80, 0.12, 0.2], hiss: [3000, 420, 0.24, 0.17] },
  // Un pantin de bois qui se disloque.
  { thud: [430, 150, 0.12, 0.22], hiss: [1100, 600, 0.08, 0.16], echo: [0.07, 520, 300] },
];

const HURTS: readonly Impact[] = [
  // Une armure qui encaisse : le coup, puis la plaque.
  { thud: [170, 55, 0.22, 0.5], hiss: [900, 400, 0.09, 0.22], ring: 57 },
  { thud: [210, 62, 0.18, 0.48], hiss: [1300, 500, 0.08, 0.22], ring: 62 },
  { thud: [150, 48, 0.24, 0.52], hiss: [650, 300, 0.12, 0.24], echo: [0.08, 190, 80] },
];

/** Les pieces : deux notes, jamais tout a fait la meme bourse. */
const COINS = [
  [93, 98],
  [91, 98],
  [93, 96],
  [96, 101],
] as const;

const lastPick = new Map<readonly unknown[], number>();

/** Une entree de `list` au hasard, jamais la meme deux fois de suite. */
export function vary<T>(list: readonly T[]): T {
  const last = lastPick.get(list);
  let k = Math.floor(Math.random() * (last === undefined ? list.length : list.length - 1));
  if (last !== undefined && k >= last) {
    k++;
  }
  lastPick.set(list, k);
  return list[k] as T;
}

/** Joue un choc, a une hauteur et une force legerement tirees au sort. */
function strike(band: Band, out: AudioNode, t: number, i: Impact): void {
  const force = 0.8 + Math.random() * 0.35;
  const pitch = 0.88 + Math.random() * 0.26;
  const [from, to, dur, gain] = i.thud;
  band.thud(out, t, dur, gain * force, from, to);
  const [low, high, breath, air] = i.hiss;
  band.hiss(out, t, breath, air * force, low * pitch, high * pitch);
  if (i.echo) {
    band.thud(out, t + i.echo[0] * pitch, dur, gain * force * 0.55, i.echo[1], i.echo[2]);
  }
  if (i.ring !== undefined) {
    const shift = Math.floor(Math.random() * 3);
    band.note(out, 'cloche', i.ring + shift, t, 0, (i.ring > 80 ? 0.035 : 0.09) * force);
  }
}

/** Le rang dans la gamme du `streak`-ieme orbe : elle monte, puis redescend, et recommence. */
export function scaleStep(streak: number, steps: number): number {
  const k = streak % (2 * steps - 2);
  return k < steps ? k : 2 * steps - 2 - k;
}

/**
 * Joue `cue` a l'instant `t`. `streak` : rang dans une suite rapprochee du meme
 * effet — les orbes ramassees a la file parcourent la gamme.
 */
export function playCue(band: Band, out: AudioNode, cue: Cue, t: number, streak = 0): void {
  switch (cue) {
    case 'hit':
      strike(band, out, t, vary(HITS));
      break;
    case 'kill':
      strike(band, out, t, vary(KILLS));
      break;
    case 'xp': {
      const midi = PENTATONIC[scaleStep(streak, PENTATONIC.length)] ?? 74;
      band.note(out, 'harpe', midi, t, 0, 0.11 + Math.random() * 0.05);
      break;
    }
    case 'coin': {
      const [first, second] = vary(COINS);
      band.note(out, 'cloche', first, t, 0, 0.07);
      band.note(out, 'cloche', second, t + 0.05 + Math.random() * 0.02, 0, 0.09);
      break;
    }
    case 'levelup':
      [62, 69, 74, 79, 81, 86].forEach((midi, k) => {
        band.note(out, 'harpe', midi, t + k * 0.07, 0, 0.28);
      });
      band.note(out, 'cloche', 86, t + 0.42, 0, 0.14);
      band.note(out, 'cor', 62, t + 0.1, 0.7, 0.07);
      band.note(out, 'cor', 69, t + 0.1, 0.7, 0.07);
      break;
    case 'hurt':
      strike(band, out, t, vary(HURTS));
      break;
    case 'mort':
      // Le glas, sous une chute.
      band.thud(out, t, 0.6, 0.6, 140, 38);
      band.note(out, 'cloche', 50, t + 0.05, 0, 0.32);
      band.note(out, 'cordes', 49, t, 0.9, 0.07);
      band.note(out, 'cordes', 50, t, 0.9, 0.07);
      break;
    case 'releve':
      [57, 62, 69, 74].forEach((midi, k) => {
        band.note(out, 'harpe', midi, t + k * 0.1, 0, 0.26);
      });
      band.note(out, 'flute', 81, t + 0.4, 0.5, 0.08);
      break;
    case 'reaction':
      band.hiss(out, t, 0.32, 0.26, 600, 5200);
      band.thud(out, t, 0.2, 0.22, 320, 80);
      band.note(out, 'cloche', 81 + Math.floor(Math.random() * 3) * 5, t + 0.03, 0, 0.07);
      break;
    case 'charge':
      // Un cor de guerre et la terre qui gronde : le temps de s'ecarter.
      band.note(out, 'cor', 38, t, 0.7, 0.2);
      band.note(out, 'cor', 45, t, 0.7, 0.12);
      band.hiss(out, t, 0.8, 0.4, 90, 220);
      break;
    case 'boss':
      for (const k of [0, 1, 2, 3, 4, 5]) {
        band.note(out, 'grosse', 0, t + k * 0.11, 0, 0.18 + k * 0.07);
      }
      band.note(out, 'cor', 38, t + 0.7, 1.4, 0.2);
      band.note(out, 'cor', 44, t + 0.7, 1.4, 0.13);
      band.note(out, 'cloche', 38, t + 0.7, 0, 0.35);
      break;
    case 'ability':
      band.hiss(out, t, 0.25, 0.28, 500, 3200);
      band.note(out, 'harpe', 69, t + 0.04, 0, 0.19);
      band.note(out, 'harpe', 76, t + 0.09, 0, 0.19);
      break;
    case 'dash':
      band.hiss(out, t, 0.16, 0.24, 900, 2600);
      break;
    case 'ping-viens':
      band.note(out, 'flute', 74, t, 0.1, 0.13);
      band.note(out, 'flute', 81, t + 0.13, 0.2, 0.13);
      break;
    case 'ping-danger':
      // Le plus percant des quatre : le tocsin, deux coups serres.
      band.note(out, 'cloche', 88, t, 0, 0.18);
      band.note(out, 'cloche', 88, t + 0.13, 0, 0.18);
      break;
    case 'ping-boss':
      band.note(out, 'cor', 50, t, 0.14, 0.16);
      band.note(out, 'cor', 45, t + 0.18, 0.35, 0.16);
      break;
    case 'ping-jePrends':
      band.note(out, 'luth', 69, t, 0, 0.19);
      band.note(out, 'luth', 74, t + 0.07, 0, 0.19);
      break;
    case 'porteur':
      // Une cascade de harpe et de pieces : « quelque chose a chasser ».
      [74, 79, 81, 86, 91, 93].forEach((midi, k) => {
        band.note(out, 'harpe', midi, t + k * 0.05, 0, 0.19);
      });
      band.note(out, 'cloche', 93, t + 0.32, 0, 0.08);
      band.note(out, 'cloche', 98, t + 0.4, 0, 0.1);
      break;
    case 'evenement':
      // Trois coups de tambour puis un appel de cor : « un objectif ».
      for (const k of [0, 1, 2]) {
        band.note(out, 'tambour', 0, t + k * 0.15, 0, 0.35);
      }
      band.note(out, 'cor', 57, t + 0.45, 0.16, 0.14);
      band.note(out, 'cor', 62, t + 0.63, 0.5, 0.16);
      break;
    case 'click':
      band.thud(out, t, 0.04, 0.14, 900, 500);
      break;
  }
}
