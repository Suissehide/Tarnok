/** Les effets sonores : ce que chacun joue sur l'orchestre (`band.ts`). */

import type { Cue } from './audio';
import type { Band } from './band';

/** Re mineur pentatonique : une note d'XP tombe juste sur toutes les musiques. */
const PENTATONIC = [74, 77, 79, 81, 84, 86, 89, 91, 93];

/**
 * Joue `cue` a l'instant `t`. `streak` : rang dans une suite rapprochee du meme
 * effet — les orbes ramassees a la file montent la gamme.
 */
export function playCue(band: Band, out: AudioNode, cue: Cue, t: number, streak = 0): void {
  switch (cue) {
    case 'hit':
      band.thud(out, t, 0.07, 0.15, 420, 180);
      band.hiss(out, t, 0.05, 0.18, 2600, 1200);
      break;
    case 'kill':
      band.thud(out, t, 0.16, 0.28, 240, 70);
      band.hiss(out, t + 0.01, 0.14, 0.16, 1400, 350);
      break;
    case 'xp':
      band.note(
        out,
        'harpe',
        PENTATONIC[Math.min(streak, PENTATONIC.length - 1)] ?? 74,
        t,
        0,
        0.14,
      );
      break;
    case 'coin':
      band.note(out, 'cloche', 93, t, 0, 0.07);
      band.note(out, 'cloche', 98, t + 0.06, 0, 0.09);
      break;
    case 'levelup':
      [62, 69, 74, 79, 81, 86].forEach((midi, k) => {
        band.note(out, 'harpe', midi, t + k * 0.07, 0, 0.28);
      });
      band.note(out, 'cloche', 86, t + 0.42, 0, 0.14);
      band.note(out, 'cor', 62, t + 0.1, 0.7, 0.07);
      band.note(out, 'cor', 69, t + 0.1, 0.7, 0.07);
      break;
    case 'hurt':
      // Une armure qui encaisse : le coup, puis la plaque.
      band.thud(out, t, 0.22, 0.5, 170, 55);
      band.note(out, 'cloche', 57, t, 0, 0.09);
      band.hiss(out, t, 0.09, 0.22, 900, 400);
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
