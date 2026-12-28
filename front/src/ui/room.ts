import { ABILITY_COOLDOWN_TICKS } from '@shared/abilities';
import { CLASSES, classOf, DEFAULT_CLASS_ID, type TraitKind, type VerbKind } from '@shared/classes';
import { MAX_PLAYERS, NAME_MAX_CHARS, TICK_HZ } from '@shared/constants';
import { ELEMENT, ELEMENTS } from '@shared/elements';
import { type LobbyMessage, NO_WEAPON } from '@shared/protocol';
import { BASE_WEAPON_ID, startingWeapons, weaponOf } from '@shared/weapons';

import { COMBO_IDS, NEUTRE_HELP } from './combos';
import { KIND_HELP, reactionsOf } from './draft';
import { elementBadge, elementLabel } from './element-icons';
import {
  iconImg,
  PLAYER_RIBBON,
  playerIndex,
  shapeSvg,
  unitSprite,
  verbIcon,
  weaponIcon,
} from './icons';
import { coveredCombos, type Team, wheelSvg } from './wheel';

/** Les cases de la salle d'attente, cherchees une fois par `main.ts`. */
export interface RoomElements {
  players: HTMLElement;
  /** Les onglets des deux etapes : la classe, puis l'arme. */
  stepClass: HTMLButtonElement;
  stepWeapon: HTMLButtonElement;
  classes: HTMLElement;
  weapons: HTMLElement;
  start: HTMLButtonElement;
  hint: HTMLElement;
  /** La roue de l'equipe, son compte, ce qui lui manque. Optionnels : les doubles de test s'en passent. */
  wheel?: HTMLElement;
  combos?: HTMLElement;
  missing?: HTMLElement;
}

/**
 * **La classe d'abord, l'arme ensuite** — deux etapes, jamais les deux d'un
 * coup. La classe donne le verbe (le role dans l'equipe), l'arme donne
 * l'element : choisir le role avant l'element, c'est negocier la couverture
 * avant les reactions.
 */
export type RoomStep = 'classe' | 'arme';

/** Ce que fait le verbe de chaque classe, en une phrase. */
export const VERB_TEXT: Readonly<Record<VerbKind, string>> = {
  amorce: 'Marque les monstres de votre élément. Un autre élément déclenche alors une réaction.',
  rempart: 'Pose une zone où les alliés encaissent moins.',
  appat: 'Plante un leurre que les monstres ciblent.',
  relais: 'Se téléporte vers un allié, ou l’attire à soi.',
};

/** Ce que change le trait : une regle, jamais un nombre. */
export const TRAIT_TEXT: Readonly<Record<TraitKind, string>> = {
  residuPartout: 'Toute réaction déclenchée dans vos zones laisse un effet au sol.',
  remparteAllie: 'Votre protection couvre aussi l’allié adjacent.',
  leurreElementaire: 'Votre leurre porte l’élément de votre arme.',
  relaisIntangible: 'L’allié rejoint est brièvement intangible.',
};

/** Une seule arme au depart : la dague tant que rien n'est choisi, sinon l'arme choisie. */
export const weaponLabel = (weaponId: number): string =>
  weaponOf(weaponId === NO_WEAPON ? BASE_WEAPON_ID : weaponId).name;

/**
 * Repeint `root` sans perdre le clavier : la case qui avait le focus, reperee
 * par la valeur de `attr` sur elle ou son ancetre, le retrouve apres le
 * `replaceChildren`. Chaque `LOBBY` (ou chaque achat) repeint tout l'ecran ;
 * sans cela, le focus tombait sur `body` a chaque message.
 */
export function keepFocus(root: HTMLElement, attr: string, paint: () => void): void {
  const active = document.activeElement;
  const key =
    active instanceof HTMLElement && root.contains(active)
      ? active.closest(`[${attr}]`)?.getAttribute(attr)
      : null;
  paint();
  if (key != null) {
    root.querySelector<HTMLElement>(`button[${attr}="${key}"], [${attr}="${key}"] button`)?.focus();
  }
}

/** Le pseudo d'une entree, ou « Joueur N » sans nom (le protocole le porte vide). */
export const playerName = (p: { playerId: number; name?: string }): string =>
  p.name || `Joueur ${p.playerId}`;

/**
 * Etape 1 : les quatre classes, leur verbe et leur trait.
 *
 * ⚠️ **Les doublons sont libres** : rien n'est desactive ni
 * signale parce qu'un autre joueur a pris la meme classe.
 */
export function renderClasses(
  root: HTMLElement,
  chosen: number,
  onPick: (classId: number) => void,
): void {
  keepFocus(root, 'data-classe', () =>
    root.replaceChildren(
      ...CLASSES.map((c) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'k k-ardoise class-card';
        card.dataset.classe = `${c.id}`;
        card.dataset.choisie = c.id === chosen ? 'true' : 'false';
        card.setAttribute('aria-pressed', `${c.id === chosen}`);

        const inner = document.createElement('span');
        inner.className = 'in';
        const frame = document.createElement('span');
        frame.className = 'case';
        const img = document.createElement('img');
        img.src = verbIcon(c.verb);
        img.alt = '';
        img.width = 68;
        img.height = 68;
        frame.append(img);

        const texte = document.createElement('span');
        texte.className = 'grow';
        const head = document.createElement('span');
        head.className = 'row class-card__head';
        const name = document.createElement('span');
        name.className = 'class-card__name ol';
        name.textContent = c.label;
        const recharge = document.createElement('span');
        recharge.className = 'num class-card__recharge';
        recharge.textContent = `${ABILITY_COOLDOWN_TICKS[c.verb] / TICK_HZ} s`;
        head.append(name, recharge);
        const verb = document.createElement('span');
        verb.className = 'class-card__verb';
        verb.textContent = VERB_TEXT[c.verb];
        const trait = document.createElement('span');
        trait.className = 'class-card__trait';
        trait.textContent = TRAIT_TEXT[c.trait];

        texte.append(head, verb, trait);
        inner.append(frame, texte);
        card.append(inner);
        card.addEventListener('click', () => onPick(c.id));
        return card;
      }),
    ),
  );
}

/** Les tablettes du ratelier : les six elements en deux rangs, les armes neutres en bas. */
const SHELVES: readonly (readonly number[])[] = [
  [ELEMENT.BRAISE, ELEMENT.GIVRE, ELEMENT.VIF_ARGENT],
  [ELEMENT.FOUDRE, ELEMENT.POIX, ELEMENT.CHAUX],
  [ELEMENT.NEUTRE],
];
/** Largeur d'une arme sur sa tablette : l'icone deborde, les armes se chevauchent un peu. */
const SHELF_SLOT = [68, 76, 84] as const;

/** L'etendard d'un element, accroche au bout de sa rangee. */
export function banner(elementId: number): HTMLElement {
  const etd = document.createElement('span');
  etd.className = 'etd';
  etd.title = elementLabel(elementId);
  etd.style.backgroundPosition = `${-56 * elementId}px 0`;
  etd.append(iconImg(`el-${elementId}`, 36, elementLabel(elementId)));
  return etd;
}

/**
 * Etape 2 : le ratelier, **range par element**, chaque famille sous son
 * etendard. La dague est la premiere arme neutre : la choisir, c'est ne rien
 * choisir (`NO_WEAPON`). Dessous, le detail d'UNE arme : la regardee, sinon la
 * choisie — avec les reactions qu'elle ouvrirait a l'equipe (`known`).
 */
export function renderWeapons(
  root: HTMLElement,
  chosen: number,
  onPick: (weaponId: number) => void,
  known: ReadonlySet<number> = new Set(),
): void {
  const ids = [BASE_WEAPON_ID, ...startingWeapons()];
  const idOf = (value: number): number => (value === NO_WEAPON ? BASE_WEAPON_ID : value);
  keepFocus(root, 'data-weapon-id', () => {
    const rack = document.createElement('div');
    rack.className = 'meuble m2';
    const detail = document.createElement('div');
    detail.className = 'k k-ardoise arme-detail';
    const show = (id: number): void => {
      detail.replaceChildren(weaponDetail(id, known));
    };
    for (const [k, shelf] of SHELVES.entries()) {
      const tablette = document.createElement('div');
      tablette.className = 'tablette';
      tablette.style.top = `${24 + k * 184}px`;
      for (const element of ELEMENTS.filter((e) => shelf.includes(e.id)).sort(
        (a, b) => shelf.indexOf(a.id) - shelf.indexOf(b.id),
      )) {
        const lot = document.createElement('div');
        lot.className = 'lot weapon-family';
        lot.dataset.element = `${element.id}`;
        lot.append(banner(element.id));
        for (const id of ids.filter((w) => weaponOf(w).element === element.id)) {
          const value = id === BASE_WEAPON_ID ? NO_WEAPON : id;
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'arme room-weapon';
          button.style.width = `${SHELF_SLOT[k]}px`;
          button.dataset.weaponId = `${value}`;
          button.setAttribute('aria-pressed', value === chosen ? 'true' : 'false');
          button.setAttribute('aria-label', weaponOf(id).name);
          button.title = `${weaponOf(id).name} — ${elementLabel(element.id)}`;
          const img = document.createElement('img');
          img.src = weaponIcon(id);
          img.alt = '';
          button.append(img);
          button.addEventListener('click', () => onPick(value));
          button.addEventListener('pointerenter', () => show(id));
          button.addEventListener('focus', () => show(id));
          button.addEventListener('pointerleave', () => show(idOf(chosen)));
          lot.append(button);
        }
        tablette.append(lot);
      }
      rack.append(tablette);
    }
    show(idOf(chosen));
    root.replaceChildren(rack, detail);
  });
}

/** L'arme regardee : son dessin, ce qu'elle fait, ce qu'elle declencherait. */
function weaponDetail(id: number, known: ReadonlySet<number>): HTMLElement {
  const weapon = weaponOf(id);
  const inner = document.createElement('div');
  inner.className = 'in row';
  const img = document.createElement('img');
  img.src = weaponIcon(id);
  img.alt = '';
  img.width = 128;
  img.height = 128;
  const texte = document.createElement('div');
  texte.className = 'grow';
  const nom = document.createElement('b');
  nom.className = 'titre ol';
  nom.textContent = weapon.name;
  const effet = document.createElement('p');
  effet.textContent = KIND_HELP[weapon.kind];
  texte.append(nom, effet);
  if (weapon.element === ELEMENT.NEUTRE) {
    const note = document.createElement('span');
    note.className = 'weapon-family__note';
    note.textContent = `Ne combine rien : ${NEUTRE_HELP}.`;
    texte.append(note);
  } else {
    texte.append(reactionsOf(weapon.element, known));
  }
  inner.append(img, texte);
  return inner;
}

/** Les elements que chaque joueur du salon apporte, d'apres son arme de depart. */
export function lobbyTeam(lobby: LobbyMessage): Team {
  return new Map(
    lobby.players.map((p) => {
      const e = weaponOf(p.weaponId === NO_WEAPON ? BASE_WEAPON_ID : p.weaponId).element;
      return [p.playerId, new Set(e === ELEMENT.NEUTRE ? [] : [e])];
    }),
  );
}

/** « la Poix, la Chaux et le Vif-argent » : ce que personne n'apporte encore. */
export function missingText(team: Team): string {
  const known = new Set([...team.values()].flatMap((s) => [...s]));
  const noms = ELEMENTS.filter((e) => e.id !== ELEMENT.NEUTRE && !known.has(e.id)).map(
    (e) =>
      `${e.id === ELEMENT.GIVRE || e.id === ELEMENT.VIF_ARGENT ? 'le' : 'la'} ${elementLabel(e.id)}`,
  );
  const dernier = noms.pop();
  if (dernier === undefined) {
    return 'Aucun élément ne manque.';
  }
  return `Il manque ${noms.length > 0 ? `${noms.join(', ')} et ` : ''}${dernier}.`;
}

/**
 * Peint la salle d'attente depuis le dernier `LOBBY`.
 *
 * L'hote est le premier de la liste (le serveur la trie par slot) : seul lui
 * voit « Lancer » actif. Chaque choix renvoie le couple complet (arme,
 * classe), puisque `PICK` porte les deux.
 *
 * Ma carte porte un champ pour mon pseudo (`onRename` au `change` et a
 * Entree). Le champ est REUTILISE d'un repeint a l'autre : chaque `LOBBY`
 * repeint tout, et un champ neuf perdrait ce qui est en train d'etre tape.
 */
export function renderRoom(
  els: RoomElements,
  lobby: LobbyMessage,
  step: RoomStep,
  onPick: (weaponId: number, classId: number) => void,
  onStep: (step: RoomStep) => void,
  onRename: (name: string) => void = () => undefined,
): void {
  const hoteId = lobby.players[0]?.playerId;
  const moi = lobby.players.find((p) => p.playerId === lobby.you);
  const monArme = moi?.weaponId ?? NO_WEAPON;
  const maClasse = moi?.classId ?? DEFAULT_CLASS_ID;
  const champ = els.players.querySelector<HTMLInputElement>('input') ?? nameInput(onRename);
  // Deplacer le champ dans sa carte neuve lui fait perdre le focus : on le rend apres.
  const typing = document.activeElement === champ;

  const cards: HTMLElement[] = lobby.players.map((p) => {
    const card = plaque(p.playerId);
    card.dataset.local = p.playerId === lobby.you ? 'true' : 'false';
    card.dataset.player = `${p.playerId}`;

    const unite = document.createElement('div');
    unite.className = 'plaque__unite';
    unite.append(unitSprite(p.playerId, p.classId));

    const ruban = document.createElement('div');
    ruban.className = `srib ${PLAYER_RIBBON[playerIndex(p.playerId)] ?? ''}`;
    const titre = document.createElement('span');
    titre.className = 'ol';
    titre.innerHTML = shapeSvg(p.playerId, 28);
    let name: HTMLElement;
    if (p.playerId === lobby.you) {
      name = champ;
      // Le serveur a nettoye le nom : on le reflete, sauf pendant la frappe.
      if (!typing) {
        champ.value = p.name ?? '';
      }
    } else {
      name = document.createElement('span');
      name.className = 'room-player__name';
      name.textContent = playerName(p);
    }
    titre.append(name);
    ruban.append(titre);

    const fiche = document.createElement('div');
    fiche.className = 'rouleau';
    const classe = document.createElement('b');
    classe.className = 'room-player__class';
    classe.textContent = classOf(p.classId)?.label ?? '—';
    const armeId = p.weaponId === NO_WEAPON ? BASE_WEAPON_ID : p.weaponId;
    const arme = document.createElement('div');
    arme.className = 'case room-player__weapon';
    arme.title = weaponLabel(p.weaponId);
    arme.append(iconImg(`arme-${armeId}`, 68, weaponLabel(p.weaponId)));
    const badge = elementBadge(weaponOf(armeId).element, 34);
    badge.classList.add('el');
    arme.append(badge);
    const etat = document.createElement('span');
    etat.className = 'sur';
    etat.textContent = p.playerId === hoteId ? 'Hôte' : 'Dans l’équipe';
    fiche.append(classe, arme, etat);

    card.append(unite, ruban, fiche);
    return card;
  });
  const pris = new Set(lobby.players.map((p) => playerIndex(p.playerId)));
  for (let i = 0; i < MAX_PLAYERS; i++) {
    if (!pris.has(i)) {
      const empty = plaque(i + 1);
      empty.dataset.empty = 'true';
      const fiche = document.createElement('div');
      fiche.className = 'rouleau';
      fiche.textContent = 'Place libre, partagez le code';
      empty.append(fiche);
      cards.push(empty);
    }
  }
  els.players.replaceChildren(...cards);
  if (typing) {
    champ.focus();
  }

  // Les deux etapes : un onglet chacune, l'etape courante seule visible.
  els.stepClass.setAttribute('aria-pressed', step === 'classe' ? 'true' : 'false');
  els.stepWeapon.setAttribute('aria-pressed', step === 'arme' ? 'true' : 'false');
  els.stepClass.innerHTML = '<span>1. Classe</span>';
  els.stepWeapon.innerHTML = '<span>2. Arme</span>';
  els.stepClass.onclick = () => onStep('classe');
  els.stepWeapon.onclick = () => onStep('arme');
  els.classes.classList.toggle('hidden', step !== 'classe');
  els.weapons.classList.toggle('hidden', step !== 'arme');

  renderClasses(els.classes, maClasse, (classId) => {
    onPick(monArme, classId);
    // La classe choisie, on passe a l'arme.
    onStep('arme');
  });
  const team = lobbyTeam(lobby);
  // Ce que les AUTRES apportent : le detail dit ce que mon arme ouvrirait avec eux.
  const autres = new Set([...team].filter(([id]) => id !== lobby.you).flatMap(([, s]) => [...s]));
  // Seul au salon, tout reste possible : rien n'est grise.
  const ouvertes = autres.size > 0 ? autres : new Set(ELEMENTS.map((e) => e.id));
  renderWeapons(els.weapons, monArme, (weaponId) => onPick(weaponId, maClasse), ouvertes);
  const n = coveredCombos(team).length;
  if (els.wheel) {
    els.wheel.innerHTML = wheelSvg(224, team, { node: 50 });
  }
  if (els.combos) {
    els.combos.textContent = `${n} réaction${n > 1 ? 's' : ''} sur ${COMBO_IDS.length}`;
  }
  if (els.missing) {
    els.missing.textContent = missingText(team);
  }

  const hote = lobby.you === hoteId;
  els.start.disabled = !hote;
  els.hint.textContent = hote ? '' : 'L’hôte lance la partie.';
}

/** La place d'un joueur : toujours au meme endroit du decor, celui de sa couleur. */
function plaque(playerId: number): HTMLLIElement {
  const card = document.createElement('li');
  card.className = 'plaque room-player';
  card.style.left = `${96 + 248 * playerIndex(playerId)}px`;
  return card;
}

/** Le champ du pseudo : `NAME_MAX_CHARS` au plus, envoye au `change` et a Entree. */
function nameInput(onRename: (name: string) => void): HTMLInputElement {
  const input = document.createElement('input');
  input.className = 'room-player__name room-player__name-input';
  input.maxLength = NAME_MAX_CHARS;
  input.placeholder = 'Pseudo';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', 'Votre pseudo');
  input.addEventListener('change', () => onRename(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onRename(input.value);
    }
  });
  return input;
}
