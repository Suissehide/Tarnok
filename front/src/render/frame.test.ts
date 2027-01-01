import type { BossCharge } from '@shared/boss';
import { MAX_ENTITIES, ORB_PICKUP_RADIUS, PROJECTILE_CAPACITY } from '@shared/constants';
import { EVENT_KIND } from '@shared/evenements';
import { Horde } from '@shared/horde';
import { Projectiles } from '@shared/projectiles';
import { ZoneField } from '@shared/zones';
import { describe, expect, it } from 'vitest';

import {
  type BossVitals,
  ChainFlashes,
  DamageNumbers,
  DerivedOrbs,
  type EventView,
  HitFlashes,
  OrbFlights,
  ReactionFlashes,
  type RenderState,
} from '../net/client';
import { composeFrame, type FrameClient, type FrameScreens, type FrameStage } from './frame';
import type { EffectsFrame } from './fx/effects-renderer';

/**
 * **La boucle de rendu, hors de `main.ts`** (qui n'est pas importable en
 * test). `composeFrame` n'instancie rien : elle recoit des cibles, et ce
 * double les enregistre.
 *
 * ⚠️ **Le double enregistre les ARGUMENTS, pas seulement le fait de l'appel.**
 * Passer l'horloge murale la ou le tick de horde est attendu ne retire aucune
 * ligne : un double qui compterait les appels laisserait passer l'erreur.
 */

/** Un appel de dessin tel que la scene l'a recu : son nom, et ses arguments. */
interface Call {
  layer: string;
  args: unknown[];
}

class RecordingStage implements FrameStage {
  readonly calls: Call[] = [];

  #record(layer: string, ...args: unknown[]): void {
    this.calls.push({ layer, args });
  }

  drawEffects(...args: unknown[]): void {
    this.#record('effets', ...args);
  }
  drawBossCharge(...args: unknown[]): void {
    this.#record('couloir-boss', ...args);
  }
  drawBehaviors(...args: unknown[]): void {
    this.#record('comportements', ...args);
  }
  drawMarks(...args: unknown[]): void {
    this.#record('marques', ...args);
  }
  drawHorde(...args: unknown[]): void {
    this.#record('horde', ...args);
  }
  drawOrbs(...args: unknown[]): void {
    this.#record('orbes', ...args);
  }
  drawProjectiles(...args: unknown[]): void {
    this.#record('projectiles', ...args);
  }
  drawBossBar(...args: unknown[]): void {
    this.#record('barre-boss', ...args);
  }
  drawDarkness(...args: unknown[]): void {
    this.#record('obscurite', ...args);
  }
  drawDamageNumbers(...args: unknown[]): void {
    this.#record('chiffres', ...args);
  }
  drawPings(...args: unknown[]): void {
    this.#record('pings', ...args);
  }
  draw(...args: unknown[]): void {
    this.#record('joueurs', ...args);
  }
  shakeCamera(...args: unknown[]): void {
    this.#record('secousse', ...args);
  }

  /** Les arguments du seul appel a `layer`, ou `null` si le calque n'a rien recu. */
  argsOf(layer: string): unknown[] | null {
    const hits = this.calls.filter((c) => c.layer === layer);
    expect(hits.length, `${layer} : ${hits.length} appel(s)`).toBeLessThanOrEqual(1);
    return hits[0]?.args ?? null;
  }

  get order(): string[] {
    return this.calls.map((c) => c.layer);
  }
}

/** Etat rendu par le double de client : reconnaissable, pour qu'on puisse l'identifier. */
const STATE: RenderState = {
  localId: 1,
  xp: 42,
  synergy: 7,
  players: [
    { id: 1, x: 10, y: 20, hp: 90, aimX: 1, aimY: 0, pickupRadius: ORB_PICKUP_RADIUS, shield: 0 },
  ],
};

class RecordingClient implements FrameClient {
  readonly zones = new ZoneField();
  readonly abilityEvents = [];
  readonly blastFlashes = [];
  readonly shots = { shots: [] };
  readonly fuses = { left: new Map<number, number>() };
  readonly horde = new Horde(MAX_ENTITIES);
  readonly orbs = new DerivedOrbs(MAX_ENTITIES);
  readonly orbFlights = new OrbFlights(8);
  readonly projectiles = new Projectiles(PROJECTILE_CAPACITY);
  readonly hitFlashes = new HitFlashes(8);
  readonly damageNumbers = new DamageNumbers(8);
  readonly reactionFlashes = new ReactionFlashes(8);
  readonly chainFlashes = new ChainFlashes(8);
  /** Deux listes DISTINCTES : les intervertir doit se voir. */
  readonly ondes = [];
  readonly frappes = [];
  readonly guards = [];
  readonly pings = new Map([[2, { playerId: 2, intent: 1, x: 5, y: 6, tick: 130 }]]);
  /**
   * Volontairement DIFFERENT de l'horloge murale passee a `composeFrame` : sans
   * cet ecart, passer `now` la ou le tick est attendu resterait indetectable.
   */
  readonly hordeTick = 137;
  /**
   * Volontairement DIFFERENT de `hordeTick` : sans cet ecart, passer l'un a
   * la place de l'autre a `drawPings` resterait indetectable.
   */
  readonly pingClock = 55;
  /** Le porteur : une position qui ne ressemble a rien d'autre du decor. */
  readonly porteur = { x: 4321, y: 1234 };
  /** L'evenement (etape 14) : une forge reconnaissable, distincte de tout le decor. */
  readonly event: EventView = {
    kind: EVENT_KIND.FORGE,
    points: [{ x: 777, y: 888 }],
    progress: 0.25,
    secondsLeft: 42,
    cart: null,
    cartHp: 0,
    solo: false,
    carrierId: 0,
    relic: null,
    startedAtMs: 0,
    targets: [],
  };
  /**
   * Un boss reconnaissable, et surtout DISTINCT de la horde : `drawBossBar`
   * recoit les deux, et les intervertir ou n'en passer qu'un doit se voir.
   */
  readonly boss: BossVitals | null = { id: 8193, hp: 4200, maxHp: 6000 };
  /**
   * Une charge reconnaissable. Ses ticks encadrent
   * `hordeTick` : le couloir est en plein chargement a l'image dessinee, donc un
   * `drawBossCharge` qui recevrait l'horloge murale a la place du tick ne
   * dessinerait rien du tout.
   */
  readonly bossCharge: BossCharge | null = {
    kind: 0,
    entityId: 8193,
    x: 1000,
    y: 2000,
    dirX: 1,
    dirY: 0,
    length: 900,
    width: 192,
    windupTick: 120,
    startTick: 150,
    endTick: 168,
  };
  readonly updates: { now: number; dt: number }[] = [];

  update(now: number, dt: number): RenderState {
    this.updates.push({ now, dt });
    return STATE;
  }
}

class RecordingScreens implements FrameScreens {
  hud: RenderState[] = [];
  drafts = 0;
  portals = 0;

  updateHud(state: RenderState): void {
    this.hud.push(state);
  }
  updateDraft(): void {
    this.drafts++;
  }
  updatePortal(): void {
    this.portals++;
  }
}

const NOW = 5_000.5;
const DT = 1 / 60;

function compose(): {
  stage: RecordingStage;
  client: RecordingClient;
  screens: RecordingScreens;
  state: RenderState;
} {
  const stage = new RecordingStage();
  const client = new RecordingClient();
  const screens = new RecordingScreens();
  const state = composeFrame(client, stage, screens, NOW, DT);
  return { stage, client, screens, state };
}

describe('composeFrame — chaque calque recoit son appel', () => {
  it('avance le client une fois, avec l horloge murale et le pas de temps', () => {
    const { client, state } = compose();
    expect(client.updates).toEqual([{ now: NOW, dt: DT }]);
    expect(state).toBe(STATE);
  });

  it('donne aux effets les zones, les verbes, les reactions et les joueurs dessines', () => {
    const { stage, client } = compose();
    const [frame, now] = stage.argsOf('effets') as [EffectsFrame, number];
    expect(now).toBe(NOW);
    // ⚠️ Le TICK de horde decide qui vit : une horloge murale garderait des zones mortes.
    expect(frame.tick).toBe(client.hordeTick);
    expect(frame.zones).toBe(client.zones);
    expect(frame.abilities).toBe(client.abilityEvents);
    expect(frame.reactions).toBe(client.reactionFlashes);
    expect(frame.players).toBe(STATE.players);
    expect(frame.localId).toBe(STATE.localId);
    expect(frame.boss).toBe(client.boss);
    // ⚠️ Deux listes voisines : les intervertir dessinerait une onde en frappe.
    expect(frame.ondes).toBe(client.ondes);
    expect(frame.frappes).toBe(client.frappes);
    expect(frame.guards).toBe(client.guards);
    expect(frame.hits).toBe(client.hitFlashes);
    expect(frame.chains).toBe(client.chainFlashes);
  });

  /**
   * ⚠️ **Le TICK, jamais l'horloge murale** : c'est lui
   * qui fait monter l'opacite du couloir et qui le fait disparaitre, au meme
   * instant que le deplacement du boss qu'il annonce. `hordeTick` (137) tombe
   * dans le chargement de la charge du double ; `NOW` (5 000,5) est tres au-dela
   * de `endTick`, donc l'intervertir n'afficherait plus rien.
   */
  it('dessine le couloir de charge du boss, avec le TICK de horde', () => {
    const { stage, client } = compose();
    expect(stage.argsOf('couloir-boss')).toEqual([client.bossCharge, client.hordeTick]);
  });

  /**
   * ⚠️ **Le piege du tick.** Ce calque lit la MEME horde que `drawHorde`, mais
   * au tick de simulation — celui qui fait expirer une marque. Passer `now` a
   * la place laisserait des anneaux allumes ou eteints au hasard.
   */
  it('dessine les anneaux de marque, avec la horde et le TICK de horde', () => {
    const { stage, client } = compose();
    expect(stage.argsOf('marques')).toEqual([client.horde, client.hordeTick, NOW]);
  });

  /**
   * ⚠️ **La horde ne recoit pas le tick** : la marque elementaire est dessinee
   * au sol par `drawMarks`, qui porte le piege du tick.
   */
  it('dessine la horde avec la seule horloge murale', () => {
    const { stage, client } = compose();
    expect(stage.argsOf('horde')).toEqual([client.horde, NOW, client.bossCharge?.entityId, null]);
  });

  /**
   * ⚠️ **L'animation d'attaque ne part qu'au DASH** : avant, le clip reste
   * sur sa premiere image. `stopped` vaut 1 pendant TOUTE la charge : il sert au clip, jamais au
   * mouvement, et il ne bouge pas. Les deux temps se distinguent donc ICI, dans
   * la boucle de rendu, au TICK de simulation — l'horloge murale ne saurait pas
   * dire ou en est le chargement.
   *
   * Les trois moities, parce que deux ne suffisent pas : pendant le chargement
   * c'est l'identite du boss, pendant la traversee c'est `null`, et sans charge
   * du tout c'est `null` aussi.
   */
  it("fige le clip du boss pendant qu'il arme, et le relache au dash", () => {
    const pendant = compose();
    expect(pendant.client.bossCharge?.windupTick).toBeLessThanOrEqual(pendant.client.hordeTick);
    expect(pendant.client.hordeTick).toBeLessThan(pendant.client.bossCharge?.startTick ?? 0);
    expect(pendant.stage.argsOf('horde')?.[2]).toBe(pendant.client.bossCharge?.entityId);

    const dash = compose();
    // Le meme decor, un tick plus tard que le depart : le boss traverse.
    const traverse = new RecordingClient();
    Object.defineProperty(traverse, 'hordeTick', {
      value: (traverse.bossCharge?.startTick ?? 0) + 1,
    });
    const scene = new RecordingStage();
    composeFrame(traverse, scene, new RecordingScreens(), NOW, DT);
    expect(scene.argsOf('horde')?.[2]).toBeNull();
    expect(dash.stage.argsOf('horde')).not.toBeNull();

    const sansBoss = new RecordingClient();
    Object.defineProperty(sansBoss, 'bossCharge', { value: null });
    const scene2 = new RecordingStage();
    composeFrame(sansBoss, scene2, new RecordingScreens(), NOW, DT);
    expect(scene2.argsOf('horde')?.[2]).toBeNull();
  });

  /**
   * ⚠️ **Les POSITIONS DE L'ETAT, pas une autre lecture** : c'est
   * vers le joueur DESSINE qu'une orbe capturee vole, et `RenderState.players`
   * est le seul endroit qui le porte — la position predite pour soi, interpolee
   * pour les autres. Passer autre chose ferait arriver l'orbe sur un joueur qui
   * n'est pas a l'ecran la ou on le croit.
   *
   * ⚠️ **Les DEUX collections** : les orbes au sol ET les orbes en
   * vol. Elles sont separees parce que `PICKUPS` ne commande que la premiere —
   * un calque qui n'en recevrait qu'une ferait disparaitre l'orbe a la capture
   * au lieu de la faire arriver.
   */
  it('dessine les orbes au sol ET en vol, avec les positions dessinees des joueurs', () => {
    const { stage, client } = compose();
    expect(stage.argsOf('orbes')).toEqual([client.orbs, client.orbFlights, STATE.players, NOW]);
  });

  it('dessine les projectiles', () => {
    const { stage, client } = compose();
    expect(stage.argsOf('projectiles')).toEqual([client.projectiles]);
  });

  /**
   * ⚠️ **Les DEUX arguments** : la horde porte la POSITION
   * du boss, le snapshot porte ses PV, et aucune des deux ne suffit — voir
   * `BossBarRenderer.draw`. Un calque qui ne recevrait que le boss ne saurait
   * pas ou le dessiner ; un calque qui ne recevrait que la horde n'aurait
   * aucune fraction a remplir.
   */
  it('dessine la barre de vie du boss, avec la horde ET le boss du snapshot', () => {
    const { stage, client } = compose();
    expect(stage.argsOf('barre-boss')).toEqual([client.horde, client.boss]);
  });

  it('dessine les joueurs et recentre la camera, avec l etat rendu par le client', () => {
    const { stage } = compose();
    expect(stage.argsOf('joueurs')).toEqual([STATE]);
  });

  it('met a jour le HUD avec ce meme etat', () => {
    const { screens } = compose();
    expect(screens.hud).toEqual([STATE]);
  });

  it("met a jour l'etalage de cartes", () => {
    const { screens } = compose();
    expect(screens.drafts).toBe(1);
  });

  /**
   * ⚠️ **L'ecran du vote d'extraction passe par `composeFrame`**, pas par
   * `main.ts` ou aucun test ne le verrait. Ce vote engage tout l'or d'une
   * run : un appel perdu laisserait la fenetre se fermer sans que personne
   * n'ait pu voter.
   *
   * ⚠️ **`toBe(1)`, pas `toBeGreaterThan(0)`** : appeler deux fois par image
   * reconstruirait la liste des votants deux fois par image pour rien, et ne
   * se verrait nulle part ailleurs.
   */
  it("met a jour l'ecran du vote d'extraction, exactement une fois", () => {
    const { screens } = compose();
    expect(screens.portals).toBe(1);
  });

  /**
   * ⚠️ **L'ordre est une regle**, pas une commodite : les zones au sol sont le
   * calque le plus bas, le flash de reaction passe devant tous les effets de
   * monde, et les carres des joueurs (avec la camera) viennent en dernier.
   */

  it('respecte la hierarchie de calques du §6.6', () => {
    const { stage } = compose();
    expect(stage.order).toEqual([
      'effets',
      'couloir-boss',
      'comportements',
      'marques',
      'horde',
      'orbes',
      'projectiles',
      'barre-boss',
      // Le noir : apres la barre du boss, avant les chiffres.
      'obscurite',
      // Les chiffres se LISENT : rien ne doit les masquer, donc ils passent
      // apres tous les effets de monde.
      'chiffres',
      'joueurs',
      // Les pings : APRES `joueurs`, qui recentre la camera — sinon
      // les fleches de bord auraient une image de retard sur le cadrage.
      'pings',
      // La secousse ferme la marche : elle deplace ce que `joueurs` vient de
      // cadrer, donc elle ne peut pas le preceder (voir `Stage.shakeCamera`).
      'secousse',
    ]);
  });

  it('passe les chiffres de degats a l horloge MURALE, comme les flashs', () => {
    const { stage, client } = compose();
    expect(stage.argsOf('chiffres')).toEqual([client.damageNumbers, NOW]);
  });

  /**
   * ⚠️ **Les pings recoivent la carte du CLIENT, les joueurs DESSINES
   * (`state.players`) et `pingClock` — PAS `hordeTick`**, jamais `now` pour
   * decider qui vit. `hordeTick` avance a CHAQUE pas
   * fixe, gel ou pas (seul `#movementScale` ralentit le mouvement) ; c'est
   * `pingClock` qui n'avance pas pendant le gel de l'etalage, et qui garde
   * donc un ping affiche pendant que l'equipe choisit ses cartes — voir
   * `GameClient#pingClock`.
   */
  it('les pings recoivent la carte du client, les joueurs DESSINES et pingClock (pas hordeTick), apres le cadrage', () => {
    const { stage, client, state } = compose();
    expect(stage.argsOf('pings')).toEqual([
      client.pings,
      state.players,
      state.localId,
      client.pingClock,
      NOW,
      client.porteur,
      client.event,
      expect.anything(),
    ]);
    const ordre = stage.order;
    // Apres `draw` (qui recentre la camera) : sinon les fleches auraient une
    // image de retard sur le cadrage.
    expect(ordre.indexOf('pings')).toBeGreaterThan(ordre.indexOf('joueurs'));
    expect(ordre.indexOf('pings')).toBeLessThan(ordre.indexOf('secousse'));
  });

  it('le sol et le repere de bord recoivent l evenement et la MEME consigne', () => {
    const { stage, client } = compose();
    const frame = stage.argsOf('effets')?.[0] as { event: unknown; brief: unknown };
    expect(frame.event).toEqual(client.event);
    expect(frame.brief).toBe(stage.argsOf('pings')?.[7]);
  });

  it('les comportements recoivent les meches et le tick de la horde', () => {
    const { stage, client } = compose();
    expect(stage.argsOf('comportements')).toEqual([
      client.horde,
      client.blastFlashes,
      client.shots.shots,
      NOW,
      client.fuses.left,
      client.hordeTick,
    ]);
  });

  it('secoue la camera avec les MEMES flashs que les calques, et l horloge murale', () => {
    const { stage, client } = compose();
    expect(stage.argsOf('secousse')).toEqual([client.hitFlashes, client.reactionFlashes, NOW]);
  });

  it('etape 16 : l obscurite recoit l evenement du client, les joueurs DESSINES et l horloge murale', () => {
    const { stage, client, state } = compose();
    expect(stage.argsOf('obscurite')).toEqual([client.event, state.players, NOW]);
  });
});
