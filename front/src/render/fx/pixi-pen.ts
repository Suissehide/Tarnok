import {
  Assets,
  Container,
  Graphics,
  Sprite as PixiSprite,
  Rectangle,
  Texture,
  type TextureSource,
} from 'pixi.js';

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

/** Les planches sont dessinees a deux texels par px monde. */
const TEXEL = 0.5;
/** Un objet demande devant passe au-dessus de tout ce qui se trie par le pied. */
const FRONT = 100_000;
/** Les taches sont dessinees aplaties a 0,8 ; en jeu, une zone est presque un cercle. */
const SOIL_ASPECT = 0.9 / 0.8;
/** Cote natif d'une icone, en texels. */
const ICON_TEXELS = 104;

/** Un vivier de sprites : on en repose a chaque image, on cache le reste. */
class SpritePool {
  readonly container: Container;
  readonly #free: PixiSprite[] = [];
  #used = 0;

  constructor(sorted = false) {
    this.container = new Container({ sortableChildren: sorted });
  }

  begin(): void {
    this.#used = 0;
  }

  next(texture: Texture): PixiSprite {
    let s = this.#free[this.#used];
    if (!s) {
      s = new PixiSprite();
      this.#free.push(s);
      this.container.addChild(s);
    }
    this.#used++;
    s.visible = true;
    s.texture = texture;
    s.tint = 0xffffff;
    s.alpha = 1;
    return s;
  }

  end(): void {
    for (let i = this.#used; i < this.#free.length; i++) {
      const s = this.#free[i];
      if (s) {
        s.visible = false;
      }
    }
  }
}

/** Un plan complet : les taches, les aplats, puis les objets debout. */
class PlaneLayers {
  readonly root = new Container();
  readonly soils = new SpritePool();
  readonly shapes = new Graphics();
  readonly glows = new SpritePool();
  readonly poses = new SpritePool(true);

  constructor() {
    this.glows.container.blendMode = 'add';
    this.root.addChild(
      this.soils.container,
      this.shapes,
      this.glows.container,
      this.poses.container,
    );
  }

  begin(): void {
    this.soils.begin();
    this.glows.begin();
    this.poses.begin();
    this.shapes.clear();
  }

  end(): void {
    this.soils.end();
    this.glows.end();
    this.poses.end();
  }
}

/**
 * Le crayon de la partie. Il redessine tout a chaque image (`begin`, les
 * choregraphies, `end`) sur des sprites reemployes : aucun effet n'a d'objet a
 * lui, donc rien a detruire quand il finit.
 */
export class PixiPen implements Pen {
  centerY = 0;
  veil = 1;
  /** 1 : les eclairs blancs sont francs ; moins : adoucis (option de confort). */
  flash = 1;
  readonly #bas = new PlaneLayers();
  readonly #haut = new PlaneLayers();
  #sprites: Partial<Record<Sprite, Texture[]>> = {};
  #soils: Partial<Record<Soil, readonly [Texture, Texture]>> = {};
  #ring: { anneau: Texture[]; lueur: Texture[]; use: Texture[]; pennants: Texture[] } | null = null;
  #glow: Texture | null = null;
  #ray: Texture | null = null;
  #armes: TextureSource | null = null;
  #sheets: (sheet: Sheet, ramp: Ramp) => TextureSource | null = sheetSource;
  readonly #strips = new Map<Strip, Texture>();
  readonly #fx = new Map<string, Texture[]>();
  readonly #icons = new Map<string, Texture | null>();

  /** Sous les corps : les taches, ce qui est plante derriere. */
  get under(): Container {
    return this.#bas.root;
  }
  /** Au-dessus des corps. */
  get over(): Container {
    return this.#haut.root;
  }

  /** Les planches sont la : avant, rien ne se dessine. */
  get ready(): boolean {
    return this.#ring !== null;
  }

  /** Combien d'objets poses a cette image : la mesure du cout, pour les tests et le banc. */
  posed = 0;

  async load(): Promise<void> {
    const [forge, soils, ring, armes] = await Promise.all(
      [forgeUrl, soilUrl, ringUrl, armesUrl].map((u) => Assets.load<Texture>(u)),
    );
    await loadParticles();
    if (forge && soils && ring && armes) {
      this.adopt(forge.source, soils.source, ring.source, makeGlow(), armes.source);
      this.#ray = makeRay();
    }
  }

  /** Decoupe les planches. Separe de `load` : les tests n'ont ni reseau ni canevas. */
  adopt(
    forge: TextureSource,
    soils: TextureSource,
    ring: TextureSource,
    glow: Texture,
    armes: TextureSource,
    sheets: (sheet: Sheet, ramp: Ramp) => TextureSource | null = sheetSource,
  ): void {
    this.#armes = armes;
    this.#sheets = sheets;
    for (const s of [forge, soils, ring, armes]) {
      s.scaleMode = 'nearest';
    }
    const cut = (source: TextureSource, x: number, y: number, w: number, h: number): Texture =>
      new Texture({ source, frame: new Rectangle(x, y, w, h) });
    for (const [name, m] of Object.entries(forgeMeta)) {
      const [x = 0, y = 0, w = 1, h = 1, n = 1] = m;
      this.#sprites[name as Sprite] = Array.from({ length: n }, (_, i) =>
        cut(forge, x + i * w, y, w, h),
      );
    }
    for (const [name, sizes] of Object.entries(soilMeta.sols)) {
      const [small, large] = sizes.map(([x = 0, y = 0, w = 1, h = 1]) => cut(soils, x, y, w, h));
      if (small && large) {
        this.#soils[name as Soil] = [small, large];
      }
    }
    const rect = ([x = 0, y = 0, w = 1, h = 1]: readonly number[]): Texture =>
      cut(ring, x, y, w, h);
    const [ex = 0, ey = 0, ew = 1, eh = 1, en = 1] = ringMeta.etendard;
    this.#ring = {
      anneau: [rect(ringMeta.anneau)],
      lueur: [rect(ringMeta.lueur)],
      use: ringMeta.use.map(rect),
      pennants: Array.from({ length: en }, (_, i) => cut(ring, ex + i * ew, ey, ew, eh)),
    };
    this.#glow = glow;
  }

  begin(): void {
    this.posed = 0;
    this.veil = 1;
    this.#bas.begin();
    this.#haut.begin();
  }

  end(): void {
    this.#bas.end();
    this.#haut.end();
  }

  #plane(plane: Plane | undefined): PlaneLayers {
    return plane === 'bas' ? this.#bas : this.#haut;
  }

  pose(name: Sprite, frame: number, x: number, y: number, o: PoseOptions = {}): void {
    const frames = this.#sprites[name];
    const s = o.s ?? 1;
    if (!frames || s < 0.04) {
      return;
    }
    const texture = frames[Math.max(0, Math.min(frames.length - 1, Math.floor(frame)))];
    const meta = forgeMeta[name];
    if (!texture) {
      return;
    }
    this.posed++;
    const plane = o.plane ?? (y < this.centerY ? 'bas' : 'haut');
    const p = this.#plane(plane).poses.next(texture);
    p.anchor.set((meta[5] ?? 0) / texture.width, (meta[6] ?? 0) / texture.height);
    p.position.set(x, y);
    p.scale.set(s * (o.sx ?? 1) * TEXEL * (o.flip ? -1 : 1), s * (o.sy ?? 1) * TEXEL);
    p.rotation = o.a ?? 0;
    p.alpha = this.veil;
    p.zIndex = (o.z ?? y) + (o.plane === 'haut' ? FRONT : 0);
  }

  strip(strip: Strip, x: number, y: number, o: PoseOptions = {}): void {
    let t = this.#strips.get(strip);
    if (!t) {
      if (!this.#armes) {
        return;
      }
      const [sx = 0, sy = 0, w = 1, h = 1] = strip;
      t = new Texture({ source: this.#armes, frame: new Rectangle(sx, sy, w, h) });
      this.#strips.set(strip, t);
    }
    this.#put(t, -(strip[4] ?? 0) / t.width, -(strip[5] ?? 0) / t.height, x, y, o);
  }

  fx(sheet: Sheet, ramp: Ramp, frame: number, x: number, y: number, o: PoseOptions = {}): void {
    const key = `${sheet}/${ramp}`;
    let frames = this.#fx.get(key);
    if (!frames) {
      const source = this.#sheets(sheet, ramp);
      const [, side, n] = SHEETS[sheet];
      frames = [];
      if (source) {
        source.scaleMode = 'nearest';
        for (let i = 0; i < n; i++) {
          const [cx, cy] = cellOf(sheet, i);
          frames.push(new Texture({ source, frame: new Rectangle(cx, cy, side, side) }));
        }
      }
      this.#fx.set(key, frames);
    }
    const t = frames[Math.max(0, Math.min(frames.length - 1, Math.floor(frame)))];
    if (t) {
      this.#put(t, 0.5, 0.5, x, y, o);
    }
  }

  #put(t: Texture, ax: number, ay: number, x: number, y: number, o: PoseOptions): void {
    const s = (o.s ?? 1) * TEXEL;
    if (s < 0.02) {
      return;
    }
    this.posed++;
    const z = o.z ?? y;
    const plane = o.plane ?? (z < this.centerY ? 'bas' : 'haut');
    const p = this.#plane(plane).poses.next(t);
    p.anchor.set(ax, ay);
    p.position.set(x, y);
    p.scale.set(s * (o.sx ?? 1) * (o.flip ? -1 : 1), s * (o.sy ?? 1));
    p.rotation = o.a ?? 0;
    p.alpha = this.veil;
    p.zIndex = o.plane === 'haut' ? z + FRONT : z;
  }

  soil(kind: Soil, x: number, y: number, r: number, o: SoilOptions = {}): void {
    const sizes = this.#soils[kind];
    const worn = o.worn ?? 0;
    const k = (o.grow ?? 1) * Math.sqrt(Math.max(0, 1 - worn));
    if (!sizes || k < 0.04) {
      return;
    }
    const [small = 1, large = 1] = soilMeta.rayons;
    const big = r / TEXEL > (small + large) / 2;
    const p = this.#bas.soils.next(big ? sizes[1] : sizes[0]);
    const s = (r / (big ? large : small)) * k;
    p.anchor.set(0.5);
    p.position.set(x, y);
    p.scale.set(o.flip ? -s : s, s * SOIL_ASPECT * (o.squash ?? 1));
    p.rotation = 0;
    p.alpha = (o.alpha ?? 0.92) * this.veil;
  }

  glow(x: number, y: number, r: number, color: number, alpha: number): void {
    const white = color === 0xffffff ? this.flash : 1;
    if (!this.#glow || r < 2 || alpha * white <= 0.02) {
      return;
    }
    const p = this.#haut.glows.next(this.#glow);
    p.anchor.set(0.5);
    p.position.set(x, y);
    p.scale.set((2 * r) / this.#glow.width);
    p.rotation = 0;
    p.tint = color;
    p.alpha = Math.min(1, alpha * white) * this.veil;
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
    if (!this.#ray || length < 4 || alpha <= 0.02) {
      return;
    }
    const p = this.#haut.glows.next(this.#ray);
    p.anchor.set(0, 0.5);
    p.position.set(x, y);
    p.scale.set(length / this.#ray.width, width / this.#ray.height);
    p.rotation = a;
    p.tint = color;
    p.alpha = Math.min(1, alpha) * this.veil;
  }

  poly(points: readonly number[], color: number, plane?: Plane): void {
    this.#plane(plane)
      .shapes.poly(points as number[])
      .fill({ color, alpha: this.veil });
  }

  line(points: readonly number[], width: number, color: number, plane?: Plane): void {
    const g = this.#plane(plane).shapes;
    const [x = 0, y = 0] = points;
    g.moveTo(x, y);
    for (let i = 2; i < points.length; i += 2) {
      g.lineTo(points[i] ?? 0, points[i + 1] ?? 0);
    }
    g.stroke({ width, color, alpha: this.veil, cap: 'round', join: 'round' });
  }

  disc(x: number, y: number, r: number, color: number, plane?: Plane): void {
    if (r > 0.2) {
      // Un petit rond en pixels francs : un carre, comme les eclats des unites.
      this.#plane(plane)
        .shapes.rect(x - r, y - r, 2 * r, 2 * r)
        .fill({ color, alpha: this.veil });
    }
  }

  oval(x: number, y: number, rx: number, ry: number, color: number, plane?: Plane): void {
    if (rx > 0.4 && ry > 0.4) {
      this.#plane(plane).shapes.ellipse(x, y, rx, ry).fill({ color, alpha: this.veil });
    }
  }

  icon(name: string, x: number, y: number, size: number, angle = 0): void {
    const texture = this.#icons.get(name);
    if (texture === undefined) {
      this.#icons.set(name, null);
      void Assets.load<Texture>(iconUrl(name)).then(
        (t) => {
          t.source.scaleMode = 'nearest';
          this.#icons.set(name, t);
        },
        () => console.warn(`[effets] icone ${name} indisponible`),
      );
      return;
    }
    if (!texture || size < 2) {
      return;
    }
    const p = this.#haut.poses.next(texture);
    p.anchor.set(0.5);
    p.position.set(x, y);
    p.scale.set(size / ICON_TEXELS);
    p.rotation = angle;
    p.alpha = this.veil;
    p.zIndex = 2 * FRONT + y;
  }

  rampart(
    part: 'anneau' | 'lueur' | 'use',
    frame: number,
    x: number,
    y: number,
    tint = 0xffffff,
  ): void {
    const texture = this.#ring?.[part][frame];
    if (texture) {
      const p = this.#bas.soils.next(texture);
      p.anchor.set(0.5);
      p.position.set(x, y);
      p.scale.set(TEXEL);
      p.rotation = 0;
      p.tint = tint;
    }
  }

  pennant(frame: number, x: number, y: number, scale: number, angle: number): void {
    const texture = this.#ring?.pennants[frame];
    if (texture) {
      const [, , , , , ax = 0, ay = 0] = ringMeta.etendard;
      const p = this.#plane(y < this.centerY ? 'bas' : 'haut').poses.next(texture);
      p.anchor.set(ax / texture.width, ay / texture.height);
      p.position.set(x, y);
      p.scale.set(TEXEL * scale);
      p.rotation = angle;
      p.zIndex = y;
    }
  }
}

const sheetSource = (sheet: Sheet, ramp: Ramp): TextureSource | null => {
  const canvas = tintedSheet(sheet, ramp);
  return canvas ? Texture.from(canvas).source : null;
};

/** Un rai blanc : une pointe a gauche, large et eteint a droite, deux intensites franches. */
function makeRay(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const g = canvas.getContext('2d');
  if (!g) {
    throw new Error('canvas 2d indisponible');
  }
  for (const half of [32, 17]) {
    const fade = g.createLinearGradient(0, 0, 128, 0);
    fade.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
    fade.addColorStop(0.55, 'rgba(255, 255, 255, 0.34)');
    fade.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = fade;
    g.beginPath();
    g.moveTo(0, 32 - half * 0.12);
    g.lineTo(128, 32 - half);
    g.lineTo(128, 32 + half);
    g.lineTo(0, 32 + half * 0.12);
    g.fill();
  }
  return Texture.from(canvas);
}

/** Un halo blanc en neuf paliers, teinte a l'usage. */
function makeGlow(): Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  if (!g) {
    throw new Error('canvas 2d indisponible');
  }
  const steps = 9;
  for (let i = 0; i < steps; i++) {
    const r = (size / 2) * (1 - i / steps);
    g.fillStyle = `rgba(255, 255, 255, ${((i + 1) / steps) ** 1.7 * 0.24})`;
    g.beginPath();
    g.arc(size / 2, size / 2, r, 0, Math.PI * 2);
    g.fill();
  }
  return Texture.from(canvas);
}
