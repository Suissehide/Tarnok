import type { BossCharge } from '@shared/boss';
import { MAP_SIZE, SHIELD_POOL, TICK_HZ } from '@shared/constants';
import type { EnemyShot } from '@shared/enemy-shots';
import { EVENT_KIND } from '@shared/evenements';
import type { Horde } from '@shared/horde';
import { xpToNextLevel } from '@shared/paliers';
import type { Projectiles } from '@shared/projectiles';
import { Application, Container, Graphics, Rectangle } from 'pixi.js';

import type {
  ActivePing,
  BlastFlash,
  BossVitals,
  DamageNumbers,
  DerivedOrbs,
  EventView,
  HitFlashes,
  ObstacleMap,
  OrbFlights,
  PickupTarget,
  ReactionFlashes,
  RenderState,
  RunOverSummary,
} from '../net/client';
import { ASSETS_BASE } from '../ui/config';
import type { EventBrief } from '../ui/event-guide';
import { BehaviorRenderer } from './behavior-renderer';
import { BossBarRenderer } from './boss-bar-renderer';
import { ChargeRenderer } from './charge-renderer';
import { DamageNumberRenderer } from './damage-renderer';
import { DarknessRenderer } from './darkness-renderer';
import { EventBuildings } from './event-buildings';
import { EventMarker } from './event-marker';
import { EventPath, marksAlong, type PathMark } from './event-path';
import { type EffectsFrame, EffectsRenderer } from './fx/effects-renderer';
import { HordeRenderer, type Lift } from './horde-renderer';
import { MarkRingRenderer } from './mark-renderer';
import { OrbRenderer } from './orb-renderer';
import { livePings, PingRenderer } from './ping-renderer';
import { PlayerRenderer } from './player-renderer';
import { ProjectileRenderer } from './projectile-renderer';
import { buildTerrain, type Terrain } from './terrain-renderer';

/**
 * La scene du jeu : la carte, la horde, et un carre par joueur.
 *
 * Les joueurs restent quatre `Graphics` — a cette echelle, un objet par
 * entite ne coute rien, et rien ne justifierait le batching. La horde, elle,
 * est deleguee a `HordeRenderer`, avec son `ParticleContainer` et son atlas.
 * `Stage` ne fait qu'orchestrer les deux :
 * ordre d'affichage, camera commune, et le rectangle de vue qui sert de
 * culling a la horde (`viewRect`).
 */

/** L'ecart entre deux chevrons de la piste, en px, et leur vitesse en px par ms. */
const TRAIL_STEP = 52;
const TRAIL_FLOW = 0.045;

/** Un anneau colore par joueur : avec quatre cameras, il faut savoir qui est qui. */
/** Une couleur par joueur, celle de son unite du pack (`UNIT_COLORS`) : jaune, bleu, rouge, violet. */
const PLAYER_COLORS = [0xe0b84e, 0x6fa8dc, 0xe06666, 0xc27ba0];

/**
 * Vue de dessus, PAS ecrasee : 1. Pas d'isometrique.
 *
 * ⚠️ **Etait 0,82 jusqu'au 6 novembre 2026.** Du pixel art en `nearest` ne
 * supporte qu'une echelle entiere en pixels d'ecran : a 0,82 chaque tuile de
 * 64 px perdait une rangee sur six, differemment d'une tuile a l'autre, et les
 * contours rampaient. A 1, une tuile vaut exactement 2 pixels d'ecran par texel
 * sur un ecran dense (DPR 2), 1 sur un ecran simple. La constante reste le
 * seul bouton si l'ecrasement revient un jour : tout le reste la lit.
 */
const VERTICAL_SQUASH = 1;

/** Un calque du monde : il s'attache a la scene, et sait dire si sa texture est posee. */
interface SceneLayer {
  attach(parent: Container): void;
  readonly loaded: boolean;
}

/** Un calque dont la texture est procedurale, donc chargeable sans reseau. */
interface ProceduralLayer extends SceneLayer {
  load(): void;
}

export class Stage {
  readonly #app = new Application();
  readonly #world = new Container();
  /** Ce que la secousse deplace : le monde, jamais le calque ecran (les pings). */
  readonly #shaken = new Container();
  /** Joueurs et objets hauts, tries par la hauteur de leurs pieds (`zIndex`). */
  readonly #depth = new Container({ sortableChildren: true });
  /** Les fantomes des joueurs, au-dessus de tout le decor (`PlayerRenderer`). */
  readonly #ghosts = new Container();
  readonly #players = new PlayerRenderer(
    ASSETS_BASE,
    this.#depth,
    this.#ghosts,
    (id) => PLAYER_COLORS[(id - 1) % PLAYER_COLORS.length] ?? 0xffffff,
  );
  #horde = new HordeRenderer(ASSETS_BASE);
  /** Zones, reactions, verbes et moments : `fx/`. */
  readonly #effects = new EffectsRenderer();
  readonly #charge = new ChargeRenderer();
  readonly #behaviors = new BehaviorRenderer(ASSETS_BASE);
  /** Les batiments des evenements, tries avec les joueurs. */
  readonly #buildings = new EventBuildings(this.#depth, ASSETS_BASE);
  #lastEvent: EventView | null = null;
  readonly #marks = new MarkRingRenderer();
  readonly #orbs = new OrbRenderer();
  readonly #projectiles = new ProjectileRenderer();
  readonly #bossBar = new BossBarRenderer();
  readonly #darkness = new DarknessRenderer();
  readonly #damageNumbers = new DamageNumberRenderer();
  readonly #eventMarker = new EventMarker();
  readonly #eventPath = new EventPath();
  readonly #pings = new PingRenderer(
    (id) => PLAYER_COLORS[(id - 1) % PLAYER_COLORS.length] ?? 0xffffff,
  );
  /** Les reglages de confort du joueur (`ui/settings.ts`) : lus a chaque image. */
  comfort: { shake: boolean; flashes: boolean; damage: boolean } = {
    shake: true,
    flashes: true,
    damage: true,
  };
  /** La carte en tuiles, une fois construite : `draw` lui dit ce qui est a l'ecran. */
  #terrain: Terrain | null = null;
  /** Ce que `#bodiesIn` lit : la horde de cette image, dessinee avant `draw`. */
  #lastHorde: Horde | null = null;
  readonly #bodies: number[] = [];
  /** Garde `drawObstacles` idempotent : la carte est statique, une seule construction suffit. */
  #obstaclesDrawn = false;
  /** La grille de fond : masquee des que la carte en tuiles la recouvre. */
  readonly #grid = mapBorder();

  /**
   * Les calques du monde, **du sol vers le ciel** : l'ordre de ce tableau EST
   * le z-order.
   *
   * ⚠️ **Les zones EN PREMIER, et le flash de reaction EN DERNIER.** Une zone
   * est du terrain teinte, discret, que rien ne doit masquer les monstres qui
   * s'y trouvent ; la reaction est l'evenement le plus rare et le plus mortel
   * du jeu, et elle passe devant tout le reste. Les orbes (au sol) avant la
   * horde ; les projectiles et les flashs apres, pour rester visibles par-
   * dessus les monstres qu'ils visent.
   *
   * ⚠️ **Le couloir de charge juste apres les zones** :
   * c'est un aplat au sol comme elles, et il doit passer SOUS le boss qui va le
   * traverser — un rectangle par-dessus la creature masquerait precisement ce
   * qu'on regarde.
   *
   * ⚠️ **Les anneaux de marque juste apres les zones** : ils se
   * posent SOUS les pieds des creatures, donc ils doivent passer sous elles.
   * Au-dessus des zones, parce qu'ils marquent un ennemi individuel sur le sol
   * que la zone vient de teindre en grand.
   *
   * ⚠️ **La chaine de Foudre juste apres les projectiles** : elle relie des
   * ennemis par un trait, donc elle doit rester lisible par-dessus leurs
   * sprites.
   *
   * ⚠️ **La barre du boss apres les flashs** : c'est une lecture,
   * pas un effet, et aucun flash ne doit la masquer a l'instant ou l'on regarde
   * si le boss va tomber.
   */
  readonly #layers: readonly SceneLayer[] = [
    this.#effects.under,
    this.#charge,
    // Les comportements (cercle du kamikaze, aura du chaman) : au sol, sous
    // les creatures, comme les verbes.
    this.#behaviors,
    this.#marks,
    this.#orbs,
    this.#horde,
    this.#projectiles,
    this.#effects.over,
    this.#bossBar,
    // Etape 16 : le noir. APRES la barre du boss (la menace disparait sous
    // lui), AVANT les pings et les chiffres ; les joueurs et les arbres
    // (`#depth`) et les fleches de bord (ecran) restent au-dessus. Les arbres,
    // eux, s'assombrissent par leur teinte (`shadeAt`).
    this.#darkness,
    // Les pings : une lecture, comme la barre du boss ; juste sous
    // les chiffres de degats, qui restent tout en haut.
    this.#pings,
    // ⚠️ **Les chiffres de degats TOUT EN HAUT** : ils se LISENT, et une
    // lecture ne doit etre masquee par rien.
    this.#damageNumbers,
  ];

  /**
   * Les calques dont la texture est PROCEDURALE (canevas 2D) : aucun fetch
   * reseau, donc rien qui puisse echouer comme l'atlas de la horde. C'est
   * exactement `#layers` moins `#horde`, dont le chargement est asynchrone et
   * a son propre rattrapage d'echec dans `init`.
   *
   * ⚠️ **`#chain` n'a rien de procedural et figure quand meme ici** : son
   * `load()` ne fait que poser un booleen, pour que `Stage.layersLoaded`
   * compte tous ses calques par le meme protocole.
   */
  readonly #procedural: readonly ProceduralLayer[] = [
    this.#effects.under,
    this.#charge,
    this.#behaviors,
    this.#marks,
    this.#orbs,
    this.#projectiles,
    this.#effects.over,
    this.#bossBar,
    this.#darkness,
    this.#pings,
    this.#damageNumbers,
  ];

  async init(parent: HTMLElement): Promise<void> {
    await this.#app.init({
      resizeTo: parent,
      background: 0x14110f,
      antialias: true,
      // Un bullet heaven passe son temps a bouger : la resolution native evite
      // le flou sur ecran dense sans rien couter a ce stade.
      resolution: window.devicePixelRatio,
      autoDensity: true,
    });
    parent.appendChild(this.#app.canvas);

    // Le DPR change quand la fenetre change d'ecran (ou de zoom) : la
    // resolution suit, au lieu de rester figee a l'init. La requete ne vaut
    // que pour le DPR courant, donc elle se rearme a chaque changement.
    const suitDpr = (): void => {
      const dpr = window.devicePixelRatio;
      if (this.#app.renderer.resolution !== dpr) {
        this.#app.renderer.resolution = dpr;
        this.#app.resize();
      }
      window
        .matchMedia?.(`(resolution: ${dpr}dppx)`)
        .addEventListener('change', suitDpr, { once: true });
    };
    suitDpr();

    this.#world.scale.set(1, VERTICAL_SQUASH);
    this.#shaken.addChild(this.#world);
    this.#app.stage.addChild(this.#shaken);
    // Les fleches de bord : en coordonnees ECRAN, donc hors de `#world` et
    // hors de `#shaken` (la secousse ne les fait pas trembler). Ajoutees
    // APRES le monde, elles passent au-dessus de lui.
    this.#pings.attachScreen(this.#app.stage);
    this.#eventMarker.attachScreen(this.#app.stage);
    this.#world.addChild(this.#grid);

    // Les calques du monde : apres la grille, avant les carres des joueurs
    // (ajoutes plus tard via `#spriteFor`), sinon les joueurs disparaissent
    // sous la horde. Voir `composeWorld` — c'est la seule partie de `init` que
    // la suite sait executer.
    this.composeWorld(this.#world);

    // ⚠️ Sans ce try/catch, un atlas absent (404 sur le manifeste, atlas pas
    // depose sur MinIO) rejette cette promesse. `main.ts` fait
    // `await stage.init(...)` au niveau module : la rejection y arrete
    // l'evaluation AVANT que les gestionnaires de clic ne soient installes —
    // lobby mort, sans message. Mieux vaut demarrer sans horde visible ;
    // `HordeRenderer.draw` ne fait rien tant que `#loaded` est faux.
    try {
      await this.#horde.load();
    } catch (cause) {
      console.error(
        "atlas de la horde indisponible, la horde ne sera pas dessinee. L'a-t-on deploye sur MinIO ? (voir docs/plans/2026-08-24-etape-2-resultats.md §5.1)",
        cause,
      );
    }
  }

  /**
   * Attache les calques du monde dans leur ordre d'affichage, puis charge
   * leurs textures procedurales.
   *
   * ⚠️ **Separee de `init` PARCE QUE `init` construit une `Application` Pixi**
   * — un contexte WebGL qu'aucun environnement de test ne fournit. Ceci
   * s'execute sans GPU : voir `stage.test.ts`.
   *
   * `HordeRenderer.load` n'en fait pas partie : elle va sur le reseau, et son
   * echec a un traitement a elle dans `init`.
   */
  composeWorld(world: Container): void {
    for (const layer of this.#layers) {
      // Les ombres du mortier au sol, SOUS la horde qu'elles menacent : voir
      // `ProjectileRenderer.attach`.
      if (layer === this.#horde) {
        world.addChild(this.#projectiles.shadows);
      }
      layer.attach(world);
      // Le coffre du porteur, par-dessus la foule qui l'entoure.
      if (layer === this.#horde) {
        world.addChild(this.#behaviors.chests);
      }
      // Les joueurs et les arbres (puis leurs fantomes) juste au-dessus du
      // noir : eclaires dans la nuit, mais SOUS les pings et les chiffres,
      // qui se lisent et qu'un tronc ne doit pas cacher.
      if (layer === this.#darkness) {
        world.addChild(this.#depth, this.#ghosts);
      }
    }
    for (const layer of this.#procedural) {
      layer.load();
    }
  }

  /**
   * Etat de chargement de chaque calque du monde, dans l'ordre d'affichage.
   * Expose pour le test, comme `boundsArea` sur les renderers : c'est la seule
   * lecture qui distingue « attache » de « charge ».
   */
  get layersLoaded(): readonly boolean[] {
    return this.#layers.map((layer) => layer.loaded);
  }

  get canvas(): HTMLCanvasElement {
    return this.#app.canvas;
  }

  /**
   * Branche la boucle de rendu.
   *
   * ⚠️ **`frame` dessine tout, y compris les joueurs.** Le ticker n'appelle
   * pas `draw` lui-meme : les carres des joueurs et la camera resteraient
   * hors de `composeFrame`, donc hors de portee du test.
   */
  run(frame: (now: number, dt: number) => void): void {
    this.#app.ticker.add((ticker) => {
      frame(performance.now(), ticker.deltaMS / 1000);
    });
  }

  draw(state: RenderState): void {
    this.#players.draw(
      state.players,
      (id) => state.classes?.get(id) ?? 0,
      state.localId,
      performance.now(),
      // Etape 18 : les joueurs en grace, socle gris.
      state.absent,
      // Etape 19 : le pseudo au-dessus des allies.
      state.nameOf,
      state.dashes,
    );

    this.#centerOn(state);
    const bodies = this.#bodiesIn(state.players);
    this.#terrain?.update(this.viewRect(), performance.now(), bodies, (x, y) =>
      this.#darkness.shadeAt(x, y),
    );
    this.#buildings.update(this.#lastEvent, bodies, performance.now());
  }

  /**
   * Les corps a l'ecran, x et y alternes, pour estomper les arbres au-dessus.
   * Pendant le noir, seuls les monstres en pleine lumiere comptent : un arbre
   * qui s'efface trahirait la horde que le voile cache.
   */
  #bodiesIn(players: RenderState['players']): readonly number[] {
    const out = this.#bodies;
    out.length = 0;
    for (const p of players) {
      out.push(p.x, p.y);
    }
    const horde = this.#lastHorde;
    const v = this.viewRect();
    for (let i = 0; horde && i < horde.count; i++) {
      const x = horde.x[i] ?? 0;
      const y = horde.y[i] ?? 0;
      // La marge : un monstre hors de l'ecran peut toucher un arbre qui y entre.
      if (
        x > v.x - 64 &&
        x < v.x + v.width + 64 &&
        y > v.y - 64 &&
        y < v.y + v.height + 192 &&
        this.#darkness.shadeAt(x, y) === 0
      ) {
        out.push(x, y);
      }
    }
    return out;
  }

  /**
   * Force un rendu immediat, sans attendre le ticker.
   *
   * Le ticker Pixi passe par `requestAnimationFrame`, suspendu dans un onglet
   * en arriere-plan : la scene peut etre a jour en memoire (apres `draw` /
   * `drawHorde`) sans que le canevas ne le reflete jamais. Utile a la poignee
   * de debogage `__tarnok` (developpement uniquement), mais reste publique et
   * anodine — elle ne fuit pas l'`Application` Pixi complete.
   */
  renderNow(): void {
    this.#app.renderer.render(this.#app.stage);
  }

  /**
   * Convertit un point ECRAN (par exemple la position du curseur, relative au
   * canevas) en coordonnees MONDE, via la MEME camera que celle qui positionne
   * `#world` dans `#centerOn` — jamais une reconstruction approximative a
   * cote : faire cette conversion ailleurs ferait deriver la visee des que
   * la camera bouge.
   *
   * `VERTICAL_SQUASH` n'affecte que l'axe Y (vue de dessus ecrasee),
   * d'ou la division qui n'apparait que sur `y`.
   */
  screenToWorld(screenX: number, screenY: number): { x: number; y: number } {
    return {
      x: screenX - this.#world.x,
      y: (screenY - this.#world.y) / VERTICAL_SQUASH,
    };
  }

  /** Rectangle du monde actuellement visible, pour le culling. */
  viewRect(): Rectangle {
    return new Rectangle(
      -this.#world.x,
      -this.#world.y / VERTICAL_SQUASH,
      this.#app.screen.width,
      this.#app.screen.height / VERTICAL_SQUASH,
    );
  }

  /**
   * Dessine les obstacles de la carte — appele une seule fois,
   * depuis le `onMapReady` passe a `GameClient`, qui ne se declenche qu'a la
   * reception de WELCOME (voir sa doc dans `client.ts`). `map` porte le MEME
   * masque que celui applique aux `FlowField` du client : le rendu ne
   * regenere jamais sa propre carte, ce qui garantirait sinon des rochers
   * dessines a des cellules differentes de celles ou les monstres butent
   * reellement.
   */
  drawObstacles(map: ObstacleMap): Promise<void> {
    if (this.#obstaclesDrawn) {
      return Promise.resolve();
    }
    this.#obstaclesDrawn = true;
    this.#buildings.world = map.world;
    this.#buildings.load();
    // La carte en tuiles (`terrain-renderer.ts`) sous TOUS les calques, index
    // 0. Si une planche manque, l'ancien dessin reprend : index 1, juste
    // au-dessus de la grille, en dessous des orbes/horde/projectiles/flashs et
    // des carres de joueurs — les obstacles sont du terrain, pas un calque qui
    // doit passer devant les entites.
    // Rendue : l'ecran de chargement attend que le terrain soit pose.
    return buildTerrain(map.world, ASSETS_BASE)
      .then((terrain) => {
        const { ground, tall } = terrain;
        this.#terrain = terrain;
        this.#world.addChildAt(ground, 0);
        // Les arbres et grands details, tries avec les joueurs par leurs pieds.
        for (const t of tall) {
          this.#depth.addChild(t);
        }
        this.#grid.visible = false;
      })
      .catch((cause: unknown) => {
        console.error('planches du terrain indisponibles, obstacles en aplat', cause);
        this.#world.addChildAt(mapObstacles(map.mask, map.cols, map.rows, map.cellSize), 1);
      });
  }

  /**
   * `timeMs` est l'horloge murale de l'animation — voir `HordeRenderer.draw`.
   *
   * `heldEntityId` est l'entite dont le clip reste sur sa PREMIERE image :
   * le boss qui arme sa charge. `null` le reste du temps, ce qui
   * est le cas courant — voir `clipFrameIndex`.
   */
  drawHorde(
    horde: Horde,
    timeMs: number,
    heldEntityId: number | null,
    lift: Lift | null = null,
  ): void {
    this.#lastHorde = horde;
    this.#horde.draw(horde, this.viewRect(), timeMs, heldEntityId, lift);
  }

  /** La place prise par la mini-carte depuis le bas de l'ecran : le repere d'evenement l'evite. */
  setMinimapSize(px: number): void {
    this.#eventMarker.mapSize = px;
  }

  /**
   * Les zones au sol, les reactions, les verbes et les moments — un seul
   * appel, parce qu'ils partagent un crayon. Voir `EffectsRenderer`.
   */
  /** La carte praticable, pour la piste des evenements. */
  setPaths(map: ObstacleMap): void {
    this.#eventPath.setMap(map.mask, map.world.walls);
  }

  /**
   * Les chevrons au sol : du joueur vers son but ; et, quand on escorte le
   * chariot, du chariot vers l'arrivee — on voit par ou il va passer.
   */
  #trailOf(frame: EffectsFrame, nowMs: number): PathMark[] {
    const { event, brief } = frame;
    if (!event || !brief) {
      return [];
    }
    const me = frame.players.find((p) => p.id === frame.localId && p.hp > 0);
    const escort = event.kind === EVENT_KIND.CONVOI && !brief.goal ? event.cart : null;
    const from = escort ?? me;
    const to = escort ? event.points[1] : brief.goal;
    if (!from || !to || Math.hypot(to.x - from.x, to.y - from.y) < 150) {
      return [];
    }
    const { points, length } = this.#eventPath.toward(from, to, nowMs);
    // Comptes depuis le BUT, les chevrons restent poses au sol quand on marche.
    const flow = (length + nowMs * TRAIL_FLOW) % TRAIL_STEP;
    return marksAlong(points, flow, TRAIL_STEP);
  }

  drawEffects(input: EffectsFrame, nowMs: number): void {
    this.#lastEvent = input.event ?? null;
    const frame = input.event ? { ...input, trail: this.#trailOf(input, nowMs) } : input;
    this.#effects.draw(frame, this.viewRect(), nowMs, this.comfort.flashes ? 1 : 0.15);
  }

  /**
   * Le couloir de la charge du boss. Ni vue ni horloge
   * murale : un seul quad, donc rien a cadrer, et son opacite se derive du TICK
   * — le meme que celui qui deplace le boss. Voir `ChargeRenderer.draw`.
   */
  drawBossCharge(charge: BossCharge | null, tick: number): void {
    this.#charge.draw(charge, tick);
  }

  /** Les cercles des comportements et les explosions — voir `BehaviorRenderer`. */
  drawBehaviors(
    horde: Horde,
    blasts: readonly BlastFlash[],
    shots: readonly EnemyShot[],
    timeMs: number,
    fuses?: ReadonlyMap<number, number>,
    tick = 0,
  ): void {
    const view = this.viewRect();
    this.#behaviors.draw(horde, blasts, shots, view, timeMs, fuses, tick);
    this.#horde.drawFallen(blasts, timeMs, this.comfort.flashes ? 1 : 0.15);
  }

  /** `tick` decide quelles marques sont encore vivantes, `timeMs` les anime — voir `MarkRingRenderer.draw`. */
  drawMarks(horde: Horde, tick: number, timeMs: number): void {
    this.#marks.draw(horde, tick, this.viewRect(), timeMs);
  }

  /**
   * `players` sont les positions DESSINEES des joueurs (`RenderState.players`) :
   * une orbe capturee rejoint celui qui l'a ramassee — voir `orbFlightFraction`.
   */
  drawOrbs(
    orbs: DerivedOrbs,
    flights: OrbFlights,
    players: readonly PickupTarget[],
    timeMs: number,
  ): void {
    this.#orbs.draw(orbs, flights, players, this.viewRect(), timeMs);
  }

  drawProjectiles(projectiles: Projectiles): void {
    this.#projectiles.draw(projectiles, this.viewRect());
  }

  /**
   * La secousse de camera : une explosion et une reaction se SENTENT.
   *
   * ⚠️ **Posee sur `#shaken`, JAMAIS sur `#world` ni sur `app.stage`.**
   * `screenToWorld` et `viewRect` derivent tous les deux de `#world.x/y` :
   * secouer le monde aurait fait trembler la VISEE avec l'image, c'est-a-dire
   * que le tir serait parti a cote pendant la secousse. Le parent, lui, deplace
   * ce qui est dessine sans rien dire a la camera — la conversion curseur ->
   * monde reste intacte. Et `app.stage` porte aussi le calque ecran (les
   * fleches de bord) : le secouer les faisait trembler avec le monde.
   *
   * ⚠️ **`prefers-reduced-motion` coupe l'effet, pas le jeu.** Une secousse est
   * du confort ; la refuser ne retire aucune information (le flash et la gerbe
   * disent deja l'explosion).
   */
  shakeCamera(hits: HitFlashes, reactions: ReactionFlashes, nowMs: number): void {
    const { x, y } =
      !this.comfort.shake || prefersReducedMotion()
        ? { x: 0, y: 0 }
        : cameraShake(hits, reactions, nowMs);
    this.#shaken.x = x;
    this.#shaken.y = y;
  }

  /** Pour `stage.test.ts` : ce que la secousse deplace, et le calque ecran qu'elle laisse. */
  get shakeOffsets(): { shaken: { x: number; y: number }; screen: { x: number; y: number } } {
    return {
      shaken: { x: this.#shaken.x, y: this.#shaken.y },
      screen: { x: this.#app.stage.x, y: this.#app.stage.y },
    };
  }

  /**
   * La barre de vie du boss. Ni vue ni horloge : elle ne
   * cadre rien (il n'y a qu'un boss, donc deux quads au pire) et n'anime rien —
   * elle suit une position et une fraction de PV. Voir `BossBarRenderer.draw`.
   */
  drawBossBar(horde: Horde, boss: BossVitals | null): void {
    this.#bossBar.draw(horde, boss);
  }

  /** Le noir (etape 16) : le porteur de lanterne DESSINE, l'horloge murale pour le fondu. */
  drawDarkness(
    event: EventView | null,
    players: readonly { id: number; x: number; y: number; hp: number }[],
    nowMs: number,
  ): void {
    this.#darkness.draw(event, players, this.viewRect(), nowMs);
  }

  /** `nowMs` : la meme horloge murale que les flashs — voir `DamageNumbers`. */
  drawDamageNumbers(numbers: DamageNumbers, nowMs: number): void {
    this.#damageNumbers.draw(numbers, nowMs);
    this.#damageNumbers.visible = this.comfort.damage;
  }

  /** Coordonnees MONDE -> ECRAN, la reciproque exacte de `screenToWorld`. */
  worldToScreen(x: number, y: number): { x: number; y: number } {
    return { x: x + this.#world.x, y: y * VERTICAL_SQUASH + this.#world.y };
  }

  drawPings(
    pings: ReadonlyMap<number, ActivePing>,
    players: readonly { id: number; x: number; y: number }[],
    localId: number | null,
    tick: number,
    timeMs: number,
    porteur: { x: number; y: number } | null = null,
    event: EventView | null = null,
    brief: EventBrief | null = null,
  ): void {
    const me = players.find((p) => p.id === localId);
    const allies = me
      ? players
          .filter((p) => p.id !== localId)
          .map((p) => ({ id: p.id, x: p.x, y: p.y, distance: Math.hypot(p.x - me.x, p.y - me.y) }))
      : [];
    this.#pings.draw(
      livePings(pings, tick),
      allies,
      (x, y) => this.worldToScreen(x, y),
      this.#app.screen.width,
      this.#app.screen.height,
      porteur,
    );
    this.#eventMarker.draw(
      brief,
      event?.targets ?? [],
      (x, y) => this.worldToScreen(x, y),
      this.#app.screen.width,
      this.#app.screen.height,
      timeMs,
    );
  }

  destroy(): void {
    this.#app.destroy(true, { children: true });
  }

  /** Une camera par joueur : chacun est centre sur son propre carre. */
  #centerOn(state: RenderState): void {
    const me = state.players.find((p) => p.id === state.localId);
    if (!me) {
      return;
    }
    // Arrondie au pixel : en `nearest`, une camera fractionnaire fait ramper
    // les contours a chaque image.
    this.#world.x = Math.round(this.#app.screen.width / 2 - me.x);
    this.#world.y = Math.round(this.#app.screen.height / 2 - me.y * VERTICAL_SQUASH);
  }
}

/**
 * Duree d'une secousse, en millisecondes d'horloge murale.
 *
 * Plus COURTE que la vie du flash qui la declenche (220 ms pour un impact,
 * 440 pour une reaction) : la secousse doit etre finie quand l'oeil revient a
 * la lecture du terrain, sinon elle devient un tremblement de fond.
 */
export const SHAKE_MS = 180;

/**
 * Amplitude d'une secousse, en pixels ECRAN.
 *
 * ⚠️ **La reaction secoue plus fort que l'explosion.** Une reaction est rare,
 * arbitree serveur et mortelle ; une grenade part toutes les une virgule cinq
 * secondes. Si les deux secouaient pareil, la reaction se perdrait dans un
 * tremblement continu.
 */
export const SHAKE_BLAST_PX = 5;
export const SHAKE_REACTION_PX = 7;

/**
 * Fenetre de regroupement des secousses, en millisecondes.
 *
 * ⚠️ **C'est le remede au tremblement CONTINU.** Une secousse par evenement,
 * sur un boss qu'on touche dix fois par seconde avec une arme a souffle,
 * redemarre l'enveloppe avant qu'elle ne soit retombee — l'ecran ne se
 * stabilise JAMAIS.
 *
 * Tous les declencheurs nes dans la meme fenetre partagent donc une SEULE
 * enveloppe, calee sur le debut de la fenetre : la secousse dure au plus
 * `SHAKE_MS` puis l'ecran est immobile jusqu'a la fenetre suivante. Le rapport
 * des deux borne le temps passe a trembler — ici 180/420, soit **43 % au pire,
 * et c'est un maximum de construction**, pas une moyenne esperee.
 *
 * ⚠️ **Toujours AUCUN etat.** La fenetre se derive de la naissance du flash
 * (`floor(born / SHAKE_WINDOW_MS)`), pas d'un compteur — voir `cameraShake`.
 */
export const SHAKE_WINDOW_MS = 420;

/**
 * Le decalage de camera a appliquer a cet instant, derive des flashs vivants.
 *
 * ⚠️ **Aucun etat, et c'est ce qui rend la secousse sure.** Pas de « trauma »
 * accumule a decrementer image par image : la plus forte secousse encore
 * vivante gagne, et elle s'eteint toute seule. Un accumulateur aurait demande
 * un `dt` fiable (il n'y en a pas dans `draw`) et aurait pu rester bloque en
 * haut si une image sautait — un ecran qui tremble pour toujours.
 *
 * ⚠️ **Les declencheurs sont REGROUPES PAR FENETRE** : voir `SHAKE_WINDOW_MS`.
 *
 * Deux frequences volontairement incommensurables (0,08 et 0,11 rad/ms, soit
 * ~12,7 et ~17,5 Hz) : a frequence egale sur les deux axes, le decalage
 * suivrait une diagonale et lirait comme un GLISSEMENT, pas comme un choc.
 */
export function cameraShake(
  hits: HitFlashes,
  reactions: ReactionFlashes,
  nowMs: number,
): { x: number; y: number } {
  let amplitude = 0;
  let age = 0;
  const retenir = (bornMs: number, max: number): void => {
    // L'enveloppe est calee sur le DEBUT DE LA FENETRE, jamais sur la
    // naissance du flash : c'est ce qui empeche un second coup de relancer une
    // secousse deja en cours. Voir `SHAKE_WINDOW_MS`.
    const fenetre = Math.floor(bornMs / SHAKE_WINDOW_MS) * SHAKE_WINDOW_MS;
    const ageMs = nowMs - fenetre;
    if (ageMs < 0 || ageMs >= SHAKE_MS) {
      return;
    }
    const a = max * (1 - ageMs / SHAKE_MS);
    if (a > amplitude) {
      amplitude = a;
      age = ageMs;
    }
  };
  for (let i = 0; i < hits.count; i++) {
    // Seuls les coups qui le DEMANDENT secouent : sans ce test, dix-sept armes
    // feraient trembler l'ecran a chaque projectile qui touche. C'est le souffle
    // qui le demande par defaut — et le halo qui s'en exclut, parce qu'il pulse
    // sans fin (voir `HitFlashes.shakes`).
    if ((hits.shakes[i] ?? 0) === 1) {
      retenir(hits.bornMs[i] ?? 0, SHAKE_BLAST_PX);
    }
  }
  for (let i = 0; i < reactions.count; i++) {
    retenir(reactions.bornMs[i] ?? 0, SHAKE_REACTION_PX);
  }
  if (amplitude <= 0) {
    return { x: 0, y: 0 };
  }
  return { x: Math.sin(age * 0.08) * amplitude, y: Math.cos(age * 0.11) * amplitude };
}

/** Vrai si le systeme demande qu'on evite les animations non essentielles. */
function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
}

function mapBorder(): Graphics {
  const grid = new Graphics();
  const step = 500;
  for (let v = 0; v <= MAP_SIZE; v += step) {
    grid.moveTo(v, 0).lineTo(v, MAP_SIZE);
    grid.moveTo(0, v).lineTo(MAP_SIZE, v);
  }
  grid.stroke({ color: 0x2a2420, width: 2 });
  grid.rect(0, 0, MAP_SIZE, MAP_SIZE).stroke({ color: 0x4a3f36, width: 6 });
  return grid;
}

/** Gris pierre, dans la meme famille terreuse que la bordure ci-dessus. */
const OBSTACLE_FILL = 0x4f4a42;
const OBSTACLE_STROKE = 0x2f2b26;

/**
 * Coin haut-gauche (coordonnees MONDE) de chaque cellule bloquee de `mask`.
 *
 * PURE, sans Pixi — testable sans navigateur, meme raison que `hudInfo`
 * ci-dessous. C'est cette fonction qui porte « le rendu consulte le MEME
 * masque que le champ de flux » : un masque decale d'une cellule,
 * ou regenere avec une autre graine, se voit directement dans les
 * coordonnees qu'elle rend — voir `stage.test.ts`.
 */
export function obstacleCells(
  mask: Uint8Array,
  cols: number,
  rows: number,
  cellSize: number,
): { x: number; y: number }[] {
  const cells: { x: number; y: number }[] = [];
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if ((mask[cy * cols + cx] ?? 0) !== 0) {
        cells.push({ x: cx * cellSize, y: cy * cellSize });
      }
    }
  }
  return cells;
}

/**
 * Tous les obstacles en UN SEUL objet Pixi — jamais un par cellule :
 * ~506 cellules bloquees sur cette carte, et le terrain est statique, donc
 * le construire une fois suffit. Meme discipline que `mapBorder` juste
 * au-dessus : on accumule les rectangles, puis un SEUL `.fill()`/`.stroke()`
 * les peint tous d'un coup.
 *
 * Remplissage uni plutot qu'un sprite de l'atlas Tiny Swords : l'atlas ne
 * derive que les monstres (`tools/build_monster_atlas.py`), et une tuile
 * "rocher" ajouterait un chargement reseau (et son echec possible) pour un
 * gain visuel marginal.
 */
function mapObstacles(mask: Uint8Array, cols: number, rows: number, cellSize: number): Graphics {
  const g = new Graphics();
  for (const cell of obstacleCells(mask, cols, rows, cellSize)) {
    g.rect(cell.x, cell.y, cellSize, cellSize);
  }
  g.fill(OBSTACLE_FILL).stroke({ color: OBSTACLE_STROKE, width: 1, alpha: 0.5 });
  return g;
}

/**
 * Contenu du HUD, separe de son ecriture DOM
 * dans `main.ts` — cette fonction est PURE, sans Pixi ni `document`, pour
 * rester testable sans navigateur : c'est elle qui porte « le HUD reflete
 * les points de vie et l'experience du snapshot ».
 */
export interface HudInfo {
  hp: number;
  xp: number;
  /**
   * Part du niveau en cours, dans `[0, 1]` : `xp` sur le seuil que `Room`
   * applique (`xpToNextLevel`).
   */
  xpRatio: number;
  /** Le seuil du niveau en cours : l'XP a atteindre (meme formule que `Room`). */
  xpNeeded: number;
  level: number;
  timer: string;
  /** Vrai pendant le gel de montee de niveau — voir `GameClient.isFrozen`. */
  frozen: boolean;
  /**
   * Reserve de bouclier du joueur LOCAL, lue sur le SNAPSHOT
   * (`PlayerSnapshot.shield`) — jamais sur `Loadout`.
   */
  shield: number;
  /**
   * Le plafond de cette reserve (`maxShieldOf`), porte ici pour que `HudInfo`
   * reste la SEULE source que `paintHud` lit pour cette barre.
   */
  shieldPool: number;
}

/**
 * `level`, `hordeTick` et `frozen` ne sont pas dans `RenderState` : le niveau
 * vient de `GameClient.level` (derive des `LEVEL_UP`, pas de l'xp seul — voir
 * sa doc), le tick de `GameClient.hordeTick`, et `frozen` de
 * `GameClient.isFrozen`. Le HUD lit donc les trois directement sur le
 * client, en plus de `state`. `frozen` vaut `false` par defaut.
 */
export function hudInfo(
  state: RenderState,
  level: number,
  hordeTick: number,
  frozen = false,
  shieldPool: number = SHIELD_POOL,
): HudInfo {
  const me = state.players.find((p) => p.id === state.localId);
  return {
    hp: me?.hp ?? 0,
    xp: state.xp,
    xpRatio: Math.min(1, Math.max(0, state.xp / xpToNextLevel(level, state.players.length))),
    xpNeeded: xpToNextLevel(level, state.players.length),
    level,
    timer: formatTimer(hordeTick),
    frozen,
    shield: me?.shield ?? 0,
    shieldPool,
  };
}

/** `ticks` -> `m:ss`, a `TICK_HZ` pas par seconde. Utilise par le HUD et par `formatSummary`. */
export function formatTimer(ticks: number): string {
  const totalSeconds = Math.max(0, Math.floor(ticks / TICK_HZ));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Contenu de l'ecran de bilan, tel que porte par `RUN_OVER` — pure, meme raison que `hudInfo`. */
export interface SummaryInfo {
  time: string;
  level: number;
  kills: number;
}

export function formatSummary(summary: RunOverSummary): SummaryInfo {
  return {
    time: formatTimer(summary.survivedTicks),
    level: summary.level,
    kills: summary.kills,
  };
}
