import { COMBO_IDS, reactionHelp } from './combos';
import { elementLabel } from './element-icons';
import { elementIcon, PLAYER_COLORS, PLAYER_SHAPES, playerIndex, reactionIcon } from './icons';

/**
 * La roue des reactions : six elements en cercle, quinze traits, un sceau au
 * milieu de chacun. Un trait plein aux deux couleurs : l'equipe sait declencher
 * la reaction ; en pointilles : il lui manque un element.
 *
 * Rend du SVG en texte, PUR : le HUD, le salon, l'ecran de chargement, le
 * guide et le bilan montrent la meme roue a cinq tailles.
 */

/** Qui porte quoi : identifiant de joueur -> elements (sans le neutre). */
export type Team = ReadonlyMap<number, ReadonlySet<number>>;

export interface WheelOptions {
  /** Diametre d'un element ; sinon une fraction du cote. */
  node?: number;
  /** Diametre d'un sceau ; sinon une fraction du cote. */
  seal?: number;
  /** Epaisseur d'un trait plein. */
  width?: number;
  /** Les sceaux au milieu des traits. Defaut : a partir de 360 px. */
  seals?: boolean;
  /** Les formes des joueurs sous leurs elements. */
  pips?: boolean;
  /** Le disque sombre derriere, opacite. */
  back?: number;
  /** La reaction qui vient d'avoir lieu : grand sceau au centre, trait qui bat. */
  fresh?: number | null;
  /** Les sceaux se choisissent (guide) : `data-re`, focus au clavier. */
  pick?: boolean;
}

/** L'ordre des elements autour du cercle, du haut en tournant a droite. */
const RING = [1, 3, 2, 6, 5, 4] as const;
/** Teinte claire et teinte franche de chaque element, lisibles sur le sombre. */
const TINTS: Readonly<Record<number, string>> = {
  1: '#ff6a2e',
  2: '#5cc4f5',
  3: '#f5cf2a',
  4: '#8a5428',
  5: '#e2d4b0',
  6: '#a49dff',
};
const NIGHT = '#1b1a2e';

const f = (n: number): string => n.toFixed(1);

/** Les reactions que cette equipe sait declencher : les deux elements y sont. */
export function coveredCombos(team: Team): number[] {
  const known = new Set([...team.values()].flatMap((s) => [...s]));
  return COMBO_IDS.filter((id) => {
    const { a, b } = reactionHelp(id);
    return known.has(a) && known.has(b);
  });
}

let serial = 0;

export function wheelSvg(size: number, team: Team, o: WheelOptions = {}): string {
  const uid = `roue${++serial}`;
  const c = size / 2;
  const node = o.node ?? Math.round(size * 0.19);
  const seal = o.seal ?? Math.round(size * 0.118);
  const seals = o.seals ?? size >= 360;
  const width = o.width ?? Math.max(5, size / 52);
  const pips = o.pips ?? true;
  const radius = c - node / 2 - (pips ? 9 : 4);
  const polar = (step: number, r: number): [number, number] => {
    const a = -Math.PI / 2 + (step * Math.PI) / 3;
    return [c + Math.cos(a) * r, c + Math.sin(a) * r];
  };
  const covered = new Set(coveredCombos(team));
  let defs = '';
  let lines = '';
  let tops = '';

  // Les traits eteints d'abord : un trait plein ne passe jamais dessous.
  const ids = [...COMBO_IDS].sort((p, q) => Number(covered.has(p)) - Number(covered.has(q)));
  for (const id of ids) {
    const { a, b, title } = reactionHelp(id);
    const fresh = o.fresh === id;
    const lit = covered.has(id) || fresh;
    let i = RING.indexOf(a as (typeof RING)[number]);
    let j = RING.indexOf(b as (typeof RING)[number]);
    let gap = (j - i + 6) % 6;
    if (gap > 3) {
      [i, j] = [j, i];
      gap = 6 - gap;
    }
    const mid =
      gap === 1
        ? polar(i + 0.5, radius * 0.93)
        : gap === 2
          ? polar(i + 1, radius * 0.5)
          : polar(i + 1.5 + (i % 2 ? 3 : 0), radius * 0.235);
    const [x1, y1] = polar(RING.indexOf(a as (typeof RING)[number]), radius);
    const [x2, y2] = polar(RING.indexOf(b as (typeof RING)[number]), radius);
    const d = `M${f(x1)} ${f(y1)}Q${f(2 * mid[0] - (x1 + x2) / 2)} ${f(2 * mid[1] - (y1 + y2) / 2)} ${f(x2)} ${f(y2)}`;
    const grad = `${uid}-${id}`;
    defs += `<linearGradient id="${grad}" gradientUnits="userSpaceOnUse" x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}"><stop offset=".5" stop-color="${TINTS[a]}"/><stop offset=".5" stop-color="${TINTS[b]}"/></linearGradient>`;
    const trait = lit
      ? `<path d="${d}" fill="none" stroke="${NIGHT}" stroke-width="${f(width + 6)}"/><path${fresh ? ' class="new"' : ''} d="${d}" fill="none" stroke="url(#${grad})" stroke-width="${f(width)}"/>` +
        (width > 6
          ? `<path d="${d}" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="${f(width * 0.22)}"/>`
          : '')
      : `<path d="${d}" fill="none" stroke="${NIGHT}" stroke-opacity=".55" stroke-width="${f(width * 0.45 + 2)}" stroke-dasharray="${f(width * 0.9)} ${f(width * 1.1)}"/>`;
    const hit = o.pick ? `<path d="${d}" fill="none" stroke="transparent" stroke-width="26"/>` : '';
    lines += `<g${o.pick ? ` data-re="${id}" aria-hidden="true"` : ''}><title>${title}</title><g class="tr">${trait}${hit}</g></g>`;
    if (seals) {
      const r = seal / 2;
      const [mx, my] = mid;
      const mark = lit
        ? `<g class="m"><circle cx="${f(mx)}" cy="${f(my)}" r="${f(r + 5)}" fill="${NIGHT}"/><circle class="bd" cx="${f(mx)}" cy="${f(my)}" r="${f(r + 1)}" fill="#39404c" stroke="#e9b44c" stroke-width="3"/><image href="${reactionIcon(a, b)}" x="${f(mx - r * 0.86)}" y="${f(my - r * 0.86)}" width="${f(r * 1.72)}" height="${f(r * 1.72)}"/></g>`
        : `<g class="m"><circle cx="${f(mx)}" cy="${f(my)}" r="${f(r * 0.78)}" fill="#2c313b" stroke="${NIGHT}" stroke-width="3"/><image href="${reactionIcon(a, b)}" x="${f(mx - r * 0.56)}" y="${f(my - r * 0.56)}" width="${f(r * 1.12)}" height="${f(r * 1.12)}" style="filter:brightness(0);opacity:.55"/></g>`;
      tops += o.pick
        ? `<g data-re="${id}" tabindex="0" role="button" aria-label="${title}"><title>${title}</title>${mark}</g>`
        : mark;
    }
  }

  let nodes = '';
  for (const [k, e] of RING.entries()) {
    const [x, y] = polar(k, radius);
    const r = node / 2;
    const who = [...team].filter(([, s]) => s.has(e)).map(([id]) => id);
    const on = who.length > 0;
    nodes += `<g><title>${elementLabel(e)}</title><circle cx="${f(x)}" cy="${f(y)}" r="${f(r + 3)}" fill="${NIGHT}"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(r - 1)}" fill="${on ? '#39404c' : '#4a515d'}" stroke="${on ? TINTS[e] : '#6b7480'}" stroke-width="${node > 60 ? 5 : 3}"/><image href="${elementIcon(e)}" x="${f(x - r * 0.74)}" y="${f(y - r * 0.74)}" width="${f(r * 1.48)}" height="${f(r * 1.48)}"${on ? '' : ' style="filter:grayscale(1) brightness(.6)"'}/>`;
    if (pips) {
      nodes += who
        .map((id, i) => {
          const p = playerIndex(id);
          return `<path transform="translate(${f(x - (who.length - 1) * 10 + i * 20 - 10.5)} ${f(y + r - 10)}) scale(.88)" d="${PLAYER_SHAPES[p]}" fill="${PLAYER_COLORS[p]}" stroke="${NIGHT}" stroke-width="4" stroke-linejoin="round"/>`;
        })
        .join('');
    }
    nodes += '</g>';
  }
  const back = o.back
    ? `<circle cx="${c}" cy="${c}" r="${f(radius)}" fill="${NIGHT}" fill-opacity="${o.back}"/>`
    : '';
  let centre = '';
  if (o.fresh != null) {
    const { a, b } = reactionHelp(o.fresh);
    centre = `<g class="pulse"><circle cx="${c}" cy="${c}" r="${f(size * 0.155)}" fill="${NIGHT}"/><circle cx="${c}" cy="${c}" r="${f(size * 0.135)}" fill="#39404c" stroke="#ffe27a" stroke-width="4"/><image href="${reactionIcon(a, b)}" x="${f(c - size * 0.115)}" y="${f(c - size * 0.115)}" width="${f(size * 0.23)}" height="${f(size * 0.23)}"/></g>`;
  }
  return `<svg class="hx" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="${o.pick ? 'group' : 'img'}" aria-label="Réactions couvertes : ${covered.size} sur ${COMBO_IDS.length}"><defs>${defs}</defs>${back}${lines}${tops}${nodes}${centre}</svg>`;
}
