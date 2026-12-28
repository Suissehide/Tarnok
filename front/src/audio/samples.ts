/**
 * Les instruments a son bref, CALCULES en memoire : corde pincee, cloche, peaux,
 * bruit, et la reponse de la salle. Aucun fichier, donc ni licence ni depot sur
 * MinIO. Purs : un taux d'echantillonnage entre, un signal entre -1 et 1 sort.
 */

type Signal = Float32Array<ArrayBuffer>;

/** Ramene la crete a 1 : les gains se reglent au mixage, pas ici. */
function normalize(s: Signal): Signal {
  let peak = 0;
  for (const v of s) {
    peak = Math.max(peak, Math.abs(v));
  }
  if (peak > 0) {
    for (let i = 0; i < s.length; i++) {
      s[i] = (s[i] ?? 0) / peak;
    }
  }
  return s;
}

/** Un instrument a cordes pincees : la corde, le doigt, la caisse. */
export interface Strings {
  /** Desaccord de la deuxieme corde du choeur, en centiemes de demi-ton ; 0 : corde seule. */
  course: number;
  /** Endroit du pincement, en part de la corde : pres du bout, plus nasillard. */
  position: number;
  /** Rondeur du doigt : plus haut, moins d'aigus a l'attaque. */
  softness: number;
  /** Amortissement (1/s) : de toute la corde, puis de plus par partiel. */
  damp: number;
  dampPartial: number;
  /** Secondes gardees en memoire. */
  length: number;
  /** Resonances de la caisse : [Hz, amortissement en 1/s, part]. L'air, puis la table. */
  body: readonly (readonly [number, number, number])[];
}

export const LUTE: Strings = {
  course: 3.5,
  position: 0.21,
  softness: 0.05,
  damp: 2.2,
  dampPartial: 0.9,
  length: 1.8,
  body: [
    [125, 70, 0.3],
    [235, 90, 0.4],
    [410, 130, 0.4],
    [690, 220, 0.35],
  ],
};

/** Pincee vers le milieu, une seule corde qui sonne longtemps sur une grande table. */
export const HARP: Strings = {
  course: 0,
  position: 0.38,
  softness: 0.09,
  damp: 0.9,
  dampPartial: 0.55,
  length: 2.8,
  body: [
    [180, 60, 0.3],
    [340, 90, 0.35],
    [620, 160, 0.3],
  ],
};

/** Une contrebasse au doigt : ronde, courte, grosse caisse. */
export const BASS: Strings = {
  course: 0,
  position: 0.27,
  softness: 0.16,
  damp: 2.4,
  dampPartial: 0.8,
  length: 1.6,
  body: [
    [62, 30, 0.3],
    [110, 45, 0.4],
    [220, 90, 0.35],
  ],
};

/**
 * Corde pincee sur sa caisse, partiel par partiel : le boyau etouffe vite les
 * aigus (une corde qui les garde sonne metallique), et l'endroit du pincement
 * en creuse certains. Deux appels ne rendent pas la meme note : ni la meme
 * force, ni le meme endroit.
 */
export function pluck(hz: number, rate: number, s: Strings): Signal {
  const out = new Float32Array(Math.floor(rate * s.length));
  const position = s.position * (0.85 + Math.random() * 0.3);
  const softness = s.softness * (0.8 + Math.random() * 0.4);
  // Un choeur n'est jamais parfaitement accorde : le battement fait vivre la note.
  for (const cents of s.course ? [0, s.course * (0.7 + Math.random() * 0.6)] : [0]) {
    const root = hz * 2 ** (cents / 1200);
    const late = cents === 0 ? 0 : Math.floor(rate * 0.004);
    for (let n = 1; n <= 30; n++) {
      const f = root * n * Math.sqrt(1 + 0.00012 * n * n);
      if (f > Math.min(7000, rate * 0.45)) {
        break;
      }
      const amp = (Math.sin(Math.PI * n * position) / Math.sqrt(n)) * Math.exp(-softness * n);
      const decay = s.damp + hz / 160 + n * s.dampPartial + (f / 1000) ** 2 * 2.5;
      ring(out, late, (2 * Math.PI * f) / rate, Math.exp(-decay / rate), amp);
    }
  }
  // Le bout du doigt quitte la corde : un frottement mat, et la table qui repond.
  let low = 0;
  const dry = new Float32Array(out.length);
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    low += (Math.random() * 2 - 1 - low) * 0.2;
    dry[i] = (out[i] ?? 0) * Math.min(1, t / 0.0025) + low * 0.35 * Math.exp(-t * 260);
  }
  out.set(dry);
  for (const [f, damp, share] of s.body) {
    const r = Math.exp(-damp / rate);
    const a = 2 * r * Math.cos((2 * Math.PI * f) / rate);
    // Gain ramene a 1 a la resonance, sans quoi une note du registre ecraserait les autres.
    const g = (1 - r * r) * share;
    let y1 = 0;
    let y2 = 0;
    let x2 = 0;
    let x1 = 0;
    for (let i = 0; i < out.length; i++) {
      const x = dry[i] ?? 0;
      const y = g * (x - x2) + a * y1 - r * r * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      out[i] = (out[i] ?? 0) + y;
    }
  }
  const tail = rate * 0.05;
  for (let i = 0; i < out.length; i++) {
    out[i] = (out[i] ?? 0) * Math.min(1, (out.length - 1 - i) / tail);
  }
  return normalize(out);
}

/** Ajoute a `out` une sinusoide amortie, par recurrence : un `Math.sin` par point couterait dix fois plus. */
function ring(out: Signal, from: number, w: number, r: number, amp: number): void {
  const a = 2 * r * Math.cos(w);
  let y1 = 0;
  let y = amp * r * Math.sin(w);
  // Eteinte a -80 dB : les aigus s'arretent tot, le calcul aussi.
  const end = Math.min(out.length, from + Math.ceil(-9.2 / Math.log(r)));
  for (let i = from; i < end; i++) {
    out[i] = (out[i] ?? 0) + y;
    const next = a * y - r * r * y1;
    y1 = y;
    y = next;
  }
}

/** Cloche : partiels inharmoniques, les aigus s'eteignent les premiers. */
export function bell(hz: number, rate: number, ring: number): Signal {
  const partials = [
    [1, 1],
    [2, 0.6],
    [2.76, 0.45],
    [4.07, 0.25],
    [5.4, 0.2],
  ] as const;
  const out = new Float32Array(Math.floor(rate * ring));
  for (const [ratio, amp] of partials) {
    const w = (2 * Math.PI * hz * ratio) / rate;
    if (w > Math.PI) {
      continue;
    }
    const decay = (6.9 * ratio ** 0.7) / (ring * rate);
    for (let i = 0; i < out.length; i++) {
      out[i] = (out[i] ?? 0) + amp * Math.sin(w * i) * Math.exp(-decay * i);
    }
  }
  return normalize(out);
}

/** Peau frappee : la hauteur tombe de `from` a `to`, un souffle de mailloche par-dessus. */
export function drum(from: number, to: number, rate: number, ring: number, skin: number): Signal {
  const out = new Float32Array(Math.floor(rate * ring));
  let phase = 0;
  let low = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    phase += (2 * Math.PI * (to + (from - to) * Math.exp(-t * 28))) / rate;
    low += (Math.random() * 2 - 1 - low) * 0.35;
    out[i] = Math.sin(phase) * Math.exp((-6.9 * t) / ring) + low * skin * Math.exp(-t * 60);
  }
  return normalize(out);
}

export function noise(rate: number, seconds: number): Signal {
  const out = new Float32Array(Math.floor(rate * seconds));
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.random() * 2 - 1;
  }
  return out;
}

/** La reponse d'une salle de pierre : un bruit qui s'eteint et s'assourdit. */
export function hall(rate: number, seconds: number): Signal {
  const out = noise(rate, seconds);
  let low = 0;
  for (let i = 0; i < out.length; i++) {
    const p = i / out.length;
    low += ((out[i] ?? 0) - low) * (0.6 - 0.5 * p);
    out[i] = low * (1 - p) ** 3;
  }
  return out;
}
