import armesUrl from '../../assets/fx/armes.webp';
import forgeMeta from '../../assets/fx/forge.json';
import forgeUrl from '../../assets/fx/forge.webp';
import ringMeta from '../../assets/fx/rempart.json';
import ringUrl from '../../assets/fx/rempart.webp';
import soilMeta from '../../assets/fx/sols.json';
import soilUrl from '../../assets/fx/sols.webp';
import { iconUrl } from '../../ui/icons';
import type { Strip } from './clips';
import { cellOf, loadParticles, type Ramp, SHEETS, type Sheet, tintedSheet } from './particles';
import type { Pen, Plane, PoseOptions, Soil, SoilOptions, Sprite } from './pen';

const TEXEL = 0.5;
const SOIL_ASPECT = 0.9 / 0.8;

type Draw = (g: CanvasRenderingContext2D) => void;

const css = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/** Une image chargee une fois pour toutes les loupes. */
const images = new Map<string, HTMLImageElement>();
function load(url: string): HTMLImageElement {
  let img = images.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    images.set(url, img);
  }
  return img;
}

/**
 * Le crayon des loupes du guide : le meme contrat que `PixiPen`, sur un canevas
 * 2D. Il note ce que les choregraphies demandent, puis peint plan par plan —
 * les corps de la demonstration s'inserent entre les deux (`body`).
 */
export class CanvasPen implements Pen {
  centerY = 0;
  /** Le guide joue une reaction a la fois : le voile n'y sert pas. */
  veil = 1;
  #soils: Draw[] = [];
  #shapes: Record<Plane, Draw[]> = { bas: [], haut: [] };
  #glows: Draw[] = [];
  #poses: { z: number; draw: Draw }[] = [];

  readonly #forge = load(forgeUrl);
  readonly #soil = load(soilUrl);
  readonly #ring = load(ringUrl);
  readonly #armes = load(armesUrl);

  constructor() {
    void loadParticles();
  }

  #image(
    img: HTMLImageElement | HTMLCanvasElement,
    sx: number,
    sy: number,
    w: number,
    h: number,
    x: number,
    y: number,
    ax: number,
    ay: number,
    kx: number,
    ky: number,
    a = 0,
  ): Draw {
    return (g) => {
      if (img instanceof HTMLImageElement && !img.naturalWidth) {
        return;
      }
      g.save();
      g.translate(x, y);
      g.rotate(a);
      g.scale(kx, ky);
      g.drawImage(img, sx, sy, w, h, -ax, -ay, w, h);
      g.restore();
    };
  }

  /** Un corps de la demonstration, trie avec les objets par la hauteur de ses pieds. */
  body(y: number, draw: Draw): void {
    this.#poses.push({ z: y, draw });
  }

  pose(name: Sprite, frame: number, x: number, y: number, o: PoseOptions = {}): void {
    const s = o.s ?? 1;
    const [sx = 0, sy = 0, w = 1, h = 1, n = 1, ax = 0, ay = 0] = forgeMeta[name];
    if (s < 0.04) {
      return;
    }
    const i = Math.max(0, Math.min(n - 1, Math.floor(frame)));
    this.#poses.push({
      z: (o.z ?? y) + (o.plane === 'haut' ? 1e5 : o.plane === 'bas' ? -1e5 : 0),
      draw: this.#image(
        this.#forge,
        sx + i * w,
        sy,
        w,
        h,
        x,
        y,
        ax,
        ay,
        s * (o.sx ?? 1) * TEXEL * (o.flip ? -1 : 1),
        s * (o.sy ?? 1) * TEXEL,
        o.a,
      ),
    });
  }

  strip(strip: Strip, x: number, y: number, o: PoseOptions = {}): void {
    const [sx = 0, sy = 0, w = 1, h = 1, ox = 0, oy = 0] = strip;
    this.#put(this.#armes, sx, sy, w, h, -ox, -oy, x, y, o);
  }

  fx(sheet: Sheet, ramp: Ramp, frame: number, x: number, y: number, o: PoseOptions = {}): void {
    const canvas = tintedSheet(sheet, ramp);
    const [, side, n] = SHEETS[sheet];
    if (canvas) {
      const i = Math.max(0, Math.min(n - 1, Math.floor(frame)));
      const [cx, cy] = cellOf(sheet, i);
      this.#put(canvas, cx, cy, side, side, side / 2, side / 2, x, y, o);
    }
  }

  #put(
    img: HTMLImageElement | HTMLCanvasElement,
    sx: number,
    sy: number,
    w: number,
    h: number,
    ax: number,
    ay: number,
    x: number,
    y: number,
    o: PoseOptions,
  ): void {
    const s = (o.s ?? 1) * TEXEL;
    const z = o.z ?? y;
    if (s >= 0.02) {
      this.#poses.push({
        z: o.plane === 'haut' ? z + 1e5 : o.plane === 'bas' ? z - 1e5 : z,
        draw: this.#image(
          img,
          sx,
          sy,
          w,
          h,
          x,
          y,
          ax,
          ay,
          s * (o.sx ?? 1) * (o.flip ? -1 : 1),
          s * (o.sy ?? 1),
          o.a,
        ),
      });
    }
  }

  soil(kind: Soil, x: number, y: number, r: number, o: SoilOptions = {}): void {
    const k = (o.grow ?? 1) * Math.sqrt(Math.max(0, 1 - (o.worn ?? 0)));
    const [small = 1, large = 1] = soilMeta.rayons;
    const big = r / TEXEL > (small + large) / 2;
    const [sx = 0, sy = 0, w = 1, h = 1] = soilMeta.sols[kind][big ? 1 : 0] ?? [];
    const s = (r / (big ? large : small)) * k;
    if (k >= 0.04) {
      const draw = this.#image(
        this.#soil,
        sx,
        sy,
        w,
        h,
        x,
        y,
        w / 2,
        h / 2,
        o.flip ? -s : s,
        s * SOIL_ASPECT * (o.squash ?? 1),
      );
      this.#soils.push((g) => {
        g.globalAlpha = o.alpha ?? 0.92;
        draw(g);
      });
    }
  }

  glow(x: number, y: number, r: number, color: number, alpha: number): void {
    if (r < 2 || alpha < 0.02) {
      return;
    }
    this.#glows.push((g) => {
      const c = css(color);
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, `${c}ff`);
      grad.addColorStop(0.4, `${c}66`);
      grad.addColorStop(1, `${c}00`);
      g.globalAlpha = Math.min(1, alpha * 0.8);
      g.fillStyle = grad;
      g.fillRect(x - r, y - r, 2 * r, 2 * r);
    });
  }

  ray(
    x: number,
    y: number,
    a: number,
    length: number,
    width: number,
    color: number,
    alpha: number,
  ): void {
    if (length < 4 || alpha <= 0.02) {
      return;
    }
    this.#glows.push((g) => {
      const c = css(color);
      g.save();
      g.translate(x, y);
      g.rotate(a);
      for (const half of [width / 2, width * 0.27]) {
        const fade = g.createLinearGradient(0, 0, length, 0);
        fade.addColorStop(0, `${c}80`);
        fade.addColorStop(0.55, `${c}57`);
        fade.addColorStop(1, `${c}00`);
        g.globalAlpha = Math.min(1, alpha);
        g.fillStyle = fade;
        g.beginPath();
        g.moveTo(0, -half * 0.12);
        g.lineTo(length, -half);
        g.lineTo(length, half);
        g.lineTo(0, half * 0.12);
        g.fill();
      }
      g.restore();
    });
  }

  poly(points: readonly number[], color: number, plane: Plane = 'haut'): void {
    this.#shapes[plane].push((g) => {
      g.fillStyle = css(color);
      g.beginPath();
      for (let i = 0; i < points.length; i += 2) {
        g.lineTo(points[i] ?? 0, points[i + 1] ?? 0);
      }
      g.fill();
    });
  }

  line(points: readonly number[], width: number, color: number, plane: Plane = 'haut'): void {
    this.#shapes[plane].push((g) => {
      g.strokeStyle = css(color);
      g.lineWidth = width;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      for (let i = 0; i < points.length; i += 2) {
        g.lineTo(points[i] ?? 0, points[i + 1] ?? 0);
      }
      g.stroke();
    });
  }

  disc(x: number, y: number, r: number, color: number, plane: Plane = 'haut'): void {
    this.#shapes[plane].push((g) => {
      g.fillStyle = css(color);
      g.fillRect(x - r, y - r, 2 * r, 2 * r);
    });
  }

  oval(x: number, y: number, rx: number, ry: number, color: number, plane: Plane = 'haut'): void {
    if (rx > 0.4 && ry > 0.4) {
      this.#shapes[plane].push((g) => {
        g.fillStyle = css(color);
        g.beginPath();
        g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        g.fill();
      });
    }
  }

  icon(name: string, x: number, y: number, size: number, angle = 0): void {
    const img = load(iconUrl(name));
    this.#poses.push({
      z: 2e5 + y,
      draw: (g) => this.#image(img, 0, 0, 104, 104, x, y, 52, 52, size / 104, size / 104, angle)(g),
    });
  }

  rampart(
    part: 'anneau' | 'lueur' | 'use',
    frame: number,
    x: number,
    y: number,
    tint = 0xffffff,
  ): void {
    const [sx = 0, sy = 0, w = 1, h = 1] =
      (part === 'use' ? ringMeta.use[frame] : ringMeta[part]) ?? [];
    const draw = this.#image(this.#ring, sx, sy, w, h, x, y, w / 2, h / 2, TEXEL, TEXEL);
    this.#soils.push((g) => {
      // Les gravures sont blanches dans la planche ; le guide les pose telles
      // quelles, a peine attenuees par leur teinte.
      g.globalAlpha = part === 'lueur' ? 0.55 + 0.45 * ((tint >> 16) / 255) : 1;
      draw(g);
    });
  }

  pennant(frame: number, x: number, y: number, scale: number, angle: number): void {
    const [sx = 0, sy = 0, w = 1, h = 1, , ax = 0, ay = 0] = ringMeta.etendard;
    const k = TEXEL * scale;
    this.#poses.push({
      z: y,
      draw: this.#image(this.#ring, sx + frame * w, sy, w, h, x, y, ax, ay, k, k, angle),
    });
  }

  /** Peint tout ce qui a ete note, et repart de zero. */
  flush(g: CanvasRenderingContext2D): void {
    const run = (list: readonly Draw[]): void => {
      for (const d of list) {
        d(g);
        g.globalAlpha = 1;
      }
    };
    run(this.#soils);
    run(this.#shapes.bas);
    this.#poses.sort((a, b) => a.z - b.z);
    run(this.#poses.filter((p) => p.z < 5e4).map((p) => p.draw));
    run(this.#shapes.haut);
    g.globalCompositeOperation = 'lighter';
    run(this.#glows);
    g.globalCompositeOperation = 'source-over';
    run(this.#poses.filter((p) => p.z >= 5e4).map((p) => p.draw));
    this.#soils = [];
    this.#shapes = { bas: [], haut: [] };
    this.#glows = [];
    this.#poses = [];
  }
}
