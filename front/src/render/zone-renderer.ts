import { ZONE_RADIUS } from '@shared/constants';
import { ELEMENT } from '@shared/elements';
import type { ZoneField } from '@shared/zones';

/**
 * Bord interieur le plus creux qu'une silhouette ait le droit de dessiner, en
 * fraction du rayon. Les flammes, les dents et les cotes de l'hexagone ondulent
 * ENTRE ce creux et le rayon de la regle : l'oeil lit toujours un bord a moins
 * de 15 % du vrai, et l'enveloppe exterieure tombe dessus exactement.
 */
export const RIM_MIN = 0.85;

/** Comment le bord d'une silhouette est trace. */
export type RimStroke = 'plein' | 'pointille' | 'anneaux';

/**
 * L'identite visuelle d'un element : sa silhouette ET son animation. Partagee
 * par les zones et les anneaux de marque (`mark-renderer.ts`) — un element doit
 * se reconnaitre de la meme facon au sol et sous les pieds.
 */
export interface ElementLook {
  /** Rayon du bord a l'angle `theta`, en fraction du rayon, dans [`RIM_MIN`, 1]. */
  readonly rim: (theta: number) => number;
  readonly stroke: RimStroke;
  /** Rotation, en radians par seconde (zones seulement — voir `mark-renderer.ts`). */
  readonly spin: number;
  /** Respiration de l'echelle : frequence (Hz) et amplitude (fraction). */
  readonly pulseHz: number;
  readonly pulseAmp: number;
  /** Scintillement de l'opacite : amplitude (fraction retiree au pire) et frequence (Hz). */
  readonly flicker: number;
  readonly flickerHz: number;
}

/** Amplitude de pulsation la plus forte de la table : borne ce que le bord deborde du rayon de la regle. */
export const MAX_PULSE_AMP = 0.04;

const TAU = Math.PI * 2;
const SIXTH = Math.PI / 3;

const NEUTRE_LOOK: ElementLook = {
  rim: () => 1,
  stroke: 'plein',
  spin: 0,
  pulseHz: 0,
  pulseAmp: 0,
  flicker: 0,
  flickerHz: 0,
};

/**
 * La table des silhouettes, une ligne par element.
 *
 * - **Braise** : neuf langues de flamme (`|sin|^3` : pointes etroites, creux
 *   larges), qui tournent et vacillent.
 * - **Givre** : un hexagone de cristal, sommets sur le rayon, qui tourne
 *   lentement et ne tremble pas — le froid est immobile.
 * - **Foudre** : une couronne crenelee en dents de scie qui crepite vite et
 *   tourne a rebours.
 * - **Poix** : une flaque irreguliere, lente, qui respire profondement.
 * - **Chaux** : un nuage pointille de bouffees, qui derive.
 * - **Vif-argent** : des anneaux concentriques ouverts, qui tournent vite et
 *   pulsent — la seule silhouette dont la rotation se voit sur un cercle,
 *   grace aux breches.
 */
const LOOKS: Record<number, ElementLook> = {
  [ELEMENT.NEUTRE]: NEUTRE_LOOK,
  [ELEMENT.BRAISE]: {
    rim: (t) => RIM_MIN + (1 - RIM_MIN) * Math.abs(Math.sin(4.5 * t)) ** 3,
    stroke: 'plein',
    spin: 0.6,
    pulseHz: 2.2,
    pulseAmp: 0.03,
    flicker: 0.25,
    flickerHz: 7,
  },
  [ELEMENT.GIVRE]: {
    rim: (t) => Math.cos(Math.PI / 6) / Math.cos((((t % SIXTH) + SIXTH) % SIXTH) - Math.PI / 6),
    stroke: 'plein',
    spin: 0.25,
    pulseHz: 0,
    pulseAmp: 0,
    flicker: 0.08,
    flickerHz: 0.5,
  },
  [ELEMENT.FOUDRE]: {
    rim: (t) => {
      const x = (t / TAU) * 14;
      return RIM_MIN + (1 - RIM_MIN) * (1 - Math.abs(2 * (x - Math.floor(x)) - 1));
    },
    stroke: 'plein',
    spin: -1.2,
    pulseHz: 5,
    pulseAmp: 0.015,
    flicker: 0.5,
    flickerHz: 11,
  },
  [ELEMENT.POIX]: {
    rim: (t) => 0.925 + 0.045 * Math.sin(3 * t + 1.3) + 0.03 * Math.sin(5 * t + 0.4),
    stroke: 'plein',
    spin: 0.08,
    pulseHz: 0.4,
    pulseAmp: MAX_PULSE_AMP,
    flicker: 0,
    flickerHz: 0,
  },
  [ELEMENT.CHAUX]: {
    rim: () => 1,
    stroke: 'pointille',
    spin: 0.35,
    pulseHz: 0.8,
    pulseAmp: 0.02,
    flicker: 0.12,
    flickerHz: 1.2,
  },
  [ELEMENT.VIF_ARGENT]: {
    rim: () => 1,
    stroke: 'anneaux',
    spin: 1.8,
    pulseHz: 1.6,
    pulseAmp: 0.035,
    flicker: 0,
    flickerHz: 0,
  },
};

/**
 * La silhouette d'un element. Un element sans ligne retombe sur celle du
 * Neutre — et le test « deux elements, deux silhouettes » rougit alors, ce qui
 * est exactement le rappel voulu quand une ligne s'ajoute a `ELEMENT_DEFS`.
 */
export function lookOf(element: number): ElementLook {
  return LOOKS[element] ?? NEUTRE_LOOK;
}

/**
 * Facteur d'echelle de la respiration, `1` au repos. `seed` decale la phase
 * par creneau pour que cent anneaux ne battent pas a l'unisson.
 */
export function lookPulse(look: ElementLook, seconds: number, seed: number): number {
  return 1 + look.pulseAmp * Math.sin(TAU * look.pulseHz * seconds + seed);
}

/**
 * Facteur d'opacite du scintillement, dans [1 - `flicker`, 1]. Deux sinus de
 * frequences incommensurables : un crepitement irregulier, pas un clignotant.
 * Au carre pour rester a 1 quand les deux s'annulent (t = 0, seed = 0).
 */
export function lookFlicker(look: ElementLook, seconds: number, seed: number): number {
  const w = TAU * look.flickerHz * seconds;
  const c = 0.5 * (Math.sin(w + seed) + Math.sin(1.73 * w + 2 * seed));
  return 1 - look.flicker * c * c;
}

/** Decalage de phase d'un creneau : l'angle d'or, qui ne se repete jamais. */
export function slotSeed(slot: number): number {
  return slot * 2.399963;
}

/** Points du trace d'une silhouette. Assez pour que les 14 dents de la Foudre restent nettes. */
const RIM_SEGMENTS = 112;

/**
 * Trace le bord d'une silhouette, centre en (`cx`, `cy`), le rayon `1` de
 * `look.rim` valant `radius` pixels. Partage avec `mark-renderer.ts`.
 *
 * N'emploie que `beginPath`/`moveTo`/`lineTo`/`closePath`/`arc`/`fill`/`stroke`
 * — ce que le bouchon de `stage.test.ts` fournit.
 */
export function strokeLook(
  ctx: CanvasRenderingContext2D,
  look: ElementLook,
  cx: number,
  cy: number,
  radius: number,
  lineWidth: number,
  alpha: number,
): void {
  const color = `rgba(255, 255, 255, ${alpha})`;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';
  if (look.stroke === 'pointille') {
    const puffs = 14;
    for (let k = 0; k < puffs; k++) {
      const t = (TAU * k) / puffs;
      ctx.beginPath();
      ctx.arc(cx + radius * Math.cos(t), cy + radius * Math.sin(t), lineWidth * 0.85, 0, TAU);
      ctx.fill();
    }
    return;
  }
  if (look.stroke === 'anneaux') {
    // Trois arcs ouverts dehors, deux dedans decales : les breches sont ce qui
    // fait voir la rotation.
    for (const [ring, arcs, width, offset] of [
      [1, 3, 1, 0],
      [0.62, 2, 0.6, 0.9],
    ] as const) {
      const span = TAU / arcs;
      for (let k = 0; k < arcs; k++) {
        const a0 = offset + k * span;
        ctx.lineWidth = lineWidth * width;
        ctx.beginPath();
        ctx.arc(cx, cy, radius * ring, a0, a0 + span * 0.78);
        ctx.stroke();
      }
    }
    return;
  }
  tracePath(ctx, look, cx, cy, radius);
  ctx.stroke();
}

function tracePath(
  ctx: CanvasRenderingContext2D,
  look: ElementLook,
  cx: number,
  cy: number,
  radius: number,
): void {
  ctx.beginPath();
  for (let k = 0; k <= RIM_SEGMENTS; k++) {
    const t = (TAU * k) / RIM_SEGMENTS;
    const r = radius * look.rim(t);
    const x = cx + r * Math.cos(t);
    const y = cy + r * Math.sin(t);
    if (k === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.closePath();
}

/**
 * Marge de culling : un demi-diametre de zone, pour qu'un disque dont le
 * centre vient de sortir du cadre continue de teindre le bord de l'ecran au
 * lieu de disparaitre d'un coup.
 */
const CULL_MARGIN = ZONE_RADIUS;

/**
 * Ce que `selectZones` a besoin de connaitre de la vue — structurellement un
 * `Rectangle` de Pixi, ecrit comme une interface pour que le test n'ait pas a
 * en construire un.
 */
export interface ViewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Choisit les zones a dessiner au tick `tick` : celles qui sont VIVANTES et
 * dans le cadre. Ecrit leurs creneaux dans `out` et rend leur nombre — pure,
 * sans allocation, testable sans Pixi ni canevas, meme motif que `sortByDepth`
 * dans `horde-renderer.ts`.
 *
 * ⚠️ **`aliveAt`, et surtout pas `zones.count`.** Le client garde
 * volontairement ses zones mortes `ROLLBACK_DEPTH_TICKS` ticks de plus dans le
 * tableau, pour pouvoir rejouer un tick ou elles vivaient encore (voir
 * `GameClient#advanceHorde` et la doc de `ZoneField.aliveAt`). Dessiner tout ce
 * que le tableau contient laisserait donc chaque zone visible ~0,27 s de trop,
 * partout, en permanence — et personne ne saurait dire pourquoi les disques
 * du client survivent a ceux du serveur.
 */
export function selectZones(
  zones: ZoneField,
  tick: number,
  view: ViewBounds,
  out: Int32Array,
): number {
  const minX = view.x - CULL_MARGIN;
  const maxX = view.x + view.width + CULL_MARGIN;
  const minY = view.y - CULL_MARGIN;
  const maxY = view.y + view.height + CULL_MARGIN;

  let count = 0;
  for (let i = 0; i < zones.count && count < out.length; i++) {
    if (!zones.aliveAt(i, tick)) {
      continue;
    }
    const x = zones.x[i] ?? 0;
    const y = zones.y[i] ?? 0;
    if (x < minX || x > maxX || y < minY || y > maxY) {
      continue;
    }
    out[count] = i;
    count++;
  }
  return count;
}
