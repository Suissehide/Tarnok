// @vitest-environment jsdom
import { CARD, type Card } from '@shared/cards';
import { TICK_HZ, WEAPON_SLOTS } from '@shared/constants';
import { ELEMENT, ELEMENTS, elementOf } from '@shared/elements';
import { Loadout } from '@shared/loadout';
import { PASSIVES, passiveOf } from '@shared/passives';
import { NO_TOKEN, OUTCOME } from '@shared/protocol';
import { RARITY } from '@shared/rarity';
import { UPGRADE, WEAPONS, weaponOf } from '@shared/weapons';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// `?raw` de Vite : le HTML entre dans le bundle de test tel quel, sans que le
// test ait a deviner un chemin sur le disque (`import.meta.url` n'est pas une
// URL `file:` sous jsdom).
import indexHtml from '../../index.html?raw';
import {
  blockedReason,
  cardDetail,
  cssColor,
  DRAFT_REVEAL_MS,
  DRAFT_SURPRISE_MS,
  type DraftOutcomeView,
  DraftScreen,
  type DraftSource,
  magnitudeLabel,
  malusLabel,
  passiveTitle,
  playerColor,
  RARITY_NAMES,
  rarityLabel,
  remainingSeconds,
  upgradeLabel,
} from './draft';

/**
 * L'ecran de draft se teste sous jsdom : ce qu'on exige de lui est OBSERVABLE
 * dans le DOM — le jeton d'un autre joueur sur la carte qu'il vise, la carte
 * qui brule chez le perdant pendant qu'elle s'illumine chez le gagnant, et
 * l'indice envoye au serveur quand on clique.
 */

class FakeClient implements DraftSource {
  localId: number | null = 1;
  hordeTick = 0;
  draftCards: readonly Card[] = [];
  draftDeadlineTick = 0;
  draftIntents: ReadonlyMap<number, number> = new Map();
  draftOutcomes: readonly DraftOutcomeView[] = [];
  draftSettled = false;
  isFrozen = false;
  level?: number;
  draftIsChest?: boolean;
  draftIsEvent?: boolean;
  /** Absent par defaut, comme chez les doubles qui n'ont pas de miroir d'inventaire. */
  loadoutOf?(playerId: number): Loadout;
  /** Idem : sans pseudo, le bandeau dit « Joueur N ». */
  nameOf?(playerId: number): string;
  /** Ce qui est parti sur le fil — c'est la seule chose que l'ecran envoie. */
  readonly sent: number[] = [];

  placeToken(cardIndex: number): void {
    this.sent.push(cardIndex);
  }

  /** Simule un `DRAFT_INTENTS` : `GameClient` remplace la `Map` a chaque message. */
  intents(pairs: readonly [number, number][]): void {
    this.draftIntents = new Map(pairs);
  }

  /**
   * Simule un `DRAFT_RESULT` : `GameClient` decode un tableau NEUF a chaque
   * message. Il est emis une fois par draft, et ferme la negociation.
   */
  result(outcomes: DraftOutcomeView[]): void {
    this.draftOutcomes = outcomes;
    this.draftIntents = new Map();
    this.draftSettled = true;
    this.isFrozen = true;
  }
}

interface Harness {
  root: HTMLElement;
  status: HTMLElement;
  list: HTMLElement;
  client: FakeClient;
  screen: DraftScreen;
}

function harness(): Harness {
  document.body.replaceChildren();
  const root = document.createElement('div');
  root.id = 'draft';
  root.className = 'hidden';
  const status = document.createElement('p');
  const list = document.createElement('div');
  root.append(status, list);
  document.body.append(root);
  const client = new FakeClient();
  return {
    root,
    status,
    list,
    client,
    screen: new DraftScreen(root, status, list, client),
  };
}

/**
 * Un etalage lisible : quatre cartes, toutes ouvertes a tous (l'eligibilite
 * se derive de l'inventaire cote serveur).
 */
function spread(): Card[] {
  return [
    { nature: CARD.WEAPON, refId: 1 }, // eventail
    { nature: CARD.PASSIVE, refId: 1 }, // cadence
    { nature: CARD.WEAPON, refId: 3 }, // lance-flammes
    { nature: CARD.WEAPON, refId: 2 }, // arc-lourd
  ];
}

function cards(h: Harness): HTMLButtonElement[] {
  return [...h.list.querySelectorAll('button')];
}

function statesOf(h: Harness): string[] {
  return cards(h).map((c) => c.dataset.state ?? '');
}

/** Les identifiants des jetons poses sur la carte `index`, dans l'ordre affiche. */
function tokensOn(h: Harness, index: number): string[] {
  const cell = cards(h)[index];
  return [...(cell?.querySelectorAll('.draft-token') ?? [])].map(
    (t) => (t as HTMLElement).dataset.player ?? '',
  );
}

describe('le cablage vers index.html', () => {
  it('trouve les trois elements que main.ts va chercher', () => {
    // `el()` dans `main.ts` LEVE quand un identifiant manque : renommer le
    // conteneur casse le demarrage du jeu entier, pas seulement le draft. Rien
    // d'autre dans la chaine (`typecheck`, `build`) ne relit ce fichier.
    for (const id of ['draft', 'draft-status', 'draft-cards']) {
      expect(indexHtml).toContain(`id="${id}"`);
    }
  });
});

/** La meme teinte, telle que jsdom rend une couleur posee en ligne. */
function rgbOf(tint: number): string {
  return `rgb(${(tint >> 16) & 255}, ${(tint >> 8) & 255}, ${tint & 255})`;
}

/**
 * La teinte d'un element telle que `cardDetail` doit l'ecrire.
 *
 * ⚠️ **Composee ici composante par composante**, et pas avec le
 * `toString(16).padStart(6)` de la production : recopier la formule testee
 * rendrait sa mutation invisible. Et la teinte elle-meme est LUE dans
 * `ELEMENTS` — l'ecrire « #ff7a3c » en dur ferait diverger la carte et le sol
 * a la premiere retouche de palette, sans que rien ne rougisse.
 */
function hexOf(tint: number): string {
  return `#${[16, 8, 0].map((d) => ((tint >> d) & 255).toString(16).padStart(2, '0')).join('')}`;
}

describe('cardDetail — ce que la carte dit en plus de son nom (tache 19)', () => {
  it("nomme l'element d'une arme elementaire, a la teinte de cet element", () => {
    // « eventail » ne dit pas si l'arme sert la Braise ou le Givre, donc pas si
    // elle complete ce qu'un allie vient de prendre.
    const braise = WEAPONS.find((w) => w.element === ELEMENT.BRAISE);
    if (!braise) {
      throw new Error('fixture : aucune arme de Braise au catalogue');
    }
    const detail = cardDetail({ nature: CARD.WEAPON, refId: braise.id });

    expect(detail.text).toBe(elementOf(ELEMENT.BRAISE).name);
    expect(detail.color).toBe(hexOf(elementOf(ELEMENT.BRAISE).tint));
    // Le format, en plus de la valeur : une couleur CSS, pas un nombre.
    expect(detail.color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('distingue le Givre de la Braise, jusque dans la teinte', () => {
    // Deux elements differents doivent rendre deux details differents : un
    // `cardDetail` qui rendrait toujours le premier element de la table
    // passerait le test precedent tout seul.
    const givre = WEAPONS.find((w) => w.element === ELEMENT.GIVRE);
    if (!givre) {
      throw new Error('fixture : aucune arme de Givre au catalogue');
    }
    const detail = cardDetail({ nature: CARD.WEAPON, refId: givre.id });

    expect(detail.text).toBe(elementOf(ELEMENT.GIVRE).name);
    expect(detail.text).not.toBe(elementOf(ELEMENT.BRAISE).name);
    expect(detail.color).toBe(hexOf(elementOf(ELEMENT.GIVRE).tint));
  });

  it('fait lire une arme NEUTRE comme neutre, pas comme une carte incomplete', () => {
    // Un detail vide sur une arme neutre se lirait comme une information
    // manquante.
    const neutre = WEAPONS.find((w) => w.element === ELEMENT.NEUTRE);
    if (!neutre) {
      throw new Error('fixture : aucune arme neutre au catalogue');
    }
    const detail = cardDetail({ nature: CARD.WEAPON, refId: neutre.id });

    expect(detail.text).toBe(elementOf(ELEMENT.NEUTRE).name);
    expect(detail.text.length).toBeGreaterThan(0);
  });

  it('donne un element a CHAQUE arme du catalogue, teinte comprise', () => {
    // Garde du garde : les trois tests ci-dessus ne couvrent que trois armes.
    for (const w of WEAPONS) {
      const detail = cardDetail({ nature: CARD.WEAPON, refId: w.id });
      expect(detail.text).toBe(elementOf(w.element).name);
      expect(detail.color).toBe(hexOf(elementOf(w.element).tint));
    }
  });

  it('porte la valeur du passif, avec son unite, et sans teinte a poser', () => {
    const vitalite = PASSIVES.find((p) => p.kind === 'maxHp');
    if (!vitalite) {
      throw new Error('fixture : aucun passif de points de vie au catalogue');
    }

    expect(cardDetail({ nature: CARD.PASSIVE, refId: vitalite.id })).toEqual({
      // La magnitude est LUE, l'unite est pinglee : c'est le libelle qui est
      // une decision d'ecran, pas le nombre.
      text: `+${vitalite.magnitude} PV max`,
      color: null,
    });
  });

  it('lit la BONNE table : la nature decide, pas le refId', () => {
    // `refId` indexe `WEAPONS` ou `PASSIVES` selon la nature, et le meme indice
    // existe des deux cotes : un `cardDetail` qui lirait toujours les armes
    // rendrait un element plausible sur une carte de passif.
    const detail = cardDetail({ nature: CARD.PASSIVE, refId: 1 });

    expect(detail.text).toBe(magnitudeLabel(passiveOf(1)));
    expect(detail.text).not.toBe(elementOf(weaponOf(1).element).name);
  });
});

describe('cssColor — une teinte sombre reste une couleur CSS', () => {
  it('remplit a six chiffres, meme quand la composante rouge est nulle', () => {
    // ⚠️ **Aucune teinte du catalogue n'exerce ce remplissage** : `0x00aabb`
    // s'ecrirait « #aabb », que le navigateur ignore, et la carte perdrait sa
    // couleur en silence.
    expect(cssColor(0x00aabb)).toBe('#00aabb');
    expect(cssColor(0x000000)).toBe('#000000');
  });

  it('rend les teintes du catalogue telles quelles', () => {
    for (const e of ELEMENTS) {
      expect(cssColor(e.tint)).toBe(hexOf(e.tint));
    }
  });
});

describe('magnitudeLabel — une valeur sans unite ne veut rien dire', () => {
  /**
   * ⚠️ **Chaque genre avec SON unite** : les magnitudes sont heterogenes
   * (points bruts, pixels par seconde, points par seconde, fractions). Voir
   * `UNITES` dans `draft.ts`.
   */
  it.each([
    ['maxHp', ' PV max'],
    ['speed', ' px/s'],
    ['damage', ' % dégâts'],
    ['fireRate', ' % recharge'],
    // ⚠️ La seule unite de DEBIT : « regain » rend des PV par SECONDE.
    ['regen', ' PV/s'],
  ] as const)('finit %s par son unite', (kind, unite) => {
    const passive = PASSIVES.find((p) => p.kind === kind);
    if (!passive) {
      throw new Error(`fixture : aucun passif de genre ${kind}`);
    }
    expect(magnitudeLabel(passive).endsWith(unite)).toBe(true);
  });

  it('lit la magnitude du CATALOGUE : deux passifs du meme genre ne disent pas la meme chose', () => {
    // ⚠️ Deux passifs du meme genre, de valeurs differentes : un libelle
    // constant passerait tous les tests d'unite ci-dessus.
    const memeGenre = PASSIVES.filter((p) => p.kind === 'damage');
    expect(memeGenre.length).toBeGreaterThan(1);
    expect(new Set(memeGenre.map((p) => p.magnitude)).size).toBe(memeGenre.length);

    expect(new Set(memeGenre.map(magnitudeLabel)).size).toBe(memeGenre.length);
  });

  it('dit le SENS du bonus : la cadence RETIRE de la recharge, tout le reste ajoute', () => {
    // `cooldownWithBonus` retire une fraction de la recharge — « +8 % » dirait
    // le contraire. Les cartes de REGLE (magnitude nulle) n'ont pas de signe.
    for (const p of PASSIVES) {
      if (p.magnitude === 0) {
        continue;
      }
      expect(magnitudeLabel(p).startsWith(p.kind === 'fireRate' ? '−' : '+')).toBe(true);
    }
  });

  it('arrondit les fractions au lieu d afficher dix-sept chiffres', () => {
    // `0.08 * 100` peut valoir 8.000000000000002 en virgule flottante.
    for (const p of PASSIVES) {
      expect(magnitudeLabel(p)).not.toMatch(/\d{6}/);
    }
  });

  it('donne une etiquette a CHAQUE passif MESURABLE du catalogue', () => {
    // Garde du garde : ajouter un `PassiveKind` sans unite rendrait `undefined`
    // sur la carte, et le draft afficherait un trou.
    for (const p of PASSIVES) {
      if (p.magnitude === 0) {
        continue;
      }
      expect(magnitudeLabel(p)).toMatch(/^[+−]\d/);
    }
  });

  it('etape 13 : une magnitude nulle (carte de REGLE) ne s affiche pas', () => {
    // Contagion et Transcendance n'ont rien a chiffrer : leur `kind` est
    // decoratif (voir `Passive.rule`).
    const contagion = PASSIVES.find((p) => p.name === 'contagion');
    if (!contagion) {
      throw new Error('fixture');
    }
    expect(contagion.magnitude).toBe(0);
    expect(magnitudeLabel(contagion)).toBe('');
  });

  it('chaque passif dit ce qu il fait, sur sa carte comme dans son infobulle', () => {
    for (const p of PASSIVES) {
      const { text } = cardDetail({ nature: CARD.PASSIVE, refId: p.id });
      expect(text, p.name).not.toBe('');
      expect(passiveTitle(p, 1), p.name).toContain(text);
    }
  });

  it.each([
    ['critChance', '+4 % critique'],
    ['critDamage', '+30 % dégâts critiques'],
    ['salvo', '+3 projectiles, éclairs ou rayons, armes à viser'],
    ['zone', '+60 % zone ou taille des projectiles, armes à viser'],
    ['echo', '+100 % dégâts de vos réactions'],
    ['colossus', '+1 % dégâts par 10 PV max'],
    ['resist', '+10 % résistance'],
    ['pickupRadius', '+30 px de ramassage'],
    ['venom', '+40 % des dégâts en poison, armes à viser'],
    ['bounce', '+1 ricochet, armes à viser'],
    ['thorns', '+60 dégâts alentour quand on vous touche'],
    ['lifesteal', '+3 % des dégâts en PV, 1,5 PV/s au plus'],
    ['shield', '+8 de bouclier, rechargé après 3 s sans coup'],
    ['secondWind', '+4 PV si 2 s passent après un coup reçu'],
    ['transfusion', '+1 PV par réaction que vous déclenchez'],
    ['fracture', '+120 dégâts à l’ennemi que vous faites réagir'],
  ] as const)('etape 10 : %s se lit « %s »', (kind, attendu) => {
    const passive = PASSIVES.find((p) => p.kind === kind && p.magnitude > 0);
    if (!passive) {
      throw new Error(`fixture : aucun passif de genre ${kind}`);
    }
    expect(magnitudeLabel(passive)).toBe(attendu);
  });
});

describe('remainingSeconds', () => {
  it('arrondit au-dessus et ne descend jamais sous zero', () => {
    expect(remainingSeconds(100 + 5 * TICK_HZ, 100)).toBe(5);
    // Une fraction de seconde restante s'affiche « 1 s », pas « 0 s ».
    expect(remainingSeconds(101, 100)).toBe(1);
    expect(remainingSeconds(100, 100)).toBe(0);
    // Une echeance depassee (le message de fermeture n'est pas encore arrive)
    // afficherait un compte a rebours negatif sans le plancher.
    expect(remainingSeconds(100, 250)).toBe(0);
  });
});

describe("DraftScreen — l'etalage", () => {
  let h: Harness;
  beforeEach(() => {
    h = harness();
  });

  it('reste cache tant qu aucun draft n est ouvert', () => {
    h.screen.update();
    expect(h.root.classList.contains('hidden')).toBe(true);
    expect(cards(h)).toHaveLength(0);
  });

  it('dessine une carte par carte de l etalage, avec sa nature et son nom', () => {
    h.client.draftCards = spread();
    h.screen.update();

    expect(h.root.classList.contains('hidden')).toBe(false);
    expect(cards(h)).toHaveLength(4);
    expect(cards(h).map((c) => c.querySelector('.draft-card__name')?.textContent)).toEqual([
      'Moulin à lames',
      'Cadence',
      'Gueule de dragon',
      'Arbalète de siège',
    ]);
    // La nature n'est pas decorative : elle dit si `refId` indexe les armes ou
    // les passifs, et lire la mauvaise table donne un nom plausible et faux.
    expect(cards(h).map((c) => c.querySelector('.draft-card__nature')?.textContent)).toEqual([
      'Arme',
      'Passif',
      'Arme',
      'Arme',
    ]);
    expect(cards(h).map((c) => c.dataset.index)).toEqual(['0', '1', '2', '3']);
  });

  /**
   * ⚠️ `cardDetail` est gardee de son cote ; qu'elle soit appelee et son
   * resultat accroche a la carte ne l'est que par ce test.
   */
  it("porte l'element des armes et la valeur des passifs, a l'ecran", () => {
    h.client.draftCards = spread();
    h.screen.update();

    expect(cards(h).map((c) => c.querySelector('.draft-card__detail')?.textContent)).toEqual(
      spread().map((card) => cardDetail(card).text),
    );
    // L'etalage d'epreuve contient bien les deux natures ET les deux lectures :
    // sans ca, la ligne ci-dessus pourrait ne verifier qu'un seul chemin.
    expect(new Set(spread().map((c) => c.nature)).size).toBe(2);
  });

  it('dit l element d une arme par son icone, et n en met pas a un passif', () => {
    h.client.draftCards = [
      { nature: CARD.WEAPON, refId: 3 },
      { nature: CARD.PASSIVE, refId: 1 },
    ];
    h.screen.update();
    const badge = (i: number): HTMLElement | null =>
      cards(h)[i]?.querySelector<HTMLElement>('.draft-card__element') ?? null;
    expect(badge(0)?.dataset.element).toBe(`${weaponOf(3).element}`);
    expect(badge(1)).toBeNull();
  });

  it('reconstruit l etalage au draft suivant, et pas avant', () => {
    h.client.draftCards = spread();
    h.screen.update();
    const premiere = cards(h)[0];
    h.screen.update();
    expect(cards(h)[0]).toBe(premiere);

    h.client.draftCards = [{ nature: CARD.PASSIVE, refId: 0 }];
    h.screen.update();
    expect(cards(h)).toHaveLength(1);
    expect(cards(h)[0]?.querySelector('.draft-card__name')?.textContent).toBe('Vitalité');
  });

  it('affiche le chronometre de la fenetre, decompte compris', () => {
    h.client.draftCards = spread();
    h.client.hordeTick = 300;
    h.client.draftDeadlineTick = 300 + 20 * TICK_HZ;
    h.screen.update();
    expect(h.status.textContent).toBe('Posez votre jeton devant un objet — 20 s');

    // Le temps passe : c'est bien `hordeTick` qui est lu, pas une constante.
    h.client.hordeTick = 300 + 12 * TICK_HZ;
    h.screen.update();
    expect(h.status.textContent).toBe('Posez votre jeton devant un objet — 8 s');
  });
});

describe("DraftScreen — les jetons (§7.2 point 3 : sans eux, la mecanique n'existe pas)", () => {
  let h: Harness;
  beforeEach(() => {
    h = harness();
    h.client.draftCards = spread();
  });

  it('pose le jeton d un autre joueur sur la carte qu il vise, et sur elle seule', () => {
    h.client.intents([[3, 2]]);
    h.screen.update();

    expect(tokensOn(h, 2)).toEqual(['3']);
    expect(tokensOn(h, 0)).toEqual([]);
    expect(tokensOn(h, 1)).toEqual([]);
    expect(tokensOn(h, 3)).toEqual([]);
  });

  it('empile plusieurs jetons sur une carte convoitee, tries par joueur', () => {
    // Ordre d'insertion volontairement inverse : l'ordre d'iteration d'une
    // `Map` suit l'ordre d'ARRIVEE des messages, donc la latence — les jetons
    // sauteraient de place a chaque rafraichissement.
    h.client.intents([
      [4, 1],
      [2, 1],
      [3, 0],
    ]);
    h.screen.update();

    expect(tokensOn(h, 1)).toEqual(['2', '4']);
    expect(tokensOn(h, 0)).toEqual(['3']);
  });

  it('distingue mon jeton de celui des autres', () => {
    h.client.intents([
      [1, 0],
      [2, 0],
    ]);
    h.screen.update();

    const locaux = [...(cards(h)[0]?.querySelectorAll('.draft-token') ?? [])].map(
      (t) => (t as HTMLElement).dataset.local,
    );
    expect(locaux).toEqual(['true', 'false']);
    expect(cards(h)[0]?.dataset.mine).toBe('true');
    expect(cards(h)[1]?.dataset.mine).toBe('false');
  });

  it('deplace le jeton quand l intention change', () => {
    h.client.intents([[2, 0]]);
    h.screen.update();
    h.client.intents([[2, 3]]);
    h.screen.update();

    expect(tokensOn(h, 0)).toEqual([]);
    expect(tokensOn(h, 3)).toEqual(['2']);
  });

  it('garde le jeton deja pose d une image a l autre, et n insere que le nouveau a son rang', () => {
    // ⚠️ Un jeton recree a chaque image rejouerait son rebond CSS en boucle :
    // c'est l'identite DOM qui le garantit.
    h.client.intents([[3, 1]]);
    h.screen.update();
    const premier = cards(h)[1]?.querySelector('.draft-token');
    h.client.intents([
      [3, 1],
      [2, 1],
    ]);
    h.screen.update();
    h.screen.update();

    expect(tokensOn(h, 1)).toEqual(['2', '3']);
    expect(cards(h)[1]?.querySelectorAll('.draft-token')[1]).toBe(premier);
  });

  it('encadre la carte visee a la couleur du joueur, et la marque contestee au second jeton', () => {
    h.client.intents([[3, 2]]);
    h.screen.update();
    const carte = cards(h)[2];
    expect(carte?.style.getPropertyValue('--token-color')).toBe(playerColor(3));
    expect(carte?.dataset.contested).toBe('false');
    expect(cards(h)[0]?.style.getPropertyValue('--token-color')).toBe('');

    // Deux jetons : la couleur du PREMIER par identifiant, pas par arrivee.
    h.client.intents([
      [3, 2],
      [2, 2],
    ]);
    h.screen.update();
    expect(carte?.style.getPropertyValue('--token-color')).toBe(playerColor(2));
    expect(carte?.dataset.contested).toBe('true');

    // Le jeton parti, le cadre aussi.
    h.client.intents([]);
    h.screen.update();
    expect(carte?.style.getPropertyValue('--token-color')).toBe('');
  });
});

describe('DraftScreen — le geste (§4.1 : poser un jeton EST la selection)', () => {
  let h: Harness;
  beforeEach(() => {
    h = harness();
    h.client.draftCards = spread();
    h.screen.update();
  });

  it('envoie l indice de LA carte cliquee', () => {
    cards(h)[2]?.click();
    expect(h.client.sent).toEqual([2]);

    cards(h)[0]?.click();
    expect(h.client.sent).toEqual([2, 0]);
  });

  it('recliquer la carte ou mon jeton est deja pose le retire', () => {
    h.client.intents([[1, 1]]);
    h.screen.update();

    cards(h)[1]?.click();
    expect(h.client.sent).toEqual([NO_TOKEN]);

    // Une AUTRE carte reste un deplacement, jamais un retrait.
    cards(h)[2]?.click();
    expect(h.client.sent).toEqual([NO_TOKEN, 2]);
  });

  it('envoie l indice d une carte qu un AUTRE vise deja : c est ca, la negociation', () => {
    // ⚠️ **Aucune carte ne se verrouille** : poser son jeton sur la carte
    // qu'un autre convoite, c'est la negociation. La desactiver rendrait tout
    // conflit impossible depuis l'interface.
    h.client.intents([[3, 2]]);
    h.screen.update();
    expect(tokensOn(h, 2)).toEqual(['3']);
    expect(cards(h)[2]?.dataset.state).toBe('idle');
    expect(cards(h)[2]?.disabled).toBe(false);

    cards(h)[2]?.click();
    expect(h.client.sent).toEqual([2]);
  });

  it('offre les quatre cartes a tout le monde, quel que soit le joueur local', () => {
    for (const id of [1, 2, 3, 4]) {
      const autre = harness();
      autre.client.localId = id;
      autre.client.draftCards = spread();
      autre.screen.update();
      expect(statesOf(autre)).toEqual(['idle', 'idle', 'idle', 'idle']);
      expect(cards(autre).map((c) => c.disabled)).toEqual([false, false, false, false]);
    }
  });
});

describe('DraftScreen — la revelation (§4.2)', () => {
  let h: Harness;
  beforeEach(() => {
    h = harness();
    h.client.draftCards = spread();
    h.screen.update();
  });

  it('illumine ma carte et consume celle que j ai perdue, la meme carte chez chacun', () => {
    // Joueurs 1 et 3 visaient la carte 2 ; c'est le 3 qui l'emporte.
    h.client.result([
      { playerId: 3, cardIndex: 2, outcome: OUTCOME.WON },
      { playerId: 1, cardIndex: 2, outcome: OUTCOME.LOST },
    ]);
    h.screen.update();

    // Chez MOI (joueur 1) elle brule. « lost » n'est pas « pas gagnee » : la
    // carte 0, que personne n'a touchee, reste `idle`.
    expect(statesOf(h)[2]).toBe('lost');
    expect(statesOf(h)[0]).toBe('idle');

    // Le meme etat vu du gagnant : la MEME carte, illuminee.
    const chezLeGagnant = harness();
    chezLeGagnant.client.localId = 3;
    chezLeGagnant.client.draftCards = spread();
    chezLeGagnant.screen.update();
    chezLeGagnant.client.result([
      { playerId: 3, cardIndex: 2, outcome: OUTCOME.WON },
      { playerId: 1, cardIndex: 2, outcome: OUTCOME.LOST },
    ]);
    chezLeGagnant.screen.update();
    expect(statesOf(chezLeGagnant)[2]).toBe('won');
  });

  it('distingue « prise par un autre » de « perdue par moi »', () => {
    h.client.result([
      { playerId: 2, cardIndex: 1, outcome: OUTCOME.WON },
      { playerId: 3, cardIndex: 0, outcome: OUTCOME.AUTO },
      { playerId: 1, cardIndex: 2, outcome: OUTCOME.LOST },
      { playerId: 4, cardIndex: 2, outcome: OUTCOME.WON },
    ]);
    h.screen.update();

    expect(statesOf(h)).toEqual(['taken', 'taken', 'lost', 'idle']);
  });

  it('ne considere pas comme prise une carte qu un autre a seulement PERDUE', () => {
    // ⚠️ **Etat que `Draft#resolve` ne produit pas aujourd'hui** (un `LOST` y
    // cotoie toujours un `WON`). L'ecran depend du fil : ce test enonce SON
    // contrat, pas une observation du serveur.
    h.client.result([{ playerId: 2, cardIndex: 1, outcome: OUTCOME.LOST }]);
    h.screen.update();
    expect(statesOf(h)[1]).toBe('idle');
  });

  it("l attribution d office s illumine comme une victoire : c'est une carte obtenue", () => {
    h.client.result([{ playerId: 1, cardIndex: 1, outcome: OUTCOME.AUTO }]);
    h.screen.update();
    expect(statesOf(h)[1]).toBe('won');
    expect(h.status.textContent).toBe('Vous obtenez : Cadence');
  });

  it('montre au perdant ce qu il perd ET ce qu il obtient a la place, DANS LE MEME LOT', () => {
    // ⚠️ Le perdant ne rechoisit pas : ses deux issues (le `LOST` puis la
    // carte de remplacement) arrivent dans le meme `DRAFT_RESULT`. Un ecran
    // qui ne lirait que la PREMIERE s'arreterait au `LOST` : on exige les deux
    // etats a la fois, et le statut qui nomme la carte de remplacement.
    h.client.result([
      { playerId: 2, cardIndex: 0, outcome: OUTCOME.WON },
      { playerId: 1, cardIndex: 0, outcome: OUTCOME.LOST },
      { playerId: 1, cardIndex: 2, outcome: OUTCOME.AUTO },
    ]);
    h.screen.update();

    expect(statesOf(h)[0]).toBe('lost');
    expect(statesOf(h)[2]).toBe('won');
    expect(h.status.textContent).toBe('Vous obtenez : Gueule de dragon');
  });

  it('dit qu il n y a rien quand la resolution ne m attribue aucune carte', () => {
    // Cas limite reel : l'etalage epuise, `Draft#step` ne trouve plus de carte
    // libre a donner au perdant et son lot ne porte que son `LOST`. Un ecran
    // muet le laisserait croire a un bug.
    h.client.result([{ playerId: 1, cardIndex: 2, outcome: OUTCOME.LOST }]);
    h.screen.update();
    expect(h.status.textContent).toBe('Rien cette fois.');
  });

  it('n accepte plus aucun clic une fois la negociation close', () => {
    h.client.result([{ playerId: 1, cardIndex: 0, outcome: OUTCOME.WON }]);
    h.screen.update();
    expect(cards(h).every((c) => c.disabled)).toBe(true);
    cards(h)[2]?.click();
    expect(h.client.sent).toEqual([]);
  });

  it('affiche sur une carte prise par un autre le bandeau de son gagnant, nom et couleur', () => {
    h.client.result([{ playerId: 3, cardIndex: 1, outcome: OUTCOME.WON }]);
    h.screen.update();

    const bandeau = cards(h)[1]?.querySelector('.draft-card__winner') as HTMLElement | null;
    expect(cards(h)[1]?.dataset.state).toBe('taken');
    expect(bandeau?.textContent).toBe('Joueur 3');
    expect(bandeau?.dataset.player).toBe('3');
    expect(bandeau?.style.background).toBe(rgbOf(parseInt(playerColor(3).slice(1), 16)));
    expect(bandeau?.querySelector('img')?.getAttribute('src')).toContain('Avatars_');
    // Une carte que personne n'a prise n'a pas de bandeau.
    expect(cards(h)[0]?.querySelector('.draft-card__winner')?.textContent).toBe('');
  });

  it('le bandeau du gagnant porte son pseudo quand la source en a un', () => {
    h.client.nameOf = (id) => (id === 3 ? 'Zoé' : `Joueur ${id}`);
    h.client.result([{ playerId: 3, cardIndex: 1, outcome: OUTCOME.WON }]);
    h.screen.update();
    expect(cards(h)[1]?.querySelector('.draft-card__winner')?.textContent).toBe('Zoé');
  });

  it('ma carte perdue porte l etat lost ET le gagnant qui me l a prise', () => {
    h.client.result([
      { playerId: 4, cardIndex: 2, outcome: OUTCOME.WON },
      { playerId: 1, cardIndex: 2, outcome: OUTCOME.LOST },
    ]);
    h.screen.update();

    expect(cards(h)[2]?.dataset.state).toBe('lost');
    expect(cards(h)[2]?.querySelector('.draft-card__winner')?.textContent).toBe('Joueur 4');
  });

  it('remet les issues a zero au draft suivant', () => {
    h.client.result([{ playerId: 1, cardIndex: 0, outcome: OUTCOME.WON }]);
    h.screen.update();
    expect(statesOf(h)[0]).toBe('won');

    h.client.draftCards = spread();
    h.client.draftOutcomes = [];
    h.client.draftSettled = false;
    h.screen.update();
    expect(statesOf(h)).toEqual(['idle', 'idle', 'idle', 'idle']);
    expect(h.status.textContent).toMatch(/Posez votre jeton/);
  });
});

describe("DraftScreen — quand l'ecran s'arrete de dessiner (F2)", () => {
  let h: Harness;
  beforeEach(() => {
    vi.useFakeTimers();
    h = harness();
    h.client.draftCards = spread();
    h.screen.update();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('s efface DRAFT_REVEAL_MS apres un choix obtenu, meme pendant la rampe de reprise', () => {
    h.client.result([{ playerId: 1, cardIndex: 0, outcome: OUTCOME.WON }]);
    h.screen.update();
    expect(h.root.classList.contains('hidden')).toBe(false);
    expect(h.root.dataset.settled).toBe('true');

    // ⚠️ `isFrozen` reste vrai : il couvre la rampe, ou le monde bouge deja.
    expect(h.client.isFrozen).toBe(true);
    vi.advanceTimersByTime(DRAFT_REVEAL_MS - 1);
    h.screen.update();
    expect(h.root.classList.contains('hidden')).toBe(false);

    vi.advanceTimersByTime(1);
    h.screen.update();
    expect(h.root.classList.contains('hidden')).toBe(true);
  });

  it('tient DRAFT_SURPRISE_MS quand je n ai pas eu ce que je visais', () => {
    h.client.result([
      { playerId: 2, cardIndex: 0, outcome: OUTCOME.WON },
      { playerId: 1, cardIndex: 0, outcome: OUTCOME.LOST },
      { playerId: 1, cardIndex: 1, outcome: OUTCOME.AUTO },
    ]);
    h.screen.update();
    vi.advanceTimersByTime(DRAFT_SURPRISE_MS - 1);
    h.screen.update();
    expect(h.root.classList.contains('hidden')).toBe(false);
    vi.advanceTimersByTime(1);
    h.screen.update();
    expect(h.root.classList.contains('hidden')).toBe(true);
  });
});

describe('le jeton du tour precedent ne survit pas a l etalage suivant', () => {
  it('la carte reprise au niveau suivant se selectionne, elle ne se desselectionne pas', () => {
    // ⚠️ Un jeton du tour precedent encore affiche sur la meme carte ferait
    // du clic un RETRAIT (`NO_TOKEN`) au lieu d'une pose. Cas courant : un
    // passif pris revient souvent au tour suivant, au meme indice.
    const h = harness();

    // Premier tour : je pose sur la carte 1 et je la gagne.
    h.client.draftCards = spread();
    h.screen.update();
    cards(h)[1]?.click();
    expect(h.client.sent).toEqual([1]);
    h.client.intents([[1, 1]]);
    h.screen.update();
    expect(tokensOn(h, 1)).toEqual(['1']);

    h.client.result([{ playerId: 1, cardIndex: 1, outcome: OUTCOME.WON }]);
    h.screen.update();

    // Second tour : un etalage NEUF, qui contient la meme carte au meme indice.
    h.client.draftCards = spread();
    h.client.draftSettled = false;
    h.client.isFrozen = true;
    h.client.draftOutcomes = [];
    h.screen.update();

    // Plus aucun jeton nulle part : personne n'a encore pose.
    expect(tokensOn(h, 1)).toEqual([]);

    // Et le clic POSE, il ne retire pas.
    h.client.sent.length = 0;
    cards(h)[1]?.click();
    expect(h.client.sent).toEqual([1]);
    expect(h.client.sent).not.toContain(NO_TOKEN);
  });
});

/** Un inventaire aux slots d'armes pleins : Dague, Eventail, Grenade, Chakram. */
function fullWeapons(): Loadout {
  const loadout = new Loadout();
  for (const id of [0, 1, 4, 5].slice(0, WEAPON_SLOTS)) {
    loadout.addWeapon(id);
  }
  return loadout;
}

describe('une carte que mon inventaire refuse', () => {
  function blockedHarness(loadout: Loadout): Harness {
    const h = harness();
    h.client.loadoutOf = () => loadout;
    h.client.draftCards = spread();
    h.screen.update();
    return h;
  }

  it('bloque une arme NOUVELLE quand les slots sont pleins : grisee, sans bandeau, raison au survol, clic sans effet', () => {
    const h = blockedHarness(fullWeapons());
    const lance = cards(h)[2];
    expect(lance?.dataset.blocked).toBe('true');
    expect(lance?.disabled).toBe(true);
    // Pas de bandeau : juste la carte grisee.
    expect(lance?.querySelector('.draft-card__blocked')).toBeNull();
    expect(lance?.title).toContain(`Arsenal complet — ${WEAPON_SLOTS}/${WEAPON_SLOTS} armes`);
    expect(lance?.title).toContain(weaponOf(0).name);
    lance?.click();
    expect(h.client.sent).toEqual([]);
  });

  it('garde visibles les jetons des autres sur une carte bloquee pour moi', () => {
    const h = blockedHarness(fullWeapons());
    h.client.intents([[2, 2]]);
    h.screen.update();
    expect(tokensOn(h, 2)).toEqual(['2']);
  });

  it("ne bloque jamais une arme deja possedee : elle s'empile", () => {
    const h = blockedHarness(fullWeapons());
    const eventail = cards(h)[0];
    expect(eventail?.dataset.blocked).toBe('false');
    expect(eventail?.disabled).toBe(false);
    expect(eventail?.querySelector('.draft-card__blocked')).toBeNull();
    eventail?.click();
    expect(h.client.sent).toEqual([0]);
  });

  it('etape 13 : une carte de passif n est jamais bloquee', () => {
    const l = new Loadout();
    for (const p of PASSIVES) {
      l.addPassive(p.id);
    }
    expect(blockedReason({ nature: CARD.PASSIVE, refId: 0 }, l)).toBeNull();
  });

  it("ne bloque rien sans miroir d'inventaire", () => {
    const h = harness();
    h.client.draftCards = spread();
    h.screen.update();
    for (const card of cards(h)) {
      expect(card.dataset.blocked).toBe('false');
      expect(card.disabled).toBe(false);
    }
  });

  it('dit, en tete, que rien ne rentrera quand TOUTES les cartes sont bloquees', () => {
    // Un passif n'est jamais refuse : seules des armes NOUVELLES, aux slots
    // pleins, composent un etalage entierement bloque.
    const loadout = fullWeapons();
    const h = harness();
    h.client.loadoutOf = () => loadout;
    // Que des cartes refusees : deux armes nouvelles.
    h.client.draftCards = [spread()[2], spread()[3]] as Card[];
    h.screen.update();
    expect(h.status.textContent).toContain('Rien ne rentre dans votre inventaire');
  });

  it("garde l'invite habituelle tant qu'une carte au moins rentre", () => {
    const h = blockedHarness(fullWeapons());
    expect(h.status.textContent).toContain('Posez votre jeton');
  });

  it('blockedReason rend null pour une carte prenable', () => {
    expect(blockedReason({ nature: CARD.WEAPON, refId: 3 }, new Loadout())).toBeNull();
  });
});

describe('etape 10 : la rarete a l ecran', () => {
  const DE_PALIER = PASSIVES.find((p) => p.tier !== undefined);
  if (!DE_PALIER) {
    throw new Error('fixture : aucun passif de palier');
  }

  // ⚠️ **Le « ×N » suit la TABLE, pas la carte.** Seul le rare multiplie ;
  // epique et legendaire sont a x1, donc leur etiquette est un nom nu.
  it('rarityLabel : rien pour une commune, le ×N du rare, un nom nu pour les paliers hauts', () => {
    expect(rarityLabel({ nature: CARD.PASSIVE, refId: 1 })).toBe('');
    expect(rarityLabel({ nature: CARD.PASSIVE, refId: 1, rarity: RARITY.RARE })).toBe('Rare ×2');
    expect(rarityLabel({ nature: CARD.WEAPON, refId: 2, rarity: RARITY.EPIQUE })).toBe('Épique');
    expect(rarityLabel({ nature: CARD.WEAPON, refId: 2, rarity: RARITY.LEGENDAIRE })).toBe(
      'Légendaire',
    );
    expect(
      rarityLabel({ nature: CARD.PASSIVE, refId: DE_PALIER.id, rarity: RARITY.LEGENDAIRE }),
    ).toBe('Légendaire');
  });

  it('une rarete inconnue venue du fil se lit commune', () => {
    expect(rarityLabel({ nature: CARD.PASSIVE, refId: 1, rarity: 200 })).toBe('');
  });

  it('chaque carte porte sa rarete en data-rarity, et son etiquette', () => {
    const h = harness();
    h.client.draftCards = [
      { nature: CARD.WEAPON, refId: 1 },
      { nature: CARD.PASSIVE, refId: 1, rarity: RARITY.RARE },
      { nature: CARD.WEAPON, refId: 3, rarity: RARITY.EPIQUE },
      { nature: CARD.WEAPON, refId: 4, rarity: RARITY.LEGENDAIRE },
      { nature: CARD.WEAPON, refId: 2, rarity: 200 },
    ];
    h.screen.update();
    expect(cards(h).map((c) => c.dataset.rarity)).toEqual(['0', '1', '2', '3', '0']);
    expect(cards(h).map((c) => c.querySelector('.draft-card__rarity')?.textContent)).toEqual([
      'Commune',
      'Rare ×2',
      'Épique',
      'Légendaire',
      'Commune',
    ]);
  });
});

describe('etape 13 : malusLabel — ce que la carte COUTE', () => {
  it('quatre noms de rarete', () => {
    expect(RARITY_NAMES).toEqual(['Commune', 'Rare', 'Épique', 'Légendaire']);
  });

  it('le cout s affiche, signe compris — une PERTE de PV max se lit avec un moins', () => {
    const fournaise = PASSIVES.find((p) => p.name === 'fournaise');
    if (!fournaise) {
      throw new Error('fixture');
    }
    expect(malusLabel(fournaise)).toBe('−40 PV max');
  });

  it('une carte sans cout n affiche pas de ligne de cout', () => {
    const vitalite = PASSIVES.find((p) => p.name === 'vitalite');
    if (!vitalite) {
      throw new Error('fixture');
    }
    expect(malusLabel(vitalite)).toBeNull();
  });

  /**
   * ⚠️ **Inverser aveuglement le signe mentirait sur Hâte funeste** : l'unite
   * de `armor` dit DEJA le cout (« +50 % dégâts subis ») ; « −50 % » dirait le
   * contraire. `armor` garde son signe.
   */
  it('le malus d armure garde son signe : ce n est pas une perte, deja un cout', () => {
    const hateFuneste = PASSIVES.find((p) => p.name === 'hate-funeste');
    if (!hateFuneste) {
      throw new Error('fixture');
    }
    expect(malusLabel(hateFuneste)).toBe('+50 % dégâts subis');
  });

  it('la carte affiche sa ligne de cout sous la magnitude, et rien quand elle n en a pas', () => {
    const fournaise = PASSIVES.find((p) => p.name === 'fournaise');
    const vitalite = PASSIVES.find((p) => p.name === 'vitalite');
    if (!fournaise || !vitalite) {
      throw new Error('fixture');
    }
    const h = harness();
    h.client.draftCards = [
      { nature: CARD.PASSIVE, refId: fournaise.id, rarity: RARITY.LEGENDAIRE },
      { nature: CARD.PASSIVE, refId: vitalite.id },
    ];
    h.screen.update();

    expect(cards(h).map((c) => c.querySelector('.draft-card__malus')?.textContent)).toEqual([
      '−40 PV max',
      undefined,
    ]);
  });
});

/**
 * La frappe ne tire pas de projectile : ses cartes disent ce qu'elles
 * ajoutent — un eclair, une portee —, l'onde garde le mot « zone ».
 */
describe('upgradeLabel — les familles de l etape 12', () => {
  const carte = (kind: string, upgrade: number): Card => {
    const arme = WEAPONS.find((w) => w.kind === kind);
    if (!arme) {
      throw new Error(`fixture : aucune arme de famille ${kind}`);
    }
    return { nature: CARD.WEAPON, refId: arme.id, upgrade };
  };

  it('compte des eclairs et une portee sur une frappe', () => {
    expect(upgradeLabel(carte('frappe', UPGRADE.SALVO))).toBe('+30 % dégâts, +1 éclair');
    expect(upgradeLabel(carte('frappe', UPGRADE.RANGE))).toContain('portée');
  });

  it('agrandit la zone d une onde', () => {
    expect(upgradeLabel(carte('onde', UPGRADE.ZONE))).toContain('zone');
    expect(upgradeLabel(carte('onde', UPGRADE.SALVO))).toBe('+30 % dégâts, +1 onde');
    expect(upgradeLabel(carte('faisceau', UPGRADE.SALVO))).toBe('+30 % dégâts, +1 rayon');
  });
});

describe('etape 11 : le titre d un coffre', () => {
  it('« Coffre » pour un etalage de coffre, « Niveau N » sinon', () => {
    const h = harness();
    // `DraftScreen` cherche `#draft-title` a sa construction : on le pose avant.
    const titre = document.createElement('span');
    titre.id = 'draft-title';
    h.root.prepend(titre);
    const ecran = new DraftScreen(h.root, h.status, h.list, h.client);
    h.client.draftCards = spread();
    h.client.level = 7;
    h.client.draftIsChest = false;
    ecran.update();
    expect(titre.textContent).toBe('Niveau 7');
    h.client.draftIsChest = true;
    ecran.update();
    expect(titre.textContent).toBe('Coffre');
  });
});

describe('etape 14 : le titre d un etalage d evenement', () => {
  it('« Événement » pour un etalage d evenement, « Coffre » et « Niveau N » inchanges', () => {
    const h = harness();
    const titre = document.createElement('span');
    titre.id = 'draft-title';
    h.root.prepend(titre);
    const ecran = new DraftScreen(h.root, h.status, h.list, h.client);
    h.client.draftCards = spread();
    h.client.level = 7;
    h.client.draftIsEvent = true;
    ecran.update();
    expect(titre.textContent).toBe('Événement');
    h.client.draftIsEvent = false;
    ecran.update();
    expect(titre.textContent).toBe('Niveau 7');
    h.client.draftIsChest = true;
    ecran.update();
    expect(titre.textContent).toBe('Coffre');
  });
});
