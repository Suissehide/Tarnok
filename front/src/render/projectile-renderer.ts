import { MAP_SIZE, TICK_HZ } from '@shared/constants';
import type { Projectiles } from '@shared/projectiles';
import {
  MORTAR_APEX_PX,
  MOTION,
  type ProjectileLook,
  type ProjectileShape,
  type ProjectileTrail,
  projectileAlpha,
  projectileTrailPx,
  WEAPONS,
  type Weapon,
  weaponOf,
} from '@shared/weapons';
import {
  Assets,
  Container,
  Graphics,
  Particle,
  ParticleContainer,
  Rectangle,
  Texture,
} from 'pixi.js';

import drawnUrl from '../assets/fx/armes.webp';
import { type ClipFrame, clipFrame, clipTicks, headStrips, type Strip } from './fx/clips';
import { loadParticles, SHEETS, tintedSheet } from './fx/particles';

/**
 * Rendu des projectiles et des flashs d'impact et de reaction.
 *
 * Quatre `ParticleContainer`s (les projectiles en comptent deux : leurs
 * trainees et leurs tetes), meme discipline que `HordeRenderer` : bornes
 * explicites (`boundsArea` — un `ParticleContainer` ne les calcule jamais
 * lui-meme), un reservoir de `Particle` reutilise, aucune allocation en
 * regime etabli dans `draw()`.
 *
 * Pas de tri en profondeur par bande ici, contrairement a la horde :
 * projectiles et flashs sont de petits points, sans la hauteur de sprite qui
 * rend l'ordre visible sur la vue ecrasee.
 *
 * Textures procedurales (canvas 2D), pas un asset Tiny Swords : aucun atlas
 * dedie n'existe sur MinIO, et aucun actif du pack ne doit entrer dans le
 * depot (licence). L'atlas des projectiles est CUIT au chargement, une case
 * par arme, a partir de `Weapon.look` — il peut etre remplace par de l'art
 * reel sans toucher a l'API de ces classes.
 */

/** Marge des bornes explicites, meme raisonnement que `HordeRenderer.BOUNDS_MARGIN`. */
const BOUNDS_MARGIN = 256;

function mapBoundsArea(): Rectangle {
  return new Rectangle(
    -BOUNDS_MARGIN,
    -BOUNDS_MARGIN,
    MAP_SIZE + 2 * BOUNDS_MARGIN,
    MAP_SIZE + 2 * BOUNDS_MARGIN,
  );
}

/**
 * Cote d'une case de l'atlas des projectiles, en pixels.
 *
 * Ce n'est PAS la taille a l'ecran — c'est la finesse du dessin, que
 * `Weapon.look.diameterPx` ramene ensuite a la taille reelle. Meme role que
 * `ZONE_TEXTURE_DIAMETER` pour les zones.
 */
export const PROJECTILE_CELL_PX = 32;

/**
 * Stades d'usure d'un projectile : intact, fissure, en miettes.
 *
 * ⚠️ **Le projectile se desagrege au lieu de s'estomper.** Un projectile qui
 * perd son opacite devient un fantome puis rien ; un projectile qui s'effrite
 * perd des morceaux et reste un OBJET jusqu'a sa derniere image.
 *
 * ⚠️ **Trois, et pas huit.** Chaque stade est une case d'atlas de plus pour
 * CHAQUE arme, toujours cuite une seule fois au chargement. A dix pixels a
 * l'ecran, « entier / fissure / en miettes » est deja une lecture fine.
 *
 * ⚠️ **Le RYTHME n'est pas ici**, il reste derive de `projectileLifeTicks` par
 * `projectileAlpha` — voir `projectileWear`. Une arme a courte portee
 * s'effrite tot, l'arc-lourd ne s'effrite jamais.
 */
export const PROJECTILE_WEAR_STAGES = 3;

/**
 * Cases par ligne dans l'atlas.
 *
 * ⚠️ **DERIVEE de `WEAPONS.length`, jamais un plafond fixe** : un nombre code
 * en dur plante au chargement reel (`Stage.composeWorld`) des que le
 * catalogue le depasse. Le catalogue est une constante au chargement et le
 * canevas ne se cuit qu'une fois : la racine carree garde une grille
 * minuscule.
 */
const PROJECTILE_ATLAS_COLS = Math.ceil(Math.sqrt(WEAPONS.length * PROJECTILE_WEAR_STAGES));

/** Cote de l'atlas, en pixels : juste assez grand pour contenir la grille. */
export const PROJECTILE_ATLAS_PX = PROJECTILE_CELL_PX * PROJECTILE_ATLAS_COLS;

/**
 * Part du rayon d'une case occupee par le corps PLEIN du projectile ; le reste
 * est la place laissee au halo.
 *
 * ⚠️ **Fixe, et volontairement pas un champ de `ProjectileLook`.** Deux armes
 * de meme `diameterPx` doivent occuper la meme place a l'ecran quel que soit
 * leur halo : sans cette fraction commune, `glow` deviendrait un second
 * reglage de taille cache derriere un reglage de lumiere, et le joueur ne
 * pourrait plus comparer deux projectiles.
 *
 * Exportee : c'est avec elle que le test mesure qu'aucune forme ne DEBORDE de
 * sa case (voir `SHAPE_PAINTERS`).
 */
export const PROJECTILE_SHAPE_FRACTION = 0.62;

/**
 * Le noir du cerne — la MEME valeur que celle des orbes et des pieces
 * (`orb-renderer.ts`), pas un noir pur : un projectile cerne de `#000` lirait
 * comme un trou dans le decor.
 */
const OUTLINE_RGBA = 'rgba(20, 16, 18, 1)';

/**
 * De combien la silhouette noire du dessous deborde la silhouette coloree.
 *
 * ⚠️ **C'est l'epaisseur du cerne, et elle est MULTIPLICATIVE** : un cerne en
 * pixels absolus aurait avale la Fronde a mercure (7 px) tout en disparaissant
 * sur le Canon a chaux (29 px). En fraction, les dix-sept portent le meme
 * cerne a l'oeil.
 */
export const SHAPE_OUTLINE_DILATION = 1.2;

/**
 * Jusqu'ou porte le halo, en fraction du rayon de la case.
 *
 * ⚠️ **Court, et c'est ce qui le garde dans sa case** : le halo est dessine
 * AVANT la silhouette et deborderait dans la case voisine comme n'importe quel
 * trace. A 0,86, il reste sous le bord meme a `glow` plein.
 */
const HALO_REACH = 0.86;

/**
 * Marge de culling des projectiles, DERIVEE du catalogue : la plus grande
 * empreinte qu'une arme puisse laisser a l'ecran (sa trainee plus son corps).
 *
 * ⚠️ **Avec une trainee, ce qui sort du cadre n'est pas un point mais un trait
 * de plusieurs dizaines de pixels** : il faut le dessiner tant qu'un bout de
 * lui peut encore etre dans le cadre. Derivee et non choisie, comme
 * `zoneScale` : ajouter une arme a longue trainee elargit la marge toute
 * seule.
 */
export const PROJECTILE_CULL_MARGIN = WEAPONS.reduce(
  (max, w) => Math.max(max, projectileTrailPx(w) + w.look.diameterPx),
  0,
);

/**
 * Rectangle de la case `index` dans l'atlas.
 *
 * Leve hors de la grille : un atlas trop petit pour le catalogue ferait
 * silencieusement dessiner toutes les armes suivantes avec la texture d'une
 * autre.
 */
/**
 * La case de l'arme `weaponId` a son stade d'usure `wear` — l'ORDRE est « une
 * arme, ses trois stades a la suite », pour qu'une arme ajoutee au catalogue
 * ne deplace jamais les stades des precedentes.
 */
export function projectileCellIndex(weaponId: number, wear: number): number {
  return weaponId * PROJECTILE_WEAR_STAGES + wear;
}

export function projectileCellRect(index: number): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const capacity = PROJECTILE_ATLAS_COLS * PROJECTILE_ATLAS_COLS;
  if (index < 0 || index >= capacity) {
    throw new Error(`case de projectile hors atlas : ${index} (capacite ${capacity})`);
  }
  return {
    x: (index % PROJECTILE_ATLAS_COLS) * PROJECTILE_CELL_PX,
    y: Math.floor(index / PROJECTILE_ATLAS_COLS) * PROJECTILE_CELL_PX,
    w: PROJECTILE_CELL_PX,
    h: PROJECTILE_CELL_PX,
  };
}

/** `#rrggbb`, pour un `fillStyle` de canevas. */
function cssTint(tint: number): string {
  return `#${tint.toString(16).padStart(6, '0')}`;
}

/** `rgba(...)`, meme teinte a l'opacite demandee. */
function cssTintAlpha(tint: number, alpha: number): string {
  const r = (tint >> 16) & 0xff;
  const g = (tint >> 8) & 0xff;
  const b = tint & 0xff;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Le dessin d'une forme, centre sur `(0, 0)` et **pointant vers +x**, de
 * « rayon » `r`. `draw` fait tourner la particule de `Projectiles.headingAt`,
 * donc +x est toujours l'avant.
 *
 * ⚠️ **La table est un `Record<ProjectileShape, …>`, et c'est la garde.** Le
 * compilateur refuse une forme du catalogue sans dessin : aucun test n'a besoin
 * de le verifier, et un test qui le ferait serait une seconde garde derriere
 * celle-ci.
 *
 * ⚠️ **Ce que le compilateur ne voit PAS, c'est l'encre qui sort de la case.**
 * Les cases sont JOINTIVES dans l'atlas : un trace qui depasse son rayon bave
 * dans la case de l'arme voisine. C'est pourquoi la table est exportee —
 * `projectile-renderer.test.ts` rejoue chaque peintre sur un contexte
 * mouchard et mesure son empreinte reelle, bord de trait compris.
 */
export const SHAPE_PAINTERS: Record<
  ProjectileShape,
  (ctx: CanvasRenderingContext2D, r: number) => void
> = {
  /** Losange allonge : un fer de lame. */
  lame: (ctx, r) => {
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(-0.2 * r, -0.42 * r);
    ctx.lineTo(-r, 0);
    ctx.lineTo(-0.2 * r, 0.42 * r);
    ctx.closePath();
    ctx.fill();
  },
  /** Chevron : une pointe de fleche a ailerons. */
  fleche: (ctx, r) => {
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(-r, -0.62 * r);
    ctx.lineTo(-0.4 * r, 0);
    ctx.lineTo(-r, 0.62 * r);
    ctx.closePath();
    ctx.fill();
  },
  /** Goutte pointue vers l'avant, dos arrondi. */
  petale: (ctx, r) => {
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.quadraticCurveTo(-0.1 * r, -0.75 * r, -r, 0);
    ctx.quadraticCurveTo(-0.1 * r, 0.75 * r, r, 0);
    ctx.closePath();
    ctx.fill();
  },
  /** Langue de feu : large a l'avant, effilee vers l'ARRIERE. */
  flamme: (ctx, r) => {
    ctx.beginPath();
    ctx.moveTo(-r, 0);
    ctx.quadraticCurveTo(0.1 * r, -0.85 * r, r, 0);
    ctx.quadraticCurveTo(0.1 * r, 0.85 * r, -r, 0);
    ctx.closePath();
    ctx.fill();
  },
  /** Disque plein. */
  sphere: (ctx, r) => {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
  },
  /** Couronne : la seule forme creuse du catalogue. */
  anneau: (ctx, r) => {
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2);
    ctx.arc(0, 0, r * 0.44, 0, Math.PI * 2, true);
    ctx.fill('evenodd');
  },
  /** Trait tres fin, deux fois plus long que large. */
  aiguille: (ctx, r) => {
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(-r, -0.16 * r);
    ctx.lineTo(-r, 0.16 * r);
    ctx.closePath();
    ctx.fill();
  },
  /** Petit carre : de la mitraille, pas un trait. */
  grain: (ctx, r) => {
    ctx.fillRect(-0.62 * r, -0.62 * r, 1.24 * r, 1.24 * r);
  },
  /**
   * Zigzag : un arc electrique, le seul dessin TRACE du catalogue.
   *
   * ⚠️ **Il prend `fillStyle` pour en faire son `strokeStyle`**, et c'est la
   * seule facon de garder l'API d'un peintre (le caller choisit la couleur)
   * tout en dessinant une ligne brisee : un zigzag rempli demanderait deux
   * cotes decales a la main, donc douze sommets pour ce que trois segments
   * disent.
   */
  arc: (ctx, r) => {
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = r * 0.34;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(0.3 * r, 0.42 * r);
    ctx.lineTo(-0.15 * r, -0.3 * r);
    ctx.lineTo(-r, 0.22 * r);
    ctx.stroke();
  },
  /** Hampe a garde : une pointe, un fut mince, deux ailettes au tiers arriere. */
  javelot: (ctx, r) => {
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(0.35 * r, -0.26 * r);
    ctx.lineTo(-0.25 * r, -0.1 * r);
    ctx.lineTo(-0.25 * r, -0.4 * r);
    ctx.lineTo(-0.45 * r, -0.4 * r);
    ctx.lineTo(-0.45 * r, -0.1 * r);
    ctx.lineTo(-r, -0.07 * r);
    ctx.lineTo(-r, 0.07 * r);
    ctx.lineTo(-0.45 * r, 0.1 * r);
    ctx.lineTo(-0.45 * r, 0.4 * r);
    ctx.lineTo(-0.25 * r, 0.4 * r);
    ctx.lineTo(-0.25 * r, 0.1 * r);
    ctx.lineTo(0.35 * r, 0.26 * r);
    ctx.closePath();
    ctx.fill();
  },
  /** Tetard : tete ronde a l'AVANT, queue effilee derriere. L'inverse de `petale`. */
  goutte: (ctx, r) => {
    ctx.beginPath();
    ctx.arc(0.3 * r, 0, 0.6 * r, -Math.PI / 2, Math.PI / 2);
    ctx.quadraticCurveTo(-0.4 * r, 0.3 * r, -r, 0);
    ctx.quadraticCurveTo(-0.4 * r, -0.3 * r, 0.3 * r, -0.6 * r);
    ctx.closePath();
    ctx.fill();
  },
  /**
   * Motte informe : huit rayons inegaux, ECRITS et jamais tires au hasard.
   * Une forme aleatoire changerait a chaque cuisson d'atlas, donc d'une
   * partie a l'autre — et la case est cuite une fois pour toutes.
   */
  masse: (ctx, r) => {
    // ⚠️ **Onze rayons, et pas huit.** A huit sommets regulierement espaces,
    // des rayons tous entre 0,7 et 1 rendent un LOSANGE net : l'oeil
    // recompose l'octogone avant de voir l'irregularite. Onze sommets, et un
    // creux franc entre chaque bosse, font une motte.
    const rayons = [1, 0.72, 0.95, 0.62, 0.88, 0.66, 0.9, 0.6, 0.98, 0.7, 0.82];
    ctx.beginPath();
    for (let i = 0; i < rayons.length; i++) {
      const a = (i / rayons.length) * Math.PI * 2;
      const f = rayons[i] ?? 1;
      const x = Math.cos(a) * r * f;
      const y = Math.sin(a) * r * f;
      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.closePath();
    ctx.fill();
  },
  /** Trois lobes qui se recouvrent : de la poudre en vol, pas un corps solide. */
  bouffee: (ctx, r) => {
    // ⚠️ **Un `moveTo` AVANT chaque disque**, sinon le canevas relie la fin
    // d'un arc au debut du suivant par un segment, et ce segment taille deux
    // coins sombres dans la bouffee.
    const lobes: readonly [number, number, number][] = [
      [0.34 * r, 0, 0.6 * r],
      [-0.3 * r, -0.34 * r, 0.5 * r],
      [-0.3 * r, 0.34 * r, 0.5 * r],
    ];
    ctx.beginPath();
    for (const [cx, cy, lobe] of lobes) {
      ctx.moveTo(cx + lobe, cy);
      ctx.arc(cx, cy, lobe, 0, Math.PI * 2);
    }
    ctx.fill();
  },
  /** Capsule : nez arrondi, flancs droits, culot plat. */
  obus: (ctx, r) => {
    ctx.beginPath();
    ctx.moveTo(-0.9 * r, -0.5 * r);
    ctx.lineTo(0.2 * r, -0.5 * r);
    ctx.quadraticCurveTo(r, -0.36 * r, r, 0);
    ctx.quadraticCurveTo(r, 0.36 * r, 0.2 * r, 0.5 * r);
    ctx.lineTo(-0.9 * r, 0.5 * r);
    ctx.closePath();
    ctx.fill();
  },
  /** Aiguille a ardillons : plus fine qu'`aiguille`, mais barbelee a l'arriere. */
  dard: (ctx, r) => {
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(-0.3 * r, -0.14 * r);
    ctx.lineTo(-0.55 * r, -0.45 * r);
    ctx.lineTo(-0.72 * r, -0.12 * r);
    ctx.lineTo(-r, -0.09 * r);
    ctx.lineTo(-r, 0.09 * r);
    ctx.lineTo(-0.72 * r, 0.12 * r);
    ctx.lineTo(-0.55 * r, 0.45 * r);
    ctx.lineTo(-0.3 * r, 0.14 * r);
    ctx.closePath();
    ctx.fill();
  },
  /** Lame a garde : un fer en feuille, une croisiere, un pommeau. */
  glaive: (ctx, r) => {
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.quadraticCurveTo(0.1 * r, -0.34 * r, -0.4 * r, -0.22 * r);
    ctx.lineTo(-0.4 * r, -0.52 * r);
    ctx.lineTo(-0.56 * r, -0.52 * r);
    ctx.lineTo(-0.56 * r, -0.2 * r);
    ctx.lineTo(-r, -0.1 * r);
    ctx.lineTo(-r, 0.1 * r);
    ctx.lineTo(-0.56 * r, 0.2 * r);
    ctx.lineTo(-0.56 * r, 0.52 * r);
    ctx.lineTo(-0.4 * r, 0.52 * r);
    ctx.lineTo(-0.4 * r, 0.22 * r);
    ctx.quadraticCurveTo(0.1 * r, 0.34 * r, r, 0);
    ctx.closePath();
    ctx.fill();
  },
  /** Etoile a quatre branches, allongee dans l'axe du vol. */
  eclat: (ctx, r) => {
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(0.22 * r, -0.28 * r);
    ctx.lineTo(0, -0.72 * r);
    ctx.lineTo(-0.22 * r, -0.28 * r);
    ctx.lineTo(-r, 0);
    ctx.lineTo(-0.22 * r, 0.28 * r);
    ctx.lineTo(0, 0.72 * r);
    ctx.lineTo(0.22 * r, 0.28 * r);
    ctx.closePath();
    ctx.fill();
  },
};

/**
 * Peint une case de l'atlas : halo, corps teinte, coeur blanc.
 *
 * ⚠️ **La teinte est CUITE dans la case, pas posee par `Particle.tint`.**
 * `tint` multiplie composante par composante : il ne sait pas garder un coeur
 * blanc plus clair que le corps colore, et c'est ce coeur qui rend le
 * projectile suivable des yeux en vol. Cuire la couleur rend les trois
 * strates possibles ; l'atlas ne coute rien de plus, il est dessine une fois
 * au chargement.
 *
 * La trainee, elle, fait l'inverse — texture blanche teintee par particule
 * (voir `makeStreakTexture`) : elle n'a qu'une strate, donc `tint` suffit.
 */
function paintProjectileCell(
  ctx: CanvasRenderingContext2D,
  look: ProjectileLook,
  cx: number,
  cy: number,
  wear = 0,
): void {
  const r = PROJECTILE_CELL_PX / 2;
  const body = r * PROJECTILE_SHAPE_FRACTION;

  ctx.save();
  ctx.translate(cx, cy);

  if (look.glow > 0) {
    // ⚠️ **Un halo COURT et a marches, pas un degrade continu jusqu'au bord de
    // la case** : sur l'herbe claire, un degrade long fait un nuage mou ou la
    // silhouette cernee se noie. Deux paliers francs et une portee courte
    // donnent une lueur qui RESSEMBLE au reste du jeu.
    const halo = ctx.createRadialGradient(0, 0, body * 0.9, 0, 0, r * HALO_REACH);
    halo.addColorStop(0, cssTintAlpha(look.tint, look.glow));
    halo.addColorStop(0.55, cssTintAlpha(look.tint, look.glow * 0.5));
    halo.addColorStop(0.56, cssTintAlpha(look.tint, look.glow * 0.22));
    halo.addColorStop(1, cssTintAlpha(look.tint, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, r * HALO_REACH, 0, Math.PI * 2);
    ctx.fill();
  }

  // ⚠️ **Le corps sur son propre calque, et c'est l'usure qui l'exige.**
  // `erodeCell` travaille en `destination-out` : peint directement ici, il
  // mordrait le HALO avec le corps, et des encoches dans la lueur lisent comme
  // un defaut d'affichage. Ce qui se brise, c'est l'objet ; sa lumiere, elle,
  // ne s'ecaille pas.
  const layer = document.createElement('canvas');
  layer.width = PROJECTILE_CELL_PX;
  layer.height = PROJECTILE_CELL_PX;
  const bodyCtx = layer.getContext('2d');
  if (!bodyCtx) {
    throw new Error('canvas 2d indisponible');
  }
  bodyCtx.translate(r, r);
  paintProjectileBody(bodyCtx, look, body);
  erodeCell(bodyCtx, wear);
  ctx.drawImage(layer, -r, -r);

  ctx.restore();
}

/** Le corps seul — cerne, teinte, coeur — centre sur l'origine du contexte. */
function paintProjectileBody(
  ctx: CanvasRenderingContext2D,
  look: ProjectileLook,
  body: number,
): void {
  const paint = SHAPE_PAINTERS[look.shape];
  // Le cerne noir, exactement comme les orbes et les pieces — c'est lui qui pose un projectile
  // SUR le decor au lieu de le laisser flotter dedans, et c'est la meme
  // signature graphique que le reste du jeu.
  //
  // ⚠️ **La meme forme DILATEE, et pas un `stroke`.** Les peintres remplissent
  // eux-memes (`arc` TRACE meme sa ligne brisee) : leur demander un contour
  // aurait voulu dire leur retirer leur `fill`, donc un mode a declarer forme
  // par forme. Redessiner la silhouette un cran plus grosse en noir juste
  // en-dessous donne le meme cerne pour les dix-sept, tracees comprises.
  ctx.fillStyle = OUTLINE_RGBA;
  ctx.strokeStyle = OUTLINE_RGBA;
  paint(ctx, body * SHAPE_OUTLINE_DILATION);
  ctx.fillStyle = cssTint(look.tint);
  paint(ctx, body);
  // Coeur blanc, la meme forme reduite : c'est lui qui donne au projectile son
  // point chaud et le rend suivable a dix pixels de cote.
  //
  // ⚠️ **0,32** : sur les formes rondes — grenade, chakram, bouffee — un
  // coeur plus gros fait une pupille, et elles lisent comme des cibles.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  paint(ctx, body * 0.32);
}

/**
 * Ronge la case : `wear` morsures rondes prises dans le dessin, en
 * `destination-out`.
 *
 * ⚠️ **Les morsures sont ECRITES, jamais tirees au hasard** — meme raison que
 * les rayons de `masse` et les points de `etincelles` : la case est cuite une
 * fois pour toutes, un tirage la ferait changer d'une partie a l'autre pour
 * rien. Elles mordent depuis l'ARRIERE et les flancs (x negatifs surtout) :
 * c'est la pointe qui perce, donc c'est elle qui doit survivre le plus
 * longtemps.
 *
 * ⚠️ **Sur le calque du CORPS, jamais sur la case entiere ni sur l'atlas.**
 * `destination-out` ne connait ni les cases ni les couches : applique a la
 * case, il mordrait le halo avec le corps ; applique a l'atlas, il mordrait
 * les cases voisines. Meme precaution que `softenAcross` pour les trainees.
 * Le calque est centre sur l'origine, comme les peintres de forme.
 */
function erodeCell(
  ctx: CanvasRenderingContext2D,
  stage: number,
  cellPx = PROJECTILE_CELL_PX,
): void {
  const bites: readonly (readonly [number, number, number])[] = [
    [-0.34, -0.3, 0.26],
    [-0.12, 0.34, 0.2],
    [-0.46, 0.08, 0.22],
    [0.1, -0.36, 0.22],
    [0.3, 0.22, 0.2],
    [-0.02, 0.02, 0.18],
  ];
  const r = cellPx / 2;
  const count = stage * 3;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000000';
  for (let i = 0; i < count && i < bites.length; i++) {
    const bite = bites[i];
    if (!bite) {
      break;
    }
    const [bx, by, br] = bite;
    ctx.beginPath();
    ctx.arc(bx * cellPx, by * cellPx, br * r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Cote d'une case de tir dessine, en texels : deux par px monde. */
const DRAWN_CELL_PX = 128;
const DRAWN_SCALE = 0.5;
/** La case du Croissant au retour : il s'inverse et blanchit. */
const BACK_CELL = WEAPONS.length * PROJECTILE_WEAR_STAGES;
const CROISSANT = 16;

/**
 * Le meme atlas, depuis les tirs DESSINES : chaque arme lance ce que son icone
 * montre. Une copie par stade d'usure, rongee comme les autres.
 */
function makeDrawnAtlas(sheet: CanvasImageSource): Texture {
  const cols = PROJECTILE_ATLAS_COLS;
  const c = DRAWN_CELL_PX;
  const canvas = document.createElement('canvas');
  canvas.width = cols * c;
  canvas.height = cols * c;
  const cell = document.createElement('canvas');
  cell.width = c;
  cell.height = c;
  const ctx = canvas.getContext('2d');
  const one = cell.getContext('2d');
  if (!ctx || !one) {
    throw new Error('canvas 2d indisponible');
  }
  const paint = (name: string, wear: number, n: number): void => {
    one.setTransform(1, 0, 0, 1, 0, 0);
    one.clearRect(0, 0, c, c);
    one.translate(c / 2, c / 2);
    for (const strip of headStrips(name)) {
      drawStrip(one, sheet, strip);
    }
    erodeCell(one, wear, c);
    ctx.drawImage(cell, (n % cols) * c, Math.floor(n / cols) * c);
  };
  for (const { id } of WEAPONS) {
    for (let wear = 0; wear < PROJECTILE_WEAR_STAGES; wear++) {
      paint(`h${id}`, wear, projectileCellIndex(id, wear));
    }
  }
  if (BACK_CELL < cols * cols) {
    paint(`h${CROISSANT}r`, 0, BACK_CELL);
  }
  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  return texture;
}

function drawStrip(g: CanvasRenderingContext2D, sheet: CanvasImageSource, strip: Strip | 0): void {
  if (strip) {
    const [x = 0, y = 0, w = 1, h = 1, ox = 0, oy = 0] = strip;
    g.drawImage(sheet, x, y, w, h, ox, oy, w, h);
  }
}

/** Passe la montee, une trainee rejoue ses dernieres images. */
const TRAIL_LOOP = 12;
interface DrawnTrail {
  texture: Texture;
  anchorX: number;
  anchorY: number;
}

/**
 * Les trainees des maquettes, une image par tick de vol, cap vers la droite :
 * formes dessinees et fumees du pack, composees ici en UN atlas — le
 * `ParticleContainer` n'accepte qu'une source.
 */
function makeTrailAtlas(sheet: CanvasImageSource): DrawnTrail[][] {
  const width = 2048;
  const cells: { weapon: number; f: ClipFrame; box: [number, number, number, number] }[] = [];
  for (const { id } of WEAPONS) {
    for (let u = 0; u < clipTicks(`t${id}`); u++) {
      const f = clipFrame(`t${id}`, u);
      if (f) {
        cells.push({ weapon: id, f, box: boundsOf(f) });
      }
    }
  }
  const places: [number, number][] = [];
  let [x, y, row] = [0, 0, 0];
  for (const { box } of cells) {
    const [, , w, h] = box;
    if (x + w + 1 > width) {
      x = 0;
      y += row + 1;
      row = 0;
    }
    places.push([x, y]);
    x += w + 1;
    row = Math.max(row, h);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = y + row;
  const g = canvas.getContext('2d');
  if (!g) {
    throw new Error('canvas 2d indisponible');
  }
  g.imageSmoothingEnabled = false;
  const out: DrawnTrail[][] = WEAPONS.map(() => []);
  const { source } = Texture.from(canvas);
  source.scaleMode = 'nearest';
  for (const [i, { weapon, f, box }] of cells.entries()) {
    const [bx, by, w, h] = box;
    const [px, py] = places[i] ?? [0, 0];
    g.save();
    g.beginPath();
    g.rect(px, py, w, h);
    g.clip();
    g.translate(px - bx, py - by);
    drawStrip(g, sheet, f.back);
    for (const c of f.calls) {
      const tinted = tintedSheet(c.sheet, c.ramp);
      const side = SHEETS[c.sheet][1];
      if (tinted) {
        g.save();
        g.translate(Math.round(c.x * 2), Math.round(c.y * 2));
        g.rotate(c.a);
        g.scale(c.flip ? -c.s : c.s, c.s);
        g.drawImage(tinted, c.frame * side, 0, side, side, -side / 2, -side / 2, side, side);
        g.restore();
      }
    }
    drawStrip(g, sheet, f.front);
    g.restore();
    out[weapon]?.push({
      texture: new Texture({ source, frame: new Rectangle(px, py, w, h) }),
      anchorX: -bx / w,
      anchorY: -by / h,
    });
  }
  return out;
}

/** L'emprise d'une image, en texels : `[x, y, largeur, hauteur]`. */
function boundsOf(f: ClipFrame): [number, number, number, number] {
  let [x0, y0, x1, y1] = [0, 0, 1, 1];
  const grow = (a: number, b: number, c: number, d: number): void => {
    x0 = Math.min(x0, a);
    y0 = Math.min(y0, b);
    x1 = Math.max(x1, c);
    y1 = Math.max(y1, d);
  };
  for (const s of [f.back, f.front]) {
    if (s) {
      const [, , w = 0, h = 0, ox = 0, oy = 0] = s;
      grow(ox, oy, ox + w, oy + h);
    }
  }
  for (const c of f.calls) {
    // Les feuilles ont beaucoup de marge : leur dessin tient dans la moitie de l'image.
    const r = SHEETS[c.sheet][1] * c.s * (SHEETS[c.sheet][1] > 64 ? 0.28 : 0.55);
    grow(c.x * 2 - r, c.y * 2 - r, c.x * 2 + r, c.y * 2 + r);
  }
  return [
    Math.floor(x0),
    Math.floor(y0),
    Math.ceil(x1 - Math.floor(x0)),
    Math.ceil(y1 - Math.floor(y0)),
  ];
}

/**
 * Cuit l'atlas des projectiles : une case par arme, `look` compris.
 *
 * Un seul canevas, donc une seule `TextureSource`, donc **un seul appel de
 * dessin** pour toutes les apparences : le `ParticleContainer` de Pixi lie la
 * source de son PREMIER enfant et dessine tout le lot avec (voir
 * `GlParticleContainerAdaptor`). Un conteneur par arme donnerait un lot par
 * arme.
 */
function makeProjectileAtlas(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = PROJECTILE_ATLAS_PX;
  canvas.height = PROJECTILE_ATLAS_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('canvas 2d indisponible');
  }
  for (const weapon of WEAPONS) {
    for (let wear = 0; wear < PROJECTILE_WEAR_STAGES; wear++) {
      const cell = projectileCellRect(projectileCellIndex(weapon.id, wear));
      paintProjectileCell(ctx, weapon.look, cell.x + cell.w / 2, cell.y + cell.h / 2, wear);
    }
  }
  return Texture.from(canvas);
}

/** Longueur de la texture de trainee, en pixels. Ramenee par `draw` a `projectileTrailPx`. */
export const STREAK_LENGTH_PX = 64;
/** Epaisseur de la texture de trainee, en pixels. Ramenee par `draw` au calibre de l'arme. */
export const STREAK_THICKNESS_PX = 16;

/**
 * Le dessin d'un profil de trainee, dans une case de `STREAK_LENGTH_PX` par
 * `STREAK_THICKNESS_PX` : la TETE est a droite (x = longueur), la queue a
 * gauche. Toujours en BLANC, pour la meme raison que `makeZoneAtlas` :
 * `Particle.tint` multiplie, donc une texture blanche rend exactement
 * `look.tint`.
 *
 * ⚠️ **La table est un `Record<ProjectileTrail, …>`, et c'est la garde** —
 * meme discipline que `SHAPE_PAINTERS` : le compilateur refuse un profil du
 * catalogue sans dessin.
 */
const STREAK_PAINTERS: Record<ProjectileTrail, (ctx: CanvasRenderingContext2D) => void> = {
  /** Un trait qui s'effile : le profil d'origine, celui de ce qui file droit. */
  lisse: (ctx) => {
    const along = ctx.createLinearGradient(0, 0, STREAK_LENGTH_PX, 0);
    along.addColorStop(0, 'rgba(255, 255, 255, 0)');
    along.addColorStop(1, 'rgba(255, 255, 255, 1)');
    ctx.fillStyle = along;
    ctx.fillRect(0, 0, STREAK_LENGTH_PX, STREAK_THICKNESS_PX);
    softenAcross(ctx);
  },
  /**
   * Des bouffees qui GROSSISSENT vers la queue en s'eteignant : ce qui brule
   * ou englue laisse derriere lui quelque chose qui s'etale, pas un trait.
   *
   * Pas de `softenAcross` : des disques degrades sont deja ronds, et le masque
   * transversal les couperait en lentilles.
   */
  fumee: (ctx) => {
    const half = STREAK_THICKNESS_PX / 2;
    for (let i = 0; i < 7; i++) {
      const t = i / 6;
      const x = STREAK_LENGTH_PX * t;
      // Gros et pale a la queue (t = 0), serre et franc a la tete (t = 1).
      const r = half * (1 - 0.55 * t);
      const a = 0.15 + 0.85 * t;
      const puff = ctx.createRadialGradient(x, half, 0, x, half, r);
      puff.addColorStop(0, `rgba(255, 255, 255, ${a})`);
      puff.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = puff;
      ctx.beginPath();
      ctx.arc(x, half, r, 0, Math.PI * 2);
      ctx.fill();
    }
  },
  /** Une file de segments detaches : ce qui est jete par poignees. */
  tirets: (ctx) => {
    const dash = STREAK_LENGTH_PX / 9;
    const along = ctx.createLinearGradient(0, 0, STREAK_LENGTH_PX, 0);
    along.addColorStop(0, 'rgba(255, 255, 255, 0)');
    along.addColorStop(1, 'rgba(255, 255, 255, 1)');
    ctx.fillStyle = along;
    for (let i = 0; i < 5; i++) {
      ctx.fillRect(i * 2 * dash, 0, dash, STREAK_THICKNESS_PX);
    }
    softenAcross(ctx);
  },
  /**
   * Un trait pale crible de points chauds : ce qui crepite.
   *
   * ⚠️ **Les points sont ECRITS, jamais tires au hasard** — meme raison que
   * les rayons de la forme `masse` : la case est cuite une fois pour toutes,
   * un tirage la ferait changer d'une partie a l'autre pour rien.
   */
  etincelles: (ctx) => {
    const along = ctx.createLinearGradient(0, 0, STREAK_LENGTH_PX, 0);
    along.addColorStop(0, 'rgba(255, 255, 255, 0)');
    along.addColorStop(1, 'rgba(255, 255, 255, 0.55)');
    ctx.fillStyle = along;
    ctx.fillRect(0, 0, STREAK_LENGTH_PX, STREAK_THICKNESS_PX);
    softenAcross(ctx);

    const half = STREAK_THICKNESS_PX / 2;
    const dots: readonly [number, number][] = [
      [0.22, -0.55],
      [0.38, 0.6],
      [0.52, -0.25],
      [0.66, 0.4],
      [0.78, -0.6],
      [0.88, 0.2],
      [0.96, -0.15],
    ];
    for (const [t, offset] of dots) {
      ctx.fillStyle = `rgba(255, 255, 255, ${0.35 + 0.65 * t})`;
      ctx.beginPath();
      ctx.arc(STREAK_LENGTH_PX * t, half + half * offset, half * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
  },
};

/**
 * Adoucissement transversal : sans lui une trainee pleine est un ruban a
 * bords nets, qui lit comme une barre et non comme une trace.
 *
 * Travaille en `destination-in` sur TOUTE la case — c'est pourquoi chaque
 * profil est peint sur son propre canevas avant d'etre recopie dans l'atlas
 * (voir `makeStreakAtlas`) : applique a l'atlas entier, il effacerait les
 * bandes voisines.
 */
function softenAcross(ctx: CanvasRenderingContext2D): void {
  const across = ctx.createLinearGradient(0, 0, 0, STREAK_THICKNESS_PX);
  across.addColorStop(0, 'rgba(255, 255, 255, 0)');
  across.addColorStop(0.5, 'rgba(255, 255, 255, 1)');
  across.addColorStop(1, 'rgba(255, 255, 255, 0)');
  const before = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = across;
  ctx.fillRect(0, 0, STREAK_LENGTH_PX, STREAK_THICKNESS_PX);
  ctx.globalCompositeOperation = before;
}

/**
 * L'ordre des bandes de l'atlas des trainees : celui des cles de
 * `STREAK_PAINTERS`, donc rien a synchroniser a la main. Ajouter un profil
 * ajoute une bande.
 */
export const TRAIL_PROFILES = Object.keys(STREAK_PAINTERS) as ProjectileTrail[];

/** Rectangle de la bande d'un profil dans l'atlas des trainees. */
export function streakCellRect(profile: ProjectileTrail): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const row = TRAIL_PROFILES.indexOf(profile);
  if (row < 0) {
    throw new Error(`profil de trainee inconnu : ${profile}`);
  }
  return { x: 0, y: row * STREAK_THICKNESS_PX, w: STREAK_LENGTH_PX, h: STREAK_THICKNESS_PX };
}

/**
 * Cuit l'atlas des trainees : une bande par profil.
 *
 * ⚠️ **UN atlas, pas une texture par profil.** Un `ParticleContainer` ne lie
 * que la source de son PREMIER enfant et dessine tout le lot avec (voir
 * `GlParticleContainerAdaptor`) : des textures distinctes voudraient dire un
 * conteneur, donc un lot, par profil. Meme raisonnement que
 * `makeProjectileAtlas`.
 */
function makeStreakAtlas(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = STREAK_LENGTH_PX;
  canvas.height = STREAK_THICKNESS_PX * TRAIL_PROFILES.length;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('canvas 2d indisponible');
  }
  for (const profile of TRAIL_PROFILES) {
    // Chaque profil sur SON canevas, puis recopie : `softenAcross` travaille
    // en `destination-in`, qui ne connait pas les bandes.
    const band = document.createElement('canvas');
    band.width = STREAK_LENGTH_PX;
    band.height = STREAK_THICKNESS_PX;
    const bandCtx = band.getContext('2d');
    if (!bandCtx) {
      throw new Error('canvas 2d indisponible');
    }
    STREAK_PAINTERS[profile](bandCtx);
    ctx.drawImage(band, 0, streakCellRect(profile).y);
  }
  return Texture.from(canvas);
}

/**
 * Epaisseur de la trainee, en fraction du calibre du projectile. Plus fine que
 * le corps : une trainee aussi large que la tete masquerait la tete.
 *
 * ⚠️ **Assez epaisse pour porter une MATIERE** (`STREAK_PAINTERS` : des
 * bouffees, des tirets, des etincelles) : trop fine, aucune ne se distingue
 * d'un trait uni. Elle reste strictement plus fine que la tete, ce que le
 * test garde arme par arme.
 */
const TRAIL_THICKNESS_FRACTION = 0.85;

/**
 * Duree du « pop » de naissance, en ticks de vol, et sur-echelle a t = 0.
 *
 * ⚠️ **Le pop se compte en TICKS, comme l'usure et la trainee** :
 * `ProjectileRenderer.draw` ne recoit aucune horloge, et il n'en a pas besoin
 * — `Projectiles.ticksRemainingAt` est deja un compte a rebours par
 * projectile.
 *
 * Trois ticks (100 ms) a x1,6 : assez pour que le depart du tir CLAQUE, trop
 * court pour qu'on lise un projectile plus gros qu'il n'est. Le reste de sa
 * course, il fait exactement son `diameterPx` — c'est ce qui garde la
 * comparaison entre deux armes honnete (voir `PROJECTILE_SHAPE_FRACTION`).
 * Plus court ou plus timide, sur un projectile de dix pixels, le pop ne se
 * voit pas.
 */
export const POP_TICKS = 3;
export const POP_SCALE = 1.6;

/**
 * Sur-echelle de la tete a `ageTicks` ticks de vol : `POP_SCALE` au depart,
 * `1` des `POP_TICKS` ecoules, lineaire entre les deux.
 *
 * Exportee pour que le test confronte le depart au regime etabli : « la tete
 * fait son calibre » et « la tete claque au depart » ne sont la meme chose
 * qu'a `POP_SCALE = 1`.
 */
export function projectilePop(ageTicks: number): number {
  if (ageTicks >= POP_TICKS || ageTicks < 0) {
    return 1;
  }
  return POP_SCALE + (1 - POP_SCALE) * (ageTicks / POP_TICKS);
}

/**
 * Le stade d'usure d'un projectile, de `0` (intact) a
 * `PROJECTILE_WEAR_STAGES - 1` (en miettes).
 *
 * ⚠️ **DERIVE de `projectileAlpha`, et c'est tout l'interet.** La courbe
 * porte la regle *« plus la portee est courte, plus tot il commence a
 * disparaitre »*, calee arme par arme sur `projectileLifeTicks` — le
 * lance-flammes sur les trois quarts de sa course, l'arc-lourd jamais. La lire
 * comme une EROSION garde une seule regle a maintenir : une seconde courbe a
 * cote finirait par la contredire.
 *
 * L'arc-lourd reste donc intact de bout en bout (`projectileAlpha` vaut 1 sur
 * toute sa vie), et c'est voulu : il file net.
 */
export function projectileWear(lifeTicks: number, ticksRemaining: number): number {
  const reste = projectileAlpha(lifeTicks, ticksRemaining);
  const stade = Math.floor((1 - reste) * PROJECTILE_WEAR_STAGES);
  return Math.min(PROJECTILE_WEAR_STAGES - 1, Math.max(0, stade));
}

/**
 * Rotation propre de la tete a `ageTicks` ticks de vol, en radians, pour une
 * arme qui tourne de `spinTurns` tours par seconde.
 *
 * ⚠️ **S'AJOUTE au cap, elle ne le remplace pas.** Un chakram tourne sur
 * lui-meme TOUT EN allant vers sa cible ; poser la rotation seule ferait d'une
 * arme qui tourne une arme qui ne vise plus. La trainee, elle, ne tourne
 * jamais : elle dessine le chemin parcouru, qui n'a aucune raison de pivoter.
 */
export function projectileSpin(spinTurns: number, ageTicks: number): number {
  return (spinTurns * 2 * Math.PI * ageTicks) / TICK_HZ;
}

/**
 * Opacite de la trainee, relative a celle du projectile.
 *
 * ⚠️ **La trainee est additive**, et il y en a une par projectile : a pleine
 * opacite, une salve de lance-flammes suffit a blanchir la zone de contact —
 * exactement ce que `ZONE_ALPHA` evite pour les zones.
 */
export const TRAIL_ALPHA = 0.4;

/**
 * Ce que le conteneur reteleverse vraiment a chaque image — voir
 * `ProjectileRenderer.dynamicHeadChannels`.
 */
function dynamicChannelsOf(container: ParticleContainer): {
  uvs: boolean;
  rotation: boolean;
  vertex: boolean;
  color: boolean;
} {
  const props = container._properties;
  return {
    uvs: props.uvs?.dynamic === true,
    rotation: props.rotation?.dynamic === true,
    vertex: props.vertex?.dynamic === true,
    color: props.color?.dynamic === true,
  };
}

/**
 * Rendu batché des projectiles (`shared/projectiles.ts`) : **une apparence par
 * arme**.
 *
 * ⚠️ **Deux quads par projectile, jamais plus — c'est la borne, et elle est
 * de CONSTRUCTION.** La trainee est un seul quad etire dans l'axe du vol, pas
 * une file de segments, qui multiplierait les quads d'autant : le danger est
 * le VFX, pas les sprites. Le compte est mesure par
 * `projectile-renderer.test.ts`, et il ne depend PAS de la longueur des
 * trainees.
 *
 * Deux `ParticleContainer`s : les trainees dessous (additives, une texture
 * blanche teintee par particule), les tetes dessus (l'atlas, une case par
 * arme). Un `ParticleContainer` ne porte qu'une texture source et qu'un mode
 * de fusion — les separer n'est pas un choix.
 */
export class ProjectileRenderer {
  readonly #trails = new ParticleContainer({
    // Additif, comme les zones et le flash de reaction : deux trainees
    // qui se croisent s'additionnent au lieu de se masquer.
    blendMode: 'add',
    // `rotation` : la trainee est orientee dans l'axe du vol. `vertex` : elle
    // est etiree a la longueur de l'arme. `color` : teinte de l'arme et fondu
    // de fin de vie.
    //
    // ⚠️ **`uvs` : une bande d'atlas par profil** (`STREAK_PAINTERS`), et le
    // reservoir est REUTILISE — le creneau qui porte un lance-flammes (profil
    // `fumee`) a cette image peut porter une dague (profil `lisse`) a la
    // suivante. A `false`, toutes les armes garderaient la premiere bande
    // rencontree.
    dynamicProperties: { position: true, rotation: true, vertex: true, color: true, uvs: true },
  });
  readonly #heads = new ParticleContainer({
    // `uvs` : le reservoir est REUTILISE, et le creneau 3 peut porter une
    // dague a cette image et une grenade a la suivante — a `false`, la case
    // d'atlas televersee une fois ne changerait plus jamais et toutes les
    // armes finiraient dessinees avec la premiere rencontree.
    dynamicProperties: { position: true, rotation: true, vertex: true, color: true, uvs: true },
  });
  /**
   * Les ombres au sol des mortiers. ⚠️ **Un `Graphics`, pas une particule de
   * plus** : les trainees sont additives (une ombre sombre s'y annulerait) et
   * l'atlas des tetes n'a pas de case d'ellipse. Seuls les mortiers y tracent
   * — une arme lente a projectile unique, une poignee a l'ecran — donc le cout
   * reste borne par eux, pas par la capacite entiere.
   */
  readonly #shadows = new Graphics();
  /** Le calque, vu du monde : ombres, trainees puis tetes. Voir `attach`. */
  readonly #group = new Container();
  readonly #headPool: Particle[] = [];
  readonly #trailPool: Particle[] = [];
  /** Une case d'atlas par arme, indexee par `Weapon.id`. Vide tant que rien n'est adopte. */
  #cells: Texture[] = [];
  /**
   * La bande de trainee de chaque arme, indexee par `Weapon.id` elle aussi.
   *
   * ⚠️ **Resolue UNE FOIS a l'adoption, pas a chaque image.** Le profil d'une
   * arme (`look.trail`) est une constante du catalogue : le chercher dans
   * `draw` mettrait une recherche de chaine dans la boucle des 2 048
   * projectiles pour un resultat qui ne change jamais.
   */
  #streaks: Texture[] = [];

  /** Les tirs dessines ont remplace les formes procedurales. */
  #drawn = false;
  /** Leur trainee, une image par tick de vol, indexee par `Weapon.id`. */
  #drawnTrails: DrawnTrail[][] = [];
  #back: Texture | null = null;

  constructor() {
    // Bornes explicites couvrant la carte entiere : voir la doc de fichier.
    this.#heads.boundsArea = mapBoundsArea();
    this.#trails.boundsArea = mapBoundsArea();
  }

  /** Expose pour le test : lit ce que `HordeRenderer` pose aussi dans son constructeur. */
  get boundsArea(): Rectangle {
    return this.#heads.boundsArea as Rectangle;
  }

  /** Idem pour le calque des trainees, qui est un conteneur a part entiere. */
  get trailBoundsArea(): Rectangle {
    return this.#trails.boundsArea as Rectangle;
  }

  /** Expose pour le test : « additif » est une exigence, pas un detail. */
  /** Expose pour le test : l'ombre du mortier. */
  get shadows(): Graphics {
    return this.#shadows;
  }

  get trailBlendMode(): string {
    return this.#trails.blendMode;
  }

  /**
   * Les canaux vraiment reteleverses au GPU a chaque image, **lus sur le
   * conteneur** et jamais sur l'objet passe au constructeur : c'est Pixi qui
   * traduit `dynamicProperties` en descripteurs, et seule cette traduction dit
   * ce qui sera reellement rafraichi.
   *
   * ⚠️ **La mutation survit sans lui** : passer `uvs: false` sur les tetes
   * laisse les tests verts, parce que `draw` pose bien `head.texture` sur
   * l'objet JS et que le test le relit. Seul le televersement change : le
   * reservoir etant REUTILISE, la case d'atlas du premier occupant d'un
   * creneau y resterait pour toujours et toutes les armes finiraient
   * dessinees avec la meme forme.
   */
  get dynamicHeadChannels(): { uvs: boolean; rotation: boolean; vertex: boolean; color: boolean } {
    return dynamicChannelsOf(this.#heads);
  }

  /** Idem pour les trainees (sans `uvs`, que ce getter n'expose pas). */
  get dynamicTrailChannels(): { rotation: boolean; vertex: boolean; color: boolean } {
    const { rotation, vertex, color } = dynamicChannelsOf(this.#trails);
    return { rotation, vertex, color };
  }

  /**
   * Attache **un seul** enfant au monde, comme tous les autres calques.
   *
   * ⚠️ **Un groupe, pas deux enfants poses cote a cote dans le monde.**
   * `stage.test.ts` compte les enfants du monde ; y verser deux conteneurs
   * ferait de « un renderer, un calque » une regle a exceptions. Le groupe
   * garantit en plus que la trainee reste immediatement SOUS sa tete — l'ordre
   * est interne, personne ne peut l'inverser en reordonnant `Stage.#layers`.
   */
  attach(parent: Container): void {
    // Les ombres (le mortier) vont AU SOL, sous la horde, quand `Stage` les y
    // a deja posees ; seul (tests), le groupe les garde.
    if (!this.#shadows.parent) {
      this.#group.addChild(this.#shadows);
    }
    this.#group.addChild(this.#trails);
    this.#group.addChild(this.#heads);
    parent.addChild(this.#group);
  }

  /**
   * Vrai des que `load` a pose ses textures. Expose pour le test, comme
   * `boundsArea` : c'est ce qui permet a `stage.test.ts` de verifier que
   * `Stage.composeWorld` charge CHAQUE calque.
   */
  get loaded(): boolean {
    return this.#streaks.length > 0;
  }

  /**
   * Cuit les textures procedurales. A appeler apres l'init de l'`Application`
   * — jamais dans le constructeur : `document` (canevas 2D) n'existe que dans
   * un navigateur, et ce renderer doit rester construisible (et son
   * `boundsArea` lisible) sans lui, comme l'exige le test unitaire de ce
   * fichier.
   */
  load(): void {
    this.adoptTextures(makeProjectileAtlas(), makeStreakAtlas());
    // Les tirs dessines arrivent par le reseau : les formes tiennent la place
    // en attendant, et restent si l'image manque.
    Promise.all([Assets.load<Texture>(drawnUrl), loadParticles()])
      .then(([t]) => {
        const sheet = t.source.resource as CanvasImageSource;
        const atlas = makeDrawnAtlas(sheet);
        const c = DRAWN_CELL_PX;
        this.#cells = this.#cells.map(
          (_, n) =>
            new Texture({
              source: atlas.source,
              frame: new Rectangle(
                (n % PROJECTILE_ATLAS_COLS) * c,
                Math.floor(n / PROJECTILE_ATLAS_COLS) * c,
                c,
                c,
              ),
            }),
        );
        this.#back =
          BACK_CELL < PROJECTILE_ATLAS_COLS ** 2
            ? new Texture({
                source: atlas.source,
                frame: new Rectangle(
                  (BACK_CELL % PROJECTILE_ATLAS_COLS) * c,
                  Math.floor(BACK_CELL / PROJECTILE_ATLAS_COLS) * c,
                  c,
                  c,
                ),
              })
            : null;
        this.#drawnTrails = makeTrailAtlas(sheet);
        // ⚠️ Des trainees dessinees, avec leur contour : elles se posent, elles
        // ne s'ajoutent pas a la lumiere.
        this.#trails.blendMode = 'normal';
        this.#drawn = true;
      })
      .catch((cause: unknown) => {
        console.warn('[projectiles] tirs dessines indisponibles, formes simples', cause);
      });
  }

  /**
   * Decoupe l'atlas et rend le renderer capable de dessiner.
   *
   * ⚠️ **Separe de `load` PARCE QUE `load` a besoin d'un canevas 2D**, que
   * l'environnement de test n'a pas. Sans ce point d'accroche, `draw` ne
   * passerait jamais sa garde en test et **tout son corps pourrait etre retire
   * sans qu'une assertion ne bouge.**
   */
  adoptTextures(atlas: Texture, streak: Texture): void {
    // Une case par arme ET PAR STADE d'usure : `#cells` est indexe
    // par `projectileCellIndex`, jamais par `Weapon.id` seul.
    this.#cells = WEAPONS.flatMap((w) =>
      Array.from({ length: PROJECTILE_WEAR_STAGES }, (_, wear) => {
        const cell = projectileCellRect(projectileCellIndex(w.id, wear));
        return new Texture({
          source: atlas.source,
          frame: new Rectangle(cell.x, cell.y, cell.w, cell.h),
        });
      }),
    );
    // Une bande par PROFIL, decoupee une seule fois, puis indexee par arme :
    // deux armes du meme profil partagent la meme `Texture` (voir `#streaks`).
    const bands = new Map<ProjectileTrail, Texture>();
    for (const profile of TRAIL_PROFILES) {
      const cell = streakCellRect(profile);
      bands.set(
        profile,
        new Texture({
          source: streak.source,
          frame: new Rectangle(cell.x, cell.y, cell.w, cell.h),
        }),
      );
    }
    this.#streaks = WEAPONS.map((w) => {
      const band = bands.get(w.look.trail);
      if (!band) {
        throw new Error(`arme « ${w.name} » : profil de trainee inconnu (${w.look.trail})`);
      }
      return band;
    });
  }

  draw(projectiles: Projectiles, view: Rectangle): void {
    const streak = this.#streaks[0];
    const fallback = this.#cells[0];
    if (!streak || !fallback) {
      return;
    }
    this.#ensurePools(projectiles.count, fallback, streak);

    const minX = view.x - PROJECTILE_CULL_MARGIN;
    const maxX = view.x + view.width + PROJECTILE_CULL_MARGIN;
    const minY = view.y - PROJECTILE_CULL_MARGIN;
    const maxY = view.y + view.height + PROJECTILE_CULL_MARGIN;

    this.#shadows.clear();
    const heads = this.#heads.particleChildren;
    const trails = this.#trails.particleChildren;
    heads.length = 0;
    trails.length = 0;
    let used = 0;
    for (let i = 0; i < projectiles.count; i++) {
      const x = projectiles.x[i] ?? 0;
      const y = projectiles.y[i] ?? 0;
      if (x < minX || x > maxX || y < minY || y > maxY) {
        continue;
      }
      const head = this.#headPool[used];
      const trail = this.#trailPool[used];
      if (!head || !trail) {
        break;
      }

      const weapon: Weapon = weaponOf(projectiles.weaponAt(i));
      const look = weapon.look;
      // Le fondu, DERIVE de `projectileLifeTicks` : le lance-flammes (10
      // ticks) s'eteint sur les trois quarts de sa course, l'arc-lourd (40)
      // file net. Voir `projectileAlpha`.
      const remaining = projectiles.ticksRemainingAt(i);
      const alpha = projectileAlpha(weapon.projectileLifeTicks, remaining);
      const heading = projectiles.headingAt(i);
      // Le stade d'usure, lu sur la MEME courbe que le fondu — voir
      // `projectileWear`.
      const wear = projectileWear(weapon.projectileLifeTicks, remaining);
      // L'age du projectile, en ticks de vol : la vie de l'arme moins ce qui
      // en reste. C'est le seul temps dont ce calque dispose, et il suffit aux
      // trois courbes (fondu, pop, rotation) — voir `POP_TICKS`.
      const age = weapon.projectileLifeTicks - remaining;

      // Le mortier vole en cloche AU-DESSUS de son point sol : la
      // position simulee reste au sol, c'est elle qui explose, et l'ombre
      // la dit. `lift` vaut 0 au depart et a l'arrivee, 1 a l'apogee.
      let dy = 0;
      let lift = 0;
      if (projectiles.motionAt(i) === MOTION.mortier) {
        lift = mortarLift(projectiles.ageAt(i), remaining);
        dy = -MORTAR_APEX_PX * lift;
      }

      head.texture = this.#cells[projectileCellIndex(weapon.id, wear)] ?? fallback;
      head.x = x;
      head.y = y + dy;
      head.rotation = heading + projectileSpin(look.spinTurns, age);
      // Le calibre (carte d'arme) grossit le projectile : `scaleAt` vaut 1
      // sans lui. Le rayon de touche suit, cote simulation. L'apogee du
      // mortier y ajoute un peu : il se rapproche de la camera.
      const grow = projectiles.scaleAt(i) * (1 + MORTAR_APEX_GROWTH * lift);
      const size = look.diameterPx * grow;
      if (lift > 0) {
        // Plus le projectile monte, plus l'ombre se resserre et pâlit.
        this.#shadows
          .ellipse(x, y, size * (0.7 - 0.25 * lift), size * (0.3 - 0.1 * lift))
          .fill({ color: 0x000000, alpha: 0.4 - 0.15 * lift });
      }
      head.scaleX = this.#drawn
        ? DRAWN_SCALE * grow * (1 + 0.5 * (projectilePop(age) - 1))
        : (size * projectilePop(age)) / PROJECTILE_CELL_PX;
      head.scaleY = head.scaleX;
      // ⚠️ **PLEINE opacite jusqu'a la derniere image.** Ce qui dit la fin de
      // course, c'est la case rongee (`wear`), pas un fondu : un projectile qui
      // s'eteint devient un fantome, un projectile qui s'effrite reste un
      // objet. La trainee, elle, garde son fondu juste en dessous — c'est une
      // TRACE, et une trace s'efface.
      head.alpha = 1;

      // Ancree a droite (`anchorX: 1`) : le quad s'etend donc vers -x local,
      // c'est-a-dire DERRIERE le projectile une fois tourne de `heading`.
      trail.texture = this.#streaks[weapon.id] ?? streak;
      trail.x = x;
      trail.y = y + dy;
      trail.rotation = heading;
      trail.scaleX = (projectileTrailPx(weapon) * alpha) / STREAK_LENGTH_PX;
      trail.scaleY = (size * TRAIL_THICKNESS_FRACTION) / STREAK_THICKNESS_PX;
      trail.tint = look.tint;
      trail.alpha = alpha * TRAIL_ALPHA;

      heads.push(head);
      if (this.#drawn) {
        const flown = projectiles.ageAt(i);
        if (weapon.id === CROISSANT && this.#back && remaining < weapon.projectileLifeTicks / 2) {
          head.texture = this.#back;
          head.rotation = heading - projectileSpin(look.spinTurns, age);
        }
        if (weapon.projectileSpeed === 0) {
          // Pose au sol, il respire ; les deux dernieres secondes, il clignote.
          head.rotation = 0;
          head.scaleY *= 1 + 0.04 * Math.sin(flown * 0.2);
          head.tint = remaining < 60 && remaining % 8 < 3 ? 0xffb0a0 : 0xffffff;
        } else {
          head.tint = 0xffffff;
        }
        const strips = this.#drawnTrails[weapon.id] ?? [];
        const n = strips.length;
        const at = flown < n ? flown : n - TRAIL_LOOP + ((flown - n) % TRAIL_LOOP);
        const strip = strips[Math.max(0, at)];
        used++;
        if (strip) {
          trail.texture = strip.texture;
          trail.anchorX = strip.anchorX;
          trail.anchorY = strip.anchorY;
          trail.scaleX = DRAWN_SCALE * grow;
          trail.scaleY = trail.scaleX;
          trail.tint = 0xffffff;
          trail.alpha = 1;
          trails.push(trail);
        }
        continue;
      }
      trails.push(trail);
      used++;
    }
    this.#heads.update();
    this.#trails.update();
  }

  /** Les trois noeuds, et pas seulement le groupe : `attach` peut n'avoir jamais eu lieu. */
  destroy(): void {
    this.#shadows.destroy();
    this.#trails.destroy();
    this.#heads.destroy();
    this.#group.destroy();
  }

  #ensurePools(needed: number, head: Texture, streak: Texture): void {
    while (this.#headPool.length < needed) {
      this.#headPool.push(new Particle({ texture: head, anchorX: 0.5, anchorY: 0.5 }));
    }
    while (this.#trailPool.length < needed) {
      this.#trailPool.push(new Particle({ texture: streak, anchorX: 1, anchorY: 0.5 }));
    }
  }
}

/** Grossissement du mortier a l'apogee, en fraction de son calibre. */
export const MORTAR_APEX_GROWTH = 0.3;

/**
 * La cloche du mortier, `4p(1-p)` dans `[0, 1]`, avec `p` la fraction de vol
 * ecoulee — lue sur le projectile (`ageAt`, compte a rebours), jamais sur
 * l'arme : un ricochet ou une portee changent la vie.
 */
export function mortarLift(age: number, ticksRemaining: number): number {
  const life = age + ticksRemaining;
  if (life <= 0) {
    return 0;
  }
  const p = age / life;
  return 4 * p * (1 - p);
}
