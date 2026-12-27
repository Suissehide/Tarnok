import { REACTION_RADIUS } from '@shared/constants';
import { ELEMENT } from '@shared/elements';
import { REACTION, reactionOfId } from '@shared/reactions';

import { CanvasPen } from '../render/fx/canvas-pen';
import {
  AMORCE_RADIUS,
  APPAT_TAIL_TICKS,
  amorce,
  appat,
  relais,
  rempart,
} from '../render/fx/moments';
import { h1, puff, TAU } from '../render/fx/pen';
import {
  BURST_TICKS,
  elementZone,
  reactionBurst,
  reactionWindup,
  reactionZone,
  STUNS,
  WINDUP_TICKS,
} from '../render/fx/reactions';
import { unitSheets } from '../render/player-renderer';
import { reactionHelp } from './combos';
import { ASSETS_BASE } from './config';
import { paintGrass } from './scenes';

/**
 * Les loupes du guide : la VRAIE animation du jeu (`render/fx/`), rejouee en
 * boucle sur un coin d'herbe avec quelques monstres.
 *
 * ⚠️ Une loupe hors de l'ecran ne dessine rien : le guide reste dans la page
 * pendant toute la partie.
 */

const MS_PER_TICK = 1000 / 30;
/** Deux pixels de canevas par px monde, comme les planches. */
const SCALE = 2;

interface Foe {
  sheet: HTMLImageElement;
  x: number;
  y: number;
  /** Tick ou il tombe ; jamais si absent. */
  dies?: number;
  stunned?: boolean;
  phase: number;
}

const sheets = new Map<string, HTMLImageElement>();
function sheet(path: string): HTMLImageElement {
  let img = sheets.get(path);
  if (!img) {
    img = new Image();
    img.src = `${ASSETS_BASE}/${path}`;
    sheets.set(path, img);
  }
  return img;
}
const FOES = [
  'Monsters/Skull/Skull_Idle.png',
  'Monsters/Torch%20Goblin/Torch%20Goblin_Idle.png',
  'Monsters/Gnome/Gnome_Idle.png',
] as const;

const FRAME = 192;
/** Hauteur des pieds dans une image de 192. */
const FOOT = 132;

function drawBody(
  pen: CanvasPen,
  img: HTMLImageElement,
  x: number,
  y: number,
  frame: number,
  flip = false,
): void {
  pen.body(y, (g) => {
    if (!img.naturalWidth) {
      return;
    }
    const n = Math.max(1, Math.floor(img.naturalWidth / FRAME));
    g.save();
    g.translate(x, y);
    g.scale(flip ? -0.5 : 0.5, 0.5);
    g.drawImage(img, (frame % n) * FRAME, 0, FRAME, FRAME, -FRAME / 2, -FOOT, FRAME, FRAME);
    g.restore();
  });
}

function drawFoes(pen: CanvasPen, foes: readonly Foe[], u: number): void {
  for (const f of foes) {
    if (f.dies !== undefined && u >= f.dies) {
      const k = (u - f.dies) / 14;
      if (k < 1) {
        puff(pen, 'fumee', f.x, f.y - 10, k, 0.8);
      }
      continue;
    }
    drawBody(
      pen,
      f.sheet,
      f.x,
      f.y,
      f.stunned && u > WINDUP_TICKS ? 0 : (u >> 2) + f.phase,
      f.phase % 2 === 0,
    );
  }
}

const ring = (n: number, x: number, y: number, rx: number, ry: number): Omit<Foe, 'sheet'>[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * TAU + 0.5;
    const q = 0.75 + 0.35 * h1(i, 3);
    return { x: x + Math.cos(a) * rx * q, y: y + Math.sin(a) * ry * q, phase: i };
  });
const foe = (f: Omit<Foe, 'sheet'>): Foe => ({
  ...f,
  sheet: sheet(FOES[f.phase % FOES.length] ?? FOES[0]),
});

/** Une reaction : l'elan, le choc, puis la zone — le temps vrai, sauf une vie de zone un peu coupee. */
export function reactionDemo(
  pen: CanvasPen,
  id: number,
  w: number,
  h: number,
  clock: number,
): void {
  const def = reactionOfId(id);
  const { a, b } = reactionHelp(id);
  // Le Choc thermique, hors de la table, ne laisse pas de zone a lui.
  const life = def ? 90 : 0;
  const total = WINDUP_TICKS + Math.max(BURST_TICKS, life) + 16;
  const u = clock % total;
  const x = w / 2;
  const y = h * 0.66;
  const stunned = STUNS.has(id);
  drawFoes(
    pen,
    ring(6, x, y, 96, 56).map((f) =>
      foe({ ...f, stunned, dies: stunned || f.phase % 3 ? undefined : WINDUP_TICKS + 3 }),
    ),
    u,
  );
  reactionWindup(pen, id, a, b, x, y, u);
  const v = u - WINDUP_TICKS;
  if (v >= 0) {
    if (life > 0 && v < life) {
      reactionZone(pen, id, x, y, def?.zoneRadius ?? REACTION_RADIUS, v, life);
    }
    // ⚠️ Au vrai rayon : de 42 a 101 px, la taille aussi les distingue.
    const r = def?.radius || def?.zoneRadius || REACTION_RADIUS;
    reactionBurst(pen, id, a, b, x, y, r, v);
  }
}

const VERB_TOTAL: Readonly<Record<string, number>> = {
  amorce: 150,
  rempart: 164,
  appat: 150,
  relais: 74,
};

/**
 * L'Amorce ne blesse pas : seule, elle ne se comprend pas. La loupe joue donc
 * ses trois temps — la pose, les monstres marques, le coup d'un AUTRE element
 * qui fait partir la reaction.
 */
function amorceDemo(
  pen: CanvasPen,
  x: number,
  y: number,
  u: number,
  hero: (classId: number, hx: number, hy: number, player?: number) => void,
): void {
  const life = 88;
  const SHOT = 66;
  const HIT = 80;
  hero(0, x - 150, y + 26);
  hero(2, x + 158, y - 24, 2);
  const foes = ring(5, x, y, 128, 118).map((f) => {
    const k = 0.62 * Math.min(1, u / 34);
    return { ...f, x: f.x + (x - f.x) * k, y: f.y + (y - f.y) * k };
  });
  const target = foes[0] ?? { x, y };
  drawFoes(
    pen,
    foes.map((f) => foe({ ...f, dies: HIT + 3 })),
    u,
  );
  if (u < life) {
    elementZone(pen, ELEMENT.BRAISE, x, y, AMORCE_RADIUS, u, life, 0.4);
    amorce(pen, x, y, ELEMENT.BRAISE, u, life);
  }
  for (const [i, f] of foes.entries()) {
    const inside = u - 24 - i * 5;
    if (inside > 0 && u < HIT) {
      pen.icon('el-1', f.x, f.y - 50, 20 * Math.min(1, inside / 5));
    }
  }
  if (u >= SHOT && u < HIT) {
    const k = (u - SHOT) / (HIT - SHOT);
    const sx = x + 150;
    const sy = y - 44;
    const a = Math.atan2(target.y - 16 - sy, target.x - sx);
    pen.pose('esq', 2, sx + (target.x - sx) * k, sy + (target.y - 16 - sy) * k, {
      a,
      s: 1.3,
      plane: 'haut',
    });
  }
  reactionBurst(
    pen,
    REACTION.AUCUNE,
    ELEMENT.BRAISE,
    ELEMENT.GIVRE,
    target.x,
    target.y,
    REACTION_RADIUS,
    u - HIT,
  );
}

export function verbDemo(pen: CanvasPen, verb: string, w: number, h: number, clock: number): void {
  const total = VERB_TOTAL[verb] ?? 100;
  const u = clock % total;
  const x = w / 2;
  const y = h * 0.56;
  const hero = (classId: number, hx: number, hy: number, player = 1): void => {
    const s = unitSheets(player, classId);
    drawBody(pen, sheet(s.idle), hx, hy, u >> 2);
  };
  if (verb === 'amorce') {
    amorceDemo(pen, x, y, u, hero);
  } else if (verb === 'rempart') {
    hero(1, x - 22, y + 6);
    hero(3, x + 40, y + 24, 2);
    rempart(pen, x, y, u, 150);
  } else if (verb === 'appat') {
    drawFoes(
      pen,
      ring(6, x, y, 150, 100).map((f) => {
        const k = Math.min(1, Math.max(0, (u - 14) / 46)) * 0.62;
        return foe({ ...f, x: f.x + (x - f.x) * k, y: f.y + (y - f.y) * k });
      }),
      u,
    );
    appat(pen, x, y, ELEMENT.POIX, u, total - APPAT_TAIL_TICKS - 14);
  } else {
    const x0 = x - 120;
    const y0 = y + 60;
    const x1 = x + 100;
    const y1 = y - 30;
    hero(0, x1 + 24, y1 + 8, 2);
    drawFoes(pen, ring(4, x0, y0, 60, 40).map(foe), u);
    if (u < 8) {
      hero(3, x0, y0);
    } else if (u > 24) {
      hero(3, x1 - 18, y1);
    }
    relais(pen, x0, y0, x1 - 18, y1, u - 4);
  }
}

class Demo {
  readonly #canvas: HTMLCanvasElement;
  readonly #ground = document.createElement('canvas');
  readonly #pen: CanvasPen;
  readonly #w: number;
  readonly #h: number;
  #shown = false;
  #raf = 0;
  #id = '';
  #from = 0;
  #last = -1;

  constructor(canvas: HTMLCanvasElement) {
    const reaction = canvas.dataset.demo === 'reaction';
    // La loupe des verbes est presque carree : il y faut tout le cercle.
    this.#w = reaction ? 448 : 396;
    this.#h = reaction ? 252 : 363;
    this.#canvas = canvas;
    this.#pen = new CanvasPen();
    for (const c of [canvas, this.#ground]) {
      c.width = this.#w * SCALE;
      c.height = this.#h * SCALE;
    }
    void paintGrass(this.#ground);
    new IntersectionObserver((entries) => {
      this.#shown = entries.at(-1)?.isIntersecting ?? false;
      if (this.#shown && !this.#raf) {
        this.#raf = requestAnimationFrame(this.#loop);
      }
    }).observe(canvas);
  }

  readonly #loop = (now: number): void => {
    this.#raf = 0;
    if (!this.#shown) {
      return;
    }
    this.#raf = requestAnimationFrame(this.#loop);
    const id = this.#canvas.dataset.id ?? '';
    if (id !== this.#id) {
      this.#id = id;
      this.#from = now;
      this.#last = -1;
    }
    const clock = Math.floor((now - this.#from) / MS_PER_TICK);
    if (clock !== this.#last) {
      this.#last = clock;
      this.#paint(clock);
    }
  };

  #paint(clock: number): void {
    const g = this.#canvas.getContext('2d');
    if (!g) {
      return;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.imageSmoothingEnabled = false;
    g.drawImage(this.#ground, 0, 0);
    g.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    if (this.#canvas.dataset.demo === 'reaction') {
      reactionDemo(this.#pen, Number(this.#id), this.#w, this.#h, clock);
    } else {
      verbDemo(this.#pen, this.#id, this.#w, this.#h, clock);
    }
    this.#pen.flush(g);
  }
}

/** Anime chaque canevas `data-demo` de `root`. Sans observateur (tests), rien ne tourne. */
export function wireDemos(root: HTMLElement): void {
  if (typeof IntersectionObserver === 'undefined') {
    return;
  }
  for (const canvas of root.querySelectorAll<HTMLCanvasElement>('canvas[data-demo]')) {
    new Demo(canvas);
  }
}
