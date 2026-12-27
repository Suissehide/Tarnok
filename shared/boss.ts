import { archetypeIdOf, BOSS_BODY_SCALE } from './archetypes';
import { PLAYER_MAX_HP, PROJECTILE_HIT_RADIUS, TICK_HZ } from './constants';
import { CHARGE_DIR_SCALE } from './protocol';

/**
 * La charge du troll : une attaque lineaire, un long rectangle que le troll
 * traverse en tournoyant.
 *
 * ⚠️ **CE N'EST PAS UN TELEGRAPHE, C'EST UN DEPLACEMENT.** **Le boss traverse
 * le rectangle**, donc sa position est pilotee par l'attaque et non par le
 * champ de flux pendant toute la charge. Un effet qui touche le DEPLACEMENT
 * touche le contrat de replication a 0,000 px.
 *
 * **Meme parade que les zones, le gel de niveau et le vol des orbes** : le
 * serveur annonce **une fois** — origine,
 * direction, longueur, largeur, ticks de debut et de fin — et **les deux cotes
 * DERIVENT la position le long du couloir** a partir des ticks. Zero octet
 * apres l'annonce, meme position partout, par construction.
 *
 * ⚠️ **Tout ce qui est ici est PUR et sans etat.** Une `BossCharge` est une
 * valeur : elle ne bouge jamais apres son annonce, et les deux cotes n'en
 * lisent que des fonctions du tick. C'est ce qui la rend rejouable — le client
 * qui restaure sa horde a `windupTick` et rejoue jusqu'au present retombe
 * exactement sur les positions du serveur, sans avoir a sauvegarder quoi que
 * ce soit de la charge dans l'anneau (`HordeHistory`).
 *
 * ⚠️ **Les constantes de la charge vivent ICI et pas dans `constants.ts`** :
 * la largeur du couloir se DERIVE de `BOSS_BODY_SCALE`, et `constants.ts` ne
 * peut pas importer `archetypes.ts` (c'est l'inverse qui est vrai).
 */

/**
 * Duree du chargement, en ticks (1 s a `TICK_HZ`) : le boss est immobile, le
 * couloir est annonce, **rien ne fait mal**.
 *
 * ⚠️ **C'EST LA FENETRE DE REACTION, et c'est ce qui rend le telegraphe sur.**
 * Trop court, l'attaque est une taxe ; trop long, elle est decorative. A
 * `PLAYER_SPEED` (260 px/s), une seconde donne 260 px de deplacement lateral
 * pour une demi-largeur de couloir de `BOSS_CHARGE_WIDTH_PX / 2` (96 px) : un
 * joueur qui voit le rectangle et bouge en sort largement, un joueur qui ne
 * regarde pas se fait prendre. Reglage a l'oeil.
 */
export const BOSS_CHARGE_WINDUP_TICKS = TICK_HZ;

/**
 * Duree de la traversee, en ticks (0,6 s a `TICK_HZ`).
 *
 * Avec `BOSS_CHARGE_LENGTH_PX`, la vitesse de charge vaut 1 500 px/s, soit
 * 23 fois la vitesse de marche du troll (65 px/s) et presque six fois celle
 * d'un joueur : une fois partie, la charge ne se distance pas — **elle
 * s'esquive avant**, pendant le chargement.
 */
export const BOSS_CHARGE_TICKS = 18;

/**
 * Longueur du couloir, en pixels monde.
 *
 * 900 px : un peu plus d'un ecran de large a la camera actuelle, donc le
 * rectangle se lit en entier quand il apparait — un couloir plus long
 * annoncerait une menace dont on ne verrait pas la fin.
 */
export const BOSS_CHARGE_LENGTH_PX = 900;

/**
 * Largeur du couloir, en pixels monde — **la taille du corps qui le traverse**,
 * jamais un nombre choisi.
 *
 * `2 x PROJECTILE_HIT_RADIUS x BOSS_BODY_SCALE` = 192 px : exactement le
 * diametre de la hitbox du boss (`Archetype.bodyScale`). Le rectangle dessine
 * dit donc la verite sur ce qui va passer dedans.
 *
 * ⚠️ Le SPRITE, lui, est dessine a `BODY_SCALE` (1,25) de plus par
 * `HordeRenderer` — le corps deborde donc un peu du couloir, exactement comme
 * il deborde deja de sa hitbox de tir pour toute la pietaille.
 */
export const BOSS_CHARGE_WIDTH_PX = 2 * PROJECTILE_HIT_RADIUS * BOSS_BODY_SCALE;

/**
 * Degats d'une charge sur un joueur, **une seule fois par charge**.
 *
 * `PLAYER_MAX_HP / 5` : cinq charges encaissees tuent un joueur qui n'esquive
 * jamais, une seule ne le condamne pas. Deux fois et demie le contact ordinaire
 * (`CONTACT_DAMAGE`), parce qu'une attaque annoncee une seconde a l'avance doit
 * couter plus cher que de frotter un monstre.
 *
 * ⚠️ **C'est un REGLAGE DE JEU, pas un invariant** : **aucun test ne doit
 * ecrire 20 en dur**. Les assertions se derivent de cette constante ou la
 * comparent a `CONTACT_DAMAGE`.
 */
export const BOSS_CHARGE_DAMAGE = PLAYER_MAX_HP / 5;

/**
 * Ticks entre la fin d'une charge et le moment ou la suivante peut s'annoncer
 * (2 s a `TICK_HZ`).
 *
 * Avec le chargement et la traversee, une charge revient donc toutes les
 * ~3,6 s : assez pour que le boss marche entre deux — il doit rester une
 * creature qui avance vers vous, pas une machine a couloirs.
 */
export const BOSS_CHARGE_COOLDOWN_TICKS = 2 * TICK_HZ;

/**
 * Le genre d'une attaque de boss, tel qu'il voyage (u8).
 *
 * ⚠️ **Toutes sont des `BossCharge`** : la meme annonce, les memes trois ticks,
 * le meme rejeu. Une attaque sur place est une charge de longueur NULLE —
 * `chargePointAt` tient alors le boss a l'origine, et `resolveChargeHit` frappe
 * le disque de diametre `width` autour de lui.
 */
export const ATTACK = {
  /** Le couloir du troll. */
  CHARGE: 0,
  /** Un grand cercle autour du boss, qui frappe d'un coup. */
  FRAPPE: 1,
  /** La frappe du minotaure : elle laisse un sol gele qui ralentit (`frostFactorAt`). */
  GIVRE: 2,
  /** Trois couronnes d'eclats de glace (`EnemyShots`), sans degats au corps. */
  SALVE: 3,
  /** L'ours appelle sa meute (`Room`), sans degats au corps. */
  APPEL: 4,
  /** Une charge courte et rapide, que l'ours enchaine. */
  RUEE: 5,
} as const;

export interface AttackDef {
  /** Chargement, en ticks : la fenetre de reaction. */
  windup: number;
  /** Du depart a la fin, en ticks. Le boss est tenu jusqu'au bout. */
  active: number;
  /** Ticks APRES le depart pendant lesquels l'attaque blesse ; `0` : jamais. */
  hurts: number;
  length: number;
  /** Le diametre de ce qui blesse (le couloir, ou le cercle sur place). */
  width: number;
  damage: number;
  /** De la fin de celle-ci a l'annonce de la suivante, en ticks. */
  cooldown: number;
  /** Au-dela de cette distance du joueur vise, l'attaque est sautee. */
  reach: number;
}

/** Combien de temps le sol reste gele apres la frappe de givre, en ticks. */
export const FROST_TICKS = 2 * TICK_HZ;
/** La vitesse d'un joueur sur le sol gele, en part de la sienne. */
export const FROST_SPEED_FACTOR = 0.55;

/** La salve : `SALVE_RINGS` couronnes de `SALVE_SHOTS` eclats, decalees d'un demi-pas. */
export const SALVE_RINGS = 3;
export const SALVE_RING_TICKS = 10;
export const SALVE_SHOTS = 14;
/** Un eclat vole plus longtemps qu'un os de gnoll : la salve doit porter loin. */
export const SALVE_LIFETIME_S = 2.6;

/** La meute de l'ours : tant de betes, plus tant par joueur. */
export const PACK_BASE = 4;
export const PACK_PER_PLAYER = 4;

/**
 * Les reglages de chaque attaque. Reglages de depart, a juger au playtest.
 *
 * ⚠️ **Une attaque s'esquive en marchant** : a `PLAYER_SPEED`, le chargement
 * suffit pour sortir de `width / 2`. `boss.test.ts` le garde pour toutes.
 *
 * ⚠️ **`GIVRE.cooldown >= FROST_TICKS`** : l'attaque suivante REMPLACE la
 * charge en cours, donc le sol gele. Garde par le meme test.
 */
export const ATTACKS: Readonly<Record<number, AttackDef>> = {
  [ATTACK.CHARGE]: {
    windup: BOSS_CHARGE_WINDUP_TICKS,
    active: BOSS_CHARGE_TICKS,
    hurts: BOSS_CHARGE_TICKS,
    length: BOSS_CHARGE_LENGTH_PX,
    width: BOSS_CHARGE_WIDTH_PX,
    damage: BOSS_CHARGE_DAMAGE,
    cooldown: BOSS_CHARGE_COOLDOWN_TICKS,
    reach: Number.POSITIVE_INFINITY,
  },
  [ATTACK.FRAPPE]: {
    windup: 36,
    active: 12,
    hurts: 3,
    length: 0,
    width: 480,
    damage: PLAYER_MAX_HP / 4,
    cooldown: BOSS_CHARGE_COOLDOWN_TICKS,
    reach: 340,
  },
  [ATTACK.GIVRE]: {
    windup: 36,
    active: 12,
    hurts: 3,
    length: 0,
    width: 520,
    damage: PLAYER_MAX_HP / 5,
    cooldown: FROST_TICKS,
    reach: 360,
  },
  [ATTACK.SALVE]: {
    windup: TICK_HZ,
    active: (SALVE_RINGS - 1) * SALVE_RING_TICKS + 6,
    hurts: 0,
    length: 0,
    width: BOSS_CHARGE_WIDTH_PX,
    damage: 0,
    cooldown: BOSS_CHARGE_COOLDOWN_TICKS,
    // Ce que vole un eclat, moins une marge : de plus loin, rien n'arriverait.
    reach: 620,
  },
  [ATTACK.APPEL]: {
    windup: 40,
    active: 15,
    hurts: 0,
    length: 0,
    width: BOSS_CHARGE_WIDTH_PX,
    damage: 0,
    cooldown: BOSS_CHARGE_COOLDOWN_TICKS,
    // La meute nait autour de l'ours : de plus loin, elle se perdrait en route.
    reach: 900,
  },
  [ATTACK.RUEE]: {
    windup: 18,
    active: 10,
    hurts: 10,
    length: 420,
    width: BOSS_CHARGE_WIDTH_PX,
    damage: PLAYER_MAX_HP / 8,
    cooldown: 12,
    reach: Number.POSITIVE_INFINITY,
  },
};

/**
 * Ce que chaque boss enchaine, en boucle. ⚠️ **Au moins une attaque sans limite
 * de portee par boss, et qu'elle AVANCE** : ne a 2 000 px et plus, un boss qui
 * s'arreterait pour tirer sur place mettrait 40 s a arriver.
 */
export const BOSS_PATTERNS: Readonly<Record<number, readonly number[]>> = {
  [archetypeIdOf('troll')]: [ATTACK.CHARGE, ATTACK.FRAPPE],
  [archetypeIdOf('minotaur')]: [ATTACK.GIVRE, ATTACK.SALVE, ATTACK.CHARGE],
  [archetypeIdOf('bear')]: [ATTACK.APPEL, ATTACK.RUEE, ATTACK.RUEE, ATTACK.RUEE],
};

export function attackOf(kind: number): AttackDef {
  const def = ATTACKS[kind];
  if (!def) {
    throw new Error(`attaque de boss inconnue : ${kind}`);
  }
  return def;
}

/**
 * L'attaque du boss `archetype` a partir du rang `from` de son enchainement,
 * pour une cible a `distance` : la premiere a portee, et le rang d'apres.
 *
 * ⚠️ **`clear` faux : aucune attaque qui avance.** Une charge vers un joueur
 * derriere une falaise jetait le boss dans un cul-de-sac, hors de son chemin ;
 * il y revenait, rechargeait, et n'arrivait jamais. `null` : il marche.
 */
export function nextAttack(
  archetype: number,
  from: number,
  distance: number,
  clear = true,
): { kind: number; next: number } | null {
  const pattern = BOSS_PATTERNS[archetype] ?? [];
  for (let k = 0; k < pattern.length; k++) {
    const kind = pattern[(from + k) % pattern.length] ?? ATTACK.CHARGE;
    const def = attackOf(kind);
    if (distance <= def.reach && (clear || def.length === 0)) {
      return { kind, next: from + k + 1 };
    }
  }
  return null;
}

/**
 * Le facteur de vitesse d'un joueur en `(x, y)` : `FROST_SPEED_FACTOR` sur le
 * sol qu'une frappe de givre vient de geler, `1` partout ailleurs. PURE : la
 * MEME fonction au salon (`Room.step`) et dans la prediction
 * (`GameClient#localSpeed`).
 */
export function frostFactorAt(
  charge: BossCharge | null,
  x: number,
  y: number,
  tick: number,
): number {
  if (!charge || !frozenGroundAt(charge, tick)) {
    return 1;
  }
  const dx = x - charge.x;
  const dy = y - charge.y;
  const r = charge.width / 2;
  return dx * dx + dy * dy <= r * r ? FROST_SPEED_FACTOR : 1;
}

/** Le sol de cette attaque est-il gele au tick `tick` ? */
export function frozenGroundAt(charge: BossCharge, tick: number): boolean {
  return (
    charge.kind === ATTACK.GIVRE && tick > charge.startTick && tick <= charge.endTick + FROST_TICKS
  );
}

/**
 * Une charge annoncee. **Immuable** : c'est une valeur, pas un etat.
 *
 * Les trois ticks sont ABSOLUS (`Room.tick` / le compteur local aligne dessus),
 * jamais des durees relatives a la reception : c'est ce qui fait qu'un client
 * en retard de trois ticks retombe sur la meme position que le serveur, en
 * rejouant.
 */
export interface BossCharge {
  /** Le genre d'attaque (`ATTACK`). */
  readonly kind: number;
  /** Identite de l'entite qui charge — c'est elle, et elle seule, que la charge deplace. */
  readonly entityId: number;
  /** Origine du couloir : la position du boss au moment de l'annonce, arrondie. */
  readonly x: number;
  readonly y: number;
  /**
   * Direction du couloir, quantifiee (voir `CHARGE_DIR_SCALE`).
   *
   * ⚠️ **De norme 1 A LA QUANTIFICATION PRES, et pas renormalisee.** L'ecart
   * est d'au plus 1e-4, soit 0,09 px sur toute la longueur — et il est le MEME
   * des deux cotes, ce qui est la seule chose qui compte ici.
   */
  readonly dirX: number;
  readonly dirY: number;
  /** Longueur du couloir, en pixels monde. */
  readonly length: number;
  /** Largeur du couloir, en pixels monde — c'est aussi le diametre du corps qui le traverse. */
  readonly width: number;
  /** Tick de l'annonce : le chargement commence, le rectangle apparait. */
  readonly windupTick: number;
  /** Tick auquel le boss s'elance. Rien ne fait mal avant. */
  readonly startTick: number;
  /** Tick auquel il arrive au bout du couloir. */
  readonly endTick: number;
}

/**
 * Construit une charge visant `(targetX, targetY)` depuis `(x, y)` au tick
 * `tick`.
 *
 * ⚠️ **LA DIRECTION EST FIGEE ICI, une fois pour toutes.** Le couloir vise,
 * mais **il ne suit pas** : c'est ce qui rend l'esquive possible, et un couloir
 * qui suivrait sa cible serait une taxe, pas une attaque.
 * Aucune fonction de ce fichier ne prend de cible en parametre — il n'y a
 * qu'ICI qu'une position de joueur entre dans une charge.
 *
 * ⚠️ **Arrondit l'origine et quantifie la direction**, pour que la valeur
 * construite survive le passage sur le fil A L'IDENTIQUE (voir
 * `CHARGE_DIR_SCALE`). `shared/protocol.test.ts` le verifie par aller-retour.
 *
 * Cible confondue avec l'origine : direction `(1, 0)`. Ce n'est pas une garde
 * de politesse — un joueur exactement sur le boss est atteignable (le corps
 * fait 192 px de large) — et une direction nulle donnerait un couloir de
 * longueur nulle, donc une charge qui ne deplace rien et ne touche personne.
 */
export function makeBossCharge(
  entityId: number,
  x: number,
  y: number,
  targetX: number,
  targetY: number,
  tick: number,
  kind: number = ATTACK.CHARGE,
): BossCharge {
  const def = attackOf(kind);
  const ox = Math.round(x);
  const oy = Math.round(y);
  const dx = targetX - ox;
  const dy = targetY - oy;
  const norm = Math.hypot(dx, dy);
  const ux = norm > 0 ? dx / norm : 1;
  const uy = norm > 0 ? dy / norm : 0;
  const startTick = tick + def.windup;
  return {
    kind,
    entityId,
    x: ox,
    y: oy,
    dirX: Math.round(ux * CHARGE_DIR_SCALE) / CHARGE_DIR_SCALE,
    dirY: Math.round(uy * CHARGE_DIR_SCALE) / CHARGE_DIR_SCALE,
    length: def.length,
    width: def.width,
    windupTick: tick,
    startTick,
    endTick: startTick + def.active,
  };
}

/**
 * La charge PILOTE-t-elle la position du boss au tick `tick` ?
 *
 * Vrai du chargement (ou il le tient immobile a l'origine) jusqu'a la fin de la
 * traversee. C'est ce predicat, jamais la simple presence d'une charge, qui dit
 * qu'une charge agit — meme discipline que `ZoneField.aliveAt` : une charge
 * finie reste en memoire, inerte, pour que le rejeu puisse la retrouver.
 *
 * ⚠️ **Le boss est immobile PENDANT LE CHARGEMENT, et c'est une decision.** Un
 * boss qui continuerait de marcher pendant que son couloir est affiche
 * laisserait l'origine du rectangle derriere lui : le dessin mentirait sur d'ou
 * part la charge, et l'esquive porterait sur une information fausse.
 */
export function chargeHoldsAt(charge: BossCharge, tick: number): boolean {
  return tick >= charge.windupTick && tick <= charge.endTick;
}

/**
 * La charge FAIT-elle mal au tick `tick` ?
 *
 * ⚠️ **RIEN NE FAIT MAL PENDANT LE CHARGEMENT** : c'est la fenetre de reaction
 * du joueur. La borne basse est STRICTE — au tick de depart, la progression
 * vaut encore 0 et le corps n'a pas bouge d'un pixel ; ce qui blesse, c'est le
 * corps **en mouvement**.
 */
export function chargeHurtsAt(charge: BossCharge, tick: number): boolean {
  return (
    tick > charge.startTick &&
    tick <= Math.min(charge.endTick, charge.startTick + attackOf(charge.kind).hurts)
  );
}

/**
 * La charge est-elle encore en CHARGEMENT au tick `tick` — le boss arme son
 * coup, le couloir se remplit, rien n'a bouge ?
 *
 * Le rendu s'en sert pour figer le boss sur la premiere image de son
 * animation d'attaque tant que le dash n'est pas parti.
 *
 * ⚠️ **COMPOSEE de `chargeHoldsAt`, jamais reecrite a cote** : recopier
 * `tick >= charge.windupTick` ici donnerait deux bornes basses a tenir
 * d'accord.
 *
 * ⚠️ **La borne haute est STRICTE, exactement comme la borne basse de
 * `chargeHurtsAt` est stricte.** Au tick de depart, `chargeProgressAt` vaut
 * encore 0 mais le dash EST parti : c'est l'instant ou l'animation doit
 * s'elancer. Un `<=` la ferait partir un tick trop tard, et le boss paraitrait
 * glisser une image avant de s'animer.
 */
export function chargeWindsUpAt(charge: BossCharge, tick: number): boolean {
  return chargeHoldsAt(charge, tick) && tick < charge.startTick;
}

/**
 * Fraction du couloir parcourue au tick `tick`, dans `[0, 1]`.
 *
 * Bornee aux deux bouts : `0` pendant tout le chargement, `1` une fois arrive.
 * Purement arithmetique sur des entiers — c'est ce qui la rend identique des
 * deux cotes du fil, sans un octet echange apres l'annonce.
 */
export function chargeProgressAt(charge: BossCharge, tick: number): number {
  const span = charge.endTick - charge.startTick;
  if (span <= 0) {
    return 1;
  }
  return Math.min(1, Math.max(0, (tick - charge.startTick) / span));
}

/**
 * Position du boss au tick `tick`, ecrite dans `out` (`out[0]` = x, `out[1]` =
 * y).
 *
 * Ecrit dans un tampon plutot que d'allouer une paire : appelee a chaque tick
 * par `Horde.step`, meme discipline que `FlowField.sampleDirection`.
 */
export function chargePointAt(charge: BossCharge, tick: number, out: Float32Array): void {
  const t = chargeProgressAt(charge, tick) * charge.length;
  out[0] = charge.x + charge.dirX * t;
  out[1] = charge.y + charge.dirY * t;
}
