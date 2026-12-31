import { ELEMENT } from '@shared/elements';
import { REACTION } from '@shared/reactions';

import { tone } from './particles';
import {
  bolt,
  clamp01,
  during,
  easeOut,
  flame,
  h1,
  ORB_OF,
  type Pen,
  puff,
  RAMP_OF,
  type Soil,
  shock,
  smoke,
  spray,
  TAU,
} from './pen';

/**
 * Les quinze reactions. Chacune a SA silhouette au sol et SON geste : aucune
 * mise en scene commune, hors le sceau qui la nomme.
 *
 * - `reactionBurst` : l'instant du declenchement ;
 * - `reactionZone` : ce qui reste, tant que la zone vit.
 *
 * ⚠️ **Quinze gestes, quinze gabarits.** Le rayon est celui de la regle
 * (`zoneRadius`, de 42 a 101 px) ; la hauteur et le mouvement sont a chacune :
 * une couronne de feu, un brasier, une cheminee, des geysers, un pic, la foudre…
 *
 * ⚠️ **De la matiere, pas des objets.** La Surchauffe donne la mesure : un coeur
 * craquele, des eclats autour, l'herbe entre eux, et un seul geste au-dessus. Une
 * reaction part plusieurs fois par seconde en fin de partie : rien n'y est plus
 * grand qu'une unite, hors un eclair ou une fumee qui passe.
 *
 * `u` : l'age en ticks de 30 par seconde. `life` : la vraie duree de la zone.
 */

/** Duree du choc, sceau compris, en ticks. */
export const BURST_TICKS = 40;
/** L'arrivee des deux elements avant le choc : dans le guide seulement — en jeu, le coup est deja parti. */
export const WINDUP_TICKS = 12;

type Point = readonly [number, number];

/** Les deux elements arrivent, chaque reaction par un autre chemin. */
export function reactionWindup(
  pen: Pen,
  id: number,
  a: number,
  b: number,
  x: number,
  y: number,
  u: number,
): void {
  const k = u / WINDUP_TICKS;
  if (k < 0 || k >= 1) {
    return;
  }
  const far = 1 - k * k;
  const paths: readonly (readonly [Point, Point])[] = [
    // De face, chacun de son cote.
    [
      [-120 * far, -12],
      [120 * far, -12],
    ],
    // Du ciel, l'un derriere l'autre.
    [
      [-14, -150 * far - 10],
      [14, -110 * (1 - k) - 24],
    ],
    // En spirale.
    [
      [Math.cos(k * 7) * 90 * far, -14 + Math.sin(k * 7) * 60 * far],
      [-Math.cos(k * 7) * 90 * far, -14 - Math.sin(k * 7) * 60 * far],
    ],
    // L'un monte du sol, l'autre l'ecrase.
    [
      [0, 40 * far],
      [0, -140 * far - 14],
    ],
    // En croix, par les coins.
    [
      [-90 * far, -80 * far - 8],
      [90 * far, 50 * far - 8],
    ],
  ];
  const pair = paths[id % paths.length];
  for (const [i, element] of [a, b].entries()) {
    const at = pair?.[i];
    if (at) {
      pen.pose(ORB_OF[element] ?? 'orb1', 0, x + at[0], y + at[1], {
        s: 0.55 * Math.min(1, k * 5),
        a: element === 1 ? 0 : k * 6,
        plane: 'haut',
      });
    }
  }
}

/** L'instant de la reaction. `quiet` : le sceau et un eclat, quand l'ecran est deja plein. */
export function reactionBurst(
  pen: Pen,
  id: number,
  a: number,
  b: number,
  x: number,
  y: number,
  radius: number,
  u: number,
  o: { quiet?: boolean; charged?: boolean } = {},
): void {
  pen.centerY = y;
  if (o.charged) {
    // Seule la Synergie se signe d'or : deux joueurs ont fait cette reaction.
    during(u, 0, 14, (k) =>
      shock(pen, x, y, (radius + 14) * easeOut(k), 4 * (1 - k), k, 'or', 0.85),
    );
  }
  if (o.quiet) {
    smoke(pen, 'e1', 'neutre', u / 10, x, y - 6, { s: 0.8 });
  } else {
    BURSTS[id]?.(pen, x, y, radius, u);
  }
  // Le sceau nomme la reaction : petit, et vite parti.
  during(u, 3, 30, (_k, v) => {
    const z = v < 25 ? easeOut(clamp01(v / 5)) : 1 - (v - 25) / 5;
    pen.icon(`re-${Math.min(a, b)}-${Math.max(a, b)}`, x, y - 40 - 6 * easeOut(v / 30), 22 * z);
  });
}

type Burst = (pen: Pen, x: number, y: number, r: number, u: number) => void;

/** Une tache est presque un cercle : hauteur sur largeur. */
const ASPECT = 0.9;
/** Un point du cercle aplati de l'effet. */
const on = (x: number, y: number, a: number, d: number): Point => [
  x + Math.cos(a) * d,
  y + Math.sin(a) * d * ASPECT,
];

const BURSTS: Readonly<Record<number, Burst>> = {
  // Choc thermique : le feu claque a gauche, la glace a droite, la vapeur file dans la faille.
  [REACTION.AUCUNE]: (pen, x, y, r, u) => {
    const worn = clamp01((u - 26) / 14);
    pen.soil('r0', x, y, r, {
      grow: easeOut(clamp01(u / 6)),
      worn: worn * 0.3,
      alpha: 0.85 * (1 - worn),
    });
    smoke(pen, 'e2', 'braise', u / 14, x - r * 0.42, y - 4, { s: 0.75 });
    smoke(pen, 'e2', 'givre', (u - 2) / 14, x + r * 0.42, y - 4, { s: 0.75 });
    for (let i = 0; i < 4; i++) {
      during(u, 5 + i * 2, 20, (k) =>
        puff(pen, 'fumee', x, y + (i / 3 - 0.5) * r * 1.2 - 30 * k, k, 0.75, { a: i }),
      );
    }
    for (let i = 0; i < 3; i++) {
      const py = y + (i - 1) * r * 0.42;
      const live = clamp01((u - 4) / 6) * (1 - worn);
      flame(pen, x - r * (0.42 + 0.2 * (i % 2)), py, 18 * live, u + i * 5);
    }
  },
  // Surchauffe : petite et dense, une seule detonation.
  [REACTION.SURCHAUFFE]: (pen, x, y, r, u) => {
    smoke(pen, 'e2', 'braise', u / 15, x, y, { s: 1.3 });
    during(u, 0, 10, (k) => pen.glow(x, y, r * 2, 0xffb03a, 0.7 * (1 - k)));
    during(u, 2, 20, (k) => spray(pen, ['roc'], 6, x, y, r * 1.5, 34, k, { seed: 3, s: 0.6 }));
  },
  // Embrasement : le feu court du bout des bras jusqu'au centre, qui prend.
  [REACTION.EMBRASEMENT]: (pen, x, y, r, u) => {
    during(u, 0, 14, (k) => {
      for (let arm = 0; arm < 3; arm++) {
        const q = 1 - k;
        const [px, py] = on(x, y, spiral(arm, q), r * (0.1 + 0.85 * q));
        flame(pen, px, py, 20, u + arm * 3);
      }
    });
    smoke(pen, 'e2', 'braise', (u - 13) / 16, x, y - 6, { s: 1 });
    during(u, 13, 10, (k) => pen.glow(x, y, r * 0.9, 0xffa040, 0.4 * (1 - k)));
  },
  // Fournee : la sole craque, un souffle de suie part des fentes.
  [REACTION.FOURNEE]: (pen, x, y, r, u) => {
    during(u, 0, 14, (k) => pen.glow(x, y, r * 1.2, 0xff8a3a, 0.4 * (1 - k)));
    for (const [i, [dx, dy]] of CORNERS.entries()) {
      during(u, i, 18, (k) => {
        const d = r * (0.45 + 0.3 * k);
        puff(pen, 'chaux', x + dx * d, y + dy * d * ASPECT, k, 0.65, { a: i, plane: 'bas' });
      });
    }
    during(u, 0, 20, (k) => spray(pen, ['bri'], 5, x, y, r * 0.9, 24, k, { seed: 6, s: 0.6 }));
  },
  // Vaporisation : les flaques sautent, l'une apres l'autre.
  [REACTION.VAPORISATION]: (pen, x, y, r, u) => {
    for (const [i, [dx, dy]] of POOLS.entries()) {
      if (i % 2 === 0) {
        geyser(pen, x + dx * r, y + dy * r * ASPECT, u - i * 3, i ? 0.55 : 0.8);
      }
    }
  },
  // Supraconduction : le courant file dans les six fers de glace.
  [REACTION.SUPRACONDUCTION]: (pen, x, y, r, u) => {
    smoke(pen, 'e1', 'givre', u / 10, x, y, { s: 0.9 });
    during(u, 0, 9, (k, v) => {
      for (let i = 0; i < 3; i++) {
        const a = ((i * 2 + (v >> 2)) / 6) * TAU;
        const [px, py] = on(x, y, a, r * 0.95 * easeOut(Math.min(1, k * 2)));
        bolt(pen, x, y, px, py, i * 5 + (v >> 1), 1.3 * (1 - k * 0.6), 4);
      }
    });
    during(u, 0, 8, (k) => pen.glow(x, y, r, 0xfff7a0, 0.35 * (1 - k)));
  },
  // Verglas : une risee roule jusqu'au bord. La plus large des quinze, la plus basse.
  [REACTION.VERGLAS]: (pen, x, y, r, u) => {
    for (let i = 0; i < 10; i++) {
      during(u, i % 4, 18, (k) => {
        const [px, py] = on(x, y, (i / 10) * TAU + k * 1.8, r * (0.2 + 0.8 * easeOut(k)));
        smoke(pen, 'd1', 'givre', k, px, py, { s: 1, plane: 'bas' });
      });
    }
  },
  // Eclat de gel : le sol creve d'un coup.
  [REACTION.ECLAT_DE_GEL]: (pen, x, y, r, u) => {
    smoke(pen, 'e2', 'givre', u / 13, x, y - 6, { s: 0.8 });
    during(u, 0, 16, (k) =>
      spray(pen, ['esq', 'cha'], 6, x, y, r * 1.2, 26, k, { seed: 4, s: 0.65 }),
    );
  },
  // Gel profond : la brume roule au ras du sol, le froid prend derriere elle.
  [REACTION.GEL_PROFOND]: (pen, x, y, r, u) => {
    for (let i = 0; i < 10; i++) {
      during(u, i % 3, 24, (k) => {
        const [px, py] = on(x, y, (i / 10) * TAU, r * (0.3 + 0.75 * easeOut(k)));
        puff(pen, 'givre', px, py, k, 0.75, { a: i, plane: 'bas' });
      });
    }
  },
  // Court-circuit : tout disjoncte d'un coup.
  [REACTION.COURT_CIRCUIT]: (pen, x, y, r, u) => {
    smoke(pen, 'e1', 'foudre', u / 10, x, y, { s: 0.9 });
    during(u, 0, 12, (k, v) => {
      const [px, py] = on(x, y, h1(v >> 1, 3) * TAU, r * 1.2);
      bolt(pen, x, y, px, py, v >> 1, 1.3 * (1 - k * 0.5));
    });
  },
  // Arc caustique : trois giclees d'acide.
  [REACTION.ARC_CAUSTIQUE]: (pen, x, y, r, u) => {
    for (const [i, [dx, dy]] of CRATERS.entries()) {
      smoke(pen, 'w', 'vert', (u - i * 4) / 14, x + dx * r, y + dy * r * ASPECT - 6, { s: 0.6 });
    }
  },
  // Paratonnerre : le premier eclair marque le point.
  [REACTION.PARATONNERRE]: (pen, x, y, r, u) => thunder(pen, x, y, r, u, 3),
  // Mortier vif : le sol s'effondre, la poussiere sort par le bord.
  [REACTION.MORTIER_VIF]: (pen, x, y, r, u) => {
    for (let i = 0; i < 7; i++) {
      during(u, i % 3, 20, (k) => {
        const [px, py] = on(x, y, (i / 7) * TAU, r * (0.45 + 0.6 * easeOut(k)));
        smoke(pen, 'd1', 'chaux', k, px, py, { s: 1, plane: 'bas' });
      });
    }
    during(u, 0, 18, (k) => spray(pen, ['vou', 'cha'], 5, x, y, r, 24, k, { seed: 8, s: 0.55 }));
  },
  // Aveuglement : un eclair blanc, bref.
  [REACTION.AVEUGLEMENT]: (pen, x, y, r, u) => {
    during(u, 0, 10, (k) => pen.glow(x, y - 6, r * 1.5, 0xffffff, 0.55 * (1 - k)));
    smoke(pen, 'e1', 'chaux', u / 11, x, y - 8, { s: 1.1 });
  },
  // Amalgame : les gouttes des deux matieres se rejoignent.
  [REACTION.AMALGAME]: (pen, x, y, r, u) => {
    for (let i = 0; i < 8; i++) {
      during(u, i % 4, 11, (k) => {
        const a = (i / 8) * TAU;
        const [px, py] = on(x, y, a, r * 1.2 * (1 - k * k));
        const o = { a: a - 1.57, s: 0.6 };
        pen.pose(i % 2 ? 'gvi' : 'gpo', 1, px, py - 10 * Math.sin(k * Math.PI), o);
      });
    }
    smoke(pen, 'w', 'vif', (u - 10) / 16, x, y - 6, { s: 0.8 });
  },
};

/** Un jet de vapeur : l'eau gicle, une colonne fine monte et s'ouvre en haut. */
function geyser(pen: Pen, x: number, y: number, u: number, s: number): void {
  smoke(pen, 'w', 'vif', u / 13, x, y - 4, { s: 0.8 * s });
  for (let i = 0; i < 4; i++) {
    during(u, i * 2, 18, (k) => {
      const up = (62 - 14 * i) * s * easeOut(clamp01(k * 1.4));
      const sway = Math.sin(i * 1.9 + k * 3) * 4 * s;
      const age = k < 0.5 ? 0.2 + 0.1 * k : 0.25 + 0.75 * ((k - 0.5) / 0.5);
      puff(pen, 'fumee', x + sway, y - up, age, s * (1.15 - 0.13 * i), { a: i });
    });
  }
}

/** Les trois bras de l'Embrasement : l'angle au point `q` (0 au centre, 1 au bout). */
const spiral = (arm: number, q: number): number => (arm / 3) * TAU - 1.9 + q * 1.5;

/** L'eclair tombe toujours au meme point, et le sol le rend en une ride. */
function thunder(pen: Pen, x: number, y: number, r: number, u: number, seed: number): void {
  if (u < 0) {
    return;
  }
  during(u, 0, 6, (k, v) =>
    bolt(pen, x + 18, y - 130, x, y, seed + (v >> 1), 2.2 * (1 - k * 0.7), 9),
  );
  smoke(pen, 'e1', 'foudre', u / 9, x, y - 4, { s: 0.75 });
  during(u, 0, 8, (k) => pen.glow(x, y, r, 0xfff7a0, 0.45 * (1 - k)));
  during(u, 2, 14, (k) => shock(pen, x, y, r * easeOut(k), 2.4 * (1 - k), k, 'vif', ASPECT, seed));
}

/* --- Ce qui reste au sol --------------------------------------------------- */

/** Les mares, les bornes et les crateres : leur place dans l'empreinte, en fraction du rayon. */
const POOLS: readonly Point[] = [
  [-0.04, 0.04],
  [-0.62, -0.34],
  [0.48, -0.52],
  [0.68, 0.28],
  [-0.58, 0.48],
  [0.1, 0.72],
];
const CRATERS: readonly Point[] = [
  [0, -0.58],
  [0.5, 0.29],
  [-0.5, 0.29],
];
const CORNERS: readonly Point[] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

/** L'empreinte est franche au declenchement, puis laisse un peu voir l'herbe. */
const SOIL_ALPHA = 0.95;
const SOIL_REST = 0.8;
/** La Surchauffe est petite : elle garde sa braise pleine. */
const EMBER_REST = 0.9;

interface ZoneFrame {
  x: number;
  y: number;
  r: number;
  u: number;
  /** Ticks avant la fin. */
  left: number;
  /** 0 a 1 : la zone se defait. */
  worn: number;
}
type Zone = (pen: Pen, z: ZoneFrame) => void;

/** La zone d'une reaction, au tick `u` d'une vie de `life`. Rend faux si elle n'a pas de scene. */
export function reactionZone(
  pen: Pen,
  id: number,
  x: number,
  y: number,
  radius: number,
  u: number,
  life: number,
): boolean {
  const draw = ZONES[id];
  if (!draw) {
    return false;
  }
  pen.centerY = y;
  const end = Math.min(12, life * 0.25);
  const worn = clamp01((u - (life - end)) / end);
  const rest = id === REACTION.SURCHAUFFE ? EMBER_REST : SOIL_REST;
  pen.soil(SOIL_OF[id] ?? 'r0', x, y, radius, {
    grow: easeOut(clamp01(0.3 + u / 9)),
    worn,
    alpha: SOIL_ALPHA - (SOIL_ALPHA - rest) * clamp01((u - 10) / 16),
  });
  if (worn < 1) {
    draw(pen, { x, y, r: radius, u: Math.floor(u), left: life - u, worn });
  }
  return true;
}

/** L'empreinte de chaque reaction (`sols.webp`) : la silhouette seule suffit a la reconnaitre. */
const SOIL_OF: Readonly<Record<number, Soil>> = {
  [REACTION.AUCUNE]: 'r0',
  [REACTION.SURCHAUFFE]: 'r1',
  [REACTION.EMBRASEMENT]: 'r2',
  [REACTION.FOURNEE]: 'r3',
  [REACTION.VAPORISATION]: 'r4',
  [REACTION.SUPRACONDUCTION]: 'r5',
  [REACTION.VERGLAS]: 'r6',
  [REACTION.ECLAT_DE_GEL]: 'r7',
  [REACTION.GEL_PROFOND]: 'r8',
  [REACTION.COURT_CIRCUIT]: 'r9',
  [REACTION.ARC_CAUSTIQUE]: 'r10',
  [REACTION.PARATONNERRE]: 'r11',
  [REACTION.MORTIER_VIF]: 'r12',
  [REACTION.AVEUGLEMENT]: 'r13',
  [REACTION.AMALGAME]: 'r14',
};

const ZONES: Readonly<Record<number, Zone>> = {
  // Une couronne de feu serree, qui enfle d'un bloc a chaque battement.
  [REACTION.SURCHAUFFE]: (pen, { x, y, r, u, worn }) => {
    const beat = Math.exp(-(u % 20) * 0.22);
    pen.glow(x, y, r * (1.2 + 0.5 * beat), 0xff7a1c, 0.3 + 0.35 * beat);
    const n = 9;
    for (let i = 0; i < n; i++) {
      const [px, py] = on(x, y, (i / n) * TAU - 1.57, r * 0.86);
      flame(pen, px, py + 4, (17 + 13 * beat) * (1 - worn) * clamp01(u / 5), u + i * 2);
    }
  },
  // Un feu au centre, les braises des trois bras le nourrissent.
  [REACTION.EMBRASEMENT]: (pen, { x, y, r, u, worn }) => {
    const live = (1 - worn) * clamp01((u - 12) / 6);
    pen.glow(x, y - 10, r * 0.6, 0xff8a2c, 0.28 * live);
    flame(pen, x, y + 5, (34 + 3 * Math.sin(u * 0.4)) * live, u);
    for (let arm = 0; arm < 3; arm++) {
      const q = 1 - ((u * 0.02 + arm * 0.13) % 1);
      const [px, py] = on(x, y, spiral(arm, q), r * (0.2 + 0.72 * q));
      flame(pen, px, py, (11 + 9 * (1 - q)) * (1 - worn), u + arm * 3);
    }
  },
  // Le feu couve sous la sole : une fente apres l'autre flambe, un filet de suie monte.
  [REACTION.FOURNEE]: (pen, { x, y, r, u, worn }) => {
    pen.glow(x, y, r * 0.7, 0xff8a3a, (0.16 + 0.08 * Math.sin(u * 0.16)) * (1 - worn));
    for (let i = 0; i < 3; i++) {
      const t = u + i * 9;
      const turn = Math.floor(t / 27);
      const px = x + (h1(turn, i) - 0.5) * r * 0.9;
      const py = y + (h1(i + 4, turn) - 0.5) * r * 0.8;
      flame(pen, px, py, 20 * Math.sin((Math.PI * (t % 27)) / 27) * (1 - worn), t);
    }
    for (let i = 0; i < 3; i++) {
      const q = ((u + i * 14) % 42) / 42;
      if (u > q * 42 && worn < 0.6) {
        puff(pen, 'suie', x + 9 * q * q, y - 12 - 46 * q, q, 0.45 + 0.35 * q, { a: i });
      }
    }
  },
  // Une flaque apres l'autre part en vapeur.
  [REACTION.VAPORISATION]: (pen, { x, y, r, u, left }) => {
    const t = u - 24;
    const [dx, dy] = POOLS[(Math.floor(t / 26) * 2 + 3) % POOLS.length] ?? [0, 0];
    if (t >= 0 && left > 12) {
      geyser(pen, x + dx * r, y + dy * r * ASPECT, t % 26, 0.6);
    }
  },
  // Le courant fait le tour des six pointes.
  [REACTION.SUPRACONDUCTION]: (pen, { x, y, r, u, worn }) => {
    const n = Math.floor(u / 6);
    if (worn < 0.3 && u > 10) {
      const [ax, ay] = on(x, y, (n / 6) * TAU, r * 0.9);
      const [bx, by] = on(x, y, ((n + 1) / 6) * TAU, r * 0.9);
      if (u % 6 < 4) {
        bolt(pen, ax, ay, bx, by, u >> 1, 0.9, 5);
      }
      smoke(pen, 'e1', 'givre', (u % 6) / 7, bx, by - 2, { s: 0.45 });
    }
    pen.glow(x, y, r * 0.5, 0xfff7a0, 0.22 * (1 - worn));
  },
  // Le vent tourne au ras du sol et emporte de la neige.
  [REACTION.VERGLAS]: (pen, { x, y, r, u, worn }) => {
    for (let i = 0; i < 4; i++) {
      const a = u * 0.07 + (i / 4) * TAU;
      const d = r * (0.42 + 0.17 * i);
      const arc: number[] = [];
      for (let j = 0; j <= 6; j++) {
        arc.push(...on(x, y, a - j * 0.1, d));
      }
      pen.line(arc, 1.6 * (1 - worn), i % 2 ? 0xffffff : tone('givre', 1), 'bas');
    }
    for (let i = 0; i < 2; i++) {
      const k = ((u + i * 15) % 30) / 30;
      const [px, py] = on(x, y, i * 3 + Math.floor((u + i * 15) / 30) * 2.4 + k, r * 0.75);
      smoke(pen, 'd1', 'givre', k * (1 + worn), px, py, { s: 0.8, plane: 'bas' });
    }
  },
  // Un pic a hauteur d'homme, qui se fend puis eclate a la fin.
  [REACTION.ECLAT_DE_GEL]: (pen, { x, y, r, u, left }) => {
    if (left > 11) {
      const z = easeOut(clamp01(u / 7));
      const crack = left < 26 ? 2 : left < 46 ? 1 : 0;
      const shake = left < 26 ? Math.sin(u * 2.3) * 0.7 : 0;
      pen.pose('pic', crack, x + shake, y + 6, { s: 0.52 * z });
    } else {
      const k = 1 - left / 11;
      spray(pen, ['esq'], 8, x, y - 8, r * 1.3, 26, k, { seed: 9, s: 0.75 });
      smoke(pen, 'e2', 'givre', k, x, y - 10, { s: 0.9 });
    }
  },
  // Des cristaux poussent entre les plaques et refondent ; il neige.
  [REACTION.GEL_PROFOND]: (pen, { x, y, r, u, worn }) => {
    for (let i = 0; i < 5; i++) {
      const t = u + i * 12;
      const turn = Math.floor(t / 60);
      const k = (t % 60) / 60;
      const [px, py] = on(x, y, h1(i, turn) * TAU, r * (0.25 + 0.55 * h1(turn, i + 2)));
      const z = easeOut(clamp01(k * 5)) * clamp01((1 - k) * 6) * clamp01((u - 6) / 8);
      pen.pose('crist', i % 4, px, py + 3, { s: 0.42 * z * (1 - worn) });
    }
    for (let i = 0; i < 10; i++) {
      const q = (u * (0.012 + 0.006 * h1(i, 3)) + h1(i, 1)) % 1;
      if (h1(i, 7) > worn) {
        const px = x + (h1(i, 2) - 0.5) * r * 1.6 + Math.sin(q * 7 + i) * 5;
        pen.disc(px, y - 46 + (46 + (h1(2, i) - 0.5) * r * 1.2) * q, 1, 0xffffff);
      }
    }
  },
  // La terre brulee lache un arc de temps en temps, et fume.
  [REACTION.COURT_CIRCUIT]: (pen, { x, y, r, u, worn }) => {
    const n = Math.floor(u / 14);
    const v = u % 14;
    if (worn < 0.5 && v < 5) {
      const [ax, ay] = on(x, y, h1(n, 1) * TAU, r * 0.9);
      const [bx, by] = on(x, y, h1(n, 1) * TAU + 1.6 + h1(n, 2), r * 0.95);
      bolt(pen, ax, ay, bx, by, n * 7 + (v >> 1), 1, 7);
      smoke(pen, 'e1', 'foudre', v / 6, bx, by, { s: 0.5 });
    }
    for (let i = 0; i < 2; i++) {
      const k = ((u + i * 15) % 30) / 30;
      if (u > k * 30) {
        puff(pen, 'suie', x + 5 * k, y - 34 * k, k, 0.5, { a: i });
      }
    }
  },
  // L'acide bout dans les trois creux ; l'arc saute de l'un a l'autre.
  [REACTION.ARC_CAUSTIQUE]: (pen, { x, y, r, u, worn }) => {
    const at = (i: number): Point => {
      const [dx, dy] = CRATERS[i % 3] ?? [0, 0];
      return [x + dx * r, y + dy * r * ASPECT];
    };
    for (let i = 0; i < 3; i++) {
      const t = u + i * 10;
      const k = (t % 30) / 30;
      const [px, py] = at(i);
      const side = (h1(i, Math.floor(t / 30)) - 0.5) * r * 0.24;
      if (k < 0.72) {
        pen.pose('bul', 0, px + side, py + 2, { s: 0.75 * easeOut(k / 0.72) * (1 - worn) });
      } else {
        smoke(pen, 'w', 'vert', (k - 0.72) / 0.28, px + side, py - 4, { s: 0.4 });
      }
    }
    if (u % 30 < 5 && worn < 0.3 && u > 14) {
      const n = Math.floor(u / 30);
      const [ax, ay] = at(n);
      const [bx, by] = at(n + 1);
      bolt(pen, ax, ay - 4, bx, by - 4, u >> 1, 1, 5, 'vert');
    }
  },
  // La foudre retombe toujours au meme point.
  [REACTION.PARATONNERRE]: (pen, { x, y, r, u, worn }) => {
    if (u >= 34 && worn < 0.3) {
      thunder(pen, x, y, r, (u - 34) % 34, Math.floor(u / 34) * 7);
    }
    if (u % 9 < 2 && worn < 0.5) {
      const [px, py] = on(x, y, h1(Math.floor(u / 9), 2) * TAU, r * 0.4);
      bolt(pen, x, y, px, py, u, 0.7, 3);
    }
  },
  // Une dalle s'affaisse, la poussiere sort du trou.
  [REACTION.MORTIER_VIF]: (pen, { x, y, r, u, worn }) => {
    for (let i = 0; i < 3; i++) {
      const t = u + i * 8;
      const k = (t % 24) / 24;
      const [px, py] = on(x, y, h1(i, Math.floor(t / 24)) * TAU, r * 0.62);
      const lift = Math.max(0, Math.sin(k * 2.6 * Math.PI)) * (k < 0.39 ? 6 : 0);
      if (lift > 0) {
        pen.pose('cha', i, px, py - lift, { s: 0.6 * (1 - worn), a: lift * 0.08 });
      }
      smoke(pen, 'd1', 'chaux', (k - 0.36) / 0.6, px, py, { s: 0.75, plane: 'bas' });
    }
  },
  // La lumiere bat, deux rais pales balaient le sol.
  [REACTION.AVEUGLEMENT]: (pen, { x, y, r, u, worn }) => {
    const live = (1 - worn) * clamp01(u / 10);
    pen.glow(x, y - 4, r * 0.6, 0xfff3b0, (0.34 + 0.1 * Math.sin(u * 0.2)) * live);
    for (let i = 0; i < 2; i++) {
      pen.ray(x, y - 4, u * 0.05 + i * Math.PI, r * 1.05, r * 0.5, 0xfff3b0, 0.5 * live);
    }
    const [px, py] = on(x, y, h1(3, Math.floor(u / 16)) * TAU, r * 0.7);
    smoke(pen, 'e1', 'chaux', (u % 16) / 9, px, py - 4, { s: 0.45 * live });
  },
  // La flaque bat, deux gouttes passent d'une matiere a l'autre.
  [REACTION.AMALGAME]: (pen, { x, y, r, u, worn }) => {
    const beat = u % 34;
    for (let i = 0; i < 3; i++) {
      const k = clamp01((beat - 8 - i * 3) / 14);
      if (k > 0 && k < 1 && worn === 0) {
        const a = i * 2.1 + Math.floor(u / 34);
        const [px, py] = on(x, y, a, r * (0.84 - 0.55 * k));
        const o = { a: a - 1.57, s: 0.55 };
        pen.pose(i % 2 ? 'gpo' : 'gvi', 1, px, py - 12 * Math.sin(k * Math.PI), o);
      }
    }
    smoke(pen, 'w', 'vif', beat / 13, x + r * 0.14, y - r * 0.18, { s: 0.55, plane: 'bas' });
    smoke(pen, 'w', 'poix', (beat - 17) / 13, x + r * 0.1, y + r * 0.32, {
      s: 0.5,
      plane: 'bas',
    });
  },
};

/** Une zone d'element seul, sans reaction : sa tache, et trois choses qui y vivent. */
const PLAIN: Readonly<Record<number, { soil: Soil; alpha: number }>> = {
  [ELEMENT.NEUTRE]: { soil: 'brulure', alpha: 0.45 },
  [ELEMENT.BRAISE]: { soil: 'lave', alpha: 0.8 },
  [ELEMENT.GIVRE]: { soil: 'givre', alpha: 0.8 },
  [ELEMENT.FOUDRE]: { soil: 'brulure', alpha: 0.7 },
  [ELEMENT.POIX]: { soil: 'poix', alpha: 0.8 },
  [ELEMENT.CHAUX]: { soil: 'chaux', alpha: 0.75 },
  [ELEMENT.VIF_ARGENT]: { soil: 'mercure', alpha: 0.75 },
};
export function elementZone(
  pen: Pen,
  element: number,
  x: number,
  y: number,
  r: number,
  u: number,
  life: number,
  seed: number,
  bare = false,
): void {
  const look = PLAIN[element] ?? PLAIN[ELEMENT.NEUTRE];
  if (!look) {
    return;
  }
  const worn = clamp01((u - life * 0.75) / (life * 0.25));
  // ⚠️ Une zone prolongee renait (`bornTick`) : la tache ne rejoue pas son
  // apparition depuis zero, elle fremit.
  const grow = 0.86 + 0.14 * clamp01(u / 6);
  pen.soil(look.soil, x, y, r, { grow, worn: worn * 0.6, alpha: look.alpha, flip: seed > 3 });
  if (element === ELEMENT.NEUTRE || bare || worn > 0.7) {
    return;
  }
  pen.centerY = y;
  const ramp = RAMP_OF[element] ?? 'fumee';
  for (let j = 0; j < 3; j++) {
    const cycle = 30 + 8 * j;
    const t = u + j * 13 + Math.floor(seed * 9);
    const turn = Math.floor(t / cycle);
    const k = (t % cycle) / cycle;
    const a = h1(j + turn * 5, Math.floor(seed * 100)) * TAU;
    const d = r * (0.25 + 0.5 * h1(turn, j + 3));
    const [px, py] = on(x, y, a, d);
    if (element === ELEMENT.BRAISE) {
      flame(pen, px, py, 24 * Math.sin(Math.PI * k), t, 'bas');
    } else if (element === ELEMENT.FOUDRE) {
      if (k < 0.24) {
        const [qx, qy] = on(x, y, a + 2.2, d);
        bolt(pen, px, py, qx, qy, u >> 1, 1, 4);
      }
    } else if (element === ELEMENT.VIF_ARGENT) {
      smoke(pen, 'w', ramp, k * 2, px, py, { s: 0.35, plane: 'bas' });
    } else {
      puff(pen, ramp, px, py - 8 * k, k, 0.45, { a: j, plane: 'bas' });
    }
  }
}

/** Les ennemis d'une demonstration sont sonnes : le guide seul les connait. */
export const STUNS: ReadonlySet<number> = new Set([REACTION.COURT_CIRCUIT, REACTION.AVEUGLEMENT]);
