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

/**
 * Corde pincee (Karplus-Strong) : un grain de bruit qui tourne dans un retard
 * d'une periode, adouci a chaque tour. `bright` (0..1) : l'eclat de l'attaque.
 * `ring` : secondes pour perdre 60 dB.
 */
export function pluck(hz: number, rate: number, bright: number, ring: number): Signal {
  // Le filtre moyenneur retarde d'un demi-echantillon ; la partie fractionnaire
  // du retard passe par une interpolation, sans quoi l'aigu sonne faux.
  const period = rate / hz - 0.5;
  const n = Math.floor(period);
  const frac = period - n;
  const line = new Float32Array(n + 1);
  let low = 0;
  for (let i = 0; i <= n; i++) {
    low += (Math.random() * 2 - 1 - low) * (0.15 + 0.85 * bright);
    line[i] = low;
  }
  const out = new Float32Array(Math.floor(rate * Math.min(ring, 3)));
  const loss = 0.001 ** (1 / (hz * ring));
  let prev = 0;
  let mean = 0;
  for (let i = 0; i < out.length; i++) {
    const k = i % (n + 1);
    const cur = line[k] ?? 0;
    // `line[k + 1]` est l'echantillon d'une periode ENTIERE `n` plus tot.
    const next = line[(k + 1) % (n + 1)] ?? 0;
    const delayed = next + (cur - next) * frac;
    line[k] = loss * 0.5 * (delayed + prev);
    prev = delayed;
    // Le grain de depart n'est pas centre : sans ce filtre, un « poc » continu.
    mean += (delayed - mean) * 0.002;
    out[i] = (delayed - mean) * Math.min(1, (out.length - i) / (rate * 0.05));
  }
  return normalize(out);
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
