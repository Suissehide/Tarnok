/**
 * Les musiques, ECRITES : chaque piece est une forme (une suite de sections de
 * huit mesures), chaque section des accords, des chants et des motifs. Pur :
 * `barNotes` rend les notes d'une mesure, `Band` les joue.
 *
 * Notation d'un chant : `D5:3` = Re5 pendant trois croches, `r:2` = silence.
 */

export type Instrument =
  | 'luth'
  | 'harpe'
  | 'basse'
  | 'cloche'
  | 'flute'
  | 'vielle'
  | 'cor'
  | 'cordes'
  | 'grosse'
  | 'tambour'
  | 'tambourin';

export interface Note {
  instrument: Instrument;
  midi: number;
  /** Depart et duree, en croches depuis le debut de la mesure (ou du chant). */
  at: number;
  len: number;
  gain: number;
}

interface Section {
  /** Un accord par mesure. */
  chords: string;
  leads?: readonly { instrument: Instrument; line: string; gain: number; octave?: number }[];
  /** Rang de la note d'accord (0 fondamentale, 3 son octave…) par croche, `.` = silence. */
  luth?: string;
  basse?: string;
  /** Nappe de cordes sur l'accord. */
  pad?: number;
  /** Un `x` (fort) ou `o` (doux) par croche. */
  drums?: Partial<Record<'grosse' | 'tambour' | 'tambourin', string>>;
}

export interface Piece {
  /** Noires par minute. */
  bpm: number;
  /** Croches par mesure. */
  meter: number;
  form: readonly Section[];
  /** Une seule fois, puis cette autre piste ; sans `next`, la piece boucle. */
  next?: Track;
}

export type Track = 'menu' | 'game' | 'boss' | 'victoire' | 'defaite';

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** `D5` → 74, `Bb4` → 70, `C#5` → 73. */
export function midiOf(name: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) {
    throw new Error(`note illisible : ${name}`);
  }
  const shift = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return (LETTERS[m[1] ?? 'C'] ?? 0) + shift + 12 * (Number(m[3]) + 1);
}

/** Les notes d'un chant, `|` et espaces ignores. */
export function parseLine(line: string): { midi: number; at: number; len: number }[] {
  const out: { midi: number; at: number; len: number }[] = [];
  let at = 0;
  for (const token of line.split(/[\s|]+/).filter(Boolean)) {
    const [name = '', len = '1'] = token.split(':');
    if (name !== 'r') {
      out.push({ midi: midiOf(name), at, len: Number(len) });
    }
    at += Number(len);
  }
  return out;
}

/** Fondamentale (octave 3), tierce, quinte : `Dm` → [50, 53, 57]. */
export function chordOf(name: string): [number, number, number] {
  const minor = name.endsWith('m');
  const root = midiOf(`${minor ? name.slice(0, -1) : name}3`);
  return [root, root + (minor ? 3 : 4), root + 7];
}

const barsOf = (s: Section): string[] => s.chords.split(' ');

/** La section qui joue la mesure `bar`, et le rang de la mesure dedans ; `null` apres la fin. */
function locate(piece: Piece, bar: number): { section: Section; index: number } | null {
  const total = piece.form.reduce((n, s) => n + barsOf(s).length, 0);
  let rest = piece.next ? bar : bar % total;
  for (const section of piece.form) {
    const n = barsOf(section).length;
    if (rest < n) {
      return { section, index: rest };
    }
    rest -= n;
  }
  return null;
}

/** Les notes de la mesure `bar`, `null` quand une piece jouee une fois est finie. */
export function barNotes(piece: Piece, bar: number): Note[] | null {
  const here = locate(piece, bar);
  if (!here) {
    return null;
  }
  const { section, index } = here;
  const chord = chordOf(barsOf(section)[index] ?? 'Dm');
  const tone = (rank: number): number => (chord[rank % 3] ?? 0) + 12 * Math.floor(rank / 3);
  const out: Note[] = [];
  const start = index * piece.meter;
  for (const lead of section.leads ?? []) {
    for (const n of parseLine(lead.line)) {
      if (n.at >= start && n.at < start + piece.meter) {
        out.push({
          instrument: lead.instrument,
          midi: n.midi + 12 * (lead.octave ?? 0),
          at: n.at - start,
          len: n.len,
          gain: lead.gain,
        });
      }
    }
  }
  const motif = (
    pattern: string | undefined,
    instrument: Instrument,
    shift: number,
    gain: number,
  ) =>
    [...(pattern ?? '')].forEach((c, at) => {
      if (c !== '.') {
        const accent = at === 0 ? 1.2 : 1;
        out.push({ instrument, midi: tone(Number(c)) + shift, at, len: 2, gain: gain * accent });
      }
    });
  motif(section.luth, 'luth', 0, 0.19);
  motif(section.basse, 'basse', -12, 0.29);
  if (section.pad) {
    for (const rank of [0, 1, 2]) {
      const gain = section.pad;
      out.push({ instrument: 'cordes', midi: tone(rank), at: 0, len: piece.meter, gain });
    }
  }
  for (const [name, pattern] of Object.entries(section.drums ?? {})) {
    [...pattern].forEach((c, at) => {
      if (c !== '.') {
        const gain = (name === 'tambourin' ? 0.4 : 0.45) * (c === 'x' ? 1 : 0.5);
        out.push({ instrument: name as Instrument, midi: 0, at, len: 1, gain });
      }
    });
  }
  return out;
}

// --- Menu : une veillee au luth, a trois temps, en Re dorien.
const VEILLEE_A = `D5:3 E5:1 F5:2 | E5:3 D5:1 C5:2 | D5:2 A4:2 D5:2 | E5:4 r:2 |
  F5:3 G5:1 A5:2 | A5:3 G5:1 F5:2 | E5:2 D5:1 C5:1 E5:2 | D5:6`;
const VEILLEE_B = `A5:3 G5:1 A5:2 | G5:3 F5:1 E5:2 | D5:2 G5:2 B5:2 | A5:4 r:2 |
  A5:2 C6:2 A5:2 | G5:3 E5:1 C5:2 | E5:3 D5:1 C5:2 | D5:6`;
const veilleeA: Section = { chords: 'Dm C Dm Am Dm F C Dm', luth: '023432', basse: '0.....' };
const veilleeB: Section = { chords: 'F C G Dm F C Am Dm', luth: '023432', basse: '0...2.' };

// --- Combat : une danse de marche, a quatre temps, la meme gamme.
const MARCHE_A = `D5:2 A4:1 D5:1 E5:1 F5:1 E5:1 D5:1 | A5:3 G5:1 F5:2 E5:2 |
  E5:2 C5:1 E5:1 G5:2 E5:2 | A4:1 C5:1 E5:4 r:2 |
  D5:2 A4:1 D5:1 E5:1 F5:1 G5:1 F5:1 | A5:3 C6:1 A5:2 F5:2 |
  G5:1 F5:1 E5:2 C5:2 E5:2 | D5:6 r:2`;
const MARCHE_B = `B5:3 A5:1 G5:2 D5:2 | A5:3 G5:1 F5:2 D5:2 | G5:1 A5:1 B5:2 D6:2 B5:2 | A5:6 r:2 |
  C6:3 A5:1 F5:2 A5:2 | G5:3 E5:1 C5:2 E5:2 | D5:1 E5:1 G5:2 B5:2 G5:2 | A5:4 E5:4`;
const MARCHE_C = `D4:8 | E4:4 G4:4 | B4:6 A4:2 | A4:8 | C5:6 A4:2 | G4:4 E4:4 | E4:4 C4:4 | D4:8`;
const marcheA: Section = {
  chords: 'Dm Dm C Am Dm F C Dm',
  luth: '0.232.32',
  basse: '0..00.2.',
  drums: { grosse: 'x...x...', tambour: '..x..ox.', tambourin: 'oxoxoxox' },
};
const marcheB: Section = {
  ...marcheA,
  chords: 'G Dm G Dm F C G Am',
  luth: '02342342',
  basse: '0.0.0.2.',
};
const marcheC: Section = {
  chords: 'Dm C G Dm F C Am Dm',
  luth: '0...3.2.',
  basse: '0.......',
  pad: 0.05,
  drums: { grosse: 'x.......', tambour: '....o...' },
};

// --- Boss : Re mineur harmonique, le tambour ne lache plus.
const TROLL_A = `D4:3 D4:1 F4:2 A4:2 | G#4:4 A4:4 | Bb4:3 A4:1 F4:2 D4:2 | E4:4 C#4:4 |
  D4:3 F4:1 A4:2 D5:2 | D5:2 C5:1 Bb4:1 G4:4 | F4:2 Bb4:2 D5:2 F5:2 | E5:4 C#5:2 A4:2`;
const TROLL_B = `D5:2 F5:2 D5:2 A4:2 | G5:2 Eb5:2 Bb4:4 | A5:2 F5:2 D5:2 F5:2 | G5:4 Eb5:4 |
  F5:3 D5:1 Bb4:4 | G4:2 Bb4:2 D5:2 G5:2 | A5:6 G5:2 | E5:2 C#5:2 A4:4`;
const trollA: Section = {
  chords: 'Dm Dm Bb A Dm Gm Bb A',
  luth: '00302030',
  basse: '00.00.00',
  drums: { grosse: 'x..x..x.', tambour: 'o.x.o.xx', tambourin: 'x.x.x.x.' },
};
const trollB: Section = { ...trollA, chords: 'Dm Eb Dm Eb Bb Gm A A', pad: 0.05 };

export const PIECES: Record<Track, Piece> = {
  menu: {
    bpm: 92,
    meter: 6,
    form: [
      { ...veilleeA, leads: [{ instrument: 'flute', line: VEILLEE_A, gain: 0.14 }] },
      {
        ...veilleeB,
        pad: 0.035,
        leads: [{ instrument: 'flute', line: VEILLEE_B, gain: 0.14 }],
      },
      {
        ...veilleeA,
        pad: 0.035,
        leads: [{ instrument: 'harpe', line: VEILLEE_A, gain: 0.32 }],
      },
      {
        ...veilleeB,
        pad: 0.045,
        leads: [
          { instrument: 'flute', line: VEILLEE_B, gain: 0.12 },
          { instrument: 'harpe', line: VEILLEE_B, gain: 0.24, octave: -1 },
        ],
      },
      // Une respiration : le luth seul, avant que le chant revienne.
      { ...veilleeA, pad: 0.03 },
    ],
  },
  game: {
    bpm: 126,
    meter: 8,
    form: [
      { ...marcheA, leads: [{ instrument: 'flute', line: MARCHE_A, gain: 0.13 }] },
      { ...marcheA, leads: [{ instrument: 'vielle', line: MARCHE_A, gain: 0.11, octave: -1 }] },
      {
        ...marcheB,
        pad: 0.03,
        leads: [
          { instrument: 'flute', line: MARCHE_B, gain: 0.12 },
          { instrument: 'vielle', line: MARCHE_B, gain: 0.075, octave: -1 },
        ],
      },
      { ...marcheC, leads: [{ instrument: 'cor', line: MARCHE_C, gain: 0.13 }] },
      // Une partie dure dix minutes et plus : une section sans chant laisse souffler.
      { ...marcheA, pad: 0.03 },
      { ...marcheA, leads: [{ instrument: 'harpe', line: MARCHE_A, gain: 0.32 }] },
      { ...marcheB, leads: [{ instrument: 'vielle', line: MARCHE_B, gain: 0.11, octave: -1 }] },
    ],
  },
  boss: {
    bpm: 148,
    meter: 8,
    form: [
      { ...trollA, leads: [{ instrument: 'cor', line: TROLL_A, gain: 0.15 }] },
      { ...trollB, leads: [{ instrument: 'vielle', line: TROLL_B, gain: 0.11 }] },
      {
        ...trollA,
        leads: [
          { instrument: 'cor', line: TROLL_A, gain: 0.14 },
          { instrument: 'vielle', line: TROLL_A, gain: 0.075, octave: 1 },
        ],
      },
    ],
  },
  victoire: {
    bpm: 120,
    meter: 8,
    next: 'menu',
    form: [
      {
        chords: 'D G D',
        basse: '0...0...',
        pad: 0.05,
        leads: [
          {
            instrument: 'cor',
            line: 'D4:1 D4:1 D4:1 F#4:3 A4:2 | B4:3 A4:1 B4:4 | D5:8',
            gain: 0.16,
          },
          { instrument: 'harpe', line: 'r:16 D5:1 F#5:1 A5:1 D6:5', gain: 0.28 },
        ],
        drums: { grosse: 'x..x....', tambour: 'xxx.x...' },
      },
    ],
  },
  defaite: {
    bpm: 72,
    meter: 6,
    next: 'menu',
    form: [
      {
        chords: 'Dm Gm Dm',
        luth: '0.2.3.',
        pad: 0.05,
        leads: [{ instrument: 'flute', line: 'A5:2 F5:2 E5:2 | D5:3 Bb4:3 | A4:6', gain: 0.15 }],
        drums: { grosse: 'o.....' },
      },
    ],
  },
};
