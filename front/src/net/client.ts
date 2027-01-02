import {
  ABILITY_COOLDOWN_TICKS,
  type AbilityUsed,
  DECOY_LIFETIME_TICKS,
  VERB_IDS,
} from '@shared/abilities';
import {
  archetypeIdOf,
  archetypeOf,
  BOSS_ARCHETYPES,
  NECRO_CHILD,
  PORTEUR_ARCHETYPE,
  PROIE_ARCHETYPE,
} from '@shared/archetypes';
import { type BossCharge, frostFactorAt } from '@shared/boss';
import { applyCardToLoadout, type Card } from '@shared/cards';
import { chainTargets } from '@shared/chain';
import { classOf } from '@shared/classes';
import {
  CHAIN_JUMPS,
  CHAIN_RADIUS,
  CONTACT_RADIUS,
  FIELD_INPUT_DELAY_TICKS,
  FLOWFIELD_CELL,
  FLOWFIELD_HZ,
  INPUT_HZ,
  INTERP_DELAY_MS,
  LEVEL_RESUME_TICKS,
  MAP_SIZE,
  MAX_ENTITIES,
  MAX_PLAYERS,
  PLAYER_SPEED,
  PORTAL_WINDOW_TICKS,
  PROJECTILE_CAPACITY,
  RESYNC_AFTER_HIDDEN_MS,
  RETALIATION_RADIUS,
  ROLLBACK_DEPTH_TICKS,
  TICK_HZ,
  ZONE_RADIUS,
} from '@shared/constants';
import { DASH_COOLDOWN_TICKS } from '@shared/dash';
import { type Decoy, substituteDecoys } from '@shared/decoys';
import { ELEMENT } from '@shared/elements';
import { type EnemyShot, EnemyShots, Fuses } from '@shared/enemy-shots';
import {
  CarrierClock,
  EVENT_KIND,
  EVENT_OUTCOME,
  EVENT_STATE_PERIOD_TICKS,
  relicSpeedFactor,
} from '@shared/evenements';
import {
  aimPoint,
  armedWeapon,
  critOf,
  fireCooldown,
  lastFireAfterCarry,
  lobbedWeapon,
  shotDamage,
  strikeCrit,
} from '@shared/firing';
import { FlowField } from '@shared/flowfield';
import { entityIdOf, Horde, type HordeState, leavesDrop, pushOutOfGuards } from '@shared/horde';
import { HordeHistory } from '@shared/horde-history';
import { Loadout, maxHpOf, moveSpeedOf } from '@shared/loadout';
import {
  FRAPPE_DELAY_TICKS,
  type FrappeImpact,
  frappeDueTick,
  frappeIsDue,
  frappeTargets,
  ONDE_ECHO_TICKS,
  type Onde,
  ondeIsAlive,
  ondeIsOver,
  ondeRadiusAt,
  ondeStrikes,
} from '@shared/onde-frappe';
import { PlayerHistory } from '@shared/player-history';
import { type Anchor, distanceToSegmentSquared, Projectiles } from '@shared/projectiles';
import {
  type AbilityUsedMessage,
  type BossChargeMessage,
  cleanName,
  decode,
  type EventMessage,
  encodeAbility,
  encodeDash,
  encodeDraftToken,
  encodeHello,
  encodeInput,
  encodeName,
  encodePick,
  encodePing,
  encodeReplay,
  encodeResyncRequest,
  encodeStart,
  encodeVote,
  type Grave,
  type LobbyMessage,
  MSG,
  NO_SHOT_BONUS,
  NO_WEAPON,
  OUTCOME,
  type PingShownMessage,
  type PlayerSnapshot,
  quantizeAxis,
  type ResyncMessage,
  type ShotBonuses,
  VOTE_CHOICE,
  type WaveOrderMessage,
  type ZoneMessage,
  zoneElement,
} from '@shared/protocol';
import { BONUS_ZERO, type BonusKind } from '@shared/shop';
import { Touches } from '@shared/touche';
import { FORMATION } from '@shared/waves';
import {
  anchorOf,
  BASE_WEAPON_ID,
  beamAims,
  beamRange,
  type Guard,
  guardIsAlive,
  guardPulsesAt,
  WEAPONS,
  weaponOf,
} from '@shared/weapons';
import { applyObstacles, generateWorld, type WorldMap } from '@shared/worldmap';
import { ZoneField } from '@shared/zones';

import { SnapshotBuffer } from './interpolation';

/**
 * Combien de temps une annonce de verbe reste dans `abilityEvents`, pour le
 * rendu : plus que la plus longue vie d'un effet visible (zone de Rempart,
 * leurre), sans grossir sans fin.
 */
const ABILITY_EVENT_MEMORY_TICKS = 10 * TICK_HZ;

import { type MoveMap, PredictedPlayer } from './prediction';

/**
 * Une paire d'axes dans [-1, 1], pour le deplacement ET pour la visee : seule
 * leur INTERPRETATION differe (`readInput` vs `readAim`).
 */
export interface InputAxes {
  x: number;
  y: number;
}

/**
 * Masque d'obstacles livre au rendu, avec sa geometrie : `cols`/`rows`/
 * `cellSize` viennent du MEME `FlowField` que celui qui a genere `mask`,
 * jamais recalcules a cote.
 */
export interface ObstacleMap {
  mask: Uint8Array;
  cols: number;
  rows: number;
  cellSize: number;
  /** Le sol et le decor, pour le rendu en tuiles et la mini-carte. */
  world: WorldMap;
}

export interface RenderState {
  /** Identifiant du joueur local, ou null tant que le WELCOME n'est pas arrive. */
  localId: number | null;
  /** Experience de l'equipe — commune a tous, pas un champ par joueur. */
  xp: number;
  /**
   * Charge de la barre de Synergie, commune a toute l'equipe : un seul nombre
   * dans le snapshot, comme `xp`.
   *
   * Le client ne la calcule jamais : il l'affiche. Ce qui la fait monter
   * (deux joueurs differents a l'origine d'une reaction) est arbitre serveur,
   * et le bit qui en resulte voyage dans `REACTION`.
   */
  synergy: number;
  /** Positions a dessiner : les autres interpolees, la sienne predite. */
  players: PlayerSnapshot[];
  /** La classe de chaque joueur, lue au salon (`LOBBY`) ou au `RESYNC` : son unite a l'ecran. */
  classes?: ReadonlyMap<number, number>;
  /** Les joueurs en grace (etape 18, `PRESENCE`) : un socle gris sous leur personnage. */
  absent?: ReadonlySet<number>;
  /** Debut du dernier dash de chaque joueur, en `performance.now()` : sa trainee. */
  dashes?: ReadonlyMap<number, number>;
  /** Le pseudo de chaque joueur (etape 19), pour l'etiquette au-dessus des allies. */
  nameOf?: (playerId: number) => string;
}

/**
 * Ce que ce client sait du boss vivant : ce que le `SNAPSHOT` transporte
 * (identite, PV courants) **plus le maximum qu'il lui a vu**, qui ne voyage pas.
 *
 * ⚠️ **Le maximum est OBSERVE, pas recu, et il ne peut pas etre derive** :
 * `bossHp(k, joueurs)` demande le palier `k`, qui ne voyage nulle part.
 * L'echelle de palier est appliquee cote serveur seul (`Room#step`).
 *
 * Consequence assumee : un client qui rejoint PENDANT un combat de boss prend
 * pour maximum les PV qu'il voit en arrivant. Sa barre demarre pleine puis se
 * vide correctement. Faire voyager le total couterait quatre octets par tick
 * pour une valeur qui ne bouge qu'a l'apparition du boss.
 */
export interface BossVitals {
  readonly id: number;
  /** PV courants, tels que le dernier snapshot les porte. */
  readonly hp: number;
  /** Le plus grand nombre de PV que ce client ait vu a CE boss. Voir ci-dessus. */
  readonly maxHp: number;
}

/**
 * Met a jour ce qu'on sait du boss a partir de ce que le snapshot en dit.
 * PURE, donc testable sans WebSocket.
 *
 * ⚠️ **Seul le changement d'IDENTITE remet le maximum a zero** : les boss
 * successifs n'ont pas les memes PV (`hpScale`). La sentinelle est sur
 * l'identite, jamais sur les PV : un boss a 0 PV est un boss, il meurt au tick
 * suivant par `DEATHS` (voir `NO_BOSS_ID` dans `shared/protocol.ts`), et le
 * lire comme une absence ferait disparaitre sa barre juste avant sa mort.
 */
export function trackBoss(
  previous: BossVitals | null,
  seen: { id: number; hp: number } | null,
): BossVitals | null {
  if (seen === null) {
    return null;
  }
  if (previous === null || previous.id !== seen.id) {
    return { id: seen.id, hp: seen.hp, maxHp: seen.hp };
  }
  return { id: seen.id, hp: seen.hp, maxHp: Math.max(previous.maxHp, seen.hp) };
}

export type ConnectionStatus = 'connecting' | 'open' | 'closed';

/**
 * Tolerance de retard du compteur de tick local de la horde sur le tick
 * serveur porte par le dernier snapshot recu.
 *
 * Volontairement asymetrique et serree. Etre EN AVANCE du tick serveur connu
 * est normal (le dernier snapshot decrit toujours un instant passe) et ne doit
 * jamais recaler : ce serait figer le compteur sur un tick perime et annuler
 * l'absorption de latence de `FIELD_INPUT_DELAY_TICKS`. Etre EN RETARD
 * n'arrive qu'apres une perte de pas (onglet en arriere-plan) et doit se
 * corriger aussitot : le flowfield est assez sensible pour qu'un retard
 * persistant de deux ticks au lieu d'un fasse deriver la horde de centaines
 * de pixels (voir `shared/horde.replication.test.ts`, scenarios C1).
 */
const HORDE_TICK_LAG_TOLERANCE = 1;

/** Pas fixe de la simulation de horde, partage entre l'avancement normal et le rejeu. */
const FIXED_DT = 1 / TICK_HZ;

/** Etape 17b : « aucun tick a restaurer » pour le rejeu unique (`GameClient#replayLate`). */
const NO_REPLAY = Number.MAX_SAFE_INTEGER;

/** Attente minimale entre un `RESYNC` recu et la demande suivante (`#resyncIfDiverged`). */
const RESYNC_RETRY_MS = 2000;
/** Attente en multiples du temps de reponse : un `RESYNC` occupe au plus 1/11 de la ligne. */
const RESYNC_REST = 10;

/** Cadence de rafraichissement du champ, en pas : meme calcul que `Room.step` et `Horde.replication.test.ts`. */
const STEPS_PER_FIELD = Math.max(1, Math.round(TICK_HZ / FLOWFIELD_HZ));
/**
 * Rafraichissements du champ gardes par `#fieldInputs` : de quoi couvrir
 * `ROLLBACK_DEPTH_TICKS`, plus celui d'avant (l'amorce d'un rejeu remonte au
 * dernier rafraichissement du ou avant le tick restaure).
 */
const FIELD_INPUT_LOG = Math.ceil(ROLLBACK_DEPTH_TICKS / STEPS_PER_FIELD) + 2;

/** Un lot de morts en attente d'application, tel que recu par `DEATHS`. */
interface PendingDeathBatch {
  tick: number;
  ids: number[];
}

/** Une explosion vue par le client : son centre et l'instant de la mort. */
export interface BlastFlash {
  x: number;
  y: number;
  bornMs: number;
  /**
   * `releve` : un mort qui se releve sous le sort du necromancien. `boss` : un
   * boss qui s'effondre. Absent : une explosion.
   */
  kind?: 'releve' | 'boss';
  /** Le boss tombe : `HordeRenderer.drawFallen` en montre le corps. */
  boss?: { id: number; archetype: number };
}

/** Un tir ennemi qui vient de finir : son dernier etat, et l'instant. */
export interface ShotFlash {
  shot: EnemyShot;
  bornMs: number;
}
/** Duree d'un impact de tir ennemi a l'ecran, en ms. */
export const SHOT_FLASH_MS = 500;

/** Duree de l'explosion a l'ecran, en ms. */
export const BLAST_FLASH_MS = 450;

/**
 * Duree du bandeau « Un porteur de coffre est apparu ! », en
 * horloge murale depuis la RECEPTION de son ordre — quelques ticks avant sa
 * naissance, au meme moment chez chacun.
 */
export const PORTEUR_BANNER_MS = 4000;

/**
 * Duree du resultat d'un evenement (etape 14, §7.1), en
 * horloge murale depuis la RECEPTION du message.
 */
export const EVENT_BANNER_MS = 4000;

/**
 * Le chariot est montre une periode d'`EVENT_STATE` en retard, interpole sur
 * elle (§6.2) : 200 ms, 12 px a 60 px/s. Les PV, eux, viennent du serveur.
 */
const CART_LERP_MS = (1000 * EVENT_STATE_PERIOD_TICKS) / TICK_HZ;

/** Le bandeau de la fin, par issue (`EVENT_OUTCOME`) — le repli sans genre connu. */
const EVENT_END_BANNERS: readonly string[] = [
  'Événement réussi',
  'Temps écoulé, événement perdu',
  'Le chariot est détruit',
];

/** « Detruit » se dit selon ce qui l'a ete (etape 16, §9.1). */
const EVENT_DESTROYED_BANNERS: Readonly<Record<number, string>> = {
  [EVENT_KIND.CONVOI]: 'Le chariot est détruit',
  [EVENT_KIND.SIEGE]: 'La tour est détruite',
  [EVENT_KIND.NOIR]: 'Le porteur de la lanterne est mort',
};

/**
 * Le bandeau d'`EVENT_END`, par (genre, issue). `kind` vaut `null` pour un
 * client sans miroir (arrive en cours d'evenement) : le texte de l'issue seule.
 */
export function eventEndBanner(kind: number | null, outcome: number): string {
  const detruit =
    outcome === EVENT_OUTCOME.DETRUIT && kind !== null ? EVENT_DESTROYED_BANNERS[kind] : undefined;
  return detruit ?? EVENT_END_BANNERS[outcome] ?? '';
}

/** Ce que l'ecran montre d'un evenement (etape 14) : HUD, sol, fleches de bord. */
export interface EventView {
  /** `EVENT_KIND`. */
  kind: number;
  /** Tels qu'`EVENT_START` les a portes : sceaux, forge, ou depart puis arrivee. */
  points: readonly { x: number; y: number }[];
  /** De 0 a 1. */
  progress: number;
  /** Sur `pingClock` : fige pendant le gel et la rampe, comme l'evenement au serveur. */
  secondsLeft: number;
  /** Le chariot interpole (convoi), `null` sinon. */
  cart: { x: number; y: number } | null;
  /** PV du chariot, de 0 a 1. */
  cartHp: number;
  /** Un seul vivant au depart (bit haut de l'octet de genre). */
  solo: boolean;
  /**
   * Relique : le porteur au tick de horde COURANT (0 au sol), date par
   * `CarrierClock`. Noir : le porteur de lanterne. 0 sinon.
   */
  carrierId: number;
  /** Relique AU SOL, interpolee comme le chariot ; `null` portee ou hors relique. */
  relic: { x: number; y: number } | null;
  /** Horloge murale de la reception d'`EVENT_START` : le fondu du noir part de la. */
  startedAtMs: number;
  /** Les cibles des fleches de bord (`eventTargets`). */
  targets: readonly { x: number; y: number }[];
}

/** Le miroir d'un evenement en cours, tel que les messages l'ont dit. */
interface EventMirror {
  kind: number;
  points: readonly { x: number; y: number }[];
  /** Echeance sur `pingClock`, posee a la reception d'`EVENT_START`. */
  deadline: number;
  progress: number;
  cartFrom: { x: number; y: number };
  cartTo: { x: number; y: number };
  cartAtMs: number;
  cartHp: number;
  solo: boolean;
  startedAtMs: number;
  /** Relique, noir : le porteur, date au SNAPSHOT qui suit son EVENT_STATE. */
  clock: CarrierClock;
}

/** Duree de la releve (necromancien), voir `raise` dans `fx/foes.ts`. */
export const RAISE_FLASH_MS = 800;
/** Duree de la chute d'un boss, voir `bossFall` dans `fx/foes.ts`. */
export const BOSS_FALL_MS = 1600;

/** Combien de temps cet eclat reste a l'ecran. */
export function flashLifeMs(b: BlastFlash): number {
  if (b.kind === 'boss') {
    return BOSS_FALL_MS;
  }
  return b.kind === 'releve' ? RAISE_FLASH_MS : BLAST_FLASH_MS;
}

/**
 * Orbes vivants, cote client — **derives des morts, jamais transmis**. Meme
 * raisonnement que `OrbField` cote serveur (`back/src/combat.ts`), duplique
 * ici plutot qu'importe : le client ne peut dependre que de `shared/`, et
 * `back/` connait `ws`/`fastify` (regle Biome).
 *
 * `PICKUPS` dit quelles identites ont ete ramassees ; l'existence et la
 * position de l'orbe, elles, ne transitent jamais — `GameClient` les pose a la
 * position de l'entite au moment de sa mort, lue depuis la horde restauree par
 * `HordeHistory` (voir `GameClient#replayLate`), avant compaction par `kill`.
 *
 * Tableaux types, jamais un objet par orbe, comme `Horde` et `Projectiles`.
 */
export class DerivedOrbs {
  /** Identite du monstre qui a laisse l'orbe. */
  readonly id: Uint32Array;
  readonly x: Float32Array;
  readonly y: Float32Array;
  /** Tick de la mort qui a fait apparaitre l'orbe : sert au calcul de peremption. */
  readonly bornTick: Uint32Array;
  #count = 0;

  constructor(readonly capacity: number) {
    this.id = new Uint32Array(capacity);
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.bornTick = new Uint32Array(capacity);
  }

  get count(): number {
    return this.#count;
  }

  /**
   * Une mort DEMANDE un orbe ; toutes ne l'obtiennent pas.
   *
   * ⚠️ **La MEME garde que `OrbField.spawn`, cote serveur, des deux cotes.**
   * Le client derive l'orbe du seul `DEATHS` : une garde d'un seul cote
   * dessinerait des orbes que le serveur ne ramassera jamais, ou l'inverse.
   * Le predicat, `leavesDrop`, vit dans `shared/` pour n'exister qu'une fois.
   *
   * ⚠️ **La reserve tient les orbes ET les PIECES**, sans les distinguer : leur
   * nature se relit de l'identite (`dropsOrb` / `dropsCoin`, disjoints) au
   * moment de les dessiner.
   *
   * Ignore silencieusement si la capacite (tres large) est atteinte.
   */
  spawn(entityId: number, x: number, y: number, tick: number): void {
    if (!leavesDrop(entityId)) {
      return;
    }
    if (this.#count >= this.capacity) {
      return;
    }
    const slot = this.#count++;
    this.id[slot] = entityId;
    this.x[slot] = x;
    this.y[slot] = y;
    this.bornTick[slot] = tick;
  }

  /**
   * Retire les orbes qu'un joueur vient de RAMASSER et les confie a `flights`,
   * qui les fait voler jusqu'a lui, meme s'il s'eloigne.
   *
   * ## La capture EST le ramassage
   *
   * ⚠️ **Le predicat est celui du serveur, au pixel pres.** C'est
   * `OrbField.resolvePickups` (`back/src/combat.ts`) qui arbitre ; les deux
   * comparent les MEMES positions repliquees, chacune au rayon DE SON PROPRE
   * joueur (`PickupTarget.pickupRadius`, transporte par le `SNAPSHOT` : le
   * rayon s'achete en boutique). Le vol part donc a l'instant ou le serveur
   * ramasse : **l'experience est deja acquise quand il commence**, il ne fait
   * que decorer un fait accompli. C'est ce qui autorise l'orbe a suivre un
   * joueur qui fuit sans mentir.
   *
   * ⚠️ **Le premier joueur a portee, pas le plus proche**, comme le serveur.
   * Effet seulement cosmetique : l'experience va a l'EQUIPE, seule la
   * trajectoire dessinee en depend.
   *
   * `PICKUPS` arrivera un aller-retour plus tard et ne trouvera plus rien a
   * retirer : `remove` ignore silencieusement une identite absente.
   */
  capture(players: readonly PickupTarget[], flights: OrbFlights, nowMs: number): void {
    // ⚠️ **Precalcule hors des deux boucles**, meme raisonnement que
    // `OrbField.resolvePickups` : un rayon par joueur recalcule dans la
    // boucle interne le serait pour chaque orbe ET chaque joueur.
    const r2 = players.map((p) => p.pickupRadius * p.pickupRadius);
    // Par indice DECROISSANT, meme raisonnement que `expire` et que
    // `OrbField.resolvePickups` : un orbe deplace dans un trou par la
    // compaction ne doit jamais etre saute ensuite.
    for (let i = this.#count - 1; i >= 0; i--) {
      const ox = this.x[i] ?? 0;
      const oy = this.y[i] ?? 0;
      for (let j = 0; j < players.length; j++) {
        const p = players[j];
        if (!p) {
          continue;
        }
        const dx = ox - p.x;
        const dy = oy - p.y;
        if (dx * dx + dy * dy <= (r2[j] ?? 0)) {
          flights.spawn(ox, oy, p.id, this.id[i] ?? 0, nowMs);
          this.#removeAt(i);
          break;
        }
      }
    }
  }

  /** Retire les orbes ramasses : identites recues par `PICKUPS`. */
  remove(entityIds: readonly number[]): void {
    for (const entityId of entityIds) {
      const slot = this.#slotOf(entityId);
      if (slot >= 0) {
        this.#removeAt(slot);
      }
    }
  }

  /*
   * ⚠️ **Pas de peremption des orbes, ni ici ni cote serveur** : l'xp ne
   * disparait pas. Si elle revenait, ce serait des DEUX cotes a la fois :
   * d'un seul, un orbe disparaitrait ici alors que le serveur le ramasse
   * encore, ou resterait a l'ecran sans `PICKUPS` a venir.
   *
   * `bornTick` sert a `OrbRenderer` pour la phase du scintillement.
   */

  #slotOf(entityId: number): number {
    for (let i = 0; i < this.#count; i++) {
      if (this.id[i] === entityId) {
        return i;
      }
    }
    return -1;
  }

  #removeAt(slot: number): void {
    const last = this.#count - 1;
    if (slot !== last) {
      this.id[slot] = this.id[last] ?? 0;
      this.x[slot] = this.x[last] ?? 0;
      this.y[slot] = this.y[last] ?? 0;
      this.bornTick[slot] = this.bornTick[last] ?? 0;
    }
    this.#count = last;
  }
}

/**
 * Ce que la capture a besoin de connaitre d'un joueur : ou il est, et QUI il
 * est. `PlayerSnapshot` la satisfait sans rien declarer.
 *
 * **Jumelle de `PickupPoint`** (`back/src/combat.ts`), plus l'identite : le vol
 * doit retrouver le joueur A CHAQUE IMAGE pour le suivre.
 */
export interface PickupTarget {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  /** Rayon de ramassage de CE joueur, transporte par le `SNAPSHOT`. */
  readonly pickupRadius: number;
}

/**
 * Duree d'un vol d'orbe capturee, en millisecondes horloge murale : **le vol
 * n'arbitre rien** (voir `DerivedOrbs.capture`), le serveur ignore cette
 * constante.
 *
 * ⚠️ **Assez court pour que l'orbe DEPASSE un joueur qui fuit** : vitesse
 * moyenne `ORB_PICKUP_RADIUS / duree` bien au-dessus de `PLAYER_SPEED`. Plus
 * long, l'orbe trainerait derriere le joueur. `client.test.ts` garde ce
 * rapport.
 */
export const ORB_FLIGHT_LIFETIME_MS = 200;

/**
 * Capacite du reservoir de vols.
 *
 * Bien plus petite que `MAX_ENTITIES` : un vol vit 200 ms, et seuls les orbes
 * tenant dans un disque de `ORB_PICKUP_RADIUS` autour d'un joueur peuvent etre
 * captures ensemble. Meme ordre de grandeur que `REACTION_FLASH_CAPACITY`.
 */
const ORB_FLIGHT_CAPACITY = 64;

/**
 * Orbes CAPTUREES, en vol vers le joueur qui les a ramassees.
 *
 * ⚠️ **Une collection cosmetique, hors de `DerivedOrbs`, et c'est structurel.**
 * `DerivedOrbs` est le miroir de la reserve du serveur : une orbe ramassee n'y
 * est plus, donc un vol ne peut pas y vivre comme un drapeau. Il vit ici,
 * comme `HitFlashes` et `ReactionFlashes` : tableaux types, duree de vie en
 * millisecondes, aucun arbitrage.
 *
 * La position DESSINEE n'est pas stockee : elle se calcule a l'image, depuis
 * la position de depart, l'age du vol et la position COURANTE de la cible —
 * voir `orbFlightFraction` et `OrbRenderer.draw`. C'est ce qui fait qu'une
 * orbe suit un joueur qui fuit au lieu de viser l'endroit ou il etait.
 */
export class OrbFlights {
  /** Position de la CAPTURE : la ou l'orbe attendait au sol. Le vol part de la. */
  readonly fromX: Float32Array;
  readonly fromY: Float32Array;
  /** Identite du joueur vise — pas sa position : c'est la position courante qui compte. */
  readonly targetId: Uint32Array;
  /**
   * Identite du MONSTRE qui a laisse l'objet : elle dit sa nature
   * (`dropsCoin`). Sans elle, une piece capturee redeviendrait une orbe verte
   * en decollant. Purement local, rien de plus sur le fil.
   */
  readonly dropId: Uint32Array;
  /** Horloge murale de naissance (`performance.now()`), voir `ORB_FLIGHT_LIFETIME_MS`. */
  readonly bornMs: Float64Array;
  #count = 0;

  constructor(readonly capacity: number) {
    this.fromX = new Float32Array(capacity);
    this.fromY = new Float32Array(capacity);
    this.targetId = new Uint32Array(capacity);
    this.dropId = new Uint32Array(capacity);
    this.bornMs = new Float64Array(capacity);
  }

  get count(): number {
    return this.#count;
  }

  /** Lance un vol. Ignore silencieusement si la capacite est atteinte. */
  spawn(x: number, y: number, targetId: number, dropId: number, nowMs: number): void {
    if (this.#count >= this.capacity) {
      return;
    }
    const slot = this.#count++;
    this.fromX[slot] = x;
    this.fromY[slot] = y;
    this.targetId[slot] = targetId;
    this.dropId[slot] = dropId;
    this.bornMs[slot] = nowMs;
  }

  /**
   * Retire les vols arrives : `orbFlightFraction` vaut 1 exactement a
   * `ORB_FLIGHT_LIFETIME_MS`, donc la meme echeance decrit l'arrivee et la fin
   * de vie.
   */
  expire(nowMs: number): void {
    for (let i = this.#count - 1; i >= 0; i--) {
      if (nowMs - (this.bornMs[i] ?? 0) >= ORB_FLIGHT_LIFETIME_MS) {
        this.#removeAt(i);
      }
    }
  }

  #removeAt(slot: number): void {
    const last = this.#count - 1;
    if (slot !== last) {
      this.fromX[slot] = this.fromX[last] ?? 0;
      this.fromY[slot] = this.fromY[last] ?? 0;
      this.targetId[slot] = this.targetId[last] ?? 0;
      this.dropId[slot] = this.dropId[last] ?? 0;
      this.bornMs[slot] = this.bornMs[last] ?? 0;
    }
    this.#count = last;
  }
}

/** Capacite du reservoir de flashes d'impact — un burst cosmetique reste petit, jamais toute la horde a la fois. */
const HIT_FLASH_CAPACITY = 128;

/**
 * Duree de vie d'un flash d'impact, en millisecondes horloge murale : un flash
 * court, pas un halo permanent. Pas en ticks : purement cosmetique, il n'a pas
 * a se calculer identiquement des deux cotes, et l'horloge murale l'anime
 * independamment de la cadence de simulation.
 */
export const HIT_FLASH_LIFETIME_MS = 220;

/**
 * Bilan de fin de run, tel que porte par `RUN_OVER`, sans `type`/`tick` qui
 * n'interessent que le protocole.
 */
export interface RunOverSummary {
  survivedTicks: number;
  level: number;
  kills: number;
}

/**
 * Flashs d'impact, cote client — purement cosmetiques, jamais arbitres.
 *
 * Nes de `Projectiles.collide` (voir `GameClient#advanceHorde`), qui ne
 * consomme que les projectiles du client et ne touche jamais `horde` ni `hp` :
 * ce n'est PAS de l'arbitrage de degats. Deux clients peuvent voir des flashs
 * legerement differents, sans consequence.
 *
 * Tableaux types : un burst d'impacts n'alloue jamais un objet par flash.
 */
export class HitFlashes {
  readonly x: Float32Array;
  readonly y: Float32Array;
  /**
   * Teinte du flash, 0xRRGGBB : celle de l'ARME qui vient de toucher
   * (`Weapon.look.tint`), recopiee a la naissance.
   *
   * ⚠️ **Recopiee, jamais relue au dessin** : le projectile est consomme par
   * `collide` a l'instant meme et son creneau deja reutilise quand le calque
   * dessine.
   *
   * ⚠️ **La teinte dit l'ARME, pas l'element** (garde par
   * `assertWeaponLooks`) : l'element se lit a la zone au sol et a la marque
   * sur l'ennemi. Teinte par l'element, chaque coup deviendrait une
   * mini-reaction, et les vraies reactions se perdraient dans le bruit.
   */
  readonly tint: Uint32Array;
  /**
   * Rayon du souffle, en pixels monde : `Weapon.blastRadius` recopie du
   * projectile qui vient de toucher. `0` pour la plupart des armes : le coup
   * ne touche que ce qu'il percute.
   *
   * ⚠️ **C'est le rayon qui DECIDE DE CE QUI MEURT** (`Projectiles.
   * blastRadiusAt`). Le flash s'y asservit exactement : plus large, il
   * promettrait des morts qui n'auront pas lieu ; plus etroit, il tuerait hors
   * du dessin.
   */
  readonly radius: Float32Array;
  /**
   * Degats du coup, recopies du projectile : la PUISSANCE de l'impact, qui
   * decide de la taille du flash et du nombre d'eclats.
   *
   * ⚠️ **Les degats BRUTS de l'arme, pas ce que l'ennemi a encaisse** : les PV
   * ne sont pas sur le fil et l'armure est arbitree serveur.
   */
  readonly power: Float32Array;
  /**
   * `1` si ce flash doit SECOUER la camera.
   *
   * ⚠️ **Par defaut, « ce coup a un souffle » ; le halo est l'exception.** Une
   * explosion est un EVENEMENT, un halo PULSE sans arret tant que le joueur le
   * porte : il rendrait la secousse permanente.
   */
  readonly shakes: Uint8Array;
  /** Horloge murale de naissance (`performance.now()`), voir `HIT_FLASH_LIFETIME_MS`. */
  readonly bornMs: Float64Array;
  #count = 0;

  constructor(readonly capacity: number) {
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.tint = new Uint32Array(capacity);
    this.radius = new Float32Array(capacity);
    this.power = new Float32Array(capacity);
    this.shakes = new Uint8Array(capacity);
    this.bornMs = new Float64Array(capacity);
  }

  get count(): number {
    return this.#count;
  }

  /** Fait naitre un flash. Ignore silencieusement si la capacite (un burst reste petit) est atteinte. */
  spawn(
    x: number,
    y: number,
    tint: number,
    radius: number,
    power: number,
    nowMs: number,
    shakes = radius > 0,
  ): void {
    if (this.#count >= this.capacity) {
      return;
    }
    const slot = this.#count++;
    this.x[slot] = x;
    this.y[slot] = y;
    this.tint[slot] = tint;
    this.radius[slot] = radius;
    this.power[slot] = power;
    this.shakes[slot] = shakes ? 1 : 0;
    this.bornMs[slot] = nowMs;
  }

  /** Retire les flashs dont la duree de vie a expire. */
  expire(nowMs: number): void {
    for (let i = this.#count - 1; i >= 0; i--) {
      if (nowMs - (this.bornMs[i] ?? 0) >= HIT_FLASH_LIFETIME_MS) {
        this.#removeAt(i);
      }
    }
  }

  #removeAt(slot: number): void {
    const last = this.#count - 1;
    if (slot !== last) {
      this.x[slot] = this.x[last] ?? 0;
      this.y[slot] = this.y[last] ?? 0;
      this.tint[slot] = this.tint[last] ?? 0;
      this.radius[slot] = this.radius[last] ?? 0;
      this.power[slot] = this.power[last] ?? 0;
      this.shakes[slot] = this.shakes[last] ?? 0;
      this.bornMs[slot] = this.bornMs[last] ?? 0;
    }
    this.#count = last;
  }
}

/** Capacite du reservoir de chiffres de degats — meme ordre que les flashs d'impact. */
const DAMAGE_NUMBER_CAPACITY = 128;

/**
 * Duree de vie d'un chiffre de degats, en millisecondes d'horloge murale.
 *
 * ⚠️ **Bien plus longue qu'un flash d'impact, d'ou un reservoir a part** : un
 * nombre qui s'efface aussi vite qu'un flash ne se LIT pas, et le flash doit
 * rester court.
 */
export const DAMAGE_NUMBER_LIFETIME_MS = 700;

/**
 * Les chiffres de degats qui montent au-dessus des monstres.
 *
 * ⚠️ **Ce qu'ils affichent est ce que le TIR envoie, pas ce que l'ennemi
 * encaisse** : les PV ne sont pas sur le fil, l'armure et les flaques sont
 * arbitrees serveur. Le critique, lui, est DERIVE du tir, donc exact (voir
 * `Projectiles.critAt`).
 *
 * Tableaux types, comme `HitFlashes`.
 */
export class DamageNumbers {
  readonly x: Float32Array;
  readonly y: Float32Array;
  /** Le nombre a ecrire, deja arrondi : le rendu ne decide pas du format. */
  readonly amount: Float32Array;
  /** `1` pour un coup critique — il s'ecrit plus gros et rouge. */
  readonly crit: Uint8Array;
  /**
   * L'element qui a porte le coup, index dans `ELEMENTS` — `ELEMENT.NEUTRE`
   * quand l'arme n'en porte aucun.
   *
   * ⚠️ **Il voyage avec le chiffre pour que le rendu le TEINTE**, et c'est le
   * rendu qui choisit la couleur : celles de `ELEMENTS` disent la matiere au
   * sol, sur de l'herbe, a `ZONE_ALPHA` — un chiffre, lui, doit se lire par
   * dessus n'importe quoi. Voir `DAMAGE_TINTS`.
   */
  readonly element: Uint8Array;
  readonly bornMs: Float64Array;
  #count = 0;

  constructor(readonly capacity: number) {
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.amount = new Float32Array(capacity);
    this.crit = new Uint8Array(capacity);
    this.element = new Uint8Array(capacity);
    this.bornMs = new Float64Array(capacity);
  }

  get count(): number {
    return this.#count;
  }

  spawn(x: number, y: number, amount: number, crit: boolean, element: number, nowMs: number): void {
    if (this.#count >= this.capacity) {
      return;
    }
    const slot = this.#count++;
    this.x[slot] = x;
    this.y[slot] = y;
    this.amount[slot] = Math.max(1, Math.round(amount));
    this.crit[slot] = crit ? 1 : 0;
    this.element[slot] = element;
    this.bornMs[slot] = nowMs;
  }

  expire(nowMs: number): void {
    for (let i = this.#count - 1; i >= 0; i--) {
      if (nowMs - (this.bornMs[i] ?? 0) >= DAMAGE_NUMBER_LIFETIME_MS) {
        this.#removeAt(i);
      }
    }
  }

  #removeAt(slot: number): void {
    const last = this.#count - 1;
    if (slot !== last) {
      this.x[slot] = this.x[last] ?? 0;
      this.y[slot] = this.y[last] ?? 0;
      this.amount[slot] = this.amount[last] ?? 0;
      this.crit[slot] = this.crit[last] ?? 0;
      this.element[slot] = this.element[last] ?? 0;
      this.bornMs[slot] = this.bornMs[last] ?? 0;
    }
    this.#count = last;
  }
}

/**
 * Duree de vie d'un flash de reaction, en millisecondes horloge murale.
 *
 * ⚠️ **Deux fois `HIT_FLASH_LIFETIME_MS`** : l'etat persistant est discret, la
 * reaction spectaculaire. Le flash d'impact accompagne des dizaines de coups
 * par seconde et reste bref ; la reaction est rare et TUE, c'est la que passe
 * le budget VFX. Plus long, des reactions voisines se recouvriraient en un
 * halo continu.
 *
 * En millisecondes : un flash n'arbitre rien.
 */
export const REACTION_FLASH_LIFETIME_MS = 440;

/**
 * Capacite du reservoir de flashs de reaction.
 *
 * Bien plus petite que `HIT_FLASH_CAPACITY` (128) : une reaction demande deux
 * elements differents sur la meme cible, elle est rare par construction,
 * et la borne serveur « une reaction par ennemi et par tick » la borne encore.
 */
const REACTION_FLASH_CAPACITY = 64;

/**
 * Flashs de reaction, cote client — **annonces par le serveur**, jamais
 * derives, a la difference des flashs d'impact juste au-dessus.
 *
 * C'est la seule chose de tout le systeme elementaire que le client ne devine
 * pas : la reaction TUE, donc elle est arbitree serveur et
 * annoncee par `REACTION`. La teinte des ennemis, elle, est approximee
 * localement — voir `GameClient#markLocally`.
 *
 * Tableaux types, comme `HitFlashes`.
 */
export class ReactionFlashes {
  readonly x: Float32Array;
  readonly y: Float32Array;
  /**
   * Couple d'elements, tel qu'empaquete par `packElementPair` — deux quartets
   * dans un octet. Le rendu en derive sa teinte (`reactionTint`) ; ce fichier
   * ne l'interprete jamais.
   */
  readonly pair: Uint8Array;
  /**
   * `1` si cette reaction a charge la barre de Synergie, c'est-a-dire si deux
   * joueurs DIFFERENTS en sont a l'origine.
   *
   * ⚠️ **Le client ne recalcule PAS cette comparaison, il la lit** : le message
   * ne porte volontairement pas les deux identites, pour ne pas refaire
   * l'arbitrage cote client. Le TOTAL de la barre vit dans le `SNAPSHOT`.
   */
  readonly charged: Uint8Array;
  /** Horloge murale de naissance (`performance.now()`), voir `REACTION_FLASH_LIFETIME_MS`. */
  readonly bornMs: Float64Array;
  #count = 0;

  constructor(readonly capacity: number) {
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.pair = new Uint8Array(capacity);
    this.charged = new Uint8Array(capacity);
    this.bornMs = new Float64Array(capacity);
  }

  get count(): number {
    return this.#count;
  }

  /** Fait naitre un flash. Ignore silencieusement si la capacite est atteinte. */
  spawn(x: number, y: number, pair: number, charged: boolean, nowMs: number): void {
    if (this.#count >= this.capacity) {
      return;
    }
    const slot = this.#count++;
    this.x[slot] = x;
    this.y[slot] = y;
    this.pair[slot] = pair;
    this.charged[slot] = charged ? 1 : 0;
    this.bornMs[slot] = nowMs;
  }

  /** Retire les flashs dont la duree de vie a expire. */
  expire(nowMs: number): void {
    for (let i = this.#count - 1; i >= 0; i--) {
      if (nowMs - (this.bornMs[i] ?? 0) >= REACTION_FLASH_LIFETIME_MS) {
        this.#removeAt(i);
      }
    }
  }

  #removeAt(slot: number): void {
    const last = this.#count - 1;
    if (slot !== last) {
      this.x[slot] = this.x[last] ?? 0;
      this.y[slot] = this.y[last] ?? 0;
      this.pair[slot] = this.pair[last] ?? 0;
      this.charged[slot] = this.charged[last] ?? 0;
      this.bornMs[slot] = this.bornMs[last] ?? 0;
    }
    this.#count = last;
  }
}

/**
 * Nombre maximal de points d'une polyligne de chaine : le point d'impact, puis
 * au plus `CHAIN_JUMPS` sauts — voir `shared/chain.ts` (`chainTargets`).
 */
// Cinq cartes « arc » de marge : au-dela, la chaine frappe sans etre dessinee.
const CHAIN_FLASH_MAX_POINTS = 1 + CHAIN_JUMPS + 5;

/**
 * Capacite du reservoir de flashs de chaine. Bien plus petite que
 * `HIT_FLASH_CAPACITY` (128) : une chaine ne nait que d'un impact de FOUDRE,
 * un sous-ensemble des impacts elementaires, eux-memes un sous-ensemble de
 * tous les impacts.
 */
const CHAIN_FLASH_CAPACITY = 32;

/**
 * Duree de vie d'un flash de chaine, en millisecondes horloge murale : meme
 * famille que `REACTION_FLASH_LIFETIME_MS` (evenement rare), pas
 * `HIT_FLASH_LIFETIME_MS`.
 *
 * ⚠️ Un flash seme a l'impact, pas une chaine redessinee chaque image depuis
 * la marque `FOUDRE` : ce serait O(horde) par ennemi marque et par image,
 * jusqu'a O(horde²) avec `#markInZones`, qui peut marquer toute la horde.
 */
export const CHAIN_FLASH_LIFETIME_MS = 260;

/**
 * Duree de vie d'un trait de faisceau (`ChainFlashes.owner >= 0`) : plus
 * longue que la chaine, le temps que la frappe, le corps et l'extinction du
 * rayon se lisent (voir `ChainRenderer`). Cosmetique : les degats sont deja
 * arbitres au tick du tir.
 */
export const BEAM_FLASH_LIFETIME_MS = 380;

/** Une onde telle que le client la dessine : celle du serveur, plus sa teinte et sa naissance murale. */
export interface OndeTrace extends Onde {
  readonly crit?: boolean;
  readonly tint: number;
  /** Horloge murale du tir : le calque en interpole le rayon entre deux ticks. */
  readonly bornMs: number;
}

/** Un impact de frappe tel que le client le dessine — voir `GameClient.frappes`. */
export interface FrappeTrace extends FrappeImpact {
  readonly crit?: boolean;
  readonly tint: number;
  /** Horloge murale du tir : l'avertissement se resserre sur `FRAPPE_DELAY_MS`. */
  readonly bornMs: number;
  /** Horloge murale de l'impact, `-1` tant qu'il est en attente. */
  struckMs: number;
}

/** Ondes dessinees a la fois : bien au-dela d'une onde par joueur et par cadence. */
export const ONDE_TRACE_CAPACITY = 32;
/** Impacts de frappe tenus a la fois (attente et eclair compris). */
export const FRAPPE_TRACE_CAPACITY = 64;
/** Duree de l'eclair d'une frappe, a l'horloge murale. Cosmetique. */
export const FRAPPE_BOLT_MS = 220;
/** Le delai d'une frappe a l'horloge murale, pour l'avertissement qui se resserre. */
export const FRAPPE_DELAY_MS = (FRAPPE_DELAY_TICKS * 1000) / TICK_HZ;

/**
 * Flashs de chaine de Foudre, cote client : purement cosmetiques, comme
 * `HitFlashes` (nes de `Projectiles.collide` sur les projectiles de ce
 * client, voir `GameClient#seedChainFlash`).
 *
 * ⚠️ **Le CHEMIN est FIGE a la naissance, jamais rederive.** La chaine du
 * serveur est un evenement PONCTUEL (`resolveProjectileDamage`,
 * `back/src/combat.ts`) : rappeler `chainTargets` a chaque image sur la horde
 * courante dessinerait une approximation qui bouge, pas ce que le serveur a
 * fait.
 *
 * Tableaux types a largeur FIXE (`CHAIN_FLASH_MAX_POINTS` par flash) : aucune
 * allocation par flash, pour quelques flottants perdus sur une chaine courte.
 */
export class ChainFlashes {
  /** Points aplatis : le point `p` du flash `slot` est a l'indice `slot * CHAIN_FLASH_MAX_POINTS + p`. */
  readonly x: Float32Array;
  readonly y: Float32Array;
  /** Nombre de points REELLEMENT valides pour ce flash — entre 2 (un saut) et `CHAIN_FLASH_MAX_POINTS`. */
  readonly pointCount: Uint8Array;
  /**
   * Teinte du trait, 0xRRGGBB — la Foudre par defaut. Un faisceau porte la
   * teinte de SON arme.
   */
  readonly tint: Uint32Array;
  /** Epaisseur du trait, en pixels monde : une chaine est fine, un faisceau a sa largeur d'arme. */
  readonly width: Float32Array;
  /**
   * Le tireur d'un faisceau, `-1` pour une chaine. Un faisceau SUIT son
   * tireur a l'ecran (le trait reste accroche a lui, direction figee) ; une
   * chaine relie des ennemis et ne suit personne.
   */
  readonly owner: Int32Array;
  /** Horloge murale de naissance (`performance.now()`), voir `CHAIN_FLASH_LIFETIME_MS`. */
  readonly bornMs: Float64Array;
  #count = 0;

  constructor(readonly capacity: number) {
    this.owner = new Int32Array(capacity).fill(-1);
    this.tint = new Uint32Array(capacity);
    this.width = new Float32Array(capacity);
    this.x = new Float32Array(capacity * CHAIN_FLASH_MAX_POINTS);
    this.y = new Float32Array(capacity * CHAIN_FLASH_MAX_POINTS);
    this.pointCount = new Uint8Array(capacity);
    this.bornMs = new Float64Array(capacity);
  }

  get count(): number {
    return this.#count;
  }

  /** Abscisse/ordonnee du point `p` (0 = l'impact) du flash `slot`. */
  pointX(slot: number, p: number): number {
    return this.x[slot * CHAIN_FLASH_MAX_POINTS + p] ?? 0;
  }
  pointY(slot: number, p: number): number {
    return this.y[slot * CHAIN_FLASH_MAX_POINTS + p] ?? 0;
  }

  /**
   * Fait naitre un flash a partir d'un chemin DEJA CALCULE — jamais recalcule
   * ici. Ignore silencieusement un chemin de moins de deux points (rien a
   * relier : la chaine n'a touche personne) ou une reserve pleine.
   */
  spawn(
    points: readonly { x: number; y: number }[],
    nowMs: number,
    /**
     * `0` : le CALQUE retombe sur la Foudre et son epaisseur de chaine. Les
     * constantes de dessin vivent dans le renderer, jamais ici.
     */
    tint = 0,
    width = 0,
    owner = -1,
  ): void {
    if (points.length < 2 || this.#count >= this.capacity) {
      return;
    }
    const slot = this.#count++;
    this.owner[slot] = owner;
    this.tint[slot] = tint;
    this.width[slot] = width;
    const n = Math.min(points.length, CHAIN_FLASH_MAX_POINTS);
    for (let p = 0; p < n; p++) {
      const point = points[p];
      this.x[slot * CHAIN_FLASH_MAX_POINTS + p] = point?.x ?? 0;
      this.y[slot * CHAIN_FLASH_MAX_POINTS + p] = point?.y ?? 0;
    }
    this.pointCount[slot] = n;
    this.bornMs[slot] = nowMs;
  }

  /** Retire les flashs dont la duree de vie a expire. */
  expire(nowMs: number): void {
    for (let i = this.#count - 1; i >= 0; i--) {
      const life = (this.owner[i] ?? -1) >= 0 ? BEAM_FLASH_LIFETIME_MS : CHAIN_FLASH_LIFETIME_MS;
      if (nowMs - (this.bornMs[i] ?? 0) >= life) {
        this.#removeAt(i);
      }
    }
  }

  #removeAt(slot: number): void {
    const last = this.#count - 1;
    if (slot !== last) {
      const src = last * CHAIN_FLASH_MAX_POINTS;
      const dst = slot * CHAIN_FLASH_MAX_POINTS;
      for (let p = 0; p < CHAIN_FLASH_MAX_POINTS; p++) {
        this.x[dst + p] = this.x[src + p] ?? 0;
        this.y[dst + p] = this.y[src + p] ?? 0;
      }
      this.pointCount[slot] = this.pointCount[last] ?? 0;
      this.tint[slot] = this.tint[last] ?? 0;
      this.width[slot] = this.width[last] ?? 0;
      this.owner[slot] = this.owner[last] ?? -1;
      this.bornMs[slot] = this.bornMs[last] ?? 0;
    }
    this.#count = last;
  }
}

/**
 * Une invocation vivante cote client : la meme que celle du serveur, plus ce
 * que seul le dessin lit — sa teinte et son heure murale de naissance.
 */
export interface GuardTrace extends Guard {
  readonly crit?: boolean;
  readonly tint: number;
  readonly bornMs: number;
}

/** Un ping annonce par le salon, tel que le rendu le lit. */
export interface ActivePing {
  playerId: number;
  intent: number;
  x: number;
  y: number;
  /**
   * Tick de `GameClient#pingClock` a la RECEPTION : c'est lui qui fait
   * expirer le ping. PAS le tick de horde, qui avance pendant le gel de
   * niveau — voir `pingClock`.
   */
  tick: number;
}

/** Duree du bouillonnement vert apres un coup de venin, en ticks (~ la duree du poison serveur). */
const POISON_VISUAL_TICKS = 75;
const POISON_BUBBLE_EVERY = 8;
const POISON_TINT = 0x7ccf3a;
/** Perte d'un pas a partir de laquelle on lit un coup, en PV. */
const RETALIATION_MIN_LOSS = 2;
const RETALIATION_TINT = 0xff6a4d;

/** Un `HordeState` a la capacite `capacity` : la meme fabrique que `HordeHistory`. */
function makeHordeState(capacity: number): HordeState {
  return {
    count: 0,
    x: new Float32Array(capacity),
    y: new Float32Array(capacity),
    vx: new Float32Array(capacity),
    vy: new Float32Array(capacity),
    archetype: new Uint8Array(capacity),
    waveId: new Uint16Array(capacity),
    indexInWave: new Uint16Array(capacity),
    animPhase: new Uint8Array(capacity),
    targetField: new Uint8Array(capacity),
    stopped: new Uint8Array(capacity),
    fleeing: new Uint8Array(capacity),
    aimX: [],
    aimY: [],
    hp: new Float32Array(capacity),
    mark: new Uint8Array(capacity),
    markBy: new Uint8Array(capacity),
    markUntil: new Float64Array(capacity),
  };
}

/**
 * Le client de jeu : une socket, un tampon d'interpolation, une prediction.
 *
 * Il ne dessine rien et ne lit pas le clavier : il recoit une fonction qui lui
 * rend les axes courants, ce qui permet de le tester sans navigateur.
 */
export class GameClient {
  #ws: WebSocket | null = null;
  #inputTimer: ReturnType<typeof setInterval> | null = null;
  readonly #buffer = new SnapshotBuffer();
  #local: PredictedPlayer | null = null;
  #localId: number | null = null;
  /**
   * Derniers pv (personnels) connus du joueur local, tels que portes par le
   * dernier snapshot : la prediction ne simule que la position, pas les pv.
   */
  #localHp = 0;
  /**
   * Rayon de ramassage (personnel) du joueur local, tel que porte par le
   * dernier snapshot. Non predit, comme `#localHp`.
   */
  #localPickupRadius = 0;
  /**
   * Reserve de bouclier (personnelle) du joueur local, telle que portee par
   * le dernier snapshot. Non predite, comme `#localHp`.
   */
  #localShield = 0;
  /** Experience de l'equipe, telle que portee par le dernier snapshot. */
  #teamXp = 0;
  /**
   * Charge de Synergie de l'equipe, telle que portee par le dernier snapshot.
   * Lue, jamais deduite des `REACTION` : un client connecte en cours de partie
   * en aurait manque, et un recompte pourrait diverger du total qui fait foi.
   */
  #teamSynergy = 0;
  /**
   * L'or NON SECURISE de l'equipe, tel que le dernier snapshot le porte.
   *
   * ⚠️ **Il vit ici et PAS dans `RenderState`** (ou `xp` et `synergy` sont
   * restes par heritage) : `RenderState` est ce que la PREDICTION produit, et
   * l'or n'est ni predit ni interpole, comme `boss`.
   *
   * ⚠️ **Lu a chaque snapshot, meme quand le bloc du joueur local est
   * introuvable** : c'est une donnee d'EQUIPE.
   */
  #teamGold = 0;
  /**
   * Le boss vivant, tel que le dernier snapshot le porte — `null` quand il n'y
   * en a pas. Donnee d'equipe comme `xp` et `synergy` : elle est dans l'en-tete
   * du snapshot, pas dans un bloc joueur. Voir `BossVitals` et `trackBoss`.
   */
  #boss: BossVitals | null = null;
  /**
   * Niveau de l'equipe, tel que porte par le dernier `LEVEL_UP` (ou `RUN_OVER`
   * au bilan). Ne peut PAS se deriver de `#teamXp` seul : `xp` est remis a
   * l'excedent apres chaque niveau (`Room#gainXp`), donc la valeur cumulee
   * est perdue cote fil.
   */
  #level = 1;
  #seq = 0;
  #status: ConnectionStatus = 'closed';

  readonly horde = new Horde(MAX_ENTITIES);
  #fields: FlowField[] = [];
  readonly #history = new PlayerHistory();
  /** Accumulateur de pas fixes : la horde avance a 30 Hz, comme le serveur. */
  #hordeAcc = 0;
  #lastHordeTick = 0;

  /**
   * Anneau d'etats de horde, pour le rejeu unique de fin de pas
   * (`#replayLate`) : ordres, zones, charges, leurres, morts et gels en retard.
   */
  readonly #hordeHistory = new HordeHistory(MAX_ENTITIES);
  /**
   * Les zones au sol, ANNONCEES par le serveur et jamais derivees : le client
   * ne peut pas savoir ou finit un projectile serveur. Leur MORT se derive du
   * seul `bornTick`.
   *
   * Lecture publique : le rendu y lit ses quads teintes, et `Horde.step` le
   * ralentissement du Givre.
   */
  readonly zones = new ZoneField();
  /** Orbes derives des morts, jamais transmis. Lecture publique pour le rendu et le HUD. */
  readonly orbs = new DerivedOrbs(MAX_ENTITIES);
  /**
   * Orbes capturees, en vol vers leur ramasseur : purement cosmetique.
   * Lecture publique pour le rendu.
   */
  readonly orbFlights = new OrbFlights(ORB_FLIGHT_CAPACITY);

  /**
   * Projectiles, simules localement — **jamais repliques** (voir
   * `shared/projectiles.ts`) : chaque cote tire ses propres salves a partir de
   * donnees partagees. `#fireWeapons` est le miroir client de
   * `Room#fireWeapons`. Lecture publique pour le rendu.
   */
  readonly projectiles = new Projectiles(PROJECTILE_CAPACITY);
  /**
   * Recharge **par joueur ET par arme**, cote client — miroir exact de
   * `PlayerState.lastFireTick` cote serveur (un `Float64Array` indexe par
   * identifiant d'arme, `-Infinity` = jamais tire).
   *
   * ⚠️ **Pas un seul compteur par joueur** : la recharge la plus lente
   * bloquerait toutes les autres armes, et l'affichage montrerait moins de
   * salves que le serveur n'en arbitre.
   */
  readonly #lastFireTick = new Map<number, Float64Array>();
  /**
   * Miroir des inventaires, un par joueur, alimente par `DRAFT_RESULT`.
   *
   * ⚠️ **Le client ne decide rien ici** : il range ce que le serveur lui dit
   * d'avoir range. Deux usages :
   *
   * - `#fireWeapons` en tire l'arsenal a afficher. Sans lui, aucun projectile
   *   d'arme draftee ne s'affiche — ni pour son porteur, ni pour ses allies ;
   * - la prediction locale en tire sa vitesse. Sans elle, la premiere carte
   *   « fougue » fait decrocher la prediction du serveur a chaque tick.
   *
   * ⚠️ **Le miroir peut etre incomplet pour un joueur DISTANT**, et c'est sans
   * consequence : un client qui rejoint un salon en cours n'a jamais vu les
   * `DRAFT_RESULT` d'avant sa connexion. Le sien, lui, est exact — le serveur
   * lui cree un `Loadout` vide au meme instant (`Room.join`).
   */
  readonly #loadouts = new Map<number, Loadout>();
  /** Impacts et reactions vus depuis le debut : des compteurs QUI MONTENT, pour le son. */
  #hitCount = 0;
  /** Ennemis touches par un projectile a venin -> tick ou l'effet visuel s'eteint. Cosmetique. */
  readonly #poisoned = new Map<number, number>();
  /** Les coups portes a chaque ennemi, pour le chiffre des aspects qui en dependent. */
  readonly #touches = new Touches();

  /**
   * Des bulles vertes sur les ennemis empoisonnes, une toutes les
   * `POISON_BUBBLE_EVERY` ticks — decalees par identite pour ne pas pulser en
   * cadence. Approximation assumee : le client ne connait pas la reserve du
   * serveur, seulement le dernier coup de venin qu'il a vu.
   */
  #bubblePoison(tick: number, nowMs: number): void {
    if (this.#poisoned.size === 0) {
      return;
    }
    // Un seul balayage de la horde — `slotOf` en est un, voir `Venins.resolve`.
    for (let slot = 0; slot < this.horde.count; slot++) {
      const id = this.horde.entityIdAt(slot);
      const until = this.#poisoned.get(id);
      if (until === undefined || tick > until || (tick + id) % POISON_BUBBLE_EVERY !== 0) {
        continue;
      }
      this.hitFlashes.spawn(
        this.horde.x[slot] ?? 0,
        this.horde.y[slot] ?? 0,
        POISON_TINT,
        0,
        1,
        nowMs,
        false,
      );
    }
    for (const [id, until] of this.#poisoned) {
      if (tick > until) {
        this.#poisoned.delete(id);
      }
    }
  }
  /** Fait bouillonner l'ennemi du creneau `slot`, si le coup porte du venin. */
  #poisonLocally(slot: number, venom: number | undefined, tick: number): void {
    if (venom) {
      this.#poisoned.set(this.horde.entityIdAt(slot), tick + POISON_VISUAL_TICKS);
    }
  }

  /** Ce que les aspects de l'arme ajoutent a cet impact, compte comme `Room#touche`. */
  #touchFactor(projectileSlot: number, slot: number, tick: number): number {
    const by = this.projectiles.ownerAt(projectileSlot);
    const from = this.#anchor(by);
    if (!from) {
      return 1;
    }
    const distance = Math.hypot(
      (this.horde.x[slot] ?? 0) - from.x,
      (this.horde.y[slot] ?? 0) - from.y,
    );
    const weaponId = this.projectiles.weaponAt(projectileSlot);
    const id = this.horde.entityIdAt(slot);
    return this.#touches.factor(this.loadoutOf(by), weaponId, by, id, tick, distance);
  }

  /** `#poisonLocally` pour tout ce qu'un souffle ou une pulsation couvre. */
  #poisonAround(x: number, y: number, radius: number, venom: number, tick: number): void {
    if (venom <= 0) {
      return;
    }
    for (let i = 0; i < this.horde.count; i++) {
      const dx = (this.horde.x[i] ?? 0) - x;
      const dy = (this.horde.y[i] ?? 0) - y;
      if (dx * dx + dy * dy < radius * radius) {
        this.#poisonLocally(i, venom, tick);
      }
    }
  }
  /** PV et bouclier de chaque joueur au pas precedent — voir `#flashRetaliation`. */
  readonly #lastVitals = new Map<number, number>();

  /**
   * L'explosion de Represailles, devinee : le serveur ne l'annonce pas, mais un
   * coup se voit dans le snapshot. Les PV perdus point par point (la nuit du
   * noir) n'en sont pas un. Cosmetique.
   */
  #flashRetaliation(players: readonly PlayerSnapshot[], nowMs: number): void {
    for (const p of players) {
      const vitals = p.hp + p.shield;
      const lost = (this.#lastVitals.get(p.id) ?? vitals) - vitals;
      this.#lastVitals.set(p.id, vitals);
      const thorns = lost >= RETALIATION_MIN_LOSS ? this.loadoutOf(p.id).bonus('thorns') : 0;
      if (thorns > 0) {
        this.hitFlashes.spawn(
          p.x,
          p.y,
          RETALIATION_TINT,
          RETALIATION_RADIUS,
          thorns,
          nowMs,
          p.id === this.#localId,
        );
      }
    }
  }
  #reactionCount = 0;
  get hitCount(): number {
    return this.#hitCount;
  }
  get reactionCount(): number {
    return this.#reactionCount;
  }
  /** Combien de fois chaque couple d'elements a reagi dans la partie : la roue et le bilan. */
  readonly reactionTally = new Map<number, number>();
  /** Le dernier couple qui a reagi, et quand (horloge murale) : le HUD le nomme. */
  lastReaction: { pair: number; atMs: number } | null = null;
  /** Flashs d'impact derives des collisions locales. Lecture publique pour le rendu. */
  readonly hitFlashes = new HitFlashes(HIT_FLASH_CAPACITY);
  /** Les chiffres de degats qui montent au-dessus des monstres — voir `DamageNumbers`. */
  readonly damageNumbers = new DamageNumbers(DAMAGE_NUMBER_CAPACITY);
  /**
   * Flashs de reaction, ANNONCES par `REACTION`. Lecture publique pour
   * le rendu — voir `ReactionFlashes`.
   */
  readonly reactionFlashes = new ReactionFlashes(REACTION_FLASH_CAPACITY);
  /** Les explosions de kamikazes en cours d'affichage — voir `BehaviorRenderer`. */
  blastFlashes: BlastFlash[] = [];
  /** Les tirs des tireurs, derives de la horde — voir `EnemyShots`. */
  readonly shots = new EnemyShots();
  /** Les impacts de ces tirs, en cours d'affichage. */
  shotFlashes: ShotFlash[] = [];
  /** Les meches des kamikazes au contact — voir `Fuses`. */
  readonly fuses = new Fuses();
  /**
   * Flashs de chaine de Foudre, derives des collisions locales comme
   * `hitFlashes` : semes une fois par `#seedChainFlash`, jamais rederives.
   * Lecture publique pour le rendu — voir `ChainFlashes`.
   */
  readonly chainFlashes = new ChainFlashes(CHAIN_FLASH_CAPACITY);

  /**
   * Nombre cumule d'identites tuees en dehors de la portee de `HordeHistory`
   * (`ROLLBACK_DEPTH_TICKS`) : appliquees au present plutot qu'au tick de la
   * mort, faute de pouvoir revenir en arriere. Lecture seule, pour le HUD de
   * debug et pour les tests.
   */
  #lateDeaths = 0;
  /** Ennemis abattus depuis le WELCOME, cumules depuis les lots `DEATHS`. */
  #kills = 0;

  /**
   * Nombre cumule de zones annoncees trop tard pour l'anneau
   * (`ROLLBACK_DEPTH_TICKS`) : posees au present plutot qu'a leur `bornTick`.
   *
   * ⚠️ **Meme degradation que `#lateDeaths`, et pour la meme raison : elle ne
   * doit jamais etre silencieuse.** Le Givre ralentit le DEPLACEMENT ; une
   * zone appliquee au present ralentit quelques ticks trop tard, et l'ecart
   * est exactement la latence excedentaire. On applique quand meme (un effet
   * que le joueur a paye ne doit pas disparaitre), mais on le COMPTE.
   */
  #lateZones = 0;

  /** Lots de morts recus mais pas encore appliques. Meme discipline que `#pendingOrders`. */
  readonly #pendingDeaths: PendingDeathBatch[] = [];

  /** Zones recues mais pas encore appliquees. Meme discipline que `#pendingDeaths`. */
  readonly #pendingZones: ZoneMessage[] = [];

  /** Charges de boss recues mais pas encore appliquees. Meme discipline que `#pendingZones`. */
  readonly #pendingCharges: BossChargeMessage[] = [];
  /** Le decor qui bloque le joueur local, pose au WELCOME (`PredictedPlayer`). */
  #moveMap: MoveMap | null = null;
  /** Leurres annonces, en attente d'etre plantes au tick deja simule (`#applyDecoy`). */
  readonly #pendingDecoys: Decoy[] = [];
  /** Leurres plantes, que l'entree du champ substitue (`#feedFields`). */
  #decoys: Decoy[] = [];
  /** La classe du joueur local, lue du dernier `LOBBY` au WELCOME ou du `RESYNC` ; `null` sinon. */
  #localClassId: number | null = null;
  /** La classe de chaque joueur, du `LOBBY` au WELCOME ou du `RESYNC` (etape 18 : plus de `LOBBY` apres rechargement). */
  readonly #classes = new Map<number, number>();
  /** Les joueurs en grace (etape 18), poses par `PRESENCE` et par le bit du `RESYNC`. */
  readonly #absent = new Set<number>();
  /** Les tombes, par joueur a terre : la derniere liste `DOWNED`, moins les releves. */
  readonly #downed = new Map<number, Grave>();
  /** Tampon du `RESYNC`, a la capacite de la horde, alloue une fois (meme fabrique que `HordeHistory`). */
  #resyncState: HordeState | null = null;
  /** Appele a chaque `RESYNC` recu : l'etat complet vient d'etre pose. */
  onResync: () => void = () => undefined;
  /** Leurres annonces trop tard pour l'anneau, plantes au present. */
  #lateDecoys = 0;
  /** Tick du dernier verbe ACCEPTE du joueur local ; `-Infinity` : jamais. */
  #lastAbilityTick = Number.NEGATIVE_INFINITY;
  /**
   * Tick du dernier dash local, pose a la DEMANDE : il est predit, comme la
   * marche, sans attendre le salon.
   */
  #lastDashTick = Number.NEGATIVE_INFINITY;
  /** Debut du dernier dash de chacun, a l'horloge murale : leur trainee. */
  readonly #dashes = new Map<number, number>();
  /**
   * Les verbes annonces recemment, pour le rendu (zones de Rempart, leurres,
   * eclairs de Relais). Purges au-dela de quelques secondes.
   */
  readonly abilityEvents: AbilityUsed[] = [];

  /**
   * Les pings annonces, AU PLUS UN par joueur (cle : son id) : un nouveau ping
   * remplace l'ancien. Jamais purges ici — c'est
   * `livePings` qui dit lesquels sont encore vivants, a l'horloge `pingClock`
   * (figee pendant un gel, etalage ou portail).
   */
  readonly pings = new Map<number, ActivePing>();
  #pingCount = 0;
  /**
   * Le porteur de coffre annonce et pas encore mort, par identite.
   * Reconnu a son `archetype` dans `WAVE_ORDER`, oublie a sa mort dans `DEATHS`.
   */
  #porteurId: number | null = null;
  /** Ordres de porteur recus depuis la connexion : l'audio en deduit quand sonner. */
  #porteurCount = 0;
  /** Horloge murale de la derniere annonce, pour le bandeau. */
  #porteurAnnouncedMs = Number.NEGATIVE_INFINITY;
  /**
   * Coffres dus : un par porteur dont `DEATHS` a annonce la mort, consommes un
   * par un au `LEVEL_UP` suivant. Le serveur ouvre un coffre du AVANT tout
   * niveau et diffuse les morts AVANT les `LEVEL_UP`.
   */
  #chestsOwed = 0;
  #draftIsChest = false;
  /** L'evenement en cours (etape 14), `null` hors evenement. Pose, mis a jour et efface par le fil. */
  #event: EventMirror | null = null;
  /**
   * Une relique eteinte ENCORE portee : le serveur ne dit pas « au sol », il
   * leve le garde de tir a E + 1. Son horloge entend 0 a l'`EVENT_END`, est
   * datee au SNAPSHOT qui suit (`#dateCarrier`) et vit jusqu'a l'`EVENT_START`
   * suivant (ou `RUN_OVER`).
   */
  #endedRelic: CarrierClock | null = null;
  /** `EVENT_START` recus depuis la connexion : l'audio en deduit quand sonner. */
  #eventCount = 0;
  /** Le dernier resultat d'evenement. Son depart, lui, se lit sur `event`. */
  #eventResult: { text: string; success: boolean; atMs: number } | null = null;
  /**
   * Etalages d'evenement dus : un par `EVENT_END` reussi, consommes au
   * `LEVEL_UP` suivant APRES les coffres — la meme priorite fixe que le salon.
   */
  #eventDraftsOwed = 0;
  #draftIsEvent = false;
  #lastPingIntent = -1;
  /** Horloge de ping : voir l'accesseur `pingClock`. */
  #pingClock = 0;

  /**
   * La charge du boss en cours, ou `null` — annoncee UNE FOIS par le serveur,
   * puis derivee ici tick par tick.
   *
   * ⚠️ **Elle touche le DEPLACEMENT** : pendant la charge, la position du boss
   * vient d'elle et non du champ de flux. Elle est donc DATEE PAR TICK et
   * appliquee par rejeu, comme une zone — voir `#applyBossCharge`.
   *
   * Gardee apres sa fin : une charge finie est inerte (`chargeHoldsAt`), et un
   * rejeu qui enjambe sa fin doit la retrouver.
   */
  #bossCharge: BossCharge | null = null;

  /**
   * Nombre cumule de charges annoncees trop tard pour l'anneau
   * (`ROLLBACK_DEPTH_TICKS`), donc installees au present, comme `#lateZones`
   * et `#lateDeaths` : le boss saute alors sur son couloir de l'ecart de la
   * latence excedentaire.
   */
  #lateCharges = 0;

  /**
   * Dernier tick du gel courant (inclus), et dernier tick de la reprise
   * progressive qui suit. `-1` hors gel, et non `0` comme cote serveur : le
   * premier tick de `GameClient` peut valoir `0`, et `#movementScale(0)`
   * rendrait alors un gel sans qu'aucun `LEVEL_UP` ne soit arrive.
   */
  #freezeUntilTick = -1;
  #resumeEndTick = -1;
  /**
   * Tick auquel le gel courant (le DERNIER annonce) a commence, `-1` tant
   * qu'aucun gel n'a ete annonce. Jamais remis a `-1` : un gel fini garde son
   * debut, et ce sont les bornes (`#untilAt`) qui disent qu'il est fini.
   *
   * ⚠️ **La fin du gel n'est pas calculable** : il dure jusqu'a ce que tout le
   * monde ait pose son jeton. Seul le serveur la connait et l'annonce dans
   * `DRAFT_RESULT` ; d'ici la, le client sait seulement qu'il est gele DEPUIS
   * ce tick.
   */
  #freezeStartTick = -1;
  /**
   * Les bornes du gel PRECEDENT, qui valent pour les ticks d'avant
   * `#freezeStartTick` (voir `#untilAt`).
   *
   * ⚠️ **Sans elles, le gel s'appliquerait a la reception** : un `LEVEL_UP` ou
   * un `PORTAL_OPEN` arrive souvent avant que la horde du client n'ait simule
   * les derniers ticks que le serveur a fait tourner, et les bornes poussees a
   * l'infini les gelaient (ecart n° 1 de l'etape 17).
   */
  #prevFreezeUntilTick = -1;
  #prevResumeEndTick = -1;
  /** Le gel courant est-il celui d'un portail (etape 17) ? Le badge du HUD le dit. */
  #freezeIsPortal = false;
  /** Debut du gel PRECEDENT : avant lui, aucune borne connue ne s'applique (`#untilAt`). */
  #prevFreezeStartTick = -1;
  #prevFreezeIsPortal = false;
  /** Voir le getter `lateFreezes`. */
  #lateFreezes = 0;
  /** Voir le getter `lateOrders`. */
  #lateOrders = 0;
  /**
   * Etape 17b : le premier tick d'un gel recu en retard (`#replayFrom`), a
   * rejouer avec le reste au rejeu unique de fin de pas (`#replayLate`).
   */
  #freezeReplayFrom = Number.MAX_SAFE_INTEGER;
  /**
   * Le plus vieux pas de horde a refaire : champ nourri d'une position perimee
   * (le snapshot du tick voulu n'etait pas arrive), ou pas saute par le
   * recalage de l'horloge. Une erreur de champ ne se rattrape pas seule, elle
   * grandit. Rejoue par `#replayLate` des que les positions sont la.
   */
  #staleFrom = NO_REPLAY;
  /** Pendant `#replayLate`, le depart du rejeu de `#staleFrom` : tout tick suivant sera refait. */
  #staleBase = NO_REPLAY;
  /** La horde a diverge hors de l'anneau : seul un `RESYNC` la remet d'accord. */
  #resyncWanted = false;
  #resyncAskedMs = 0;
  /** Une demande est partie, sa reponse n'est pas arrivee. */
  #resyncPending = false;
  /** La reponse vient d'arriver : le pas suivant, qui a l'heure, fixe l'attente. */
  #resyncLanded = false;
  /** Pas de nouvelle demande avant cette heure. */
  #resyncNextMs = 0;
  /** Somme des compteurs `late*` deja couverte par une demande de `RESYNC`. */
  #lateCovered = 0;
  /**
   * Les entrees des derniers rafraichissements du champ, par tick (pas
   * courant et rejeu, jamais l'amorce).
   *
   * ⚠️ **Un rejeu qui part d'un tick gele** (un `PORTAL_RESULT` ou un
   * `LEVEL_UP` en retard) doit retrouver le champ d'avant le gel, et
   * `PlayerHistory` (16 ticks) ne couvre plus un gel de plusieurs secondes.
   * Voir `#primeFieldForReplay`.
   */
  #fieldInputs: { tick: number; x: readonly number[]; y: readonly number[] }[] = [];

  /** L'etalage en cours, vide hors draft. Le client l'AFFICHE, il n'en decide rien. */
  #draftCards: readonly Card[] = [];
  #draftDeadlineTick = 0;
  /**
   * `true` des que la negociation est close (`DRAFT_RESULT` de phase 0), et
   * jusqu'au prochain `DRAFT_OPEN`.
   *
   * ⚠️ **Ce n'est pas la meme chose que « l'etalage est vide ».** L'etalage
   * survit a la fermeture, pour que l'ecran puisse jouer la revelation
   * (illuminer la carte gagnee, consumer les perdues). Ce drapeau dit « on ne
   * negocie plus », pas « il n'y a plus rien a montrer ».
   */
  #draftSettled = false;
  /** `playerId -> cardIndex` : les jetons poses, ceux des autres compris. */
  #draftIntents = new Map<number, number>();
  /** La derniere resolution recue — ce qui dit a l'ecran quelle carte illuminer ou consumer. */
  #draftOutcomes: readonly { playerId: number; cardIndex: number; outcome: number }[] = [];

  /**
   * Le tick auquel le portail courant cesse d'etre affichable, `-1` quand il
   * n'y en a jamais eu.
   *
   * ⚠️ **Trois valeurs.** `-1` : aucun portail. `Number.MAX_SAFE_INTEGER` : un
   * portail est ouvert et **on ne sait pas encore quand il se fermera** (le
   * vote se resout des que tout le monde a vote). Un tick fini : le
   * `PORTAL_RESULT` a dit son tick d'effet. Repousser la borne a l'infini
   * plutot que la deviner : fermer a `deadlineTick` laisserait l'ecran affiche
   * longtemps apres un vote unanime.
   *
   * ⚠️ **La fermeture est DATEE PAR TICK, jamais appliquee a la reception** :
   * sinon chaque client fermerait a un tick different, celui de sa latence.
   */
  #portalCloseTick = -1;
  /** Echeance de la fenetre courante, pour le chronometre. Voir `portalDeadlineTick`. */
  #portalDeadlineTick = 0;
  /**
   * Le multiplicateur d'extraction annonce par le dernier `PORTAL_OPEN`.
   *
   * ⚠️ **ANNONCE, jamais compte** : un client connecte en cours de run n'a pas
   * vu les portails precedents. Voir `PortalOpenMessage`.
   *
   * Vaut 1 avant le premier portail, comme `Room#extractMultiplier`.
   */
  #portalMultiplier = 1;
  /**
   * `playerId -> VOTE_CHOICE.STAY | VOTE_CHOICE.LEAVE | NO_VOTE` : qui a vote
   * quoi, remplacee entierement a chaque `VOTES`.
   *
   * ⚠️ **L'abstention est une ENTREE, pas une absence d'entree** : `NO_VOTE`
   * circule pour qu'on voie qui n'a pas encore tranche. La filtrer rendrait
   * « n'a pas vote » indistinguable de « a vote RESTER ».
   */
  #portalVotes: ReadonlyMap<number, number> = new Map();
  /**
   * Le verdict du dernier `PORTAL_RESULT`, `null` tant qu'aucun n'est tombe.
   *
   * Remis a `null` a chaque ouverture : un verdict de palier precedent
   * s'afficherait sinon sur le portail suivant.
   */
  #portalDecision: number | null = null;
  /** L'or du verdict : acquis si l'equipe part, reporte si elle reste. Voir `PortalResultMessage`. */
  #portalGold = 0;

  /**
   * Ordres recus mais pas encore appliques.
   *
   * Le gestionnaire de message ne fait QUE empiler. Un ordre de CE tick nait
   * dans `#advanceHorde`, avant le rafraichissement du champ — l'ordre inverse
   * multiplie la derive par trente-cinq ; un ordre du passe, au rejeu unique
   * de fin de pas (`#replayLate`) ; un ordre du futur attend son tick.
   */
  readonly #pendingOrders: WaveOrderMessage[] = [];

  /**
   * Etape 17b : le journal des ordres nes, tries comme au salon (`spawnTick`,
   * puis l'arrivee). `#replayTick` y refait naitre les ordres de son tick :
   * sans lui, un rejeu reparti d'avant une naissance la perdrait pour toujours.
   * Elague au-dela de l'anneau (`#journal`).
   */
  readonly #spawned: WaveOrderMessage[] = [];

  /**
   * Visee locale, quantifiee : memes entiers que ceux du prochain `INPUT`.
   * Recalculee a chaque `update()` puis figee pour tout l'appel (plusieurs pas
   * fixes possibles) : `#fireWeapons` tire avec la valeur quantifiee, jamais
   * le flottant brut de `readAim` (voir `quantizeAxis`).
   */
  #localAim: { x: number; y: number } = { x: 0, y: 0 };

  constructor(
    private readonly url: string,
    private readonly readInput: () => InputAxes,
    /** `code` : le code de fermeture WS (`CLOSE_CODES`), seulement sur `closed` par le serveur. */
    private readonly onStatusChange: (status: ConnectionStatus, code?: number) => void,
    /** Appele une seule fois, a la reception de `RUN_OVER`. */
    private readonly onRunOver: (summary: RunOverSummary) => void = () => undefined,
    /**
     * Rend la direction visee, en coordonnees MONDE, deja normalisee (ou
     * `(0, 0)` si le joueur ne vise nulle part, ce qui vaut « pas de tir »).
     * Par defaut, ne vise jamais.
     */
    private readonly readAim: () => InputAxes = () => ({ x: 0, y: 0 }),
    /**
     * Appele une seule fois, a la reception de `WELCOME`, seul moment ou la
     * carte d'obstacles existe. Livre le masque et la geometrie qui alimentent
     * `#fields` : le rendu dessine les MEMES cellules murees que celles que le
     * champ de flux evite.
     */
    private readonly onMapReady: (map: ObstacleMap) => void = () => undefined,
    /**
     * Le jeton de compte, en octets. Envoye comme PREMIER message de la socket
     * (`MSG.HELLO`) : le serveur n'attribue aucun slot avant de l'avoir
     * reconnu.
     *
     * ⚠️ **Optionnel ici, obligatoire cote SERVEUR** : une socket sans `HELLO`
     * valide est fermee. L'optionalite evite seulement d'imposer une valeur
     * aux tests.
     */
    private readonly accountToken: Uint8Array | null = null,
    /**
     * Les bonus PERMANENTS du compte (boutique), tels que `bonusesOf` les
     * derive de ses achats.
     *
     * Le client lit SES PROPRES achats en HTTP au chargement
     * (`GET /accounts/me`) et derive ces bonus avec la fonction partagee. Pour
     * les salves (cadence, degats, PV max), le `LOBBY`/`RESYNC` fait foi pour
     * tous les joueurs (`#shotBonuses`) ; il reste ici la vitesse predite.
     *
     * ⚠️ **Fige a la construction** : le serveur les pose une seule fois au
     * `join`, constants sur toute la run (voir `Room.join`).
     *
     * ⚠️ **Le serveur reste l'autorite** : ces valeurs n'alimentent QUE la
     * prediction d'affichage.
     */
    private readonly accountBonuses: Readonly<Record<BonusKind, number>> = BONUS_ZERO,
  ) {}

  get status(): ConnectionStatus {
    return this.#status;
  }

  get localId(): number | null {
    return this.#localId;
  }

  /**
   * Position AFFICHEE du joueur local (`PredictedPlayer.renderX/renderY`), ou
   * `null` tant qu'aucun snapshot ne l'a fait exister. Sert a `main.ts` pour
   * convertir le curseur en direction de visee : c'est CELLE que la camera
   * centre (`Stage#centerOn`), donc la direction correspond a ce que l'ecran
   * montre.
   */
  get localPosition(): { x: number; y: number } | null {
    return this.#local ? { x: this.#local.renderX, y: this.#local.renderY } : null;
  }

  /** Niveau courant de l'equipe, pour le HUD. Voir `#level`. */
  get level(): number {
    return this.#level;
  }

  /**
   * Tick courant de la horde locale. Expose pour l'observabilite, comme
   * `Room.fieldInputTick` : les tests verrouillent qu'il s'aligne sur le tick
   * absolu du WELCOME puis se recale sur les snapshots (voir `#onFrame`).
   */
  get hordeTick(): number {
    return this.#lastHordeTick;
  }

  /**
   * Horloge dediee aux pings. Avance comme `hordeTick` SAUF pendant que
   * `isFrozen` est vrai (gel strict ET rampe de reprise) : un ping pose juste
   * avant une montee de niveau ne doit pas s'eteindre pendant le choix des
   * cartes. `hordeTick`, lui, avance a chaque pas fixe, gel ou pas.
   *
   * ⚠️ **Mesuree UNE SEULE FOIS par appel a `update()`**, sur l'ECART du tick
   * de horde entre le debut et la fin de cet appel — jamais depuis
   * `#advanceHorde` : le rejeu (`#replayTick`) repasse sur des ticks deja
   * avances, et un compteur pose la-bas compterait deux fois le meme pas. `isFrozen` est stable sur toute la duree d'un `update()` : seul
   * `#onFrame` (jamais appele depuis `update()`) fait avancer les bornes du
   * gel.
   */
  get pingClock(): number {
    return this.#pingClock;
  }

  /** L'etalage a afficher. Vide quand aucun draft n'est ouvert. */
  get draftCards(): readonly Card[] {
    return this.#draftCards;
  }

  /**
   * Echeance de la fenetre courante, pour le chronometre. A la fermeture, vaut
   * le tick de fermeture lui-meme : le chronometre lit zero restant, au lieu
   * de continuer a decompter une echeance perimee.
   */
  get draftDeadlineTick(): number {
    return this.#draftDeadlineTick;
  }

  /**
   * La negociation est close, mais l'etalage reste affichable — c'est pendant
   * cette phase que se joue la revelation.
   */
  get draftSettled(): boolean {
    return this.#draftSettled;
  }

  /** Qui vise quoi — c'est cette visibilite qui fait exister la negociation. */
  get draftIntents(): ReadonlyMap<number, number> {
    return this.#draftIntents;
  }

  /** La derniere resolution : quelle carte s'illumine, laquelle se consume. */
  get draftOutcomes(): readonly { playerId: number; cardIndex: number; outcome: number }[] {
    return this.#draftOutcomes;
  }

  /** C -> S : je pose mon jeton, ou je le retire avec `NO_TOKEN`. */
  placeToken(cardIndex: number): void {
    this.#ws?.send(encodeDraftToken(cardIndex));
  }

  /**
   * Le vote d'extraction est-il affichable ?
   *
   * Vrai de l'ouverture jusqu'au TICK D'EFFET du verdict — pas jusqu'a sa
   * reception. Voir `#portalCloseTick` pour les trois valeurs et pour la
   * raison.
   *
   * ⚠️ **Ne regarde NI les points de vie NI le joueur local** : tout joueur
   * connecte vote, mort ou vif, comme dans `Portal#pending` cote serveur.
   */
  get portalOpen(): boolean {
    return this.#lastHordeTick < this.#portalCloseTick;
  }

  /**
   * Echeance de la fenetre de vote, pour le chronometre. C'est un PLAFOND : le
   * vote peut se resoudre bien avant, des que tout le monde a vote.
   */
  get portalDeadlineTick(): number {
    return this.#portalDeadlineTick;
  }

  /** Le multiplicateur qui s'applique si l'equipe part MAINTENANT. Voir `#portalMultiplier`. */
  get portalMultiplier(): number {
    return this.#portalMultiplier;
  }

  /** Qui a vote quoi, abstentions comprises — c'est cette visibilite qui fait exister le vote. */
  get portalVotes(): ReadonlyMap<number, number> {
    return this.#portalVotes;
  }

  /** Le verdict rendu, ou `null` tant que le vote est en cours. Jamais `NO_VOTE`. */
  get portalDecision(): number | null {
    return this.#portalDecision;
  }

  /** L'or du verdict : acquis si l'equipe part, reporte si elle reste. */
  get portalGold(): number {
    return this.#portalGold;
  }

  /**
   * L'or NON SECURISE de l'equipe, tel que le dernier snapshot le porte.
   *
   * C'est l'ENJEU du vote, que le HUD montre en permanence : une cagnotte vue
   * seulement au vote ne se vit pas comme un risque.
   */
  get gold(): number {
    return this.#teamGold;
  }

  /**
   * C -> S : je vote, ou je retire mon vote (`NO_VOTE`).
   *
   * ⚠️ **Le client PROPOSE, le serveur arbitre** : rien n'est enregistre
   * localement. Un vote refuse n'est simplement pas pris, et la prochaine
   * diffusion des votes le montrera. Comme `placeToken`.
   */
  castVote(choice: number): void {
    this.#ws?.send(encodeVote(choice));
  }

  /**
   * Ce que ce joueur possede, tel que le client l'a reconstitue depuis les
   * `DRAFT_RESULT` recus. Meme signature que `Room.loadoutOf` cote serveur,
   * pour que les deux se comparent directement.
   *
   * Cree l'entree a la volee, AVEC la dague : c'est ce que `Room.join` donne
   * a qui n'a pas choisi d'arme (et ce qu'on suppose d'un joueur dont on ne
   * connait pas le choix). Une arme choisie au salon la remplace au WELCOME.
   */
  loadoutOf(playerId: number): Loadout {
    const found = this.#loadouts.get(playerId);
    if (found) {
      return found;
    }
    const fresh = new Loadout();
    fresh.addWeapon(BASE_WEAPON_ID);
    this.#loadouts.set(playerId, fresh);
    return fresh;
  }

  /** Lecture de test (etape 16) : le dernier tick de tir du miroir, `-Infinity` jamais. */
  lastFireTickOf(playerId: number, weaponId: number): number {
    return this.#lastFireTick.get(playerId)?.[weaponId] ?? Number.NEGATIVE_INFINITY;
  }

  /** Le porteur de la RELIQUE au tick `tick` (0 au sol, et hors relique). */
  #relicCarrierAt(tick: number): number {
    const ev = this.#event;
    if (ev !== null) {
      return ev.kind === EVENT_KIND.RELIQUE ? ev.clock.at(tick) : 0;
    }
    // Relique eteinte encore portee : le serveur tient le tir jusqu'a E, meme
    // si le client simule encore E (ou avant) a la reception de l'EVENT_END.
    return this.#endedRelic?.at(tick) ?? 0;
  }

  /**
   * Date l'octet de porteur en attente (§8.1). Si la fin d'un port de relique
   * arrive EN RETARD — le client a deja simule `from` en croyant au port —,
   * recale le miroir de tir de l'ancien porteur sur la DERNIERE salve que le
   * serveur a tiree (`lastFireAfterCarry`, ecart n° 6 du plan) : sans quoi sa
   * phase resterait decalee pour toute la run. Seulement s'il vise : le
   * serveur ne tire pas sans visee.
   */
  #dateCarrier(tick: number, players: readonly PlayerSnapshot[]): void {
    // ⚠️ L'horloge eteinte SURVIT a sa datation : elle repond encore pour
    // les ticks <= E ; `dated()` rend ensuite `null`. EVENT_START l'efface.
    const ended = this.#endedRelic;
    if (ended !== null) {
      this.#resyncReleased(ended.dated(tick), players);
    }
    const ev = this.#event;
    const d = ev?.clock.dated(tick) ?? null;
    if (ev !== null && ev.kind === EVENT_KIND.RELIQUE) {
      this.#resyncReleased(d, players);
    }
  }

  /** Le recalage de `#dateCarrier` pour l'ancien porteur d'une relique. */
  #resyncReleased(
    d: { from: number; released: number } | null,
    players: readonly PlayerSnapshot[],
  ): void {
    if (d === null || d.released === 0) {
      return;
    }
    if (this.#lastHordeTick <= d.from) {
      return;
    }
    const allie = players.find((p) => p.id === d.released);
    const aim =
      d.released === this.#localId
        ? this.#localAim
        : allie
          ? { x: allie.aimX, y: allie.aimY }
          : null;
    const last = this.#lastFireTick.get(d.released);
    if (aim === null || (aim.x === 0 && aim.y === 0) || !last) {
      return;
    }
    const loadout = this.loadoutOf(d.released);
    for (const w of loadout.weaponIds) {
      last[w] = lastFireAfterCarry(
        last[w] ?? Number.NEGATIVE_INFINITY,
        d.from,
        this.#lastHordeTick,
        fireCooldown(loadout, w, this.#bonusesOf(d.released).fireRate),
      );
    }
  }

  /** La vitesse du monde au tick courant : `0` gele, une rampe a la reprise, `1` sinon. */
  get motionScale(): number {
    return this.#movementScale(this.#lastHordeTick);
  }

  /**
   * Vrai pendant un gel (etalage ou portail) **et sa rampe de reprise** : un
   * monde fige sans explication se lit comme un plantage, et une seconde de
   * ralenti inexpliquee aussi.
   *
   * ⚠️ **Date comme `#untilAt`** : avant le debut du gel courant, ce sont les
   * bornes du precedent qui valent — un `LEVEL_UP` recu en avance pendant la
   * rampe d'un portail ne la coupe pas a la reception.
   */
  get isFrozen(): boolean {
    const t = this.#lastHordeTick;
    if (t >= this.#freezeStartTick) {
      return this.#freezeStartTick >= 0 && t <= this.#resumeEndTick;
    }
    return (
      this.#prevFreezeStartTick >= 0 &&
      t >= this.#prevFreezeStartTick &&
      t <= this.#prevResumeEndTick
    );
  }

  /** Le gel courant (et sa rampe) vient-il d'un portail ? Voir `#freezeIsPortal`. */
  get freezeIsPortal(): boolean {
    return this.#lastHordeTick >= this.#freezeStartTick
      ? this.#freezeIsPortal
      : this.#prevFreezeIsPortal;
  }

  /**
   * Gels (debut ou fin) annonces trop tard pour l'anneau
   * (`ROLLBACK_DEPTH_TICKS`), donc NON rejoues : la horde garde l'ecart. Meme
   * degradation signalee que `lateDeaths`. Voir `#replayFrom`.
   */
  get lateFreezes(): number {
    return this.#lateFreezes;
  }

  /**
   * Etape 17b : ordres de vague arrives trop tard pour l'anneau
   * (`ROLLBACK_DEPTH_TICKS`), nes au present par rattrapage approche. Meme
   * degradation signalee que `lateDeaths`. Voir `#replayLate`.
   */
  get lateOrders(): number {
    return this.#lateOrders;
  }

  /**
   * Etape 17b : copie dans `into` l'etat de la horde que l'anneau du rejeu
   * tient pour `tick`. Lecture de test (le banc salon ↔ client), comme
   * `lateDeaths` : rend `false` si l'anneau ne tient pas ce tick.
   */
  hordeAt(tick: number, into: Horde): boolean {
    return this.#hordeHistory.restore(tick, into);
  }

  /** Ennemis abattus depuis le debut de la run (ou du WELCOME pour un retardataire). */
  get kills(): number {
    return this.#kills;
  }

  /**
   * PV max du joueur local : meme somme que `Room` (base, cartes, achats du
   * compte), lue sur le miroir d'inventaire.
   *
   * ⚠️ **`maxHpOf` (`@shared/loadout`), pas une copie locale** : deux copies
   * divergeraient a la premiere regle qui touche au plafond.
   */
  get localMaxHp(): number {
    const id = this.#localId;
    if (id === null) {
      return maxHpOf(new Loadout(), this.accountBonuses.maxHp);
    }
    return this.maxHpOf(id);
  }

  /** PV max d'un joueur, lui ou un allie : pour la jauge de sa plaque. */
  maxHpOf(playerId: number): number {
    return maxHpOf(this.loadoutOf(playerId), this.#bonusesOf(playerId).maxHp);
  }

  /**
   * Nombre cumule de morts appliquees au present, faute d'anneau assez
   * profond pour les rejouer (`ROLLBACK_DEPTH_TICKS`). Voir `#lateDeaths`.
   */
  get lateDeaths(): number {
    return this.#lateDeaths;
  }

  /** Zones posees au present faute d'anneau assez profond. Voir `#lateZones`. */
  get lateZones(): number {
    return this.#lateZones;
  }

  /** Charges installees au present faute d'anneau assez profond. Voir `#lateCharges`. */
  get lateCharges(): number {
    return this.#lateCharges;
  }

  /**
   * La charge du boss en cours, ou `null` — ce que le rectangle d'annonce
   * dessine a chaque image (`ChargeRenderer`).
   *
   * Comme `boss` : ni predite ni interpolee, une valeur annoncee dont le reste
   * se derive au tick.
   */
  get bossCharge(): BossCharge | null {
    return this.#bossCharge;
  }

  /**
   * Charge de Synergie de l'equipe, telle que portee par le dernier snapshot.
   *
   * Doublon assume de `RenderState.synergy`, pour les tests et les appelants
   * sans etat de rendu.
   */
  get synergy(): number {
    return this.#teamSynergy;
  }

  /**
   * Le boss vivant, ou `null` — ce que la barre de vie lit a chaque image
   * (`BossBarRenderer.draw`, via `composeFrame`).
   *
   * Un getter et pas un champ de `RenderState` : le boss n'est ni predit ni
   * interpole.
   */
  get boss(): BossVitals | null {
    return this.#boss;
  }

  /** Dernier etat de la salle d'attente, `null` avant le premier `LOBBY`. */
  #lobby: LobbyMessage | null = null;
  /**
   * Les bonus de compte de CHAQUE joueur qui pesent sur une salve, du `LOBBY`
   * (au `WELCOME`) ou du `RESYNC`. Sans eux, `#fireOne` appliquait les achats
   * du joueur LOCAL aux salves d'un allie : un chiffre different par client.
   */
  readonly #shotBonuses = new Map<number, ShotBonuses>();

  /** Les bonus de compte d'un joueur ; a defaut, ceux du compte local pour lui, zero pour un allie. */
  #bonusesOf(playerId: number): ShotBonuses {
    return (
      this.#shotBonuses.get(playerId) ??
      (playerId === this.#localId ? this.accountBonuses : NO_SHOT_BONUS)
    );
  }
  /** Appele a chaque `LOBBY` recu, jusqu'au lancement. */
  onLobby: (lobby: LobbyMessage) => void = () => undefined;

  /** Les pseudos recus (`LOBBY`, `RESYNC`) ; absent = « Joueur N ». */
  readonly #names = new Map<number, string>();
  /** Mon pseudo, envoye juste apres le `HELLO` a chaque ouverture, et a chaque `rename`. */
  #name = '';

  /**
   * Change mon pseudo (`NAME`).
   *
   * ⚠️ **Jamais juste apres le `HELLO`** : le salon n'ecoute cette socket
   * qu'une fois le compte resolu (`Session.onFirst`, asynchrone), et une
   * trame arrivee entre-temps est perdue. Le pseudo part au premier message
   * qui prouve le slot (`LOBBY` ou `WELCOME`, `#flushName`), puis a chaque
   * changement.
   */
  rename(name: string): void {
    this.#name = cleanName(name);
    if (this.#nameSent && this.#ws?.readyState === WebSocket.OPEN) {
      this.#ws.send(encodeName(this.#name));
    }
  }

  /** Vrai des que le pseudo a ete envoye sur CETTE socket (slot connu). */
  #nameSent = false;

  #flushName(): void {
    if (this.#nameSent || !this.#name || this.#ws?.readyState !== WebSocket.OPEN) {
      return;
    }
    this.#nameSent = true;
    this.#ws.send(encodeName(this.#name));
  }

  /** Le pseudo d'un joueur, ou « Joueur N » sans nom. */
  nameOf(playerId: number): string {
    return this.#names.get(playerId) || `Joueur ${playerId}`;
  }

  /** Apres `RUN_OVER` : « rejouer ensemble », le salon repasse en salle d'attente. */
  replay(): void {
    this.#ws?.send(encodeReplay());
  }

  #setNames(players: readonly { id: number; name?: string }[]): void {
    for (const p of players) {
      if (p.name) {
        this.#names.set(p.id, p.name);
      } else {
        this.#names.delete(p.id);
      }
    }
  }

  /**
   * Salle d'attente : choisit l'arme de depart (`NO_WEAPON` : la dague) et la
   * classe. **Les deux ensemble**, puisque `PICK` porte les deux : l'ecran
   * renvoie toujours le couple complet, jamais une moitie.
   */
  pick(weaponId: number, classId: number): void {
    this.#lastPick = { weaponId, classId };
    this.#ws?.send(encodePick(weaponId, classId));
  }

  /** Le dernier `PICK` envoye, pour le comparer a ce que le `WELCOME` donne. */
  #lastPick: { weaponId: number; classId: number } | null = null;

  /**
   * Le choix d'arme ou de classe arrive trop tard au salon (`START` deja
   * parti) : ce avec quoi le joueur entre VRAIMENT, pour le lui dire. `null`
   * si son dernier choix a ete pris.
   */
  lateChoice: { weaponId: number; classId: number } | null = null;

  /** Depuis quand l'onglet est cache (horloge murale), `null` s'il est visible. */
  #hiddenSinceMs: number | null = null;

  /**
   * Etape 18 bis : un onglet revenu apres `RESYNC_AFTER_HIDDEN_MS` demande
   * l'etat complet au salon, plutot que de rejouer des files de morts et de
   * vagues devenues trop vieilles pour `ROLLBACK_DEPTH_TICKS`. Le `RESYNC`
   * vide ces files a la reception (`#onResync`).
   */
  readonly #onVisibility = (): void => {
    if (document.visibilityState === 'hidden') {
      this.#hiddenSinceMs = Date.now();
      return;
    }
    const since = this.#hiddenSinceMs;
    this.#hiddenSinceMs = null;
    if (since !== null && Date.now() - since >= RESYNC_AFTER_HIDDEN_MS) {
      this.#ws?.send(encodeResyncRequest());
    }
  };

  /** Salle d'attente : lance la run (le serveur ignore si on n'est pas l'hote). */
  startRun(): void {
    this.#ws?.send(encodeStart());
  }

  /**
   * Demande le verbe de sa classe, vise au point MONDE `(x, y)`.
   *
   * ⚠️ **Le client PROPOSE, le salon arbitre** : rien n'est applique ici, ni
   * la recharge ni l'effet. Un refus est silencieux — aucune annonce
   * n'arrive. Le joueur ne dit pas quel verbe : c'est le salon qui lit sa
   * classe (`encodeAbility`).
   */
  useAbility(x: number, y: number): void {
    this.#ws?.send(encodeAbility(this.hordeTick, x, y));
  }

  /**
   * Dash dans la direction des touches, a defaut vers le curseur. Predit tout
   * de suite ; le salon applique la meme regle (`Room.dash`).
   */
  dash(): void {
    if (
      !this.#local ||
      this.#localId === null ||
      this.#localHp <= 0 ||
      this.isFrozen ||
      this.dashCooldownTicks > 0
    ) {
      return;
    }
    const axes = this.readInput();
    const dir = axes.x !== 0 || axes.y !== 0 ? axes : this.readAim();
    // La meme quantification des deux cotes, sinon les trajets s'ecartent.
    const x = quantizeAxis(dir.x * 127);
    const y = quantizeAxis(dir.y * 127);
    if (x === 0 && y === 0) {
      return;
    }
    this.#lastDashTick = this.hordeTick;
    this.#dashes.set(this.#localId, performance.now());
    this.#local.dash(x, y);
    this.#ws?.send(encodeDash(x, y));
  }

  /** Ticks avant le prochain dash, `0` s'il est pret. */
  get dashCooldownTicks(): number {
    return Math.max(0, this.#lastDashTick + DASH_COOLDOWN_TICKS - this.hordeTick);
  }

  /**
   * Pose un ping au point MONDE `(x, y)`. Le client PROPOSE : rien n'est
   * affiche ici, pas meme pour soi — le ping apparait a l'annonce du salon,
   * pour qu'un ping refuse n'existe chez personne.
   */
  sendPing(intent: number, x: number, y: number): void {
    this.#ws?.send(encodePing(intent, x, y));
  }

  /** Pings recus depuis la connexion : l'audio en deduit quand sonner. */
  get pingCount(): number {
    return this.#pingCount;
  }

  /** L'etalage courant est-il un coffre ? Fige au `LEVEL_UP` qui l'annonce. */
  get draftIsChest(): boolean {
    return this.#draftIsChest;
  }

  /** Ordres de porteur recus depuis la connexion : l'audio en deduit quand sonner. */
  get porteurCount(): number {
    return this.#porteurCount;
  }

  /** Le bandeau du porteur est-il allume (`PORTEUR_BANNER_MS` apres l'annonce) ? */
  get porteurBannerOn(): boolean {
    return performance.now() - this.#porteurAnnouncedMs < PORTEUR_BANNER_MS;
  }

  /**
   * Position du porteur dans la horde DU CLIENT, `null` s'il n'est pas, ou
   * plus, dans la horde. Un `slotOf` par appel : le meme balayage que la barre
   * du boss, une fois par image.
   */
  get porteur(): { x: number; y: number } | null {
    if (this.#porteurId === null) {
      return null;
    }
    const slot = this.horde.slotOf(this.#porteurId);
    if (slot < 0) {
      return null;
    }
    return { x: this.horde.x[slot] ?? 0, y: this.horde.y[slot] ?? 0 };
  }

  /** L'etalage courant est-il un etalage d'evenement (etape 14) ? Fige au `LEVEL_UP`. */
  get draftIsEvent(): boolean {
    return this.#draftIsEvent;
  }

  /** `EVENT_START` recus depuis la connexion (etape 14). */
  get eventCount(): number {
    return this.#eventCount;
  }

  /** Comment l'evenement s'est termine, pendant `EVENT_BANNER_MS`, sinon `null`. */
  get eventResult(): { text: string; success: boolean } | null {
    const b = this.#eventResult;
    return b !== null && performance.now() - b.atMs < EVENT_BANNER_MS
      ? { text: b.text, success: b.success }
      : null;
  }

  /** Les joueurs a terre, et leur tombe. */
  /** Le tick ou le monastere resservira ; passe, il est pret. */
  sanctuaryReadyTick = 0;

  get downed(): ReadonlyMap<number, Grave> {
    return this.#downed;
  }

  /** L'evenement en cours (etape 14), ou `null`. */
  get event(): EventView | null {
    const ev = this.#event;
    if (ev === null) {
      return null;
    }
    const now = performance.now();
    const porteur = ev.kind === EVENT_KIND.RELIQUE || ev.kind === EVENT_KIND.NOIR;
    const carrierId = porteur ? ev.clock.at(this.#lastHordeTick) : 0;
    const vue: EventView = {
      kind: ev.kind,
      points: ev.points,
      progress: ev.progress,
      secondsLeft: Math.max(0, ev.deadline - this.#pingClock) / TICK_HZ,
      cart: ev.kind === EVENT_KIND.CONVOI ? this.#cartAt(ev, now) : null,
      cartHp: ev.cartHp,
      solo: ev.solo,
      carrierId,
      relic: ev.kind === EVENT_KIND.RELIQUE && carrierId === 0 ? this.#cartAt(ev, now) : null,
      startedAtMs: ev.startedAtMs,
      targets: [],
    };
    vue.targets = eventTargets(
      vue,
      this.horde,
      this.#buffer.latest()?.players ?? [],
      this.#localId,
    );
    return vue;
  }

  /** Intention du dernier ping recu, `-1` si aucun. */
  get lastPingIntent(): number {
    return this.#lastPingIntent;
  }

  /** La classe du joueur local, ou `null` (arrive en cours de partie, sans salle d'attente). */
  get localClassId(): number | null {
    return this.#localClassId;
  }

  /** Les joueurs de la partie, pour qui veut lire leurs inventaires (l'etal, la roue). */
  get playerIds(): readonly number[] {
    return [...this.#classes.keys()];
  }

  /** Qui est dans le salon et sa classe, du `LOBBY` ou du `RESYNC` (etape 18). */
  get roster(): readonly { playerId: number; classId: number }[] {
    return [...this.#classes].map(([playerId, classId]) => ({ playerId, classId }));
  }

  /**
   * La classe d'un joueur, pour son portrait (bandeau du gagnant de
   * l'etalage) ; `undefined` s'il est inconnu. Avant le `WELCOME`, le dernier
   * `LOBBY` fait foi.
   */
  classOf(playerId: number): number | undefined {
    return (
      this.#classes.get(playerId) ??
      this.#lobby?.players.find((p) => p.playerId === playerId)?.classId
    );
  }

  /** Ce joueur est-il en grace (etape 18) ? */
  isAbsent(playerId: number): boolean {
    return this.#absent.has(playerId);
  }

  /**
   * Ticks avant que le verbe local soit de nouveau pret, `0` s'il l'est. Derive
   * de la DERNIERE annonce recue et de la recharge partagee : zero octet par
   * tick.
   */
  get abilityCooldownTicks(): number {
    const classe = this.#localClassId === null ? undefined : classOf(this.#localClassId);
    if (!classe) {
      return 0;
    }
    const pret = this.#lastAbilityTick + ABILITY_COOLDOWN_TICKS[classe.verb];
    return Math.max(0, pret - this.hordeTick);
  }

  /** Leurres annonces trop tard pour l'anneau, plantes au present (diagnostic). */
  get lateDecoys(): number {
    return this.#lateDecoys;
  }

  /**
   * Un verbe ANNONCE par le salon. Le client derive ensuite son effet de
   * l'annonce et de son tick, jamais d'un etat envoye :
   * - **Appat** : un leurre a planter, par rejeu (`#applyDecoy`) ;
   * - **Relais** : si c'est le joueur local, la prediction se RECALE sur la
   *   destination, sans lissage — sinon chaque snapshot rattraperait une
   *   position d'un bout a l'autre de la carte (`PredictedPlayer.teleport`) ;
   * - **Amorce** : rien ici, sa zone arrive deja par `ZONE` ;
   * - tous : gardes pour le rendu (`abilityEvents`) et, pour le joueur local,
   *   la recharge.
   */
  #onAbilityUsed(msg: AbilityUsedMessage): void {
    const used: AbilityUsed = {
      tick: msg.tick,
      playerId: msg.playerId,
      verb: msg.verb,
      x: msg.x,
      y: msg.y,
      targetId: msg.targetId,
    };
    this.abilityEvents.push(used);
    while (
      this.abilityEvents.length > 0 &&
      msg.tick - (this.abilityEvents[0]?.tick ?? msg.tick) > ABILITY_EVENT_MEMORY_TICKS
    ) {
      this.abilityEvents.shift();
    }
    if (msg.playerId === this.#localId) {
      this.#lastAbilityTick = msg.tick;
    }
    if (msg.verb === VERB_IDS.appat) {
      this.#pendingDecoys.push({
        playerId: msg.playerId,
        x: msg.x,
        y: msg.y,
        bornTick: msg.tick,
      });
    }
    if (msg.verb === VERB_IDS.relais && msg.playerId === this.#localId) {
      this.#local?.teleport(msg.x, msg.y);
    }
  }

  #onPingShown(msg: PingShownMessage): void {
    this.pings.set(msg.playerId, {
      playerId: msg.playerId,
      intent: msg.intent,
      x: msg.x,
      y: msg.y,
      // `pingClock`, pas `hordeTick` : voir l'accesseur.
      tick: this.pingClock,
    });
    this.#pingCount += 1;
    this.#lastPingIntent = msg.intent;
  }

  /**
   * Les trois messages d'evenement (etape 14), lus A LA RECEPTION : ils ne
   * touchent pas la simulation, rien a rejouer.
   */
  #onEvent(msg: EventMessage): void {
    const now = performance.now();
    if (msg.type === MSG.EVENT_START) {
      this.#endedRelic = null;
      const depart = msg.points[0] ?? { x: 0, y: 0 };
      this.#event = {
        kind: msg.kind,
        points: msg.points,
        // Une DUREE, posee sur `pingClock` : elle dort exactement quand
        // l'evenement dort au serveur.
        deadline: this.#pingClock + msg.durationTicks,
        progress: 0,
        cartFrom: depart,
        cartTo: depart,
        cartAtMs: now,
        cartHp: 1,
        solo: msg.solo,
        startedAtMs: now,
        clock: new CarrierClock(),
      };
      this.#eventCount++;
      this.#eventResult = null;
      return;
    }
    if (msg.type === MSG.EVENT_STATE) {
      const ev = this.#event;
      // Arrive en cours d'evenement : sans depart, rien a montrer (§10).
      if (ev === null) {
        return;
      }
      ev.progress = msg.progress / 255;
      ev.cartFrom = this.#cartAt(ev, now);
      ev.cartTo = { x: msg.cartX, y: msg.cartY };
      ev.cartAtMs = now;
      // L'octet d'etat se lit selon le genre (§7.2) : PV du chariot ou du
      // totem, porteur de relique ou de lanterne — ce dernier ATTEND sa date.
      if (ev.kind === EVENT_KIND.RELIQUE || ev.kind === EVENT_KIND.NOIR) {
        ev.clock.heard(msg.cartHp);
      } else {
        ev.cartHp = msg.cartHp / 255;
      }
      return;
    }
    // Relique encore portee : une liberation comme une autre, datee au
    // SNAPSHOT qui suit (meme envoi).
    if (this.#event?.kind === EVENT_KIND.RELIQUE && this.#event.clock.carrier !== 0) {
      this.#event.clock.heard(0);
      this.#endedRelic = this.#event.clock;
    }
    // ⚠️ Le genre est lu AVANT d'effacer le miroir : le bandeau en depend.
    const kind = this.#event?.kind ?? null;
    this.#event = null;
    // ⚠️ Compte meme sans depart vu (ecart n° 12 du plan) : l'`EVENT_END`
    // suffit a nommer l'etalage qui suit.
    if (msg.outcome === EVENT_OUTCOME.REUSSI) {
      this.#eventDraftsOwed++;
    }
    this.#eventResult = {
      text: eventEndBanner(kind, msg.outcome),
      success: msg.outcome === EVENT_OUTCOME.REUSSI,
      atMs: now,
    };
  }

  /** Le chariot a l'instant `now`, entre ses deux derniers etats connus. */
  #cartAt(ev: EventMirror, now: number): { x: number; y: number } {
    const t = Math.min(1, Math.max(0, (now - ev.cartAtMs) / CART_LERP_MS));
    return {
      x: ev.cartFrom.x + (ev.cartTo.x - ev.cartFrom.x) * t,
      y: ev.cartFrom.y + (ev.cartTo.y - ev.cartFrom.y) * t,
    };
  }

  connect(): void {
    this.#setStatus('connecting');
    const ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';
    this.#ws = ws;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.#onVisibility);
    }

    ws.addEventListener('open', () => {
      // Le PREMIER octet que ce client envoie, toujours — avant le moindre
      // INPUT, parce que le serveur n'attribue pas de slot avant.
      if (this.accountToken) {
        ws.send(encodeHello(this.accountToken));
      }
      this.#nameSent = false;
      this.#setStatus('open');
      // Cadence d'envoi, pas cadence de simulation : un peu de gigue ici n'a
      // aucune consequence, le serveur horodate par son propre tick.
      this.#inputTimer = setInterval(() => {
        this.#sendInput();
      }, 1000 / INPUT_HZ);
    });

    ws.addEventListener('message', (event: MessageEvent<ArrayBuffer>) => {
      this.#onFrame(event.data);
    });

    ws.addEventListener('close', (event: CloseEvent) => {
      this.disconnect(event.code);
    });
  }

  disconnect(code?: number): void {
    if (this.#inputTimer !== null) {
      clearInterval(this.#inputTimer);
      this.#inputTimer = null;
    }
    this.#ws?.close();
    this.#ws = null;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.#onVisibility);
    }
    this.#setStatus('closed', code);
  }

  /**
   * Une image de rendu. `now` est l'horloge du navigateur, `dt` le temps ecoule
   * depuis l'image precedente, en secondes.
   */
  update(now: number, dt: number): RenderState {
    const axes = this.readInput();
    // ⚠️ **La prediction locale honore le gel** (etalage ou portail), comme `Room.step` :
    // sinon le personnage avancerait en local puis serait ramene en arriere
    // par le snapshot suivant.
    //
    // Le tick de reference est celui de la horde, c'est-a-dire le tick SERVEUR
    // recale en continu : les bornes du gel sont datees dans ce repere par
    // `LEVEL_UP`, `PORTAL_OPEN`, `DRAFT_RESULT` et `PORTAL_RESULT` (`#freezeFrom`,
    // `#thawAt`), jamais dans un tick local.
    //
    // ⚠️ **La vitesse vient de l'inventaire ET du compte** : voir `#localSpeed`.
    this.#local?.predict(
      axes.x,
      axes.y,
      dt,
      this.#movementScale(this.#lastHordeTick),
      this.#localSpeed(),
    );

    // Visee locale, lue puis QUANTIFIEE une seule fois pour tout l'appel (voir
    // `#localAim`). La mise a l'echelle par 127 avant `quantizeAxis` reproduit
    // exactement ce que `#sendInput` envoie : `#fireWeapons` ne tire jamais
    // avec plus de precision que ce que le serveur recoit.
    const aim = this.readAim();
    this.#localAim = { x: quantizeAxis(aim.x * 127), y: quantizeAxis(aim.y * 127) };

    // La horde avance au **pas fixe** du serveur, pas au rythme des images :
    // deux clients a 60 et 144 fps appliqueraient sinon des suites de `dt`
    // differentes, et la derive serait proportionnelle au temps de vie.
    const STEP = 1 / TICK_HZ;
    this.#hordeAcc += dt;
    let steps = 0;
    const hordeTickAvant = this.#lastHordeTick;
    while (this.#hordeAcc >= STEP && steps < 5) {
      this.#advanceHorde(STEP, now);
      this.#hordeAcc -= STEP;
      steps++;
    }
    if (steps === 5) {
      this.#hordeAcc = 0;
    }
    // ⚠️ `pingClock` se mesure ICI, une fois par appel, jamais dans
    // `#advanceHorde` ni le rejeu (`#replayTick`), qui repasse sur des ticks
    // deja avances. `#onFrame` ne s'execute jamais depuis `update()` (handler
    // WebSocket), donc `isFrozen` est stable sur toute la boucle ci-dessus.
    if (!this.isFrozen) {
      this.#pingClock += this.#lastHordeTick - hordeTickAvant;
    }

    const players = this.#buffer.sample(now);
    const local = this.#local;
    if (local && this.#localId !== null) {
      const index = players.findIndex((p) => p.id === this.#localId);
      const predicted = {
        id: this.#localId,
        x: local.renderX,
        y: local.renderY,
        hp: this.#localHp,
        aimX: this.#localAim.x,
        aimY: this.#localAim.y,
        pickupRadius: this.#localPickupRadius,
        shield: this.#localShield,
      };
      if (index >= 0) {
        players[index] = predicted;
      } else {
        players.push(predicted);
      }
    }

    // ⚠️ **Apres `players`, jamais avant, et jamais depuis `#advanceHorde`.**
    // La capture compare les positions DESSINEES (predite pour soi,
    // interpolees pour les autres), celles qui portent l'orbe a l'ecran, une
    // fois par image quel que soit le nombre de pas de horde.
    this.orbFlights.expire(now);
    this.orbs.capture(players, this.orbFlights, now);

    return {
      localId: this.#localId,
      xp: this.#teamXp,
      synergy: this.#teamSynergy,
      players,
      classes: this.#classes,
      absent: this.#absent,
      dashes: this.#dashes,
      nameOf: (id) => this.nameOf(id),
    };
  }

  /**
   * Vitesse de deplacement du joueur local — meme formule que `Room.step`
   * (`moveSpeedOf`), pas une approximation.
   *
   * ⚠️ **Base, cartes, achats.** Un terme omis fait avancer la prediction moins
   * vite que l'autorite, et chaque snapshot ramene le joueur en arriere (voir
   * `PredictedPlayer.predict`).
   *
   * Sans WELCOME, pas d'inventaire, mais les bonus de compte sont connus des
   * la construction.
   */
  #localSpeed(): number {
    if (this.#localId === null) {
      return PLAYER_SPEED + this.accountBonuses.speed;
    }
    // Le sol gele par un boss multiplie la vitesse ENTIERE, comme `Room.step`.
    const speed =
      moveSpeedOf(this.loadoutOf(this.#localId), this.accountBonuses.speed) *
      frostFactorAt(
        this.#bossCharge,
        this.#local?.simX ?? 0,
        this.#local?.simY ?? 0,
        this.#lastHordeTick,
      );
    // Etape 16 : porteur de relique, au tick de horde courant. Le facteur
    // multiplie la vitesse ENTIERE, comme `Room.step` ; la rampe (`scale`)
    // reste a part. Une date en retard coute au plus ~3,5 px par snapshot,
    // que la reconciliation eteint (§8.2) : on la tolere, on ne la previent pas.
    const ev = this.#event;
    return ev !== null && this.#relicCarrierAt(this.#lastHordeTick) === this.#localId
      ? speed * relicSpeedFactor(ev.solo)
      : speed;
  }

  #sendInput(): void {
    const ws = this.#ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return;
    }
    const axes = this.readInput();
    // `encodeInput` applique `quantizeAxis`, la meme fonction que `update()`
    // pour `#localAim` : tir local et entree envoyee partagent la meme
    // quantification, meme lus a des instants differents.
    const aim = this.readAim();
    this.#seq = (this.#seq + 1) & 0xffff;
    ws.send(encodeInput(this.#seq, axes.x * 127, axes.y * 127, aim.x * 127, aim.y * 127));
  }

  #onFrame(data: ArrayBuffer): void {
    const msg = decode(data);

    if (msg.type === MSG.WELCOME) {
      this.#flushName();
      this.#localId = msg.playerId;
      // Le tick du salon est ABSOLU et grandit pendant toute sa vie. Sans cet
      // alignement, `spawnTick - tickLocal` serait negatif pour tout joueur qui
      // rejoint apres le premier, le rattrapage ne s'executerait jamais, et le
      // rafraichissement du champ serait dephase de facon permanente par
      // rapport au serveur.
      this.#lastHordeTick = msg.tick;
      this.sanctuaryReadyTick = 0;
      // Le client **regenere** la carte depuis la graine, il ne la recoit pas :
      // envoyer 8 836 cellules couterait plus cher que tout le protocole.
      const probe = new FlowField(MAP_SIZE, FLOWFIELD_CELL);
      const world = generateWorld(msg.mapSeed, probe.cols, probe.rows);
      const mask = world.blocked;
      this.#fields = Array.from({ length: MAX_PLAYERS }, () => {
        const f = new FlowField(MAP_SIZE, FLOWFIELD_CELL);
        applyObstacles(f, mask, world.walls);
        return f;
      });
      // Les armes de depart choisies en salle d'attente : `Room.join` les a
      // posees dans chaque `Loadout` au meme instant que ce WELCOME.
      for (const p of this.#lobby?.players ?? []) {
        // Sans choix, la dague (`loadoutOf` la pose) ; une arme choisie la
        // remplace — meme regle que `Room.join`.
        if (p.weaponId !== NO_WEAPON) {
          const choisi = new Loadout();
          choisi.addWeapon(p.weaponId);
          this.#loadouts.set(p.playerId, choisi);
        }
        this.#classes.set(p.playerId, p.classId);
        this.#shotBonuses.set(p.playerId, p.bonuses ?? NO_SHOT_BONUS);
        if (p.playerId === msg.playerId) {
          this.#localClassId = p.classId;
          const pick = this.#lastPick;
          this.lateChoice =
            pick && (pick.weaponId !== p.weaponId || pick.classId !== p.classId)
              ? { weaponId: p.weaponId, classId: p.classId }
              : null;
        }
      }
      // Meme `mask` et meme geometrie que `#fields` : le rendu dessine les
      // obstacles que la simulation evite.
      this.#moveMap = {
        mask,
        walls: world.walls,
        cols: probe.cols,
        rows: probe.rows,
        cellSize: probe.cellSize,
      };
      // Une falaise arrete les tirs, comme chez le serveur.
      applyObstacles(probe, mask, world.walls);
      this.projectiles.terrain = probe;
      this.shots.terrain = probe;
      this.onMapReady({ ...this.#moveMap, world });
      return;
    }
    if (msg.type === MSG.LOBBY) {
      this.#lobby = msg;
      this.#flushName();
      this.#setNames(msg.players.map((p) => ({ id: p.playerId, name: p.name })));
      this.onLobby(msg);
      return;
    }
    if (msg.type === MSG.PRESENCE) {
      if (msg.present) {
        this.#absent.delete(msg.playerId);
      } else {
        this.#absent.add(msg.playerId);
      }
      return;
    }
    if (msg.type === MSG.DOWNED) {
      this.#downed.clear();
      for (const g of msg.graves) {
        this.#downed.set(g.id, g);
      }
      return;
    }
    if (msg.type === MSG.SANCTUARY) {
      this.sanctuaryReadyTick = msg.readyTick;
      return;
    }
    if (msg.type === MSG.RESYNC) {
      this.#onResync(msg);
      return;
    }
    if (msg.type === MSG.WAVE_ORDER) {
      this.#pendingOrders.push(msg);
      // Des squelettes nes sur place : le necromancien vient de relever des
      // morts (`Room#afterDeaths`). Le sort se joue la, sans octet de plus.
      if (msg.formation === FORMATION.POINT && msg.archetype === archetypeIdOf(NECRO_CHILD)) {
        this.blastFlashes.push({
          x: msg.anchorX,
          y: msg.anchorY,
          bornMs: performance.now(),
          kind: 'releve',
        });
      }
      // Le porteur se reconnait a son archetype, comme le releve du
      // necromancien juste au-dessus. Annonce a la RECEPTION.
      if (msg.archetype === PORTEUR_ARCHETYPE) {
        this.#porteurId = entityIdOf(msg.waveId, 0);
        this.#porteurCount++;
        this.#porteurAnnouncedMs = performance.now();
      }
      return;
    }
    if (msg.type === MSG.DEATHS) {
      // Comme les ordres de vague : le gestionnaire ne fait QU'empiler,
      // l'application (restauration, rejeu) a lieu dans `#advanceHorde`, au
      // tick local qui vient d'etre simule — voir `#replayLate`.
      this.#pendingDeaths.push({ tick: msg.tick, ids: msg.ids });
      // Lu A LA RECEPTION, sur les identites du message — sans
      // attendre que le rejeu l'applique. Le `LEVEL_UP` qui suit est le coffre.
      if (this.#porteurId !== null && msg.ids.includes(this.#porteurId)) {
        this.#chestsOwed++;
        this.#porteurId = null;
      }
      return;
    }
    if (msg.type === MSG.ZONE) {
      // Meme discipline que les morts : empiler ici, appliquer (et rejouer) au
      // tick local deja simule — voir `#applyZone`.
      this.#pendingZones.push(msg);
      return;
    }
    if (msg.type === MSG.ABILITY_USED) {
      this.#onAbilityUsed(msg);
      return;
    }
    if (msg.type === MSG.DASHED) {
      if (msg.playerId === this.#localId) {
        this.#local?.dashAccepted();
      } else {
        // Un allie se dessine avec ce retard : sa trainee aussi.
        this.#dashes.set(msg.playerId, performance.now() + INTERP_DELAY_MS);
      }
      return;
    }
    if (msg.type === MSG.PING_SHOWN) {
      this.#onPingShown(msg);
      return;
    }
    if (
      msg.type === MSG.EVENT_START ||
      msg.type === MSG.EVENT_STATE ||
      msg.type === MSG.EVENT_END
    ) {
      this.#onEvent(msg);
      return;
    }
    if (msg.type === MSG.BOSS_CHARGE) {
      // Meme discipline que les zones et les morts : empiler ici, appliquer (et
      // rejouer) au tick local deja simule — voir `#applyBossCharge`. Une
      // charge DEPLACE le boss : elle doit prendre effet au tick que le serveur
      // a date, quitte a rejouer, jamais a la reception.
      this.#pendingCharges.push(msg);
      return;
    }
    if (msg.type === MSG.REACTION) {
      // ⚠️ **Applique A LA RECEPTION, pas au tick date**, a l'oppose de `ZONE` :
      // une zone RALENTIT, donc touche le deplacement ; un flash de reaction ne
      // fait que se voir, et quelques dizaines de millisecondes de retard ne se
      // voient pas.
      //
      // ⚠️ **Le client ne rejoue rien et ne tue personne ici** : les morts de
      // la reaction arrivent par `DEATHS`, sans chemin de mort parallele.
      this.reactionFlashes.spawn(msg.x, msg.y, msg.pair, msg.synergyCharge, performance.now());
      this.#reactionCount++;
      this.reactionTally.set(msg.pair, (this.reactionTally.get(msg.pair) ?? 0) + 1);
      this.lastReaction = { pair: msg.pair, atMs: performance.now() };
      return;
    }
    if (msg.type === MSG.PICKUPS) {
      // Pur retrait derive : aucune position ni existence d'orbe ne transite,
      // seules les identites ramassees le font (voir `DerivedOrbs`).
      this.orbs.remove(msg.ids);
      return;
    }
    if (msg.type === MSG.LEVEL_UP) {
      // ⚠️ `msg.tick` est le tick auquel le gel PREND EFFET, pas celui de
      // l'emission (voir `LevelUpMessage`) : geler a la reception ferait geler
      // chaque client a un tick different selon sa latence, et le gel
      // deviendrait une source de divergence au lieu d'une pause commune.
      // Gel d'une duree INCONNUE : il commence au tick date, et ne finira que
      // quand `DRAFT_RESULT` l'annoncera. D'ici la, les deux bornes hautes sont
      // repoussees a l'infini plutot que devinees.
      this.#freezeFrom(msg.tick, false);
      // Contrairement au gel, le niveau affiche au HUD peut se mettre a jour
      // des la reception : ce n'est pas une simulation partagee qui doit
      // diverger identiquement des deux cotes, seulement un chiffre a
      // afficher.
      this.#level = msg.level;
      // Etape 11 : un coffre du est TOUJOURS le premier `LEVEL_UP` qui suit la
      // mort du porteur — le salon l'ouvre avant tout niveau. Etape 14 : puis
      // un etalage d'evenement, avant tout niveau. Meme priorite que le salon.
      this.#draftIsChest = this.#chestsOwed > 0;
      if (this.#draftIsChest) {
        this.#chestsOwed--;
      }
      this.#draftIsEvent = !this.#draftIsChest && this.#eventDraftsOwed > 0;
      if (this.#draftIsEvent) {
        this.#eventDraftsOwed--;
      }
      return;
    }

    if (msg.type === MSG.DRAFT_OPEN) {
      this.#draftCards = msg.cards;
      this.#draftDeadlineTick = msg.deadlineTick;
      this.#draftOutcomes = [];
      this.#draftSettled = false;
      // ⚠️ Un etalage neuf : personne n'a encore pose. Le serveur cesse aussi
      // de diffuser les jetons du tour precedent (voir `Draft#step`), mais
      // l'invariant tient ici et pas seulement la-bas — un client ne doit
      // jamais afficher un jeton qui appartient a une negociation revolue.
      this.#draftIntents = new Map();
      return;
    }

    if (msg.type === MSG.DRAFT_INTENTS) {
      this.#draftIntents = new Map(msg.intents.map((i) => [i.playerId, i.cardIndex]));
      return;
    }

    if (msg.type === MSG.DRAFT_RESULT) {
      // ⚠️ AVANT de vider `#draftCards` plus bas : les issues designent les
      // cartes par leur INDICE dans l'etalage courant, et l'etalage est la
      // seule chose qui dise ce que cet indice contient.
      this.#applyDraftOutcomes(msg.outcomes);
      this.#draftOutcomes = msg.outcomes;
      this.#draftIntents = new Map();
      this.#draftDeadlineTick = msg.deadlineTick;
      // ⚠️ **C'est ICI que le client apprend la fin du gel**, et nulle part
      // ailleurs. Il ne peut pas la deduire : la fenetre dure jusqu'a ce que
      // tout le monde ait pose son jeton, et en solo elle se ferme au clic.
      //
      // ⚠️ **L'etalage n'est PAS vide ici** : les issues designent les cartes
      // par leur INDICE dans l'etalage, et l'ecran en a besoin pour jouer la
      // revelation.
      //
      // C'est `draftSettled` qui dit « la negociation est finie », et c'est
      // l'ecran qui decide quand il arrete de dessiner. Le prochain
      // `DRAFT_OPEN` remplace l'etalage.
      this.#draftSettled = true;
      this.#thawAt(msg.deadlineTick);
      return;
    }
    if (msg.type === MSG.PORTAL_OPEN) {
      this.#portalDeadlineTick = msg.deadlineTick;
      // ⚠️ **Le multiplicateur est LU, jamais recalcule.** Le client ne compte
      // pas les portails et ne code rien en dur : il prend le chiffre que le
      // serveur applique. Voir `#portalMultiplier`.
      this.#portalMultiplier = msg.multiplier;
      // ⚠️ Un portail neuf : personne n'a encore vote, et le verdict du palier
      // precedent ne doit pas rester affiche.
      this.#portalVotes = new Map();
      this.#portalDecision = null;
      // Fenetre de duree INCONNUE, jusqu'a `PORTAL_RESULT` : voir
      // `#portalCloseTick`.
      this.#portalCloseTick = Number.MAX_SAFE_INTEGER;
      // Etape 17 : le portail GELE le monde. Le salon l'ouvre dans le pas de T
      // (`deadlineTick = T + PORTAL_WINDOW_TICKS`), apres que le monde a tourne :
      // le premier tick gele est T + 1. Duree inconnue, comme un etalage.
      this.#freezeFrom(msg.deadlineTick - PORTAL_WINDOW_TICKS + 1, true);
      // L'etalage d'avant survit a sa fermeture pour sa revelation, et
      // `DraftScreen` le montre tant que `isFrozen` : sans ce vidage, il
      // reapparaitrait sous le portail. Aucun etalage n'est ouvert ici : un
      // etalage gele le monde, aucune vague ne sort.
      this.#draftCards = [];
      return;
    }

    if (msg.type === MSG.VOTES) {
      // ⚠️ **Les abstentions passent telles quelles** : voir `#portalVotes`.
      this.#portalVotes = new Map(msg.votes.map((v) => [v.playerId, v.choice]));
      return;
    }

    if (msg.type === MSG.PORTAL_RESULT) {
      this.#portalDecision = msg.decision;
      this.#portalGold = msg.gold;
      // ⚠️ **`msg.effectTick` est le tick d'EFFET, pas celui de la
      // reception** : voir `#portalCloseTick`.
      this.#portalCloseTick = msg.effectTick;
      // Etape 17 : « rester » reprend comme apres un etalage, le tick du verdict
      // encore gele. « Partir » ne reprend rien : le salon a fini la run.
      if (msg.decision === VOTE_CHOICE.STAY) {
        this.#thawAt(msg.effectTick);
      }
      return;
    }

    if (msg.type === MSG.RUN_OVER) {
      // Une seule fois par salon : `Room` ne met `RUN_OVER` en file qu'une
      // fois (`#runOver`).
      // Etape 14 : la fin de run l'emporte sans message (§2.4).
      this.#event = null;
      this.#endedRelic = null;
      this.onRunOver({ survivedTicks: msg.survivedTicks, level: msg.level, kills: msg.kills });
      return;
    }
    if (msg.type !== MSG.SNAPSHOT) {
      return;
    }

    this.#buffer.push(msg, performance.now());

    // Recalage continu : sans lui, le compteur reste calé
    // sur le retard du WELCOME pour toute la vie de la connexion, et un
    // onglet remis au premier plan après une pause ne rattrape jamais les pas
    // perdus. Voir `HORDE_TICK_LAG_TOLERANCE`.
    if (msg.tick - this.#lastHordeTick > HORDE_TICK_LAG_TOLERANCE) {
      // Etape 17b : un saut plus long que l'anneau (onglet cache) le laisse
      // tenir des ticks perimes ; un retard date de l'un d'eux rejouerait
      // jusqu'au present, des centaines de pas dans une image. Oublies : ces
      // retards prennent le chemin degrade, compte (`#replayLate`).
      if (msg.tick - this.#lastHordeTick >= ROLLBACK_DEPTH_TICKS) {
        this.#hordeHistory.clear();
      }
      // Les pas sautes manquent a la horde : a rejouer, comme un champ perime.
      this.#staleFrom = Math.min(this.#staleFrom, this.#lastHordeTick);
      this.#lastHordeTick = msg.tick;
    }
    // Etape 16 : l'EVENT_STATE d'un changement de porteur est parti juste
    // avant CE snapshot (meme envoi) : il vaut a partir de msg.tick + 1.
    this.#dateCarrier(msg.tick, msg.players);
    // Etape 17b : CHAQUE snapshot entre a l'historique, a son arrivee, sous le
    // tick SERVEUR de ses positions — jamais le seul dernier de l'image : deux
    // snapshots recus ensemble laisseraient un trou que `delayed()` comblerait
    // par une autre ligne qu'au salon. Non gate par le gel : le salon
    // enregistre aussi chaque tick gele (`Room#recordHistory`).
    //
    // Les vivants PRESENTS, comme `Room#recordHistory` (un mort n'est pas une
    // cible, un absent non plus — etape 18), filtres a la reception : un
    // `PRESENCE` recu apres ce snapshot ne retouche pas un tick que le salon a
    // enregistre sans lui. Le meme ordre que le serveur, et les identifiants
    // avec : un leurre retrouve son lanceur par son id (`shared/decoys.ts`).
    const presents = msg.players.filter((p) => p.hp > 0 && !this.#absent.has(p.id));
    this.#history.record(
      msg.tick,
      presents.map((p) => p.x),
      presents.map((p) => p.y),
      presents.map((p) => p.id),
    );

    // Donnees d'EQUIPE, dans l'en-tete du snapshot et pas dans un bloc
    // joueur : lues AVANT le `return` ci-dessous, meme quand `mine` est
    // introuvable.
    this.#teamXp = msg.xp;
    this.#teamSynergy = msg.synergy;
    this.#teamGold = msg.gold;
    this.#boss = trackBoss(this.#boss, msg.boss);
    // `DOWNED` ne part plus une fois le dernier releve : c'est ici qu'on l'apprend.
    for (const id of this.#downed.keys()) {
      if ((msg.players.find((p) => p.id === id)?.hp ?? 1) > 0) {
        this.#downed.delete(id);
      }
    }

    const mine =
      this.#localId === null ? undefined : msg.players.find((p) => p.id === this.#localId);
    if (!mine) {
      return;
    }
    // Pas predit, contrairement a la position : on prend simplement la
    // derniere valeur connue du serveur.
    const releve = this.#localHp <= 0 && mine.hp > 0;
    this.#localHp = mine.hp;
    this.#localPickupRadius = mine.pickupRadius;
    this.#localShield = mine.shield;
    if (this.#local === null) {
      // Premier snapshot ou l'on se voit : on se pose la, sans adoucissement.
      this.#local = new PredictedPlayer(mine.x, mine.y, this.#moveMap);
      this.#local.guards = (x, y) => pushOutOfGuards(x, y, this.horde, CONTACT_RADIUS / 2);
    } else if (releve) {
      // Releve SUR sa tombe, peut-etre loin de son fantome : un saut, pas une derive.
      this.#local.teleport(mine.x, mine.y);
    } else {
      this.#local.reconcile(mine.x, mine.y);
    }
  }

  /**
   * Etape 18 : l'etat complet, une fois, a l'entree dans un salon lance. Il
   * REMPLIT un client neuf (la page s'est rechargee), il ne vide rien — sauf
   * les files datees `<= T`, deja dans l'instantane.
   *
   * ⚠️ **Pris au tick `T` apres les drains, avant le `SNAPSHOT(T)`** : la horde
   * repart de `T + 1`, et tout message date `<= T` recu avant lui est perime.
   */
  #onResync(msg: ResyncMessage): void {
    const T = msg.tick;
    this.#lastHordeTick = T + 1;
    this.#hordeAcc = 0;
    this.#level = msg.level;
    this.#kills = msg.kills;
    this.#chestsOwed = msg.chestsOwed;
    this.#eventDraftsOwed = msg.eventDraftsOwed;

    // Le gel : une fenetre ouverte gele pour une duree inconnue (comme
    // `LEVEL_UP` / `PORTAL_OPEN`) ; sinon le dernier gel fini date sa rampe.
    if (msg.draft || msg.portal) {
      this.#freezeStartTick = T;
      this.#freezeUntilTick = Number.MAX_SAFE_INTEGER;
      this.#resumeEndTick = Number.MAX_SAFE_INTEGER;
      this.#freezeIsPortal = msg.portal !== null;
    } else if (msg.freezeUntilTick >= 0) {
      this.#freezeStartTick = msg.freezeUntilTick;
      this.#freezeUntilTick = msg.freezeUntilTick;
      this.#resumeEndTick = msg.freezeUntilTick + LEVEL_RESUME_TICKS;
    }

    // Les inventaires, par l'API publique de `Loadout` : le meme chemin que les
    // cartes draftees, jamais un chemin d'ecriture prive.
    this.#absent.clear();
    for (const p of msg.players) {
      const loadout = new Loadout();
      const last = new Float64Array(WEAPONS.length).fill(Number.NEGATIVE_INFINITY);
      for (const w of p.weapons) {
        loadout.addWeapon(w.weaponId);
        w.upgrades.forEach((n, aspect) => {
          for (let k = 0; k < n; k++) {
            loadout.addWeapon(w.weaponId, aspect);
          }
        });
        last[w.weaponId] = w.lastFireTick;
      }
      p.passives.forEach((n, id) => {
        for (let k = 0; k < n; k++) {
          loadout.addPassive(id);
        }
      });
      this.#loadouts.set(p.id, loadout);
      this.#lastFireTick.set(p.id, last);
      this.#classes.set(p.id, p.classId);
      this.#shotBonuses.set(p.id, p.bonuses ?? NO_SHOT_BONUS);
      this.#setNames([p]);
      if (p.id === this.#localId) {
        this.#localClassId = p.classId;
      }
      if (p.absent) {
        this.#absent.add(p.id);
      }
    }

    // L'historique des positions : les enregistrements que le serveur a faits,
    // ticks geles compris (etape 17b, `Room#recordHistory`). Une ligne vide
    // (tous morts ou absents) est enregistree aussi, comme au pas vivant : le
    // salon l'a enregistree et `delayed` la rend. Seuls les ticks d'avant le
    // premier enregistrement du salon (`Room#step` enregistre des le tick 1)
    // sont sautes.
    msg.history.forEach((h, i) => {
      const t = T - msg.history.length + 1 + i;
      if (t > 0) {
        this.#history.record(t, h.x, h.y, h.ids);
      }
    });

    // Les champs : une fonction pure de (masque, cellule cible), donc les memes
    // que ceux du serveur sans qu'une cellule ne transite. Puis l'accuse : ces
    // `update` hors pas ne sont pas un rafraichissement intercale.
    const tx = msg.fieldTargets.map((t) => t.x);
    const ty = msg.fieldTargets.map((t) => t.y);
    for (let f = 0; f < tx.length && f < this.#fields.length; f++) {
      this.#fields[f]?.update(tx[f] ?? 0, ty[f] ?? 0);
    }
    this.#fieldInputs = [{ tick: T - (T % STEPS_PER_FIELD), x: tx, y: ty }];

    // La horde, en f32 : `restoreState` la pose au meme tick, aux memes
    // vitesses — derive 0,000 px par construction, comme l'anneau.
    this.#resyncState ??= makeHordeState(this.horde.capacity);
    const state = this.#resyncState;
    const h = msg.horde;
    state.count = h.count;
    state.x.fill(0).set(h.x);
    state.y.fill(0).set(h.y);
    state.vx.fill(0).set(h.vx);
    state.vy.fill(0).set(h.vy);
    state.archetype.fill(0).set(h.archetype);
    state.waveId.fill(0).set(h.waveId);
    state.indexInWave.fill(0).set(h.indexInWave);
    state.animPhase.fill(0).set(h.animPhase);
    state.targetField.fill(0).set(h.targetField);
    state.stopped.fill(0).set(h.stopped);
    state.fleeing.fill(0).set(h.fleeing);
    state.aimX = tx;
    state.aimY = ty;
    this.horde.restoreState(state);
    this.horde.acknowledgeFields(this.#fields);
    // L'anneau connait `T` : un message date `T + 1` en retard peut rejouer.
    // Etape 17b : et RIEN d'autre. Un onglet revenu (`RESYNC_REQUEST`) a pu
    // simuler au-dela de `T` avec sa horde perimee : un rejeu qui restaurerait
    // l'un de ces ticks la ressusciterait, et le journal (`#spawned`) referait
    // naitre des ordres deja dans l'instantane. Un gel note pour le rejeu
    // (`#freezeReplayFrom`) visait l'ancien anneau.
    this.#hordeHistory.clear();
    this.#hordeHistory.record(T, this.horde);
    this.#spawned.length = 0;
    this.#freezeReplayFrom = NO_REPLAY;
    this.#staleFrom = NO_REPLAY;
    this.#resyncWanted = false;
    this.#resyncLanded = this.#resyncPending;
    this.#resyncPending = false;

    this.#porteurId = null;
    for (let slot = 0; slot < this.horde.count; slot++) {
      if (this.horde.archetype[slot] === PORTEUR_ARCHETYPE) {
        this.#porteurId = this.horde.entityIdAt(slot);
        break;
      }
    }

    for (const z of msg.zones) {
      this.zones.spawn(z.kind, z.x, z.y, z.by, z.bornTick);
    }
    // Un client deja en jeu tient les siens : `spawn` les doublerait.
    this.orbs.remove([...this.orbs.id.subarray(0, this.orbs.count)]);
    for (const o of msg.orbs) {
      this.orbs.spawn(o.id, o.x, o.y, T);
    }
    this.#decoys = msg.decoys.map((d) => ({ ...d }));
    this.#bossCharge = msg.charge ? { ...msg.charge } : null;

    if (msg.draft) {
      this.#draftCards = msg.draft.cards.map((c) => ({ ...c }));
      this.#draftDeadlineTick = msg.draft.deadlineTick;
      this.#draftOutcomes = [];
      this.#draftSettled = false;
      this.#draftIntents = new Map();
      this.#draftIsChest = msg.draft.kind === 'chest';
      this.#draftIsEvent = msg.draft.kind === 'event';
    }
    if (msg.portal) {
      this.#portalDeadlineTick = msg.portal.deadlineTick;
      this.#portalMultiplier = msg.portal.multiplier;
      this.#portalVotes = new Map();
      this.#portalDecision = null;
      this.#portalCloseTick = Number.MAX_SAFE_INTEGER;
    }
    if (msg.event) {
      const e = msg.event;
      // Deja connu : pas de second bandeau ni de second son.
      if (this.#event?.kind !== e.kind) {
        this.#onEvent({
          type: MSG.EVENT_START,
          kind: e.kind,
          solo: e.solo,
          durationTicks: e.durationTicks,
          points: [...e.points],
        });
      }
      this.#onEvent({
        type: MSG.EVENT_STATE,
        progress: e.progress,
        cartX: e.cartX,
        cartY: e.cartY,
        cartHp: e.cartHp,
      });
      const ev = this.#event;
      if (ev) {
        // Le compte a rebours reprend ou le serveur en est.
        ev.deadline = this.#pingClock + e.durationTicks - e.elapsed;
        ev.cartFrom = ev.cartTo;
      }
    }

    // Tout ce qui est date `<= T` est dans l'instantane : une vague deja nee
    // renaitrait, une mort deja compactee tuerait un autre creneau. Etape 17b :
    // les ordres du futur aussi — le salon n'en draine qu'a `T + 1` (les
    // petits), qu'il a deja inseres dans sa horde a la fin de `T`.
    this.#pendingOrders.length = 0;
    this.#pendingDeaths.length = 0;
    this.#pendingZones.length = 0;
    this.#pendingCharges.length = 0;
    this.#pendingDecoys.length = 0;
    this.onResync();
  }

  /**
   * Range dans les inventaires les cartes que le serveur vient d'attribuer.
   *
   * ⚠️ **`OUTCOME.LOST` ne donne rien** : c'est le joueur qui visait une carte
   * qu'un autre a eue. Seuls `WON` (il l'a gagnee) et `AUTO` (le serveur a
   * tranche pour lui) attribuent. Traiter les trois pareil donnerait la carte
   * contestee a TOUS ses pretendants.
   *
   * La traduction elle-meme vit dans `shared/cards.ts` : c'est la MEME
   * fonction que `Room#grantCard` appelle, pas une seconde copie.
   */
  #applyDraftOutcomes(
    outcomes: readonly { playerId: number; cardIndex: number; outcome: number }[],
  ): void {
    for (const issue of outcomes) {
      if (issue.outcome === OUTCOME.LOST) {
        continue;
      }
      // Un indice qui ne designe aucune carte : le client a manque le
      // `DRAFT_OPEN` de ce tour (connexion en cours de draft).
      //
      // ⚠️ **Aucun test ne peut verrouiller cette garde** : le `catch` plus bas
      // absorberait son retrait. C'est `noUncheckedIndexedAccess` qui la tient
      // (la supprimer ne compile pas).
      const card: Card | undefined = this.#draftCards[issue.cardIndex];
      if (!card) {
        continue;
      }
      try {
        applyCardToLoadout(this.loadoutOf(issue.playerId), card);
      } catch {
        // Miroir incomplet d'un joueur DISTANT : un client qui rejoint un
        // salon en cours n'a jamais vu les `DRAFT_RESULT` d'avant sa
        // connexion, donc une montee de niveau peut porter sur une arme qu'il
        // ne lui connait pas. Purement cosmetique (le serveur arbitre seul), et
        // le sien reste exact.
      }
    }
  }

  /** `nowMs` est l'horloge murale du navigateur (`performance.now()`), portee par `update()` — voir `HitFlashes`. */
  #advanceHorde(dt: number, nowMs: number): void {
    if (this.#fields.length === 0) {
      return;
    }
    const tick = this.#lastHordeTick++;

    // ⚠️ LES ORDRES DE CE TICK NAISSENT ICI, EN PREMIER, avant le
    // rafraichissement du champ — l'ordre de `Room#step` (etape 17b). Ceux du
    // passe attendent le rejeu unique de fin de pas (`#replayLate`).
    this.#applyPendingOrders(tick, dt);

    // L'historique des joueurs s'enregistre a la reception (`#onFrame`).
    const snapshot = this.#buffer.latest();

    // Le rafraichissement du champ et le reciblage, eux, SONT gates par le
    // gel : le serveur ne les execute pas non plus pendant le gel (`Room.step`
    // revient avant d'y arriver). Sans ce garde, `targetField` se
    // desynchroniserait.
    if (tick > this.#untilAt(tick) && tick % STEPS_PER_FIELD === 0) {
      this.#feedFields(tick, true);
    }

    // Le mouvement de la horde est module par `#movementScale`, le facteur que
    // `Room.step` applique a son propre `dt` (a `0`, le pas ne deplace rien).
    // `tick` reste le tick ABSOLU, non mis a l'echelle : il decide la phase de
    // recalcul de trajectoire, qui ne doit jamais deraper au gre du gel.
    //
    // ⚠️ **Expirer AVANT d'avancer, comme `Room.step`**, mais
    // `ROLLBACK_DEPTH_TICKS` ticks EN RETARD : `HordeHistory` ne sauvegarde
    // pas les zones, et un rejeu doit retrouver celles qui vivaient encore.
    // Une zone gardee est inerte : c'est `ZoneField.slowsAt`, pas sa presence
    // dans le tableau, qui dit si elle agit.
    this.zones.expire(tick - ROLLBACK_DEPTH_TICKS);
    const scale = this.#movementScale(tick);
    // ⚠️ **La charge REMPLACE le deplacement du boss** : `Horde.step` l'applique
    // en dernier, apres l'avancement et la separation — sans quoi il avancerait
    // deux fois. Le client passe exactement la meme valeur que le serveur,
    // recue une fois puis derivee.
    this.horde.step(dt * scale, this.#fields, tick, this.zones, this.#bossCharge);
    // Les tirs des tireurs : meme derivation que le serveur, au tick PRESENT
    // seulement (voir `EnemyShots`). Un tir qui atteint un joueur du dernier
    // snapshot s'efface — les degats, eux, viennent du serveur.
    this.shots.onEnd = (shot) => this.shotFlashes.push({ shot, bornMs: nowMs });
    this.shots.step(this.horde, tick, dt * scale, this.#bossCharge);
    this.fuses.step(this.horde, dt * scale);
    this.shots.hits(this.#buffer.latest()?.players ?? [], CONTACT_RADIUS / 2);
    // Teinte elementaire, moitie « zones » — voir `#markInZones`. Place ici,
    // apres le deplacement, comme `Room.step` place `markInZones` apres avoir
    // avance sa horde.
    this.#markInZones(tick);

    // Tir, deplacement des projectiles, collision : miroir cosmetique de
    // `Room.step`, gate par le meme garde de gel que le champ. La rampe de
    // reprise (`scale`) ne ralentit QUE le deplacement des projectiles, jamais
    // le tir, comme `Room#movementScale`.
    //
    // ⚠️ Les projectiles ne sont PAS rejoues par `#replayTick` : leur position
    // ne depend pas de la horde, et les rejouer les ferait avancer deux fois.
    if (tick > this.#untilAt(tick)) {
      this.#anchorPlayers = snapshot?.players ?? [];
      this.#fireWeapons(tick, snapshot?.players ?? [], nowMs);
      this.#flashRetaliation(snapshot?.players ?? [], nowMs);
      this.#pulseGuards(tick, nowMs);
      this.#sweepOndes(tick, nowMs);
      this.#strikeFrappes(tick, nowMs);
      // Le miroir cosmetique du souffle de fin de course : la
      // grenade explose meme sans avoir percute personne, cote serveur — ici
      // on en dessine le flash, au meme endroit et au meme rayon.
      this.projectiles.step(
        dt * scale,
        (slot) => {
          const souffle = this.projectiles.blastRadiusAt(slot);
          if (souffle <= 0) {
            return;
          }
          this.hitFlashes.spawn(
            this.projectiles.x[slot] ?? 0,
            this.projectiles.y[slot] ?? 0,
            weaponOf(this.projectiles.weaponAt(slot)).look.tint,
            souffle,
            this.projectiles.damageAt(slot),
            nowMs,
          );
          this.#poisonAround(
            this.projectiles.x[slot] ?? 0,
            this.projectiles.y[slot] ?? 0,
            souffle,
            this.projectiles.venomAt(slot),
            tick,
          );
        },
        this.horde,
        this.#anchor,
      );
      // Collision purement cosmetique : `collide` ne lit `horde` qu'en
      // lecture (position, `slotOf`) et ne consomme que les propres
      // projectiles du client — jamais un degat, jamais un `kill`, qui serait
      // prononcer une mort que le serveur n'a pas prononcee.
      this.projectiles.collide(this.horde, (entityId, _damage, projectileSlot) => {
        const slot = this.horde.slotOf(entityId);
        if (slot < 0) {
          return;
        }
        // La teinte de l'arme qui touche : `weaponAt` est le champ purement
        // cosmetique de `Projectiles`.
        this.hitFlashes.spawn(
          this.horde.x[slot] ?? 0,
          this.horde.y[slot] ?? 0,
          weaponOf(this.projectiles.weaponAt(projectileSlot)).look.tint,
          // Le souffle, lu sur le PROJECTILE : c'est le rayon qui vient de
          // decider des morts, pas celui que la table porterait aujourd'hui.
          this.projectiles.blastRadiusAt(projectileSlot),
          // La puissance, lue sur le PROJECTILE comme le souffle et l'element
          // — jamais relue dans `WEAPONS`.
          this.projectiles.damageAt(projectileSlot),
          nowMs,
        );
        this.#hitCount++;
        // ⚠️ **Le chiffre dit ce que CE tir envoie**, critique compris — il est
        // derive du tir, donc le serveur arbitre exactement le meme (voir
        // `Projectiles.critAt`). L'armure et les flaques, elles, restent
        // serveur : voir le docbloc de `DamageNumbers`.
        const critique = this.projectiles.critAt(projectileSlot);
        // ⚠️ Lu ICI, avant le chiffre, et relu tel quel plus bas pour la
        // marque : une seule lecture du creneau, deux usages.
        const element = this.projectiles.elementAt(projectileSlot);
        this.damageNumbers.spawn(
          this.horde.x[slot] ?? 0,
          this.horde.y[slot] ?? 0,
          this.projectiles.damageAt(projectileSlot) *
            this.projectiles.critFactorAt(projectileSlot) *
            this.#touchFactor(projectileSlot, slot, tick),
          critique,
          element,
          nowMs,
        );
        // Le venin : le serveur seul en tire des degats (`Venins`) ; ici, de
        // quoi le VOIR — l'ennemi bouillonne de vert tant qu'il en porte.
        const venom = this.projectiles.venomAt(projectileSlot);
        const souffle = this.projectiles.blastRadiusAt(projectileSlot);
        if (souffle > 0) {
          this.#poisonAround(
            this.horde.x[slot] ?? 0,
            this.horde.y[slot] ?? 0,
            souffle,
            venom,
            tick,
          );
        } else {
          this.#poisonLocally(slot, venom, tick);
        }
        // Teinte elementaire, moitie « mes propres projectiles » — voir
        // `#markLocally`. Le test `element !== NEUTRE` recopie celui de
        // `resolveProjectileDamage` (back/src/combat.ts) : une arme neutre ne
        // marque rien, et surtout n'EFFACE pas la marque d'une autre.
        if (element !== ELEMENT.NEUTRE) {
          this.#markLocally(slot, element, this.projectiles.ownerAt(projectileSlot), tick);
          // La chaine est un EVENEMENT, pas un etat : semee ici, jamais
          // rederivee au dessin. Voir `#seedChainFlash`.
          if (element === ELEMENT.FOUDRE) {
            this.#seedChainFlash(slot, entityId, this.projectiles.chainAt(projectileSlot), nowMs);
          }
        }
      });
    }
    this.#bubblePoison(tick, nowMs);
    this.hitFlashes.expire(nowMs);
    this.damageNumbers.expire(nowMs);
    this.reactionFlashes.expire(nowMs);
    this.blastFlashes = this.blastFlashes.filter((b) => nowMs - b.bornMs < flashLifeMs(b));
    this.shotFlashes = this.shotFlashes.filter((s) => nowMs - s.bornMs < SHOT_FLASH_MS);
    this.chainFlashes.expire(nowMs);

    // Instantane pour le rejeu : DOIT etre pris a chaque tick, gel ou
    // pas, sans quoi une mort qui viserait un tick gele serait « trop vieille »
    // a tort — l'anneau la jugerait absente plutot que simplement inchangee.
    this.#hordeHistory.record(tick, this.horde);
    this.#replayLate(tick, dt);
    this.#resyncIfDiverged(nowMs);
  }

  /**
   * Un retard sorti de l'anneau (compteurs `late*`, ou `#staleFrom` trop vieux)
   * laisse la horde fausse pour de bon : on demande l'etat complet.
   *
   * ⚠️ Il pese des dizaines de ko : sur une ligne lente, son transfert ouvre
   * lui-meme un trou de reception, donc une nouvelle demande, sans fin. D'ou
   * une seule demande a la fois, puis une attente de `RESYNC_REST` fois le
   * temps de la reponse.
   */
  #resyncIfDiverged(nowMs: number): void {
    if (this.#resyncLanded) {
      this.#resyncLanded = false;
      const wait = (nowMs - this.#resyncAskedMs) * RESYNC_REST;
      this.#resyncNextMs = nowMs + Math.max(RESYNC_RETRY_MS, wait);
    }
    const late =
      this.#lateDeaths +
      this.#lateOrders +
      this.#lateZones +
      this.#lateCharges +
      this.#lateDecoys +
      this.#lateFreezes;
    if (late !== this.#lateCovered) {
      this.#lateCovered = late;
      this.#resyncWanted = true;
    }
    if (this.#resyncWanted && !this.#resyncPending && nowMs >= this.#resyncNextMs) {
      this.#resyncWanted = false;
      this.#resyncPending = true;
      this.#resyncAskedMs = nowMs;
      this.#ws?.send(encodeResyncRequest());
    }
  }

  /**
   * Pose une marque elementaire **cosmetique** sur un ennemi.
   *
   * ⚠️⚠️ **CETTE MARQUE EST UNE APPROXIMATION, ET ELLE DOIT LE RESTER.** Une
   * teinte de sprite est cosmetique : si le client marque un ennemi que le
   * serveur n'avait pas marque, personne ne meurt de travers. Le client marque
   * ce que SES PROPRES projectiles (cosmetiques) touchent et ce qui tombe dans
   * une zone annoncee. Il se trompe donc regulierement :
   *
   * | Ce que le serveur fait et que ce client ne fait pas | Consequence |
   * | --- | --- |
   * | consommer la marque quand une reaction a lieu | un ennemi reste teinte un peu trop longtemps |
   * | marquer depuis les projectiles des AUTRES joueurs | un ennemi teinte chez son tireur, pas ici |
   * | ne pas marquer un ennemi tue du meme impact | une teinte d'un tick sur un mourant |
   *
   * **Et ca ne coute rien**, parce que rien de ce que ce fichier ecrit ici
   * n'entre dans une decision :
   *
   * - `Horde.step` ne lit JAMAIS `mark` — le ralentissement du Givre vient des
   *   ZONES (`ZoneField.slowsAt`, via `Horde#computeSlow`), qui sont annoncees
   *   et datees par tick. Une marque fausse ne peut donc pas deplacer une
   *   entite d'un pixel ;
   * - les degats, les morts et les reactions sont arbitres serveur et annonces
   *   (`DEATHS`, `REACTION`). Le client n'en prononce aucun.
   *
   * ⚠️ **NE PAS « CORRIGER » CETTE APPROXIMATION EN LA RENDANT AUTORITAIRE.**
   * La rendre exacte demanderait de refaire l'arbitrage des reactions cote
   * client, et d'inviter la divergence dans la replication de la horde. Si la
   * teinte parait fausse, on la juge a l'oeil.
   */
  #markLocally(slot: number, element: number, by: number, tick: number): void {
    this.horde.applyMark(slot, element, by, tick);
  }

  /**
   * Seme un flash de chaine de Foudre, **au moment de l'impact predit par CE
   * client** — jamais depuis une annonce du serveur.
   *
   * ⚠️ **Meme contrat que `#markLocally`** : semee depuis les PROPRES
   * projectiles de ce client, jamais ceux des autres. Consequences assumees :
   *
   * | Ce que le serveur fait et que ce client ne fait pas | Consequence |
   * | --- | --- |
   * | chainer depuis les projectiles des AUTRES joueurs | une chaine tiree par un allie n'apparait pas ici |
   * | exclure les morts DU MEME tick (`dead`, cote serveur) | ce client ne connait aucune mort avant `DEATHS` : son chemin peut differer du serveur d'un maillon si un voisin vient tout juste de mourir d'un AUTRE impact |
   *
   * **NE PAS « CORRIGER » EN LA RENDANT AUTORITAIRE**, comme pour
   * `#markLocally` : exclure les morts demanderait de refaire une part de
   * l'arbitrage serveur.
   *
   * ⚠️ **Le CHEMIN est calcule UNE FOIS, ICI, et FIGE dans `chainFlashes`** :
   * `chainTargets` n'est appele qu'a l'impact, jamais a chaque image (voir
   * `CHAIN_FLASH_LIFETIME_MS`).
   */
  #seedChainFlash(slot: number, entityId: number, extra: number, nowMs: number): void {
    const cx = this.horde.x[slot] ?? 0;
    const cy = this.horde.y[slot] ?? 0;
    const jumps = CHAIN_JUMPS + extra;
    const path = chainTargets(this.horde, cx, cy, CHAIN_RADIUS, jumps, new Set([entityId]));
    if (path.length === 0) {
      return;
    }
    const points: { x: number; y: number }[] = [{ x: cx, y: cy }];
    for (const id of path) {
      const s = this.horde.slotOf(id);
      // INATTEIGNABLE par construction : `chainTargets` ne rend que des
      // identites lues DANS `horde` a l'instant meme, sans compaction entre
      // les deux. Gardee quand meme, par prudence.
      if (s >= 0) {
        points.push({ x: this.horde.x[s] ?? 0, y: this.horde.y[s] ?? 0 });
      }
    }
    this.chainFlashes.spawn(points, nowMs);
  }

  /**
   * Teinte les ennemis couverts par une zone — moitie « zones » de
   * l'approximation decrite sur `#markLocally`, et miroir COSMETIQUE de
   * `markInZones` (back/src/combat.ts).
   *
   * ⚠️ **Miroir de la moitie qui teinte, jamais de celle qui arbitre.** Le
   * balayage serveur passe par `applyElement`, qui declenche les reactions ;
   * celui-ci pose la marque et rien d'autre.
   *
   * ⚠️ **`aliveAt`, pas `slowsAt`** — meme predicat que cote serveur : c'est
   * lui qui dit si la zone EXISTE, alors qu'elle ne ralentit qu'a partir de
   * `T + 1` (le deplacement de `T` etait deja joue). Confondre les deux ferait
   * clignoter la teinte d'un tick a la pose de chaque zone.
   *
   * Le serveur, lui, ne marque pas au tick de la pose : ses champs naissent de
   * `applyReactions`, APRES son `markInZones`. Un tick d'ecart sur une teinte,
   * approximation assumee (voir `#markLocally`).
   *
   * Cout : O(zones x entites) par tick, comme cote serveur.
   */
  #markInZones(tick: number): void {
    const r2 = ZONE_RADIUS * ZONE_RADIUS;
    for (let z = 0; z < this.zones.count; z++) {
      if (!this.zones.aliveAt(z, tick)) {
        continue;
      }
      const element = zoneElement(this.zones.kind[z] ?? 0);
      const by = this.zones.by[z] ?? 0;
      const zx = this.zones.x[z] ?? 0;
      const zy = this.zones.y[z] ?? 0;
      for (let i = 0; i < this.horde.count; i++) {
        const dx = (this.horde.x[i] ?? 0) - zx;
        const dy = (this.horde.y[i] ?? 0) - zy;
        if (dx * dx + dy * dy < r2) {
          this.#markLocally(i, element, by, tick);
        }
      }
    }
  }

  /**
   * Les invocations vivantes, cote client — la meme liste que celle
   * du serveur, derivee des memes trois choses, plus la TEINTE de l'arme qui
   * n'interesse que le dessin.
   */
  #guards: GuardTrace[] = [];

  /** Les invocations vivantes, en lecture pour le calque de l'aura. */
  get guards(): readonly GuardTrace[] {
    return this.#guards;
  }

  /**
   * Dessine une pulsation par invocation due a ce tick, et oublie celles qui
   * se sont eteintes — le miroir cosmetique de `Room#pulseGuards`.
   *
   * ⚠️ **Elle NE SECOUE PAS l'ecran** (`shakes: false`), comme le halo : une
   * invocation frappe en continu, et la secousse deviendrait permanente.
   */
  #pulseGuards(tick: number, nowMs: number): void {
    if (this.#guards.length === 0) {
      return;
    }
    for (const guard of this.#guards) {
      if (!guardPulsesAt(guard, tick)) {
        continue;
      }
      // L'aura est DESSINEE en continu par son calque ; une
      // pulsation n'est plus un grand disque, c'est la brulure sur chaque
      // ennemi touche — petit flash, chiffre, marque du plus proche, la meme
      // geometrie que `resolveHalos`.
      const c = anchorOf(guard, this.#anchor);
      const cx = c.x;
      const cy = c.y;
      const r2 = guard.radius * guard.radius;
      let nearest = -1;
      let nearestD2 = Number.POSITIVE_INFINITY;
      for (let i = 0; i < this.horde.count; i++) {
        const ex = this.horde.x[i] ?? 0;
        const ey = this.horde.y[i] ?? 0;
        const d2 = (ex - cx) * (ex - cx) + (ey - cy) * (ey - cy);
        if (d2 > r2) {
          continue;
        }
        this.hitFlashes.spawn(ex, ey, guard.tint, 0, guard.damage, nowMs, false);
        this.damageNumbers.spawn(ex, ey, guard.damage, guard.crit ?? false, guard.element, nowMs);
        this.#poisonLocally(i, guard.venom, tick);
        if (d2 < nearestD2) {
          nearestD2 = d2;
          nearest = i;
        }
      }
      if (nearest >= 0 && guard.element !== ELEMENT.NEUTRE) {
        this.#markLocally(nearest, guard.element, guard.by, tick);
      }
    }
    this.#guards = this.#guards.filter((g) => guardIsAlive(g, tick));
  }

  /** Les joueurs que `#anchor` lit : ceux du dernier snapshot, pose a chaque tick avant `step`. */
  #anchorPlayers: readonly PlayerSnapshot[] = [];
  /** Le point que `#anchor` rend, reutilise : aucune allocation par projectile et par tick. */
  readonly #anchorPoint = { x: 0, y: 0 };
  /**
   * Ou est le tireur `by` a ce tick — la MEME source que
   * `#fireWeapons` : la position simulee pour le joueur local, celle du dernier
   * snapshot pour les autres. Creee une fois ; l'orbite et le retour du
   * boomerang la lisent.
   */
  readonly #anchor: Anchor = (by) => {
    const local = by === this.#localId ? this.#local : null;
    if (local) {
      this.#anchorPoint.x = local.simX;
      this.#anchorPoint.y = local.simY;
      return this.#anchorPoint;
    }
    for (const p of this.#anchorPlayers) {
      if (p.id === by) {
        this.#anchorPoint.x = p.x;
        this.#anchorPoint.y = p.y;
        return this.#anchorPoint;
      }
    }
    return undefined;
  };

  /**
   * Les ondes vivantes, cote client : la liste du serveur,
   * derivee des memes trois choses, plus ce qui n'interesse que le dessin
   * (teinte, horloge murale de naissance). Lecture publique pour
   * `OndeFrappeRenderer`.
   */
  readonly ondes: OndeTrace[] = [];
  /**
   * Les impacts de frappe, en attente PUIS frappes (`struckMs >= 0`) le temps
   * de l'eclair, `FRAPPE_BOLT_MS`. Lecture publique pour `OndeFrappeRenderer`.
   */
  readonly frappes: FrappeTrace[] = [];

  /**
   * Fait avancer chaque onde autour de son tireur, miroir cosmetique de la resolution
   * serveur : flash (SANS secousse — une onde est une nappe, pas une
   * explosion) et chiffre pour chaque ennemi franchi, marque du plus proche
   * (une reaction par source). Oublie les ondes eteintes, en place.
   */
  #sweepOndes(tick: number, nowMs: number): void {
    let kept = 0;
    for (const onde of this.ondes) {
      if (ondeIsOver(onde, tick)) {
        continue;
      }
      this.ondes[kept++] = onde;
      if (!ondeIsAlive(onde, tick)) {
        continue;
      }
      const centre = anchorOf(onde, this.#anchor);
      const radius = ondeRadiusAt(onde, tick);
      let nearest = -1;
      let nearestD = Number.POSITIVE_INFINITY;
      for (let i = 0; i < this.horde.count; i++) {
        const ex = this.horde.x[i] ?? 0;
        const ey = this.horde.y[i] ?? 0;
        const d = Math.hypot(ex - centre.x, ey - centre.y);
        if (!ondeStrikes(onde, radius, d, this.horde.entityIdAt(i))) {
          continue;
        }
        this.hitFlashes.spawn(ex, ey, onde.tint, 0, onde.damage, nowMs, false);
        this.damageNumbers.spawn(ex, ey, onde.damage, onde.crit ?? false, onde.element, nowMs);
        this.#poisonLocally(i, onde.venom, tick);
        this.#hitCount++;
        if (d < nearestD) {
          nearestD = d;
          nearest = i;
        }
      }
      if (nearest >= 0 && onde.element !== ELEMENT.NEUTRE) {
        this.#markLocally(nearest, onde.element, onde.by, tick);
      }
    }
    this.ondes.length = kept;
  }

  /**
   * Frappe les impacts echus — le flash existant AVEC secousse (c'est un
   * evenement, pas une pulsation), un chiffre par ennemi dans le rayon, la
   * marque du plus proche — et oublie ceux dont l'eclair s'est eteint.
   * L'horloge murale ne sert qu'au dessin : l'echeance, elle, est au tick.
   */
  #strikeFrappes(tick: number, nowMs: number): void {
    let kept = 0;
    for (const impact of this.frappes) {
      if (impact.struckMs < 0 && frappeIsDue(impact, tick)) {
        impact.struckMs = nowMs;
        this.#strike(impact, tick, nowMs);
      }
      if (impact.struckMs < 0 || nowMs - impact.struckMs < FRAPPE_BOLT_MS) {
        this.frappes[kept++] = impact;
      }
    }
    this.frappes.length = kept;
  }

  #strike(impact: FrappeTrace, tick: number, nowMs: number): void {
    this.hitFlashes.spawn(impact.x, impact.y, impact.tint, impact.radius, impact.damage, nowMs);
    const r2 = impact.radius * impact.radius;
    let nearest = -1;
    let nearestD2 = Number.POSITIVE_INFINITY;
    for (let i = 0; i < this.horde.count; i++) {
      const ex = this.horde.x[i] ?? 0;
      const ey = this.horde.y[i] ?? 0;
      const d2 = (ex - impact.x) * (ex - impact.x) + (ey - impact.y) * (ey - impact.y);
      if (d2 > r2) {
        continue;
      }
      this.damageNumbers.spawn(ex, ey, impact.damage, impact.crit ?? false, impact.element, nowMs);
      this.#poisonLocally(i, impact.venom, tick);
      this.#hitCount++;
      if (d2 < nearestD2) {
        nearestD2 = d2;
        nearest = i;
      }
    }
    if (nearest >= 0 && impact.element !== ELEMENT.NEUTRE) {
      this.#markLocally(nearest, impact.element, impact.by, tick);
    }
  }

  /**
   * Tire les salves dues, cote client — miroir cosmetique de
   * `Room#fireWeapons` ; les degats restent arbitres par le serveur.
   *
   * ⚠️ **Parcourt TOUT l'arsenal de chaque joueur**, dans l'ordre du serveur :
   * l'arme neutre d'abord, TOUJOURS (hors des slots, dans aucun `Loadout`),
   * puis les armes draftees dans leur ordre d'acquisition.
   *
   * ⚠️ **La visee suit le curseur, sans ciblage dans `horde`.** Une visee
   * nulle ne tire pas, comme cote serveur (`Projectiles.fireSalvoDirected`).
   *
   * `players` vient du dernier snapshot connu. Le joueur local utilise sa
   * position simulee (`#local.simX/simY`) et sa visee locale (`#localAim`,
   * DEJA quantifiee), plus a jour que son bloc du snapshot. Les allies n'ont
   * pas d'autre source que ce bloc, d'ou la visee transmise par `SNAPSHOT`.
   */
  #fireWeapons(tick: number, players: readonly PlayerSnapshot[], nowMs: number): void {
    if (players.length === 0) {
      return;
    }

    for (const p of players) {
      if (p.hp <= 0) {
        continue;
      }
      // Etape 16 : le garde du serveur, a la meme date (D + 1, `CarrierClock`).
      if (p.id === this.#relicCarrierAt(tick)) {
        continue;
      }
      const local = p.id === this.#localId ? this.#local : null;
      const x = local ? local.simX : p.x;
      const y = local ? local.simY : p.y;
      const aimX = local ? this.#localAim.x : p.aimX;
      const aimY = local ? this.#localAim.y : p.aimY;
      if (aimX === 0 && aimY === 0) {
        continue;
      }
      const loadout = this.loadoutOf(p.id);
      for (const weaponId of loadout.weaponIds) {
        this.#fireOne(p.id, weaponId, loadout, tick, x, y, aimX, aimY, nowMs);
      }
    }
  }

  /**
   * Tire une salve de cette arme si SA PROPRE recharge est faite — miroir de
   * `Room#fireOne`, passifs empiles compris.
   *
   * ⚠️ **`fireCooldown` vient de `shared/firing.ts`, pas d'une copie
   * locale** : c'est la fonction que le serveur applique. Les degats suivent
   * la meme regle : un projectile affiche porte le nombre que le serveur
   * arbitre.
   *
   * ⚠️ **Les bonus de COMPTE s'ajoutent aux passifs du draft, sur les deux
   * calculs**, comme dans `Room#fireOne`. En omettre un fait perdre des salves
   * (l'arrondi de `cooldownWithBonus` amplifie le bonus sur une recharge
   * courte), et la phase de tir derive sans borne. Comme `#markLocally` n'est
   * appele que depuis `projectiles.collide`, la teinte elementaire serait
   * posee moins souvent que le serveur ne marque : des reactions partiraient
   * sans que le joueur les voie venir.
   */
  #fireOne(
    playerId: number,
    weaponId: number,
    loadout: Loadout,
    tick: number,
    x: number,
    y: number,
    aimX: number,
    aimY: number,
    /** Horloge murale, pour le flash d'une pulsation de halo — voir plus bas. */
    nowMs: number,
  ): void {
    // La MEME fonction que `Room#fireOne` (`shared/firing.ts`), passifs
    // globaux (Nuee, Demesure) compris.
    const weapon = armedWeapon(loadout, weaponId);
    const bonus = this.#bonusesOf(playerId);
    const cooldown = fireCooldown(loadout, weaponId, bonus.fireRate);
    let last = this.#lastFireTick.get(playerId);
    if (!last) {
      last = new Float64Array(WEAPONS.length).fill(Number.NEGATIVE_INFINITY);
      this.#lastFireTick.set(playerId, last);
    }
    if (tick - (last[weaponId] ?? Number.NEGATIVE_INFINITY) < cooldown) {
      return;
    }
    // Les bonus de compte du TIREUR (`LOBBY`/`RESYNC`), pas ceux du joueur
    // local : le meme chiffre sur tous les clients.
    //
    // ⚠️ **`maxHpOf`, pas une copie de la somme** : Colosse
    // (`shared/firing.ts`) echelonne ses degats sur ce `maxHp`, et
    // Transcendance le modifie. Une copie predirait des degats que le serveur
    // n'arbitre pas.
    const critFactor = strikeCrit(weapon, loadout, tick, playerId);
    const crit = critFactor > 1;
    const damage =
      shotDamage(weapon, loadout, bonus.damage, maxHpOf(loadout, bonus.maxHp)) * critFactor;
    // Meme fonctions (`armedWeapon`, `shotDamage`) que `Room#fireOne` : deux
    // formules divergeraient, et le joueur verrait une salve que le serveur
    // n'arbitre pas.
    if (weapon.kind === 'halo') {
      // ⚠️ **Le miroir cosmetique d'une pulsation de halo est un FLASH, pas un
      // projectile** : il porte le rayon que le serveur vient d'arbitrer
      // (`armedWeapon`, la meme fonction des deux cotes), donc le disque
      // dessine ne peut pas mentir sur la portee — meme discipline que
      // `reactionFlashScale` face a `REACTION_RADIUS`.
      //
      // ⚠️ **Il ne SECOUE PAS** : un halo pulse sans arret. Voir
      // `HitFlashes.shakes`.
      this.hitFlashes.spawn(
        x,
        y,
        weapon.look.tint,
        weapon.blastRadius,
        weapon.damage,
        nowMs,
        false,
      );
      this.#poisonAround(x, y, weapon.blastRadius, weapon.venom, tick);
      last[weaponId] = tick;
      return;
    }
    if (weapon.kind === 'invocation') {
      // ⚠️ **Le miroir garde la MEME liste que le serveur**, derivee des memes
      // trois choses (l'arme, le tick, la position du tireur) : rien n'est
      // annonce pour une invocation. Ce que le client en fait est cosmetique —
      // une pulsation dessinee par `#pulseGuards` — mais la liste, elle, est
      // la meme.
      this.#guards.push({
        x,
        y,
        bornTick: tick,
        lifeTicks: weapon.projectileLifeTicks,
        radius: weapon.blastRadius,
        damage,
        element: weapon.element,
        by: playerId,
        venom: weapon.venom,
        crit,
        // La teinte voyage AVEC l'invocation, pas a cote : c'est elle qui dira
        // a l'ecran de quelle arme vient la pulsation.
        tint: weapon.look.tint,
        bornMs: nowMs,
      });
      last[weaponId] = tick;
      return;
    }
    if (weapon.kind === 'faisceau') {
      // ⚠️ **Le miroir cosmetique d'un faisceau est une POLYLIGNE a deux
      // points, et elle reutilise le calque de la chaine de Foudre**, seul
      // calque qui trace un trait entre deux points du monde.
      //
      // Les deux bouts sont derives comme cote serveur (`beamRange` et la
      // visee), donc le trait dessine est exactement celui que le serveur
      // vient de faucher.
      // La visee n'est PAS unitaire : voir `aimPoint`.
      const w2 = weapon.blastRadius * weapon.blastRadius;
      for (const aim of beamAims(weapon, aimX, aimY)) {
        const { x: toX, y: toY } = aimPoint(x, y, aim.x, aim.y, beamRange(weapon));
        this.chainFlashes.spawn(
          [
            { x, y },
            { x: toX, y: toY },
          ],
          nowMs,
          weapon.look.tint,
          2 * weapon.blastRadius,
          playerId,
        );
        // Le retour d'impact, meme geometrie que `resolveBeams` : sans lui, le
        // rayon aurait l'air de ne rien faire. Cosmetique, comme
        // `projectiles.collide`.
        let nearest = -1;
        let nearestD2 = Number.POSITIVE_INFINITY;
        for (let i = 0; i < this.horde.count; i++) {
          const ex = this.horde.x[i] ?? 0;
          const ey = this.horde.y[i] ?? 0;
          if (distanceToSegmentSquared(ex, ey, x, y, toX, toY) >= w2) {
            continue;
          }
          this.hitFlashes.spawn(ex, ey, weapon.look.tint, 0, damage, nowMs, false);
          this.damageNumbers.spawn(ex, ey, damage, crit, weapon.element, nowMs);
          this.#poisonLocally(i, weapon.venom, tick);
          this.#hitCount++;
          const d2 = (ex - x) * (ex - x) + (ey - y) * (ey - y);
          if (d2 < nearestD2) {
            nearestD2 = d2;
            nearest = i;
          }
        }
        if (nearest >= 0 && weapon.element !== ELEMENT.NEUTRE) {
          this.#markLocally(nearest, weapon.element, playerId, tick);
        }
      }
      last[weaponId] = tick;
      return;
    }
    if (weapon.kind === 'onde') {
      // ⚠️ Le plafond est cosmetique : le serveur arbitre toutes ses ondes,
      // ce calque n'en dessine que `ONDE_TRACE_CAPACITY` a la fois.
      for (let k = 0; k < weapon.projectileCount && this.ondes.length < ONDE_TRACE_CAPACITY; k++) {
        const wait = k * ONDE_ECHO_TICKS;
        this.ondes.push({
          x,
          y,
          bornTick: tick + wait,
          speed: weapon.projectileSpeed,
          maxRadius: weapon.blastRadius,
          damage,
          struck: new Set(),
          element: weapon.element,
          by: playerId,
          venom: weapon.venom,
          crit,
          tint: weapon.look.tint,
          bornMs: nowMs + (wait * 1000) / TICK_HZ,
        });
      }
      last[weaponId] = tick;
      return;
    }
    if (weapon.kind === 'frappe') {
      // Le point vise a PORTEE de l'arme (la visee n'est qu'une
      // direction), et les cibles choisies sur NOTRE horde — approximation
      // cosmetique, comme la chaine de Foudre.
      const vise = aimPoint(x, y, aimX, aimY, beamRange(weapon));
      for (const p of frappeTargets(this.horde, vise.x, vise.y, weapon.projectileCount)) {
        if (this.frappes.length >= FRAPPE_TRACE_CAPACITY) {
          break;
        }
        this.frappes.push({
          x: p.x,
          y: p.y,
          radius: weapon.blastRadius,
          damage,
          element: weapon.element,
          by: playerId,
          venom: weapon.venom,
          crit,
          dueTick: frappeDueTick(tick),
          tint: weapon.look.tint,
          bornMs: nowMs,
          struckMs: -1,
        });
      }
      last[weaponId] = tick;
      return;
    }
    const count = weapon.projectileCount;
    // ⚠️ **Le tireur ET son critique**, comme `Room#fireOne` : sans `playerId`
    // le tirage partait de `hashRoll(tick, 0, i)`, et le critique affiche
    // n'etait pas celui que le serveur arbitre.
    this.projectiles.fireSalvoDirected(
      lobbedWeapon(weapon, this.horde, x, y, aimX, aimY),
      tick,
      x,
      y,
      aimX,
      aimY,
      damage,
      count,
      playerId,
      critOf(loadout),
    );
    last[weaponId] = tick;
  }

  /**
   * ponytail: un rejeu de 8 pas coute ~28 ms a 4 000 entites en formation dense (bench:sep,
   * pas de 3,51 ms) ; prochain levier : ne rejouer que jusqu'au tick courant du serveur.
   *
   * Etape 17b : **UN SEUL rejeu par pas**, en fin de pas, pour tout ce qui
   * est arrive en retard : ordres de vague, zones, charges, leurres, morts, et
   * le gel recu par `#replayFrom`.
   *
   * Chaque retard pose d'abord ce qui ne depend pas de la horde (la zone, la
   * charge, le leurre, l'ordre au journal, les bornes du gel) et rend le tick
   * d'ou repartir ; la horde repart UNE fois du plus ancien, refait naitre les
   * ordres du journal a leur tick (`#replayTick`), tue chaque lot de morts a
   * son tick, et rejoue jusqu'au present. Un seul passage, dans l'ordre des
   * ticks : plus d'ordre d'application a respecter entre zones, charges et
   * morts (avant l'etape 17b, une mort rejouee avant une zone plus ancienne
   * etait perdue).
   *
   * Hors de l'anneau (`ROLLBACK_DEPTH_TICKS`) : applique au present, et
   * COMPTE (`lateDeaths`, `lateZones`, `lateCharges`, `lateDecoys`,
   * `lateFreezes`, `lateOrders`). Un ordre trop vieux vide l'anneau : un rejeu
   * ulterieur reparti d'avant sa naissance approchee le perdrait.
   *
   * ⚠️ Le rejeu ne rejoue QUE le mouvement — champ, horde, separation — jamais
   * l'arbitrage (degats, contact, ramassages), prerogative du serveur.
   */
  #replayLate(tick: number, dt: number): void {
    // Le dernier snapshot recu dit si les positions qui manquaient sont la.
    const stale =
      this.#staleFrom !== NO_REPLAY &&
      (this.#buffer.latest()?.tick ?? -1) >= this.#staleFrom - FIELD_INPUT_DELAY_TICKS;
    if (
      !stale &&
      this.#freezeReplayFrom === NO_REPLAY &&
      this.#pendingOrders.length === 0 &&
      this.#pendingZones.length === 0 &&
      this.#pendingCharges.length === 0 &&
      this.#pendingDecoys.length === 0 &&
      this.#pendingDeaths.length === 0
    ) {
      // Rien d'arrive en retard : la plupart des pas, sans allocation.
      return;
    }
    let base = NO_REPLAY;
    if (stale) {
      if (this.#replayable(this.#staleFrom - 1, tick)) {
        base = this.#staleFrom - 1;
        this.#staleBase = base;
      } else {
        this.#resyncWanted = true;
      }
      // Oublie AVANT le rejeu : un tick encore sans positions s'y reinscrit.
      this.#staleFrom = NO_REPLAY;
    }
    // Le gel recu en retard : ses bornes sont deja posees (`#freezeFrom`,
    // `#thawAt`). `#replayFrom` a verifie l'anneau a la reception, mais un
    // saut d'horloge a pu le vider depuis : reverifie, sinon compte.
    if (this.#freezeReplayFrom !== NO_REPLAY) {
      if (this.#replayable(this.#freezeReplayFrom - 1, tick)) {
        base = Math.min(base, this.#freezeReplayFrom - 1);
      } else {
        this.#lateFreezes++;
      }
      this.#freezeReplayFrom = NO_REPLAY;
    }
    // Les ordres du passe (`#applyPendingOrders` ne fait naitre que ceux du
    // tick) : au journal, ils naitront a leur tick pendant le rejeu.
    const tooOld: WaveOrderMessage[] = [];
    if (this.#pendingOrders.length > 0) {
      for (const order of this.#pendingOrders.splice(0)) {
        if (order.spawnTick > tick) {
          this.#pendingOrders.push(order);
        } else if (this.#replayable(order.spawnTick - 1, tick)) {
          this.#journal(order, tick);
          base = Math.min(base, order.spawnTick - 1);
        } else {
          tooOld.push(order);
        }
      }
    }
    for (const zone of this.#pendingZones.splice(0)) {
      base = Math.min(base, this.#applyZone(zone, tick));
    }
    for (const charge of this.#pendingCharges.splice(0)) {
      // Une charge du futur attend la fin de son tick : le salon la cree
      // APRES le pas de horde de `windupTick`, qui se fait donc sans elle.
      if (charge.windupTick > tick) {
        this.#pendingCharges.push(charge);
        continue;
      }
      base = Math.min(base, this.#applyBossCharge(charge, tick));
    }
    for (const decoy of this.#pendingDecoys.splice(0)) {
      base = Math.min(base, this.#applyDecoy(decoy, tick));
    }
    const deaths: PendingDeathBatch[] = [];
    const tooOldDeaths: PendingDeathBatch[] = [];
    for (const batch of this.#pendingDeaths.splice(0)) {
      // Une mort du futur (client une image en retard, tolere par
      // `HORDE_TICK_LAG_TOLERANCE`) attend son tick, comme un ordre.
      if (batch.tick > tick) {
        this.#pendingDeaths.push(batch);
        continue;
      }
      this.#kills += batch.ids.length;
      if (this.#replayable(batch.tick, tick)) {
        deaths.push(batch);
        base = Math.min(base, batch.tick);
      } else {
        tooOldDeaths.push(batch);
      }
    }

    this.#staleBase = NO_REPLAY;

    // Tri stable par tick de mort : la boucle ci-dessous les tue dans l'ordre.
    deaths.sort((a, b) => a.tick - b.tick);
    if (base !== NO_REPLAY) {
      // `base === tick` : rien a rejouer. Le creneau vient d'etre enregistre
      // depuis cette horde meme (`#advanceHorde`), le restaurer ne changerait
      // rien.
      if (base < tick) {
        this.#hordeHistory.restore(base, this.horde);
        // ⚠️ Le champ n'est pas dans l'anneau : sans cette amorce, le rejeu
        // partirait du champ du DERNIER rafraichissement reel. Inutile (et
        // nuisible au garde de `spawnCatchingUp`) quand rien n'est rejoue.
        this.#primeFieldForReplay(base);
      }
      let d = 0;
      for (let t = base; t <= tick; t++) {
        if (t > base) {
          this.#replayTick(t);
        }
        for (let batch = deaths[d]; batch && batch.tick === t; batch = deaths[++d]) {
          // Les orbes a la position restauree, juste avant `kill`, comme
          // `resolveProjectileDamage` au salon (voir `back/src/combat.ts`).
          this.#spawnOrbs(batch.ids, t);
          this.horde.kill(batch.ids);
          this.#touches.forget(batch.ids);
          this.#forgetChargeOf(batch.ids);
          // ⚠️ Reecrire le creneau de la mort lui-meme : un rejeu suivant qui
          // le restaurerait y retrouverait sinon les victimes vivantes.
          this.#hordeHistory.record(t, this.horde);
        }
      }
    }

    // Trop vieux pour l'anneau : au present, APRES le rejeu (qui sinon les
    // effacerait), et comptes.
    for (const batch of tooOldDeaths) {
      this.#spawnOrbs(batch.ids, batch.tick);
      this.#lateDeaths += batch.ids.length;
      this.horde.kill(batch.ids);
      this.#touches.forget(batch.ids);
      this.#forgetChargeOf(batch.ids);
    }
    // Tri stable : a tick egal, l'ordre d'arrivee, celui du salon. Les pas
    // `spawnTick..tick` rattrapes : le pas `tick` vient d'etre fait sans eux.
    // ⚠️ Apres le pas, `Horde#assertFieldsNotRefreshed` ne protege plus rien :
    // `step` vient de relever les revisions, et sur un tick de rafraichissement
    // les pas rattrapes lisent le champ deja rafraichi, plus frais que celui
    // du salon. Chemin degrade assume, compte dans `lateOrders`.
    tooOld.sort((a, b) => a.spawnTick - b.spawnTick);
    for (const order of tooOld) {
      this.#lateOrders++;
      this.horde.spawnCatchingUp(
        order,
        tick + 1 - order.spawnTick,
        dt,
        this.#fields,
        this.zones,
        this.#bossCharge,
        (t) => this.#movementScale(t),
      );
    }
    if (tooOld.length > 0) {
      this.#hordeHistory.clear();
    }
    if (tooOldDeaths.length > 0 || tooOld.length > 0) {
      this.#hordeHistory.record(tick, this.horde);
    }
  }

  /**
   * Etape 17b : `t` peut-il servir de depart au rejeu de fin du pas `tick` ?
   * Tenu par l'anneau ET dans sa profondeur : un rejeu ne fait jamais plus de
   * `ROLLBACK_DEPTH_TICKS` pas, meme si l'anneau garde un creneau perime. Un
   * pas saute n'est pas dans l'anneau, mais le rejeu de `#staleFrom` le refait.
   */
  #replayable(t: number, tick: number): boolean {
    return t > tick - ROLLBACK_DEPTH_TICKS && (t >= this.#staleBase || this.#hordeHistory.holds(t));
  }

  /**
   * Pose une zone annoncee et rend le tick d'ou rejouer (`#replayLate`), ou
   * `NO_REPLAY`.
   *
   * ⚠️ **L'effet est DATE PAR TICK, jamais applique a la reception.** Le
   * serveur ralentit depuis `bornTick` ; le message arrive quelques ticks plus
   * tard. L'appliquer au present ferait diverger le client de sa latence
   * exacte, sur un effet qui touche le DEPLACEMENT.
   *
   * `bornTick >= currentTick` : rien a rejouer. Une zone ne ralentit qu'a
   * partir du tick SUIVANT sa pose (voir `ZoneField.slowsAt`), donc son effet
   * est encore entierement devant nous.
   *
   * La zone est posee AVANT le rejeu, sans quoi le rejeu avancerait la horde
   * sans elle et ne corrigerait rien.
   */
  #applyZone(zone: ZoneMessage, currentTick: number): number {
    this.zones.spawn(zone.kind, zone.x, zone.y, zone.by, zone.bornTick);
    if (zone.bornTick >= currentTick) {
      return NO_REPLAY;
    }
    if (!this.#replayable(zone.bornTick, currentTick)) {
      // Trop vieux pour l'anneau : posee au present, et SIGNALEE — meme
      // degradation assumee que pour une mort trop vieille. Voir `#lateZones`.
      this.#lateZones++;
      return NO_REPLAY;
    }
    return zone.bornTick;
  }

  /**
   * Installe une charge annoncee et rend le tick d'ou rejouer (`#replayLate`),
   * ou `NO_REPLAY`.
   *
   * ⚠️ **UNE CHARGE DEPLACE LE BOSS.** L'installer au present ferait deriver
   * le boss de la latence exacte du message pendant tout le reste de la
   * traversee — et le rejeu ramene cet ecart a zero (scenario 11 de
   * `shared/horde.replication.test.ts`).
   *
   * `windupTick >= currentTick` : rien a rejouer. C'est le cas NOMINAL, le
   * chargement (`BOSS_CHARGE_WINDUP_TICKS`) durant bien plus que le trajet
   * d'un message.
   */
  #applyBossCharge(msg: BossChargeMessage, currentTick: number): number {
    const charge: BossCharge = {
      kind: msg.kind,
      entityId: msg.entityId,
      x: msg.x,
      y: msg.y,
      dirX: msg.dirX,
      dirY: msg.dirY,
      length: msg.length,
      width: msg.width,
      windupTick: msg.windupTick,
      startTick: msg.startTick,
      endTick: msg.endTick,
    };
    this.#bossCharge = charge;
    if (charge.windupTick >= currentTick) {
      return NO_REPLAY;
    }
    if (!this.#replayable(charge.windupTick, currentTick)) {
      // Trop vieille pour l'anneau : installee au present, et SIGNALEE.
      this.#lateCharges++;
      return NO_REPLAY;
    }
    return charge.windupTick;
  }

  /**
   * Oublie la charge en cours si c'est SON boss qui vient de mourir.
   *
   * ⚠️ **C'est le RENDU que ca protege, pas la simulation.** `Horde#applyCharge`
   * ne trouve deja plus de creneau pour une entite morte, donc rien ne bougeait
   * de travers ; mais le rectangle d'annonce, lui, continuerait de s'afficher
   * jusqu'a `endTick` au-dessus d'un boss qui n'existe plus.
   */
  #forgetChargeOf(ids: readonly number[]): void {
    const charge = this.#bossCharge;
    if (charge && ids.includes(charge.entityId)) {
      this.#bossCharge = null;
    }
  }

  /** Fait apparaitre un orbe par identite morte, a sa position dans la horde COURANTE (avant `kill`). */
  #spawnOrbs(ids: readonly number[], tick: number): void {
    for (const id of ids) {
      const slot = this.horde.slotOf(id);
      if (slot >= 0) {
        this.orbs.spawn(id, this.horde.x[slot] ?? 0, this.horde.y[slot] ?? 0, tick);
        // Un kamikaze qui meurt explose : le serveur l'a deja resolu, le client
        // n'en montre que l'eclair, a la position d'AVANT `kill`. Un boss s'effondre.
        const archetype = this.horde.archetype[slot] ?? 0;
        const isBoss = BOSS_ARCHETYPES.includes(archetype);
        if (isBoss || archetypeOf(archetype).behavior === 'kamikaze') {
          this.blastFlashes.push({
            x: this.horde.x[slot] ?? 0,
            y: this.horde.y[slot] ?? 0,
            bornMs: performance.now(),
            ...(isBoss ? { kind: 'boss' as const, boss: { id, archetype } } : {}),
          });
        }
      }
    }
  }

  /**
   * Remet le champ a son contenu du dernier rafraichissement du a `atTick` ou
   * avant — jamais `atTick` lui-meme, sauf s'il tombe pile sur une frontiere.
   * Version de reference : `primeFieldForReplay` de `shared/horde.replication.test.ts`.
   */
  #primeFieldForReplay(atTick: number): void {
    let lastDue = atTick - (((atTick % STEPS_PER_FIELD) + STEPS_PER_FIELD) % STEPS_PER_FIELD);
    // Etape 17 : un tick gele ne rafraichit rien au salon (`Room#step` revient
    // avant). Le champ d'un rejeu qui part d'un gel est celui d'AVANT le gel.
    while (lastDue >= 0 && lastDue <= this.#untilAt(lastDue)) {
      lastDue -= STEPS_PER_FIELD;
    }
    // Ce qui suit `lastDue` va etre rejoue (ou n'a jamais eu lieu au salon).
    this.#fieldInputs = this.#fieldInputs.filter((f) => f.tick <= lastDue);
    const logged = this.#fieldInputs.find((f) => f.tick === lastDue);
    if (!logged) {
      this.#feedFields(lastDue, false);
      return;
    }
    for (let f = 0; f < logged.x.length && f < this.#fields.length; f++) {
      this.#fields[f]?.update(logged.x[f] ?? 0, logged.y[f] ?? 0);
    }
  }

  /**
   * L'entree du champ au tick `tick` : les positions RETARDEES, leurres
   * substitues au tick des positions (`seen.tick`) — la meme fonction et le
   * meme tick que `Room#step`. Les trois sites du miroir (pas courant, rejeu,
   * amorce du rejeu) passent ici : trois copies de la regle divergeraient, et
   * un cran de decalage sur l'entree reassigne toute la horde.
   */
  #feedFields(tick: number, retarget: boolean): void {
    const seen = this.#history.delayed(tick);
    if (!seen) {
      return;
    }
    if (retarget && seen.tick !== tick - FIELD_INPUT_DELAY_TICKS) {
      this.#staleFrom = Math.min(this.#staleFrom, tick);
    }
    const cible = substituteDecoys(seen.ids, seen.x, seen.y, this.#decoys, seen.tick);
    for (let f = 0; f < cible.x.length && f < this.#fields.length; f++) {
      this.#fields[f]?.update(cible.x[f] ?? 0, cible.y[f] ?? 0);
    }
    if (retarget) {
      this.horde.retarget(cible.x, cible.y, this.#fields);
      this.#fieldInputs = this.#fieldInputs.filter((f) => f.tick < tick);
      this.#fieldInputs.push({ tick, x: cible.x, y: cible.y });
      if (this.#fieldInputs.length > FIELD_INPUT_LOG) {
        this.#fieldInputs.shift();
      }
    }
  }

  /**
   * Plante un leurre annonce et rend le tick d'ou rejouer (`#replayLate`), ou
   * `NO_REPLAY` — le patron de `#applyBossCharge`, eprouve a 0,000 px par le
   * scenario AP2 de `shared/horde.replication.test.ts`.
   *
   * Un leurre n'agit que sur des positions de `bornTick` ou plus recentes, et
   * l'entree du champ est lue `FIELD_INPUT_DELAY_TICKS` en retard : tant que
   * l'annonce arrive dans ce delai, aucun pas deja simule ne l'a manque. Au-dela,
   * le rejeu unique repart de la naissance du leurre.
   */
  #applyDecoy(decoy: Decoy, currentTick: number): number {
    // Garde un leurre au-dela de sa vie le temps qu'un rejeu puisse encore
    // revisiter ses ticks (`ROLLBACK_DEPTH_TICKS`) : `substituteDecoys` ignore
    // de toute facon un leurre expire au tick des positions.
    this.#decoys = this.#decoys.filter(
      (d) =>
        currentTick - d.bornTick <
        DECOY_LIFETIME_TICKS + FIELD_INPUT_DELAY_TICKS + ROLLBACK_DEPTH_TICKS,
    );
    this.#decoys.push(decoy);
    if (decoy.bornTick >= currentTick) {
      return NO_REPLAY;
    }
    if (!this.#replayable(decoy.bornTick, currentTick)) {
      // Trop vieux pour l'anneau : plante au present, et SIGNALE — meme
      // degradation assumee que pour une charge ou une zone trop vieille.
      this.#lateDecoys++;
      return NO_REPLAY;
    }
    return decoy.bornTick;
  }

  /**
   * Un pas de rejeu : fait renaitre les ordres du journal dates de ce tick,
   * rafraichit le champ si du, recalcule la trajectoire des entites en phase
   * puis avance la horde — les etapes 4 a 6 de la sequence serveur, jamais
   * l'arbitrage (7 a 9). Reecrit aussi l'anneau pour ce tick :
   * une mort suivante qui viserait l'un de ces ticks doit restaurer la
   * version rejouee, pas l'ancienne version d'avant correction.
   *
   * ⚠️ `tick` doit etre le meme tick ABSOLU que celui utilise par la
   * simulation d'origine (voir `Horde.step`) : c'est lui qui determine la
   * phase de recalcul de trajectoire, pas un compteur propre au rejeu.
   */
  #replayTick(tick: number): void {
    // Etape 17b : les ordres de ce tick renaissent d'abord, AVANT le
    // rafraichissement, comme au salon et au pas courant.
    for (const order of this.#spawned) {
      if (order.spawnTick === tick) {
        this.horde.spawnCatchingUp(order, 0, FIXED_DT, this.#fields);
      }
    }
    if (tick > this.#untilAt(tick) && tick % STEPS_PER_FIELD === 0) {
      this.#feedFields(tick, true);
    }
    const scale = this.#movementScale(tick);
    // Le salon cree la charge APRES le pas de `windupTick` : ce pas-la se fait
    // sans elle, sinon le boss s'arrete un tick trop tot et decale ses voisins.
    const charge = this.#bossCharge;
    const active = charge && tick > charge.windupTick ? charge : null;
    this.horde.step(FIXED_DT * scale, this.#fields, tick, this.zones, active);
    this.#hordeHistory.record(tick, this.horde);
  }

  /**
   * Fait naitre les ordres DE ce tick, avant le rafraichissement du champ —
   * l'ordre du salon (`Room#step`, etape 17b) — et les inscrit au journal.
   *
   * Etape 17b : un ordre du FUTUR (un petit ne a `T + 1`, ou une horloge en
   * retard sur le salon) reste en file jusqu'a son tick ; un ordre du PASSE
   * attend le rejeu unique de fin de pas (`#replayLate`), qui le fait naitre a
   * son tick exact. Plus de rattrapage approche dans l'anneau.
   */
  #applyPendingOrders(tick: number, dt: number): void {
    // Rien a faire la plupart des ticks.
    if (this.#pendingOrders.length === 0) {
      return;
    }
    let kept = 0;
    for (const order of this.#pendingOrders) {
      if (order.spawnTick === tick) {
        this.horde.spawnCatchingUp(order, 0, dt, this.#fields);
        this.#journal(order, tick);
      } else {
        this.#pendingOrders[kept++] = order;
      }
    }
    this.#pendingOrders.length = kept;
  }

  /**
   * Inscrit un ordre au journal, a sa place : apres tous ceux de `spawnTick`
   * inferieur ou egal (a tick egal, l'ordre d'arrivee, celui du salon).
   * Elague ce qu'aucun rejeu ne peut plus revisiter : l'anneau ne remonte pas
   * au-dela de `tick − ROLLBACK_DEPTH_TICKS`.
   */
  #journal(order: WaveOrderMessage, tick: number): void {
    while ((this.#spawned[0]?.spawnTick ?? tick) < tick - ROLLBACK_DEPTH_TICKS) {
      this.#spawned.shift();
    }
    let at = this.#spawned.length;
    while (at > 0 && (this.#spawned[at - 1]?.spawnTick ?? 0) > order.spawnTick) {
      at--;
    }
    this.#spawned.splice(at, 0, order);
  }

  /**
   * Un gel commence a `startTick` (`LEVEL_UP`, `PORTAL_OPEN`), pour une duree
   * inconnue : ses deux bornes hautes sont repoussees a l'infini jusqu'a ce que
   * `#thawAt` les pose.
   *
   * ⚠️ **Date, jamais applique a la reception** : les ticks d'avant `startTick`
   * gardent les bornes du gel precedent (`#untilAt`). Et si la horde a deja
   * simule `startTick` (message en retard), ces ticks sont REJOUES geles, comme
   * une mort tardive (`#replayFrom`).
   */
  #freezeFrom(startTick: number, portal: boolean): void {
    this.#prevFreezeUntilTick = this.#freezeUntilTick;
    this.#prevResumeEndTick = this.#resumeEndTick;
    this.#prevFreezeStartTick = this.#freezeStartTick;
    this.#prevFreezeIsPortal = this.#freezeIsPortal;
    this.#freezeStartTick = startTick;
    this.#freezeUntilTick = Number.MAX_SAFE_INTEGER;
    this.#resumeEndTick = Number.MAX_SAFE_INTEGER;
    this.#freezeIsPortal = portal;
    this.#replayFrom(startTick);
  }

  /**
   * La fin du gel (`DRAFT_RESULT`, `PORTAL_RESULT` « rester ») : gele jusqu'a
   * `endTick` inclus, puis `LEVEL_RESUME_TICKS` de rampe. Les ticks deja
   * simules apres `endTick` (message en retard) sont rejoues avec la rampe.
   */
  #thawAt(endTick: number): void {
    this.#freezeUntilTick = endTick;
    this.#resumeEndTick = endTick + LEVEL_RESUME_TICKS;
    this.#replayFrom(endTick + 1);
  }

  /**
   * Fait rejouer depuis `fromTick`, avec les bornes qui viennent d'arriver, les
   * ticks que la horde a DEJA simules. Rien si elle ne l'a pas encore atteint.
   * Etape 17b : plus a la reception — au rejeu unique du prochain pas
   * (`#replayLate`), avec les morts et les ordres du meme lot. Le garde
   * `> lastHordeTick − ROLLBACK_DEPTH_TICKS` dit que l'anneau tiendra encore
   * `fromTick − 1` apres l'enregistrement de ce pas.
   *
   * ponytail: trop vieux pour l'anneau (`ROLLBACK_DEPTH_TICKS`), on ne rejoue
   * pas et l'ecart reste, compte dans `lateFreezes` ; l'afficher au HUD comme
   * `lateDeaths` si ca se voit.
   */
  #replayFrom(fromTick: number): void {
    const current = this.#lastHordeTick - 1;
    if (fromTick > current) {
      return;
    }
    if (
      fromTick - 1 <= this.#lastHordeTick - ROLLBACK_DEPTH_TICKS ||
      !this.#hordeHistory.holds(fromTick - 1)
    ) {
      this.#lateFreezes++;
      return;
    }
    this.#freezeReplayFrom = Math.min(this.#freezeReplayFrom, fromTick);
  }

  /**
   * Le dernier tick gele qui vaut pour `tick` : celui du gel courant des son
   * debut, du precedent avant, et `-1` avant le debut du precedent (un gel plus
   * ancien est fini depuis longtemps).
   */
  #untilAt(tick: number): number {
    if (tick >= this.#freezeStartTick) {
      return this.#freezeUntilTick;
    }
    return tick >= this.#prevFreezeStartTick ? this.#prevFreezeUntilTick : -1;
  }

  /**
   * Facteur applique au `dt` de tout ce qui bouge (la horde) : `0` pendant
   * le gel strict, une rampe de `0` (exclu) a `1` pendant les
   * `LEVEL_RESUME_TICKS` qui suivent, `1` en fonctionnement normal. Miroir
   * exact de `Room#movementScale` cote serveur — necessaire pour que le rejeu
   * d'un tick gele ou en reprise avance exactement comme le serveur l'a fait.
   */
  #movementScale(tick: number): number {
    const resumeEnd =
      tick >= this.#freezeStartTick
        ? this.#resumeEndTick
        : tick >= this.#prevFreezeStartTick
          ? this.#prevResumeEndTick
          : -1;
    if (tick > resumeEnd) {
      return 1;
    }
    const sinceFreezeEnd = tick - this.#untilAt(tick);
    return Math.min(1, Math.max(0, sinceFreezeEnd / LEVEL_RESUME_TICKS));
  }

  #setStatus(status: ConnectionStatus, code?: number): void {
    if (this.#status !== status) {
      this.#status = status;
      this.onStatusChange(status, code);
    }
  }
}

/**
 * Les cibles des fleches de bord d'un evenement (§9.3), PURE. Sceaux, forge,
 * siege : leurs points ; convoi : le chariot ; relique : elle au sol, l'autel
 * portee ; chasse : les proies vivantes de la horde du client (un balayage
 * par image, comme `behaviorShapes`) ; noir : le porteur de lanterne, rien si
 * c'est soi.
 */
export function eventTargets(
  ev: Pick<EventView, 'kind' | 'points' | 'cart' | 'relic' | 'carrierId'>,
  horde: Horde,
  players: readonly { id: number; x: number; y: number }[],
  localId: number | null,
): { x: number; y: number }[] {
  if (ev.kind === EVENT_KIND.CONVOI) {
    return ev.cart ? [ev.cart] : [];
  }
  if (ev.kind === EVENT_KIND.RELIQUE) {
    if (ev.carrierId === 0) {
      return ev.relic ? [ev.relic] : [];
    }
    const autel = ev.points[1];
    return autel ? [autel] : [];
  }
  if (ev.kind === EVENT_KIND.CHASSE) {
    const out: { x: number; y: number }[] = [];
    for (let i = 0; i < horde.count; i++) {
      if (horde.archetype[i] === PROIE_ARCHETYPE) {
        out.push({ x: horde.x[i] ?? 0, y: horde.y[i] ?? 0 });
      }
    }
    return out;
  }
  if (ev.kind === EVENT_KIND.NOIR) {
    if (ev.carrierId === localId) {
      return [];
    }
    const p = players.find((j) => j.id === ev.carrierId);
    return p ? [{ x: p.x, y: p.y }] : [];
  }
  return [...ev.points];
}
