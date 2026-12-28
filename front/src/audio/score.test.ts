import { describe, expect, it } from 'vitest';

import { bell, drum, lute, pluck } from './samples';
import { barNotes, chordOf, midiOf, PIECES, parseLine } from './score';

describe('la partition', () => {
  it('lit les notes et les accords', () => {
    expect([midiOf('A4'), midiOf('Bb4'), midiOf('C#5')]).toEqual([69, 70, 73]);
    expect(chordOf('Dm')).toEqual([50, 53, 57]);
    expect(chordOf('Eb')).toEqual([51, 55, 58]);
    expect(parseLine('D5:2 | r:1 E5:1')).toEqual([
      { midi: 74, at: 0, len: 2 },
      { midi: 76, at: 3, len: 1 },
    ]);
  });

  it.each(Object.entries(PIECES))('%s : chants et motifs remplissent leurs mesures', (_, piece) => {
    for (const s of piece.form) {
      const bars = s.chords.split(' ').length;
      for (const lead of s.leads ?? []) {
        const tokens = lead.line.split(/[\s|]+/).filter(Boolean);
        const total = tokens.reduce((n, t) => n + Number(t.split(':')[1] ?? 1), 0);
        expect(total, lead.line).toBe(bars * piece.meter);
      }
      for (const motif of [s.luth, s.basse, ...Object.values(s.drums ?? {})]) {
        if (motif !== undefined) {
          expect(motif).toHaveLength(piece.meter);
        }
      }
    }
  });

  it('une musique de fond boucle, une fin de partie s arrete', () => {
    const bars = PIECES.menu.form.length * 8;
    expect(barNotes(PIECES.menu, bars)).toEqual(barNotes(PIECES.menu, 0));
    expect(barNotes(PIECES.victoire, 2)).not.toBeNull();
    expect(barNotes(PIECES.victoire, 3)).toBeNull();
  });
});

/** Hauteur mesuree par autocorrelation autour de la periode attendue. */
function pitchOf(s: Float32Array, rate: number, near: number): number {
  let best = 0;
  let bestLag = 0;
  const span = 20;
  // Sur dix periodes : l'erreur d'un echantillon se divise par dix.
  const centre = (10 * rate) / near;
  for (let lag = Math.floor(centre - span); lag <= centre + span; lag++) {
    let sum = 0;
    for (let i = 4000; i < 12000; i++) {
      sum += (s[i] ?? 0) * (s[i + lag] ?? 0);
    }
    if (sum > best) {
      best = sum;
      bestLag = lag;
    }
  }
  return (10 * rate) / bestLag;
}

describe('les instruments calcules', () => {
  it.each([110, 293.66, 587.33, 880])('la corde a %d Hz est juste a dix centiemes pres', (hz) => {
    const cents = 1200 * Math.log2(pitchOf(pluck(hz, 44_100, 0.5, 2), 44_100, hz) / hz);
    expect(Math.abs(cents)).toBeLessThan(10);
  });

  it.each([110, 293.66, 587.33])('le luth a %d Hz est juste a dix centiemes pres', (hz) => {
    const cents = 1200 * Math.log2(pitchOf(lute(hz, 44_100), 44_100, hz) / hz);
    expect(Math.abs(cents)).toBeLessThan(10);
  });

  it('chaque son est fini, borne, et s eteint', () => {
    for (const s of [
      pluck(220, 44_100, 0.5, 1.6),
      lute(220, 44_100),
      bell(880, 44_100, 1.6),
      drum(130, 52, 44_100, 0.5, 0.5),
    ]) {
      expect(s.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
      expect(Math.abs(s[s.length - 1] ?? 1)).toBeLessThan(0.02);
    }
  });
});
