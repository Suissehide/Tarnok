import { applicationsOf, CARD, type Card } from '@shared/cards';
import {
  COLOSSUS_HP_STEP,
  LIFESTEAL_DPS_CAP,
  SECOND_WIND_TICKS,
  SHIELD_CALM_TICKS,
  SHIELD_POOL,
  TICK_HZ,
  TRANSCENDANCE_MAX_HP,
  WEAPON_SLOTS,
} from '@shared/constants';
import { ELEMENT, elementOf } from '@shared/elements';
import type { Loadout } from '@shared/loadout';
import {
  PASSIVES,
  type Passive,
  type PassiveKind,
  type PassiveRule,
  passiveOf,
} from '@shared/passives';
import { NO_TOKEN, OUTCOME } from '@shared/protocol';
import { normalizeRarity, RARITY } from '@shared/rarity';
import {
  CALIBRE_PER_UPGRADE,
  CHAIN_PER_UPGRADE,
  DAMAGE_PER_UPGRADE,
  EFFECT_RADIUS_PER_STACK,
  EXECUTE_PER_UPGRADE,
  FIRE_RATE_PER_UPGRADE,
  GROWTH_PER_UPGRADE,
  OPENING_PER_UPGRADE,
  PIERCE_PER_UPGRADE,
  POINT_BLANK_PER_UPGRADE,
  POINT_BLANK_RADIUS,
  RANGE_PER_UPGRADE,
  RELENTLESS_MAX_HITS,
  RELENTLESS_MEMORY_TICKS,
  RELENTLESS_PER_HIT,
  RICOCHET_PER_UPGRADE,
  SHARDS_PER_UPGRADE,
  stackGain,
  UPGRADE,
  VELOCITY_PER_UPGRADE,
  VENOM_PER_UPGRADE,
  WEAPON_MASTERY,
  type WeaponKind,
  weaponOf,
} from '@shared/weapons';

import { COMBO_IDS, reactionHelp } from './combos';
import { elementBadge, elementLabel } from './element-icons';
import { paintWeapons } from './hud';
import { avatar, iconImg, PLAYER_COLORS, passiveIcon, playerIndex, weaponIcon } from './icons';

/**
 * L'ecran de draft.
 *
 * 1. **Les intentions sont visibles.** Le jeton de chaque joueur se pose sur la
 *    carte qu'il vise, et tout le monde le voit : sans cela, il ne reste qu'un
 *    menu, et la negociation qui fait l'interet du draft n'a aucun support.
 * 2. **La revelation est asymetrique et simultanee.** La meme carte s'illumine
 *    chez le gagnant et se consume chez les perdants : la perte se lit au lieu
 *    d'etre subie.
 *
 * La carte porte aussi ce qu'elle vaut (element d'une arme, bonus d'un
 * passif) — voir `cardDetail`.
 */

/** Ce que l'ecran lit — la surface de `GameClient` qui concerne le draft, et rien d'autre. */
export interface DraftSource {
  readonly localId: number | null;
  readonly hordeTick: number;
  readonly draftCards: readonly Card[];
  readonly draftDeadlineTick: number;
  readonly draftIntents: ReadonlyMap<number, number>;
  readonly draftOutcomes: readonly DraftOutcomeView[];
  readonly draftSettled: boolean;
  readonly isFrozen: boolean;
  /** Le niveau atteint, pour le ruban de titre. Optionnel : les doubles de test s'en passent. */
  readonly level?: number;
  /** L'etalage est un coffre : le ruban dit « Coffre ». Optionnel, comme `level`. */
  readonly draftIsChest?: boolean;
  /** L'etalage est un etalage d'evenement (etape 14) : le ruban dit « Événement ». Optionnel. */
  readonly draftIsEvent?: boolean;
  /** Le miroir d'inventaire, pour l'indicateur d'empilement de chaque carte. */
  loadoutOf?(playerId: number): Loadout;
  /** La classe d'un joueur, pour son portrait sur le bandeau du gagnant. Optionnel : repli sur la premiere classe. */
  classOf?(playerId: number): number | undefined;
  /** Les joueurs de la partie : leurs armes disent quelles reactions une carte ouvrirait. Optionnel. */
  readonly playerIds?: readonly number[];
  /** Le pseudo d'un joueur pour le bandeau du gagnant. Optionnel : repli sur « Joueur N ». */
  nameOf?(playerId: number): string;
  placeToken(cardIndex: number): void;
}

/**
 * Combien de temps l'etal reste apres le `DRAFT_RESULT` : le temps de voir
 * SA carte s'allumer, pas plus. Le serveur ferme le gel AU tick du resultat,
 * donc chaque instant de plus cache un monde qui a repris.
 */
export const DRAFT_REVEAL_MS = 250;

/**
 * Idem quand le joueur n'a PAS eu ce qu'il visait (jeton perdu, carte
 * d'office) : l'etal est alors le seul endroit qui le dit. Cale sur la rampe
 * de reprise (`LEVEL_RESUME_TICKS`), pendant laquelle le monde est ralenti.
 */
export const DRAFT_SURPRISE_MS = 1000;

export interface DraftOutcomeView {
  playerId: number;
  cardIndex: number;
  outcome: number;
}

/**
 * L'etat d'une carte, tel qu'il s'ecrit dans `data-state` — donc tel que les
 * tests le lisent et que la CSS l'anime.
 *
 * - `won` : elle s'illumine, je l'ai eue ;
 * - `lost` : elle se consume — **ma** carte, celle ou j'avais pose mon jeton,
 *   qu'un autre a eue ;
 * - `taken` : un autre l'a eue sans que je la vise (elle ne brule pas) ;
 * - `idle` : rien de decide, elle s'estompe une fois la resolution passee.
 *
 * Aucune carte n'est reservee : une carte deja visee par un allie reste
 * posable — c'est la negociation.
 */
export type DraftCardState = 'idle' | 'taken' | 'won' | 'lost';

export function playerColor(playerId: number): string {
  return PLAYER_COLORS[playerIndex(playerId)] ?? '#ffffff';
}

/**
 * L'indicateur d'empilement : combien d'exemplaires de CETTE carte le joueur
 * local possede deja. Vide sans miroir d'inventaire ou avant le WELCOME.
 */
export function stacksLabel(
  card: Card,
  source: Pick<DraftSource, 'localId' | 'loadoutOf'>,
): string {
  if (source.localId === null || !source.loadoutOf) {
    return '';
  }
  const loadout = source.loadoutOf(source.localId);
  const owned =
    card.nature === CARD.PASSIVE
      ? loadout.stacksOf(card.refId)
      : loadout.stacksOfWeapon(card.refId);
  if (owned === 0) {
    return 'Nouveau';
  }
  return card.nature === CARD.PASSIVE ? `Possédé ×${owned}` : upgradeLabel(card);
}

/** Ce que SALVO multiplie, hors des tirs. */
const COUNTED: Partial<Record<WeaponKind, string>> = {
  frappe: 'éclair',
  faisceau: 'rayon',
  onde: 'onde',
};

/**
 * Ce qu'une carte d'arme ameliore chez qui la possede deja : la maitrise
 * (`WEAPON_MASTERY`), que toute carte donne, puis son aspect (`UPGRADE`). La
 * carte « degats » les compose en un seul nombre.
 */
export function upgradeLabel(card: Card): string {
  const maitrise = 1 + WEAPON_MASTERY;
  const degats = (card.upgrade ?? weaponOf(card.refId).perks[0]) === UPGRADE.DAMAGE;
  const gain = degats ? maitrise * (1 + DAMAGE_PER_UPGRADE) : maitrise;
  const texte = `+${Math.round((gain - 1) * 100)} % dégâts`;
  return degats ? texte : `${texte}, ${aspectLabel(card)}`;
}

const pct = (f: number): string => `${Math.round(f * 100)} %`;

/** Les aspects que leur etiquette ne suffit pas a expliquer : leur regle en entier. */
const ASPECT_HELP: Readonly<Record<number, string>> = {
  [UPGRADE.OPENING]: `Le premier coup de cette arme sur chaque ennemi fait +${pct(OPENING_PER_UPGRADE)} de dégâts.`,
  [UPGRADE.RELENTLESS]: `Chaque coup d’affilée sur le même ennemi ajoute ${pct(RELENTLESS_PER_HIT)} de dégâts, jusqu’à ${pct(RELENTLESS_PER_HIT * RELENTLESS_MAX_HITS)}. Le compte repart de zéro après ${RELENTLESS_MEMORY_TICKS / TICK_HZ} s sans le toucher.`,
  [UPGRADE.POINT_BLANK]: `Cette arme fait +${pct(POINT_BLANK_PER_UPGRADE)} de dégâts aux ennemis à moins de ${POINT_BLANK_RADIUS} px de vous.`,
  [UPGRADE.EXECUTE]: `Un ennemi que cette arme laisse sous ${pct(EXECUTE_PER_UPGRADE)} de ses PV meurt aussitôt, sauf les boss.`,
};

function aspectLabel(card: Card): string {
  const weapon = weaponOf(card.refId);
  switch (card.upgrade ?? weapon.perks[0]) {
    case UPGRADE.FIRE_RATE:
      return `+${pct(FIRE_RATE_PER_UPGRADE)} cadence`;
    case UPGRADE.ZONE:
      return weapon.kind === 'faisceau'
        ? `+${pct(EFFECT_RADIUS_PER_STACK)} largeur`
        : `+${pct(EFFECT_RADIUS_PER_STACK)} zone`;
    case UPGRADE.PIERCE:
      return `Transperce +${PIERCE_PER_UPGRADE}`;
    case UPGRADE.RANGE:
      // La frappe vise a portee : la carte l'eloigne, comme un tir.
      return (weapon.kind === 'tir' || weapon.kind === 'frappe') && weapon.projectileSpeed > 0
        ? `+${pct(RANGE_PER_UPGRADE)} portée`
        : `+${pct(RANGE_PER_UPGRADE)} durée`;
    case UPGRADE.CALIBRE:
      return `+${pct(CALIBRE_PER_UPGRADE)} calibre`;
    case UPGRADE.VELOCITY:
      return `+${pct(VELOCITY_PER_UPGRADE)} vitesse`;
    case UPGRADE.DETONATION:
      return 'Explose à l’impact';
    case UPGRADE.VENOM:
      return `Venin ${pct(VENOM_PER_UPGRADE)}`;
    case UPGRADE.RICOCHET:
      return `Ricochet +${RICOCHET_PER_UPGRADE}`;
    case UPGRADE.HOMING:
      return 'Guidage +';
    case UPGRADE.SHARDS:
      return `+${SHARDS_PER_UPGRADE} éclats`;
    case UPGRADE.GROWTH:
      return `Grossit en vol +${pct(GROWTH_PER_UPGRADE)}`;
    case UPGRADE.CHAIN:
      return `+${CHAIN_PER_UPGRADE} rebond de foudre`;
    case UPGRADE.OPENING:
      return `+${pct(OPENING_PER_UPGRADE)} 1er coup`;
    case UPGRADE.RELENTLESS:
      return `+${pct(RELENTLESS_PER_HIT)} en série`;
    case UPGRADE.POINT_BLANK:
      return `+${pct(POINT_BLANK_PER_UPGRADE)} de près`;
    case UPGRADE.EXECUTE:
      return `Achève sous ${pct(EXECUTE_PER_UPGRADE)}`;
    default: {
      const n = stackGain(weapon);
      // Une frappe ne tire pas de projectile : SALVO lui ajoute un eclair.
      const unite = COUNTED[weapon.kind] ?? 'projectile';
      return `+${n} ${unite}${n > 1 ? 's' : ''}`;
    }
  }
}

/**
 * Pourquoi le joueur ne peut PAS prendre cette carte, ou `null` s'il le peut.
 *
 * ⚠️ **Le serveur refuse le jeton en silence** (`Draft#eligible`) : sans ce
 * message, le clic sur une arme aux slots pleins ne fait rien et se lit comme
 * un bug. La regle reste `canTake`, jamais recopiee ici, pour que l'ecran et
 * le serveur ne divergent pas.
 *
 * Un passif n'est jamais bloque (`canTake` rend toujours `true`) : seule une
 * arme a une raison de refus.
 */
export function blockedReason(card: Card, loadout: Loadout): string | null {
  if (loadout.canTake(card.nature, card.refId)) {
    return null;
  }
  return `Arsenal complet — ${loadout.weaponSlotsUsed}/${WEAPON_SLOTS} armes`;
}

/**
 * Le rappel de ce qui occupe deja les slots de cette nature : le joueur bloque
 * voit tout de suite quelles cartes de l'etalage, elles, s'empileraient.
 */
export function ownedNames(nature: number, loadout: Loadout): string {
  if (nature === CARD.PASSIVE) {
    return PASSIVES.filter((p) => loadout.stacksOf(p.id) > 0)
      .map((p) => p.label)
      .join(', ');
  }
  return loadout.weaponIds.map((id) => weaponOf(id).name).join(', ');
}

/** Secondes restantes avant l'echeance, jamais negatives. */
export function remainingSeconds(deadlineTick: number, hordeTick: number): number {
  return Math.max(0, Math.ceil((deadlineTick - hordeTick) / TICK_HZ));
}

/** La nature de la carte, en un mot — c'est elle qui dit ce qu'on gagne. */
export function natureLabel(nature: number): string {
  switch (nature) {
    case CARD.WEAPON:
      return 'Arme';
    case CARD.PASSIVE:
      return 'Passif';
    default:
      return '?';
  }
}

/** Le nom de chaque rarete, dans l'ordre de `RARITY`. */
export const RARITY_NAMES = ['Commune', 'Rare', 'Épique', 'Légendaire'] as const;

/**
 * L'etiquette de rarete : le nom ET ce que la carte vaut vraiment —
 * « Rare ×2 », et « Épique » ou « Légendaire » tout court.
 *
 * ⚠️ **Le ×N n'apparait que s'il y a plus d'une carte a promettre.** Les deux
 * paliers hauts sont des cartes de regle, a x1 : un « ×3 » promettrait des
 * cartes qu'ils ne donnent pas. Le compte vient de `applicationsOf`, jamais
 * d'une seconde table ici.
 *
 * Vide pour une commune : la bordure grise dit deja tout.
 */
export function rarityLabel(card: Card): string {
  const rarity = normalizeRarity(card.rarity);
  if (rarity === RARITY.COMMUNE) {
    return '';
  }
  const nom = RARITY_NAMES[rarity] ?? '';
  const fois = applicationsOf(card);
  return fois > 1 ? `${nom} ×${fois}` : nom;
}

/**
 * Le nom de ce que la carte porte.
 *
 * `refId` indexe `WEAPONS` ou `PASSIVES` **selon la nature** : se tromper de
 * table donnerait un nom plausible et faux, ce qui est le pire des cas pour un
 * ecran de choix.
 */
export function cardName(card: Card): string {
  return card.nature === CARD.PASSIVE ? passiveOf(card.refId).label : weaponOf(card.refId).name;
}

/** Ce que servent les passifs qui ajoutent un aspect d'arme — voir `isAimed`. */
const VISEES = 'armes à viser';

/**
 * L'unite dans laquelle se lit la `magnitude` d'un passif, par genre.
 *
 * ⚠️ **Les magnitudes sont heterogenes** : points bruts (`maxHp`), pixels par
 * seconde (`speed`), fractions (`fireRate`, `damage`). Sans unite, « 20 » et
 * « 0,08 » cote a cote ne veulent rien dire.
 *
 * ⚠️ **`fireRate` retire une fraction de la RECHARGE**, il n'ajoute pas une
 * fraction de cadence (voir `cooldownWithBonus`) : « +8 % de cadence » serait
 * faux.
 */
const UNITES: Record<PassiveKind, (magnitude: number) => string> = {
  maxHp: (m) => `+${m} PV max`,
  speed: (m) => `+${m} px/s`,
  damage: (m) => `+${pourcent(m)} % dégâts`,
  fireRate: (m) => `−${pourcent(m)} % recharge`,
  // ⚠️ Seule unite de DEBIT du catalogue : PV par seconde. « +2 PV » se lirait
  // comme un gain unique, ce que fait « vitalite » et pas cette carte.
  regen: (m) => `+${m.toLocaleString('fr-FR')} PV/s`,
  // ⚠️ Chacun dit OU il agit : « +1 salve » sans « armes de tir » laisserait
  // croire que le halo en profite.
  critChance: (m) => `+${pourcent(m)} % critique`,
  critDamage: (m) => `+${pourcent(m)} % dégâts critiques`,
  salvo: (m) => {
    const s = m > 1 ? 's' : '';
    return `+${m} projectile${s}, éclair${s} ou rayon${s}, ${VISEES}`;
  },
  zone: (m) =>
    `+${pourcent(m * EFFECT_RADIUS_PER_STACK)} % zone ou taille des projectiles, ${VISEES}`,
  venom: (m) => `+${pourcent(m * VENOM_PER_UPGRADE)} % des dégâts en poison, ${VISEES}`,
  bounce: (m) => `+${m} ricochet, ${VISEES}`,
  resist: (m) => `+${pourcent(m)} % résistance`,
  thorns: (m) => `+${m} dégâts alentour quand on vous touche`,
  lifesteal: (m) =>
    `+${pourcent(m)} % des dégâts en PV, ${(m * LIFESTEAL_DPS_CAP).toLocaleString('fr-FR')} PV/s au plus`,
  shield: (m) => `+${m} de bouclier, rechargé après ${SHIELD_CALM_TICKS / TICK_HZ} s sans coup`,
  secondWind: (m) => `+${m} PV si ${SECOND_WIND_TICKS / TICK_HZ} s passent après un coup reçu`,
  transfusion: (m) => `+${m} PV par réaction que vous déclenchez`,
  fracture: (m) => `+${m} dégâts à l’ennemi que vous faites réagir`,
  pickupRadius: (m) => `+${m} px de ramassage`,
  echo: (m) => `+${pourcent(m)} % dégâts de vos réactions`,
  colossus: (m) => `+${pourcent(m)} % dégâts par ${COLOSSUS_HP_STEP} PV max`,
  // Seule Hâte funeste porte ce genre, et en MALUS (voir `armorOf`). L'unite
  // dit donc son EFFET au joueur — des degats SUBIS en plus, ce que
  // `hurtPlayer` applique (`back/src/combat.ts`) : un libelle qui est deja un
  // cout, d'ou `COUT_SANS_RETOURNEMENT`.
  armor: (m) => `+${pourcent(m)} % dégâts subis`,
};

/**
 * Une fraction en points de pourcentage, a une decimale au plus.
 *
 * `0.08 * 100` vaut `8.000000000000002` en virgule flottante : sans cet
 * arrondi, la carte « cadence » afficherait dix-sept chiffres.
 */
function pourcent(fraction: number): string {
  return `${Math.round(fraction * 1000) / 10}`;
}

/**
 * Le bonus qu'apporte UNE carte de ce passif, unite comprise.
 *
 * ⚠️ **Par carte, jamais un total** : c'est ce que le joueur gagne en prenant
 * celle-ci. La colonne des passifs dit deja combien d'exemplaires il possede.
 */
export function magnitudeLabel(passive: Passive): string {
  // Une carte de REGLE (Contagion, Transcendance) a une magnitude nulle par
  // convention et un `kind` decoratif (voir `Passive.rule`) : « +0 zone »
  // se lirait comme un bonus mesure.
  if (passive.magnitude === 0) {
    return '';
  }
  return UNITES[passive.kind](passive.magnitude);
}

/**
 * Les genres dont l'unite dit DEJA le cout : leur signe ne se retourne pas.
 *
 * ⚠️ Retourner le `+` dit vrai pour `maxHp` (« −40 PV max ») mais ment pour
 * `armor`, deja ecrit comme un cout : « −50 % dégâts subis » dirait le
 * contraire de ce que Hâte funeste fait subir.
 */
const COUT_SANS_RETOURNEMENT: ReadonlySet<PassiveKind> = new Set(['armor']);

/**
 * Ce que la carte COUTE, ou `null` si elle ne coute rien. Reutilise `UNITES` :
 * malus et bonus d'un meme genre se lisent dans la meme unite.
 */
export function malusLabel(passive: Passive): string | null {
  const m = passive.malus;
  if (!m) {
    return null;
  }
  const texte = UNITES[m.kind](m.magnitude);
  return COUT_SANS_RETOURNEMENT.has(m.kind) ? texte : texte.replace(/^\+/, '−');
}

/** Ce qu'apporte UNE carte de ce passif : la regle qu'elle impose, sinon son bonus chiffre. */
export function passiveEffect(passive: Passive): string {
  return passive.rule ? RULE_TEXT[passive.rule] : magnitudeLabel(passive);
}

/** L'infobulle d'un passif porte : son nom, son compte, ce que fait chaque carte et ce qu'elle coute. */
export function passiveTitle(passive: Passive, stacks: number): string {
  const cout = malusLabel(passive);
  const chacun = stacks > 1 && !passive.rule ? ' chacun' : '';
  return `${passive.label} ×${stacks} : ${passiveEffect(passive)}${cout ? `, contre ${cout}` : ''}${chacun}`;
}

/** L'infobulle d'une arme tenue : son nom, son element, ce qu'elle fait. */
export function weaponTitle(id: number): string {
  const weapon = weaponOf(id);
  return `${weapon.name} — ${elementLabel(weapon.element)}. ${KIND_HELP[weapon.kind]}`;
}

/**
 * Ce que la carte dit EN PLUS de son nom : l'element pour une arme (le nom
 * seul ne dit pas si elle COMPLETE ce qu'un allie vient de prendre), la valeur
 * pour un passif.
 *
 * Une arme neutre se lit « neutre » : `ELEMENT.NEUTRE` est une entree de la
 * table comme les autres, pas une ligne manquante.
 *
 * `color` est la teinte de l'element, lue dans `ELEMENTS` : la meme que
 * l'anneau de marque et la zone au sol. Nulle pour un passif.
 */
export function cardDetail(card: Card): { text: string; color: string | null } {
  if (card.nature === CARD.PASSIVE) {
    return { text: passiveEffect(passiveOf(card.refId)), color: null };
  }
  const element = elementOf(weaponOf(card.refId).element);
  return { text: element.name, color: cssColor(element.tint) };
}

/**
 * Une teinte `0xRRGGBB` en couleur CSS.
 *
 * ⚠️ **Prend le nombre en parametre plutot que de lire `ELEMENTS`** : ainsi le
 * test peut exercer le remplissage a six chiffres sur une teinte sombre
 * (`0x00aabb` s'ecrirait sinon « #aabb », que le navigateur ignore).
 */
export function cssColor(tint: number): string {
  return `#${tint.toString(16).padStart(6, '0')}`;
}

/** L'icone d'une carte : son arme, ou son bonus. */
export const cardIcon = (card: Card): string =>
  card.nature === CARD.PASSIVE ? passiveIcon(passiveOf(card.refId)) : weaponIcon(card.refId);

/**
 * Ce que la carte apporte, dit en une phrase dans le bandeau du bas : c'est la
 * qu'on lit, les objets de l'etal ne portent que l'essentiel.
 */
export function cardPitch(card: Card, loadout: Loadout | null): string {
  if (card.nature === CARD.PASSIVE) {
    const passive = passiveOf(card.refId);
    const owned = loadout?.stacksOf(card.refId) ?? 0;
    const cumul = owned > 0 ? ` Vous en portez déjà ${owned}.` : '';
    if (passive.rule) {
      return `${RULE_TEXT[passive.rule]}.${cumul}`;
    }
    const cout = malusLabel(passive);
    return `${magnitudeLabel(passive)}, jusqu’à la fin de la partie${cout ? `, contre ${cout}` : ''}.${cumul}`;
  }
  const weapon = weaponOf(card.refId);
  const owned = loadout?.stacksOfWeapon(card.refId) ?? 0;
  const regle = ASPECT_HELP[card.upgrade ?? -1];
  return owned > 0
    ? `Vous la portez déjà : ${upgradeLabel(card)}, sans prendre de place.${regle ? ` ${regle}` : ''}`
    : `${KIND_HELP[weapon.kind]} ${weapon.damage} dégâts.`;
}

/**
 * Ce que chaque carte de REGLE fait : `magnitudeLabel` ne dit rien d'elles.
 * Court : la phrase tient aussi sur l'etiquette de l'etal.
 */
export const RULE_TEXT: Readonly<Record<PassiveRule, string>> = {
  contagion: 'Un ennemi marqué qui meurt passe sa marque au plus proche',
  transcendance: `${TRANSCENDANCE_MAX_HP} PV max et un bouclier de ${SHIELD_POOL} qui se recharge`,
};

/**
 * Ce que chaque famille d'arme FAIT, en une phrase et sans chiffre : les
 * reglages bougent, la phrase doit rester vraie.
 */
export const KIND_HELP: Readonly<Record<WeaponKind, string>> = {
  tir: 'Des projectiles partent vers la cible.',
  halo: 'Frappe régulièrement les ennemis dans un cercle autour de vous.',
  faisceau: 'Un rayon continu qui touche tous les ennemis sur sa ligne.',
  invocation: 'Se pose au sol et frappe autour de lui pendant un temps limité.',
  onde: 'Un anneau part de vous et s’élargit, frappant tout ce qu’il franchit.',
  frappe: 'Des éclairs tombent du ciel sur les ennemis visés, après un court avertissement.',
};

interface CardCell {
  root: HTMLButtonElement;
  tokens: HTMLElement;
  /** Le bandeau du gagnant, vide (donc invisible) tant que la carte n'est pas prise. */
  winner: HTMLElement;
  /** Le joueur local ne peut pas accueillir cette carte — fige a la construction, l'inventaire ne bouge pas pendant un draft. */
  blocked: boolean;
}

export class DraftScreen {
  readonly #root: HTMLElement;
  readonly #status: HTMLElement;
  /** Le ruban « Niveau N », s'il existe dans la racine (`#draft-title`). */
  readonly #title: HTMLElement | null;
  readonly #list: HTMLElement;
  readonly #source: DraftSource;
  /** Le bandeau du bas : le detail de l'objet vise, ce qu'on porte, le temps. Absents des tests. */
  readonly #detail: HTMLElement | null;
  readonly #owned: HTMLElement | null;
  readonly #ownedLabel: HTMLElement | null;
  readonly #time: HTMLElement | null;
  /** L'objet regarde (survol ou focus), `null` : celui qui porte mon jeton. */
  #looked: number | null = null;
  /** Le plus long delai vu pour cet etal, en secondes : la jauge du temps s'y rapporte. */
  #span = 1;

  /** L'etalage actuellement dessine — sert d'identite : `GameClient` en cree un neuf a chaque `DRAFT_OPEN`. */
  #spread: readonly Card[] = [];
  #cells: CardCell[] = [];

  /**
   * Les issues **cumulees** du draft en cours, repioche comprise ; remises a
   * zero au prochain etalage.
   *
   * ⚠️ **`GameClient.draftOutcomes` ne porte que le DERNIER message** : le
   * `DRAFT_RESULT` de la repioche remplacerait les issues du premier tour, et
   * la carte du gagnant s'eteindrait au moment ou elle doit confirmer. Le
   * cumul laisse aussi au perdant sa carte brulee ET sa carte de repioche
   * allumee.
   */
  #outcomes: DraftOutcomeView[] = [];
  #lastOutcomesSeen: readonly DraftOutcomeView[] = [];
  /** L'instant (`Date.now()`) ou la revelation a commence ; `null` tant que la negociation est ouverte. */
  #settledAt: number | null = null;

  constructor(root: HTMLElement, status: HTMLElement, list: HTMLElement, source: DraftSource) {
    this.#root = root;
    this.#title = root.querySelector('#draft-title');
    this.#status = status;
    this.#list = list;
    this.#source = source;
    this.#detail = root.querySelector('#draft-detail');
    this.#owned = root.querySelector('#draft-owned');
    this.#ownedLabel = root.querySelector('#draft-owned-label');
    this.#time = root.querySelector('#draft-time');
  }

  /** A appeler a chaque image : l'ecran n'a pas d'horloge propre, il lit le client. */
  update(): void {
    const source = this.#source;
    const spread = source.draftCards;

    if (spread !== this.#spread) {
      this.#spread = spread;
      this.#outcomes = [];
      this.#lastOutcomesSeen = source.draftOutcomes;
      this.#settledAt = null;
      this.#looked = null;
      this.#span = 1;
      this.#build(spread);
    }
    if (source.draftSettled && this.#settledAt === null) {
      this.#settledAt = Date.now();
    }

    // Identite, pas contenu : `GameClient` decode un tableau neuf a chaque
    // `DRAFT_RESULT`, donc un changement de reference EST un nouveau message.
    if (source.draftOutcomes !== this.#lastOutcomesSeen) {
      this.#lastOutcomesSeen = source.draftOutcomes;
      this.#outcomes.push(...source.draftOutcomes);
    }

    // ⚠️ **`isFrozen` n'entre pas ici** : il couvre aussi la rampe de reprise,
    // ou le monde bouge deja. S'y fier laissait l'etal devant le jeu.
    const surprise = this.#outcomes.some(
      (o) => o.playerId === source.localId && o.outcome !== OUTCOME.WON,
    );
    const revealing =
      this.#settledAt !== null &&
      Date.now() - this.#settledAt < (surprise ? DRAFT_SURPRISE_MS : DRAFT_REVEAL_MS);
    const visible = spread.length > 0 && (!source.draftSettled || revealing);
    this.#root.classList.toggle('hidden', !visible);
    this.#root.classList.toggle('flex', visible);
    if (!visible) {
      return;
    }

    this.#paint(spread);
  }

  /** Le rang de l'etal courant : il date le detail affiche. */
  #serial = 0;

  /** Reconstruit les cartes. Une seule fois par etalage : le reste n'est que des attributs. */
  #build(spread: readonly Card[]): void {
    this.#serial++;
    this.#list.replaceChildren();
    this.#cells = spread.map((card, index) => {
      const rarity = normalizeRarity(card.rarity);
      const root = document.createElement('button');
      root.type = 'button';
      root.className = 'obj draft-card';
      root.dataset.index = `${index}`;
      // La rarete : la gloire derriere l'objet et la bande de l'etiquette, en CSS.
      root.dataset.rarity = `${rarity}`;
      if (rarity > RARITY.RARE) {
        root.append(span('gloire'));
      }

      // L'objet, pose sur le comptoir, sur un disque a la teinte de son element.
      const pose = span('pose');
      const img = document.createElement('img');
      img.src = cardIcon(card);
      img.alt = '';
      img.width = 184;
      img.height = 184;
      pose.append(img);

      const tokens = span('jet draft-card__tokens');

      const label = span('etiq');
      const bande = span('rar draft-card__rarity');
      for (let i = 0; i <= rarity; i++) {
        bande.append(span('pip'));
      }
      bande.append(rarityLabel(card) || (RARITY_NAMES[RARITY.COMMUNE] ?? ''));
      const nature = span('nature draft-card__nature');
      nature.textContent = natureLabel(card.nature);
      const name = span('nom draft-card__name');
      name.textContent = cardName(card);
      const stacks = span('pile draft-card__stacks');
      for (const [i, part] of stacksLabel(card, this.#source)
        .split(/(?<=,) /)
        .entries()) {
        const bonus = document.createElement('span');
        bonus.textContent = part;
        stacks.append(i > 0 ? ' ' : '', bonus);
      }
      const detail = span('des draft-card__detail');
      const { text, color } = cardDetail(card);
      detail.textContent = text;
      if (color !== null) {
        const badge = elementBadge(weaponOf(card.refId).element, 44);
        badge.classList.add('draft-card__element');
        detail.prepend(badge);
        detail.classList.add('ol');
        // Neutre n'est pas un element : le bandeau le dit, sans disque ni teinte.
        if (weaponOf(card.refId).element !== ELEMENT.NEUTRE) {
          root.dataset.element = '';
          root.style.setProperty('--el', color);
        }
      }
      label.append(bande, name, stacks, detail);
      // Ce que la carte COUTE, sous sa magnitude.
      const cout = card.nature === CARD.PASSIVE ? malusLabel(passiveOf(card.refId)) : null;
      if (cout !== null) {
        const malus = span('mal draft-card__malus');
        malus.textContent = cout;
        label.append(malus);
      }
      label.append(nature);

      // Rempli a la revelation (`#paint`), pour toute carte prise.
      const winner = span('draft-card__winner ol');

      root.append(pose, tokens, label, winner);
      // Les cendres de la consomption : trois etincelles, animees en CSS seul
      // sous `data-state="lost"`, invisibles sinon.
      for (let i = 0; i < 3; i++) {
        const cendre = span('draft-card__cendre');
        cendre.style.setProperty('--c', `${i}`);
        root.append(cendre);
      }
      root.setAttribute(
        'aria-label',
        `${cardName(card)}, ${RARITY_NAMES[rarity]}, ${natureLabel(card.nature)}`,
      );
      for (const type of ['pointerenter', 'focus'] as const) {
        root.addEventListener(type, () => {
          this.#looked = index;
        });
      }
      for (const type of ['pointerleave', 'blur'] as const) {
        root.addEventListener(type, () => {
          if (this.#looked === index) {
            this.#looked = null;
          }
        });
      }

      // Une carte que mon inventaire refuse : GRISEE et inerte, la raison au
      // survol (un bandeau chargeait trop la carte). Les jetons des autres
      // restent affiches : elle reste disputable par eux.
      const reason = this.#blockedReason(card);
      root.dataset.blocked = reason === null ? 'false' : 'true';
      if (reason !== null) {
        root.title = `${reason} — ${this.#ownedReminder(card)}`;
      }

      root.addEventListener('click', () => {
        this.#onPick(index);
      });
      this.#list.append(root);
      return { root, tokens, winner, blocked: reason !== null };
    });
  }

  #blockedReason(card: Card): string | null {
    const { localId } = this.#source;
    if (localId === null || !this.#source.loadoutOf) {
      return null;
    }
    return blockedReason(card, this.#source.loadoutOf(localId));
  }

  #ownedReminder(card: Card): string {
    const { localId } = this.#source;
    if (localId === null || !this.#source.loadoutOf) {
      return '';
    }
    const names = ownedNames(card.nature, this.#source.loadoutOf(localId));
    return card.nature === CARD.PASSIVE ? `Vos passifs : ${names}` : `Vos armes : ${names}`;
  }

  /**
   * **Poser un jeton EST la selection**, sans survol puis validation.
   *
   * Recliquer la carte ou mon jeton est pose le **retire** (`NO_TOKEN`) : le
   * joueur passe alors par l'attribution d'office, qui ne prend jamais la carte
   * d'un joueur qui en vise une. C'est le seul geste qui dit « prends-la ».
   *
   * ⚠️ **On lit l'intention du serveur, jamais une intention locale** : pas de
   * jeton optimiste. Deux clics rapides envoient deux fois le meme indice, sans
   * consequence (le serveur idempote `setToken`) ; inutile d'etrangler
   * `DRAFT_TOKEN`.
   */
  #onPick(index: number): void {
    const source = this.#source;
    const mine = source.localId;
    const already = mine === null ? undefined : source.draftIntents.get(mine);
    source.placeToken(already === index ? NO_TOKEN : index);
  }

  #paint(spread: readonly Card[]): void {
    const source = this.#source;
    const mine = source.localId;
    const settled = source.draftSettled;

    this.#root.dataset.settled = settled ? 'true' : 'false';

    const byCard = new Map<number, number[]>();
    for (const [playerId, cardIndex] of source.draftIntents) {
      const list = byCard.get(cardIndex);
      if (list) {
        list.push(playerId);
      } else {
        byCard.set(cardIndex, [playerId]);
      }
    }

    spread.forEach((card, index) => {
      const cell = this.#cells[index];
      if (!cell) {
        return;
      }
      const state = this.#stateOf(card, index, mine);
      cell.root.dataset.state = state;
      // Desactive nativement une fois la resolution fermee, ou si la carte est
      // bloquee : aucun jeton que le serveur refuserait ne part sur le fil.
      cell.root.disabled = settled || cell.blocked;
      const miens = mine !== null && source.draftIntents.get(mine) === index;
      cell.root.dataset.mine = miens ? 'true' : 'false';
      cell.root.setAttribute('aria-pressed', `${miens}`);

      // ⚠️ Tri par identifiant : l'ordre d'iteration d'une `Map` suit l'ordre
      // d'arrivee des messages, donc la latence. Les jetons sauteraient de
      // place a chaque rafraichissement.
      const holders = (byCard.get(index) ?? []).slice().sort((a, b) => a - b);
      // L'etiquette se cerne de la couleur du premier jeton ; contestee des le deuxieme.
      const first = holders[0];
      if (first === undefined) {
        cell.root.style.removeProperty('--token-color');
      } else {
        cell.root.style.setProperty('--token-color', playerColor(first));
      }
      cell.root.dataset.contested = holders.length > 1 ? 'true' : 'false';
      // ⚠️ Pas de `replaceChildren` : un jeton recree a chaque image rejouerait
      // son rebond en boucle. On retire ceux qui partent, on insere ceux qui
      // arrivent a leur rang (les deux listes sont triees par identifiant).
      const idOf = (t: Element): number => Number((t as HTMLElement).dataset.player);
      for (const t of [...cell.tokens.children]) {
        if (!holders.includes(idOf(t))) {
          t.remove();
        }
      }
      for (const id of holders) {
        const present = [...cell.tokens.children];
        if (present.some((t) => idOf(t) === id)) {
          continue;
        }
        cell.tokens.insertBefore(
          tokenFor(id, id === mine, source.classOf?.(id) ?? 0),
          present.find((t) => idOf(t) > id) ?? null,
        );
      }

      const winner = settled ? this.#winnerOf(index) : null;
      if (winner !== null && cell.winner.dataset.player !== `${winner}`) {
        cell.winner.dataset.player = `${winner}`;
        cell.winner.style.background = playerColor(winner);
        const portrait = document.createElement('img');
        portrait.src = avatar(winner, source.classOf?.(winner) ?? 0);
        portrait.alt = '';
        cell.winner.replaceChildren(portrait, source.nameOf?.(winner) ?? `Joueur ${winner}`);
      }
    });

    this.#paintDetail(spread, mine);
    const left = Math.max(0, source.draftDeadlineTick - source.hordeTick) / TICK_HZ;
    this.#span = Math.max(this.#span, left);
    this.#time?.style.setProperty('--v', settled ? '0' : `${left / this.#span}`);
    this.#status.textContent = this.#statusLine(spread, mine, settled);
    if (this.#title && source.draftIsChest) {
      this.#title.textContent = 'Coffre';
    } else if (this.#title && source.draftIsEvent) {
      this.#title.textContent = 'Événement';
    } else if (this.#title && source.level !== undefined) {
      this.#title.textContent = `Niveau ${source.level}`;
    }
  }

  /** Le detail d'UN objet a la fois : le regarde, sinon le mien, sinon le premier. */
  #paintDetail(spread: readonly Card[], mine: number | null): void {
    const { draftIntents, loadoutOf } = this.#source;
    const token = mine === null ? undefined : draftIntents.get(mine);
    const index = this.#looked ?? (token !== undefined && spread[token] ? token : 0);
    const card = spread[index];
    const loadout = mine === null || !loadoutOf ? null : loadoutOf.call(this.#source, mine);
    if (loadout && this.#owned && this.#ownedLabel) {
      paintWeapons(this.#owned, loadout, 72);
      this.#ownedLabel.textContent = `Vous portez, ${loadout.weaponSlotsUsed} sur ${WEAPON_SLOTS}`;
    }
    if (!card || !this.#detail || this.#detail.dataset.index === `${this.#serial}:${index}`) {
      return;
    }
    this.#detail.dataset.index = `${this.#serial}:${index}`;
    const texte = document.createElement('div');
    texte.className = 'grow';
    const titre = document.createElement('b');
    titre.className = 'titre ol';
    titre.textContent = cardName(card);
    const pitch = document.createElement('p');
    pitch.textContent = this.#blockedReason(card) ?? cardPitch(card, loadout);
    texte.append(titre, pitch);
    const ligne = document.createElement('div');
    ligne.className = 'row detail';
    ligne.append(texte);
    if (card.nature === CARD.WEAPON) {
      ligne.append(reactionsOf(weaponOf(card.refId).element, teamElements(this.#source)));
    }
    this.#detail.replaceChildren(ligne);
  }

  #stateOf(card: Card, index: number, mine: number | null): DraftCardState {
    let mineWon = false;
    let mineLost = false;
    let takenByOther = false;
    for (const issue of this.#outcomes) {
      if (issue.cardIndex !== index) {
        continue;
      }
      if (issue.playerId === mine) {
        if (issue.outcome === OUTCOME.LOST) {
          mineLost = true;
        } else {
          mineWon = true;
        }
      } else if (issue.outcome !== OUTCOME.LOST) {
        // ⚠️ **La perte d'un autre ne prend pas la carte.** Aujourd'hui
        // `Draft#resolve` emet toujours un `WON` par carte contestee, donc la
        // condition semble inutile ; elle est gardee (et testee directement)
        // parce que l'ecran depend du fil, pas de ce que `back/src/draft.ts`
        // emet aujourd'hui : un `LOST` pourra un jour cotoyer une carte libre.
        takenByOther = true;
      }
    }
    // La carte que J'AI obtenue prime sur celle que j'ai perdue, qui prime sur
    // « quelqu'un l'a prise » : c'est mon sort qui se lit, pas l'inventaire de
    // l'equipe.
    if (mineWon) {
      return 'won';
    }
    if (mineLost) {
      return 'lost';
    }
    if (takenByOther) {
      return 'taken';
    }
    void card;
    return 'idle';
  }

  /** Qui a pris la carte `index` (`WON` ou `AUTO`), ou `null` si personne. */
  #winnerOf(index: number): number | null {
    const issue = this.#outcomes.find((o) => o.cardIndex === index && o.outcome !== OUTCOME.LOST);
    return issue ? issue.playerId : null;
  }

  #statusLine(spread: readonly Card[], mine: number | null, settled: boolean): string {
    if (settled) {
      const gagnee = this.#outcomes.find((o) => o.playerId === mine && o.outcome !== OUTCOME.LOST);
      const card = gagnee ? spread[gagnee.cardIndex] : undefined;
      // ⚠️ L'issue qui n'est PAS un `LOST` : le perdant d'un conflit en a deux,
      // la carte perdue puis celle obtenue a la place.
      //
      // Sans carte : l'etalage n'avait rien que l'inventaire puisse accueillir.
      return card ? `Vous obtenez : ${cardName(card)}` : 'Rien cette fois.';
    }
    const seconds = remainingSeconds(this.#source.draftDeadlineTick, this.#source.hordeTick);
    // ⚠️ **« Rien », pas « attribution d'office »** : `Draft#autoPick` ne sert
    // qu'une carte que l'inventaire peut accueillir.
    if (this.#cells.length > 0 && this.#cells.every((c) => c.blocked)) {
      return `Rien ne rentre dans votre inventaire — vous ne recevrez rien cette fois (${seconds} s)`;
    }
    return `Posez votre jeton devant un objet — ${seconds} s`;
  }
}

function span(className: string): HTMLElement {
  const el = document.createElement('span');
  el.className = className;
  return el;
}

/** Les elements que l'equipe porte deja, d'apres le miroir d'inventaires. */
function teamElements(source: DraftSource): ReadonlySet<number> {
  const known = new Set<number>();
  for (const id of source.playerIds ?? (source.localId === null ? [] : [source.localId])) {
    for (const w of source.loadoutOf?.(id).weaponIds ?? []) {
      known.add(weaponOf(w).element);
    }
  }
  return known;
}

/** Les cinq reactions d'un element ; celles que l'equipe ouvrirait sont en couleur. */
export function reactionsOf(element: number, known: ReadonlySet<number>): HTMLElement {
  const root = span('row reactions');
  for (const id of COMBO_IDS) {
    const { a, b, title } = reactionHelp(id);
    if (a !== element && b !== element) {
      continue;
    }
    const other = a === element ? b : a;
    const cell = span('col reaction');
    cell.dataset.active = `${known.has(other)}`;
    cell.title = `${title}, avec ${elementLabel(other)}`;
    const img = iconImg(`re-${Math.min(a, b)}-${Math.max(a, b)}`, 72);
    cell.append(img, title);
    root.append(cell);
  }
  return root;
}

/** Un jeton : la tete du joueur sur une piece, cerclee de sa couleur. */
function tokenFor(playerId: number, isLocal: boolean, classId: number): HTMLElement {
  const token = document.createElement('i');
  token.className = 'jeton draft-token';
  token.dataset.player = `${playerId}`;
  token.dataset.local = isLocal ? 'true' : 'false';
  token.style.setProperty('--c', playerColor(playerId));
  const img = document.createElement('img');
  img.src = avatar(playerId, classId);
  img.alt = `Joueur ${playerId}`;
  token.append(img);
  return token;
}
