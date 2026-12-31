import {
  archetypeOf,
  BOSS_ARCHETYPES,
  PORTEUR_ARCHETYPE,
  ROLES,
  type Role,
  STEP2_ARCHETYPES,
} from '@shared/archetypes';
import { MAP_SIZE, MAX_ENTITIES, TICK_HZ, WAVES_PER_PALIER } from '@shared/constants';
import { waveCountScale } from '@shared/paliers';
import { makeRandom } from '@shared/random';
import {
  columnHeading,
  FORMATION,
  type FormationId,
  formationPositions,
  type ObstacleField,
  type WaveOrder,
} from '@shared/waves';

/**
 * Decide quand une vague sort, et avec quels parametres. Les vagues sont
 * pilotees par la donnee, pas par du script. Le directeur ne vit que sur le
 * serveur : il decide, les clients obeissent.
 */

const PERIOD_TICKS = TICK_HZ * 6;

/**
 * Bornes de la toute premiere vague — voir `waveCountBounds`. Petites pour
 * laisser au joueur le temps d'obtenir ses premieres armes (premier draft).
 *
 * ⚠️ **Moins d'ennemis, c'est moins d'orbes, et le seuil de niveau ne bouge
 * pas** : un debut trop maigre repousserait la premiere arme au lieu de
 * l'avancer. Gardes : le test « un joueur passif atteint le niveau 2 » de
 * `room.test.ts` et `bench/niveau2.bench.ts`.
 */
const WAVE1_MIN_COUNT = 8;
const WAVE1_MAX_COUNT = 14;

/**
 * Bornes en regime etabli : le joueur doit s'y sentir submerge. C'est ce que
 * les bancs mesurent.
 */
const STEADY_MIN_COUNT = 100;
const STEADY_MAX_COUNT = 240;

/**
 * Nombre de vagues sur lesquelles les bornes interpolent lineairement entre la
 * premiere vague et le regime etabli. A `PERIOD_TICKS` (6 s), 30 vagues font
 * 180 s : une montee sensible, sans que « progressif » se lise comme « jamais ».
 *
 * ⚠️ **L'allonger fait echouer `bench/niveau2.bench.ts`**, et pas par famine
 * d'orbes : la rampe pese sur les vagues qui entourent l'arrivee du premier
 * boss, et quand la pietaille se clairseme, le joueur solo (qui vise la menace
 * la plus proche) vide son chargeur dans le boss pendant que le reste de la
 * vague arrive au contact. Moins de pietaille rend le boss PLUS dangereux au
 * joueur seul. Le rallonger redeviendra possible quand la visee ou le moment
 * d'apparition du boss changeront.
 */
const RAMP_WAVES = 30;

/**
 * La part de la MONTEE des vagues que voit une equipe de `players` joueurs :
 * 40 % seul, +20 % par joueur, 100 % a quatre (voir `waveCountBounds`). La
 * horde se partage, les joueurs non : un joueur seul tient un secteur, pas
 * quatre.
 *
 * Le besoin d'XP d'un niveau suit la meme part (`xpToNextLevel`,
 * `shared/paliers.ts`) : seul ou a quatre, on monte au meme rythme.
 */
export function playerShare(players: number): number {
  return Math.min(1, (Math.max(1, players) + 1) / 5);
}

/**
 * La formation du boss, et celle de repli des vagues ordinaires, dont chaque
 * monstre a sinon la sienne (`FORMATION_OF`).
 *
 * `FORMATION.RING` n'encercle pas : c'est un PETIT anneau autour de l'ancre.
 *
 * ⚠️ **Le tirage reste consomme** meme sur une liste d'un seul element : le
 * flux du generateur ne doit pas se decaler, le test de determinisme du
 * directeur le verrouille.
 */
const FORMATION_POOL = [FORMATION.ENCIRCLE];

/**
 * La formation propre a chaque monstre, par nom d'archetype : elle se lit comme
 * une signature. Absent d'ici : l'encerclement.
 */
export const FORMATION_OF: Readonly<Record<string, FormationId>> = {
  // En colonne : ceux qui marchent au pas, et arrivent en file.
  skull: FORMATION.COLUMN,
  'paddle-shark': FORMATION.COLUMN,
  snake: FORMATION.COLUMN,
  gnoll: FORMATION.COLUMN,
  // En grappes : les meutes, et ceux qui valent par leurs voisins (morts a
  // relever, explosions en chaine, aura).
  spider: FORMATION.CLUSTER,
  'giant-bat': FORMATION.CLUSTER,
  'torch-goblin': FORMATION.CLUSTER,
  'bomb-fish': FORMATION.CLUSTER,
  'hex-shaman': FORMATION.CLUSTER,
  // Tout autour : la maree, les voleurs, les feux croises, les gardiens.
  gnome: FORMATION.ENCIRCLE,
  thief: FORMATION.ENCIRCLE,
  'slingshot-gnome': FORMATION.ENCIRCLE,
  'harpoon-shark': FORMATION.ENCIRCLE,
  lizard: FORMATION.ENCIRCLE,
};

/**
 * Distance entre le joueur vise et l'ancre d'une colonne ou de grappes.
 *
 * ⚠️ **Ces formations s'etalent AUTOUR de leur ancre** : ancrees sur le joueur
 * comme l'encerclement, elles naitraient dans ses jambes.
 */
const APPROACH_DISTANCE = 2100;

/**
 * Aucun monstre d'une colonne ou d'une grappe ne nait plus pres d'un joueur :
 * hors de l'ecran, meme en 2560 px de large (le monde s'affiche a l'echelle 1).
 */
export const APPROACH_MIN_DISTANCE = 1300;

/**
 * Part de la vague qui doit naitre sur la terre ferme. En dessous, les noyes
 * seraient tous ramenes sur les memes cellules de la cote.
 */
const APPROACH_MIN_LAND = 0.7;

/** Les cotes essayes, en huitiemes de tour : d'abord dans l'axe de la colonne. */
const APPROACH_SIDES = [0, 4, 2, 6, 1, 5, 3, 7];

/**
 * L'ancre d'une colonne ou de grappes, sur un cote du joueur vise, ou `null` si
 * aucun cote ne convient (mer, bord de carte, coequipier trop pres).
 *
 * ⚠️ **Aucun tirage** : le cote se derive de la graine de l'ordre, comme l'axe de
 * la colonne (`columnHeading`), qui pointe donc vers le joueur.
 */
function approachAnchor(
  order: WaveOrder,
  playerX: readonly number[],
  playerY: readonly number[],
  ground?: ObstacleField,
): { anchorX: number; anchorY: number } | null {
  const xs = new Float32Array(order.count);
  const ys = new Float32Array(order.count);
  for (const side of APPROACH_SIDES) {
    const angle = columnHeading(order.seed) + (side * Math.PI) / 4;
    const anchorX = Math.round(order.anchorX + Math.cos(angle) * APPROACH_DISTANCE);
    const anchorY = Math.round(order.anchorY + Math.sin(angle) * APPROACH_DISTANCE);
    if (anchorX < 0 || anchorX > MAP_SIZE || anchorY < 0 || anchorY > MAP_SIZE) {
      continue;
    }
    formationPositions({ ...order, anchorX, anchorY }, xs, ys);
    let land = 0;
    let near = false;
    for (let i = 0; i < order.count && !near; i++) {
      const x = xs[i] ?? 0;
      const y = ys[i] ?? 0;
      near = playerX.some(
        (px, p) => Math.hypot(px - x, (playerY[p] ?? 0) - y) < APPROACH_MIN_DISTANCE,
      );
      if (!ground || ground.blocked[cellOf(ground, x, y)] !== 1) {
        land++;
      }
    }
    if (!near && land >= order.count * APPROACH_MIN_LAND) {
      return { anchorX, anchorY };
    }
  }
  return null;
}

function cellOf(ground: ObstacleField, x: number, y: number): number {
  const cx = Math.min(ground.cols - 1, Math.floor(x / ground.cellSize));
  const cy = Math.min(ground.rows - 1, Math.floor(y / ground.cellSize));
  return cy * ground.cols + cx;
}

/** Les archetypes tirables, ranges par role (`ROLES`). */
const POOLS: Readonly<Record<Role, readonly number[]>> = {
  nuee: STEP2_ARCHETYPES.filter((id) => archetypeOf(id).role === 'nuee'),
  troupe: STEP2_ARCHETYPES.filter((id) => archetypeOf(id).role === 'troupe'),
  brute: STEP2_ARCHETYPES.filter((id) => archetypeOf(id).role === 'brute'),
  colosse: STEP2_ARCHETYPES.filter((id) => archetypeOf(id).role === 'colosse'),
};

// Le poids des roles (part de vagues lourdes) et la premiere vague ou chacun
// peut sortir vivent dans `ROLES`. Le poids de `brute` est le vrai levier de
// difficulte, regle au banc `bench/kills.bench.ts` ; ouvrir les lourds trop
// tot rend intermittent le test « un joueur passif atteint le niveau 2 » de
// `room.test.ts`.

/**
 * Bornes `[min, max]` du nombre d'entites d'une vague, selon son NUMERO, donc le
 * temps de jeu. Pure, sans tirage : `dueWave` tire `count` dedans, puis le
 * creneau du cycle le multiplie (`waveSlot`).
 *
 * ⚠️ **Le temps, jamais le niveau** : une rampe qui suivait le niveau punissait
 * aussitot l'equipe qui venait de se renforcer. (Les PV, eux, suivent le
 * niveau : `LEVEL_HP_SCALE`.)
 *
 * ⚠️ **Monotone et bornee** : les bornes ne BAISSENT jamais et ne depassent
 * jamais `MAX_ENTITIES`. C'est cette forme que le test verrouille, pas les
 * valeurs des constantes, faites pour etre retouchees.
 */
export function waveCountBounds(waveNumber: number, share = 1): { min: number; max: number } {
  // ⚠️ **La part des joueurs ne pese que sur la MONTEE, jamais sur la premiere
  // vague** : `WAVE1_*` est regle pour le joueur SEUL. La reduire aussi
  // affame le solo (`room.test.ts`, « la run est jouable »).
  const t = share * Math.min(1, Math.max(0, (waveNumber - 1) / (RAMP_WAVES - 1)));
  const min = Math.round(WAVE1_MIN_COUNT + t * (STEADY_MIN_COUNT - WAVE1_MIN_COUNT));
  const max = Math.round(WAVE1_MAX_COUNT + t * (STEADY_MAX_COUNT - WAVE1_MAX_COUNT));
  return { min: Math.min(min, MAX_ENTITIES), max: Math.min(max, MAX_ENTITIES) };
}

/** Les roles deja ouverts a la vague `waveNumber` (`ROLES.firstWave`). */
function ouvert(r: Role, waveNumber: number): boolean {
  return waveNumber >= ROLES[r].firstWave && POOLS[r].length > 0;
}

/**
 * Tire un role parmi `roles`, au poids de `ROLES`, parmi ceux deja ouverts ;
 * `troupe` si aucun ne l'est.
 */
function pickRole(rng: () => number, roles: readonly Role[], waveNumber: number): Role {
  const ouverts = roles.filter((r) => ouvert(r, waveNumber));
  const total = ouverts.reduce((n, r) => n + ROLES[r].weight, 0);
  let roll = rng() * total;
  for (const r of ouverts) {
    roll -= ROLES[r].weight;
    if (roll < 0) {
      return r;
    }
  }
  return ouverts[ouverts.length - 1] ?? 'troupe';
}

/** Un archetype du role, au hasard. */
function pickInRole(rng: () => number, role: Role): number {
  const pool = POOLS[role];
  return pool[Math.floor(rng() * pool.length)] ?? 0;
}

/**
 * Le creneau d'une vague ordinaire. Chaque vague melange un role PRINCIPAL et
 * une ESCORTE.
 *
 * - `main` : les roles ou tirer le principal (au poids de `ROLES`) ;
 * - `escort` : le premier role OUVERT de la liste, different du principal ;
 * - `share` : la part de l'effectif qui va a l'escorte ;
 * - `size` : multiplie l'effectif de la vague entiere.
 */
interface Slot {
  phase: 'pic' | 'relache' | 'montee';
  main: readonly Role[];
  escort: readonly Role[];
  share: number;
  size: number;
}

/** Vagues du pic, qui suivent celle du boss : on est submerge. */
export const PEAK_WAVES = 3;
/** Vagues de la relache : on nettoie, on ramasse, on respire. */
export const CALM_WAVES = 3;
/** Taille d'une vague de relache. Jamais vide : la horde ne disparait pas. */
const CALM_SIZE = 0.1;
/** Taille de la premiere et de la derniere vague d'une montee. */
const RISE_FROM = 0.4;
const RISE_TO = 1.2;
/**
 * Taille d'une vague de pic : au debut de la run, ce qu'elle gagne par vague
 * ecoulee, et son plafond (10 min). Au-dela, seul le palier la fait grandir :
 * trois vagues sans plafond rempliraient la horde (`MAX_ENTITIES`).
 */
const PEAK_SIZE = 2;
const PEAK_GROWTH = 0.01;
const PEAK_MAX = 3;

const MELANGE = {
  main: ['troupe', 'brute', 'nuee'],
  escort: ['colosse', 'brute', 'troupe'],
  share: 0.2,
} as const;

/**
 * Les vagues d'avant le premier boss, a tour de role. ⚠️ **Reglees au plus
 * juste pour le joueur seul** : sans les deux petites, les robots meurent plus
 * souvent dans la premiere minute (`bench/tension.bench.ts`) ; plus maigres,
 * elles le privent d'orbes pour son niveau 2 (`bench/niveau2.bench.ts`).
 */
const OPENING: readonly Omit<Slot, 'phase'>[] = [
  { main: ['nuee'], escort: ['troupe'], share: 0.2, size: 1 },
  { main: ['troupe'], escort: ['brute', 'nuee'], share: 0.25, size: 1 },
  { ...MELANGE, size: 1.3 },
  { main: ['troupe'], escort: [], share: 0, size: 0.5 },
];

/** Les vagues d'une montee, a tour de role. */
const RISE_MIX: readonly Pick<Slot, 'main' | 'escort' | 'share'>[] = [
  { main: ['nuee'], escort: ['troupe'], share: 0.2 },
  { main: ['troupe'], escort: ['brute', 'nuee'], share: 0.25 },
  MELANGE,
];

/**
 * Le CYCLE de tension, cale sur le boss : il ouvre le PIC, puis vient la
 * RELACHE, puis la MONTEE jusqu'au boss suivant. `rang` : vagues ordinaires
 * deja sorties depuis le dernier boss ; `gap` : combien il en faut avant le
 * suivant (`BOSS_GAP_WAVES`), qui fait donc la longueur de la montee.
 *
 * ⚠️ **Les pics grandissent avec le numero de vague** : la rampe
 * (`waveCountBounds`) est plate apres `RAMP_WAVES`, c'est eux qui la relaient.
 *
 * Avant le premier boss (`premier`), la rampe EST la montee (`OPENING`).
 */
export function waveSlot(rang: number, gap: number, waveNumber: number, premier: boolean): Slot {
  if (premier) {
    return { phase: 'montee', ...(OPENING[rang % OPENING.length] ?? { ...MELANGE, size: 1 }) };
  }
  if (rang < PEAK_WAVES) {
    const size = Math.min(PEAK_MAX, PEAK_SIZE + PEAK_GROWTH * waveNumber);
    return { phase: 'pic', ...MELANGE, size };
  }
  const monte = rang - PEAK_WAVES - CALM_WAVES;
  if (monte < 0) {
    return { phase: 'relache', main: ['nuee'], escort: [], share: 0, size: CALM_SIZE };
  }
  const t = Math.min(1, monte / Math.max(1, gap - PEAK_WAVES - CALM_WAVES - 1));
  return {
    phase: 'montee',
    ...(RISE_MIX[monte % RISE_MIX.length] ?? MELANGE),
    size: RISE_FROM + t * (RISE_TO - RISE_FROM),
  };
}

/**
 * Nombre d'entites de la vague de boss. **Un, et c'est une regle de
 * conception, pas un reglage** : la vie du boss ne voyage sur le fil que parce
 * qu'il est UN. Dix boss seraient de la pietaille d'elite, a vie serveur seul.
 */
const BOSS_WAVE_COUNT = 1;

/**
 * Vagues ordinaires entre deux boss, tirees a chaque boss : 78, 102 ou 126 s
 * d'un boss au suivant. Le premier vient apres `WAVES_PER_PALIER`.
 *
 * ⚠️ **Au-dessus des 65 s qu'une equipe met a tuer un boss** (mediane de
 * `bench/boss.bench.ts`) : a un boss toutes les 30 s, ils s'empilaient, et seul
 * le plus ancien attaque.
 *
 * ⚠️ **Plus longs que `PEAK_WAVES + CALM_WAVES`** : le reste est la montee, de
 * 36, 60 ou 84 s, qui ne se devine donc pas.
 */
export const BOSS_GAP_WAVES: readonly number[] = [12, 16, 20];

/**
 * Le porteur de coffre : demande a la 2e vague (groupe) de chaque palier, boss
 * compris dans le compte des vagues.
 */
export const PORTEUR_WAVE_IN_PALIER = 2;

/**
 * ...mais jamais a moins de 50 vagues (50 x 6 s = 5 min) du precedent.
 *
 * ⚠️ Une equipe qui tue les boss a mesure change de palier toutes les 30 a
 * 90 s : sans ce plancher, « un par palier » deviendrait un porteur par
 * minute. Un palier qui passe sa 2e vague sans porteur n'en aura pas : rien ne
 * se rattrape.
 */
export const PORTEUR_MIN_GAP_WAVES = 50;

/**
 * Distance entre le joueur cible par la vague et l'ancre du porteur. La
 * formation `POINT` le pose a 40 px pres ; pres d'un bord, `formationPositions`
 * le ramene dans la carte, donc PLUS PRES — c'est le « ~ » du design.
 */
export const PORTEUR_SPAWN_DISTANCE = 1500;

/**
 * Les evenements bonus (etape 14, §2.1) : marques a la 3e vague (groupe) d'un
 * palier, boss compris dans le compte — le porteur vient a la 2e.
 */
export const EVENT_WAVE_IN_PALIER = 3;

/** ...jamais a moins de 40 vagues (40 x 6 s = 4 min) du precedent. */
export const EVENT_MIN_GAP_WAVES = 40;

/**
 * ...et pas avant la vague qui tombe, au plus tot, a 2 min de jeu (decision
 * de Leo). Une vague n tombe au plus tot au tick `n x PERIOD_TICKS` ; un gel
 * retarde les vagues, jamais ne les avance. ⚠️ **Ecrit en formule** : si la
 * cadence des vagues change, le seuil suit. C'est un MINIMUM : le premier
 * evenement est a la premiere 3e vague de palier a partir de celle-ci.
 */
export const EVENT_FIRST_WAVE = Math.ceil((120 * TICK_HZ) / PERIOD_TICKS);

export class WaveDirector {
  #nextWaveId = 1;
  readonly #rng: () => number;

  /**
   * Le palier courant, `0` pour le premier — l'argument `k` des formules de
   * `shared/paliers.ts`.
   *
   * ⚠️ **Il n'avance QU'A la mort d'un boss** (`bossDefeated`), jamais a un
   * tick : c'est ce qui rend le rythme elastique.
   */
  #palier = 0;

  /** Vagues ordinaires a passer avant le prochain boss. */
  #bossGap = WAVES_PER_PALIER;
  /** Rang du dernier boss dans `BOSS_ARCHETYPES`, `-1` avant le premier. */
  #lastBoss = -1;

  /** Vagues ordinaires emises depuis le dernier boss demande. */
  #wavesInPalier = 0;
  /** Vagues (groupes) emises depuis le debut : le numero qui fait la rampe. */
  #waveNumber = 0;

  /**
   * `waveId` du DERNIER boss demande, `null` avant le premier. Pas un verrou :
   * plusieurs boss peuvent vivre a la fois.
   */
  #bossWaveId: number | null = null;

  /** Vagues (groupes) emises depuis le debut du palier ; remis a zero par `bossDefeated`. */
  #wavesSincePalier = 0;
  /** `#waveNumber` du dernier porteur demande. */
  #lastPorteurWave = Number.NEGATIVE_INFINITY;
  /**
   * Vrai entre la demande d'un porteur et `porteurGone` : un porteur en vie
   * bloque le suivant (jamais deux a la fois).
   */
  #porteurEnJeu = false;

  /** `#waveNumber` du dernier evenement marque. */
  #lastEventWave = Number.NEGATIVE_INFINITY;
  /**
   * La graine de l'evenement du a la derniere vague, lue UNE fois par le
   * salon (`takeEventSeed`). ⚠️ **Pas de `#evenementEnJeu`, contrairement au
   * porteur** : un evenement dure au plus `EVENT_DURATION_TICKS` ticks
   * vivants (11 vagues au plus), loin des 40 du plancher — un second garde
   * serait de ceux qu'aucun test ne tient.
   */
  #eventSeed: number | null = null;

  constructor(seed: number) {
    this.#rng = makeRandom(seed);
  }

  /** Le palier courant (`0` pour le premier). Voir `shared/paliers.ts`. */
  get palier(): number {
    return this.#palier;
  }

  /**
   * `waveId` du boss du palier en cours, `null` si aucun n'est attendu.
   *
   * Le salon s'en sert pour reconnaitre, juste apres `due`, que l'ordre qu'il
   * vient de recevoir EST le boss.
   */
  get bossWaveId(): number | null {
    return this.#bossWaveId;
  }

  /**
   * Le boss du palier est mort : le palier suivant commence.
   *
   * ⚠️ **Appele depuis le lot de morts UNIQUE du tick** (`Room.step`), jamais
   * depuis un second chemin de mort : le rejeu client en depend.
   */
  bossDefeated(): void {
    // Pas de verrou : un boss vient toutes les `#bossGap` vagues, qu'un
    // autre vive ou non, et CHAQUE boss abattu fait monter le palier.
    this.#palier++;
    this.#wavesSincePalier = 0;
  }

  /**
   * Le boss demande n'est jamais apparu — la horde etait pleine quand son
   * ordre est tombe (`Horde.spawn` tronque a `capacity`).
   *
   * La demande est rejouee a la prochaine echeance, sans faire avancer le
   * palier.
   */
  bossMissing(): void {
    this.#wavesInPalier = this.#bossGap;
  }

  /**
   * Le porteur demande n'est plus en jeu : il est mort, ou son ordre n'a rien
   * fait naitre (horde pleine), ou il a ete retire hors du lot de morts.
   *
   * ⚠️ **La SEULE sortie de `#porteurEnJeu`**, pour tous les cas. Sans elle,
   * plus aucun porteur pour le reste de la run.
   */
  porteurGone(): void {
    this.#porteurEnJeu = false;
  }

  /**
   * Ajoute l'ordre du porteur EN DERNIER a `groupe` s'il est du — boss
   * compris. ⚠️ **Aucun tirage dans `#rng`** : sa graine et sa direction se
   * DERIVENT de la graine du premier ordre, deja tiree. Les ordres ordinaires
   * restent bit-identiques ; seuls les `waveId` qui suivent se decalent.
   * L'ancre voyage en int16 : le client ne derive pas l'angle, il la lit.
   */
  #avecPorteur(groupe: WaveOrder[], tick: number, anchorX: number, anchorY: number): WaveOrder[] {
    const principal = groupe[0];
    if (
      !principal ||
      this.#wavesSincePalier !== PORTEUR_WAVE_IN_PALIER ||
      this.#waveNumber - this.#lastPorteurWave < PORTEUR_MIN_GAP_WAVES ||
      this.#porteurEnJeu
    ) {
      return groupe;
    }
    const seed = (principal.seed ^ 0x5f3a_c0f1) >>> 0;
    const angle = (seed / 0x1_0000_0000) * Math.PI * 2;
    this.#lastPorteurWave = this.#waveNumber;
    this.#porteurEnJeu = true;
    groupe.push({
      waveId: this.#nextWaveId++,
      spawnTick: tick,
      seed,
      archetype: PORTEUR_ARCHETYPE,
      formation: FORMATION.POINT,
      anchorX: Math.round(anchorX + Math.cos(angle) * PORTEUR_SPAWN_DISTANCE),
      anchorY: Math.round(anchorY + Math.sin(angle) * PORTEUR_SPAWN_DISTANCE),
      count: 1,
    });
    return groupe;
  }

  /**
   * Marque un evenement si la vague qui sort le doit. ⚠️ **Aucun tirage dans
   * `#rng`, et pas meme un `waveId`** : un evenement n'est pas un ordre de
   * vague, et sa graine se DERIVE de celle de l'ordre principal, deja tiree,
   * par un autre masque que celui du porteur. Le lieu, le genre et l'etat
   * vivent dans le salon, qui seul connait les joueurs vivants et les murs.
   */
  #marquerEvenement(principal: WaveOrder | undefined): void {
    if (
      !principal ||
      this.#waveNumber < EVENT_FIRST_WAVE ||
      this.#wavesSincePalier !== EVENT_WAVE_IN_PALIER ||
      this.#waveNumber - this.#lastEventWave < EVENT_MIN_GAP_WAVES
    ) {
      return;
    }
    this.#lastEventWave = this.#waveNumber;
    this.#eventSeed = (principal.seed ^ 0x2c9e_7d43) >>> 0;
  }

  /** La graine de l'evenement du a cette vague, ou `null` ; la lit et l'oublie. */
  takeEventSeed(): number | null {
    const s = this.#eventSeed;
    this.#eventSeed = null;
    return s;
  }

  /**
   * Le prochain boss, jamais deux fois le meme de suite. ⚠️ **DERIVE de la
   * graine de l'ordre**, comme `#bossGap` : aucun tirage de plus dans `#rng`.
   */
  #nextBoss(seed: number): number {
    const n = BOSS_ARCHETYPES.length;
    this.#lastBoss = this.#lastBoss < 0 ? seed % n : (this.#lastBoss + 1 + (seed % (n - 1))) % n;
    return BOSS_ARCHETYPES[this.#lastBoss] ?? 0;
  }

  /**
   * Un `waveId` neuf, hors du cycle : les petits d'un diviseur, les morts d'un
   * necromancien. Meme compteur que les vagues, donc jamais deux fois le meme.
   */
  allocWaveId(): number {
    return this.#nextWaveId++;
  }

  /** Le numero de la derniere vague (groupe) emise, `0` avant la premiere. */
  get waveNumber(): number {
    return this.#waveNumber;
  }

  /**
   * Rend l'ordre PRINCIPAL de la vague due a ce tick, ou null. Les tests et les
   * bancs qui ne veulent qu'un ordre par vague l'utilisent ; le salon, lui,
   * prend le groupe entier (`dueWave`).
   */
  due(
    tick: number,
    playerX: readonly number[],
    playerY: readonly number[],
    level = 1,
  ): WaveOrder | null {
    return this.dueWave(tick, playerX, playerY, level)[0] ?? null;
  }

  /**
   * Rend la vague due a ce tick — un GROUPE d'ordres, principal puis escorte,
   * tous au meme tick et autour du meme joueur, chacun dans la formation de son
   * monstre — ou `[]`. Le nombre de joueurs fixe la part de la rampe
   * (`playerShare`), des que l'equipe a passe le niveau 1 (`level`).
   * `ground` : le decor, pour ne pas faire venir une colonne de la mer.
   *
   * ⚠️ **Chaque ordre garde son `waveId` et voyage seul** : un groupe, ce sont
   * deux `WAVE_ORDER` emis au meme tick. Le fil ne change pas ; les clients
   * font naitre les deux dans l'ordre d'arrivee, comme le serveur.
   */
  dueWave(
    tick: number,
    playerX: readonly number[],
    playerY: readonly number[],
    level = 1,
    ground?: ObstacleField,
  ): WaveOrder[] {
    if (tick === 0 || tick % PERIOD_TICKS !== 0 || playerX.length === 0) {
      return [];
    }

    // Ancrage SUR un joueur : la densite se calcule par grappe de joueurs
    // proches, pas globalement.
    const target = Math.floor(this.#rng() * playerX.length);
    const anchorX = Math.round(playerX[target] ?? 0);
    const anchorY = Math.round(playerY[target] ?? 0);

    this.#waveNumber++;
    this.#wavesSincePalier++;
    const waveNumber = this.#waveNumber;
    // ⚠️ **La part ne s'applique qu'a partir du niveau 2** (voir `playerShare`).
    const share = level >= 2 ? playerShare(playerX.length) : 1;
    const { min, max } = waveCountBounds(waveNumber, share);
    // ⚠️ **Tire AVANT de savoir si c'est un boss, et toujours** : le flux du
    // generateur ne doit pas dependre de la vitesse a laquelle les boss meurent.
    const tirage = min + this.#rng() * (max - min);
    const formation = (): number =>
      FORMATION_POOL[Math.floor(this.#rng() * FORMATION_POOL.length)] ?? 0;

    if (this.#wavesInPalier >= this.#bossGap) {
      // Le boss : un ordre, seul.
      const seed = (this.#rng() * 0xffff_ffff) >>> 0;
      const boss: WaveOrder = {
        waveId: this.#nextWaveId++,
        spawnTick: tick,
        seed,
        archetype: this.#nextBoss(seed),
        formation: formation(),
        anchorX,
        anchorY,
        count: BOSS_WAVE_COUNT,
      };
      this.#bossWaveId = boss.waveId;
      this.#wavesInPalier = 0;
      this.#bossGap = BOSS_GAP_WAVES[(seed >>> 8) % BOSS_GAP_WAVES.length] ?? WAVES_PER_PALIER;
      this.#marquerEvenement(boss);
      return this.#avecPorteur([boss], tick, anchorX, anchorY);
    }

    const slot = waveSlot(
      this.#wavesInPalier,
      this.#bossGap,
      waveNumber,
      this.#bossWaveId === null,
    );
    this.#wavesInPalier++;
    // L'effectif de la vague entiere, a l'echelle du palier et du creneau.
    const total = tirage * waveCountScale(this.#palier) * slot.size;
    const borne = (n: number): number => Math.max(1, Math.min(MAX_ENTITIES, Math.round(n)));

    const mainRole = pickRole(this.#rng, slot.main, waveNumber);
    const escortRole = slot.escort.find((r) => r !== mainRole && ouvert(r, waveNumber));
    const partEscorte = escortRole ? slot.share : 0;

    const ordre = (role: Role, part: number): WaveOrder => {
      const seed = (this.#rng() * 0xffff_ffff) >>> 0;
      const archetype = pickInRole(this.#rng, role);
      const encerclement: WaveOrder = {
        waveId: this.#nextWaveId++,
        spawnTick: tick,
        seed,
        archetype,
        formation: formation(),
        anchorX,
        anchorY,
        // Le role fait la taille : une nuee deborde, un colosse vient presque seul.
        count: borne(total * part * archetypeOf(archetype).countFactor),
      };
      const propre = FORMATION_OF[archetypeOf(archetype).name] ?? FORMATION.ENCIRCLE;
      if (propre === FORMATION.ENCIRCLE) {
        return encerclement;
      }
      const order = { ...encerclement, formation: propre };
      const ancre = approachAnchor(order, playerX, playerY, ground);
      return ancre ? { ...order, ...ancre } : encerclement;
    };

    const out = [ordre(mainRole, 1 - partEscorte)];
    if (escortRole) {
      out.push(ordre(escortRole, partEscorte));
    }
    this.#marquerEvenement(out[0]);
    return this.#avecPorteur(out, tick, anchorX, anchorY);
  }
}
