/**
 * Le Guide : ce que le jeu ne dit nulle part ailleurs — regles d'empilement,
 * armes, passifs, combinaisons et classes. Accessible depuis le menu
 * principal, hors partie.
 *
 * ⚠️ **Rien n'est ECRIT ici qui vive deja dans une table.** Noms, degats,
 * cadences, bonus et effets se DERIVENT de `shared/` et des libelles des
 * autres ecrans (`upgradeLabel`, `magnitudeLabel`, `reactionHelp`,
 * `VERB_TEXT`, `TRAIT_TEXT`) : une aide qui recopierait le catalogue
 * mentirait a la premiere retouche d'equilibrage.
 *
 * Les onglets reutilisent `showTab` de l'ecran d'options (meme contrat
 * `[data-tab]` / `[data-panel]`).
 */

import { ABILITY_COOLDOWN_TICKS } from '@shared/abilities';
import { CARD } from '@shared/cards';
import { CLASSES } from '@shared/classes';
import { TICK_HZ, WEAPON_SLOTS } from '@shared/constants';
import { ELEMENT, ELEMENTS, elementOf } from '@shared/elements';
import { PASSIVES, type Passive, type PassiveKind } from '@shared/passives';
import { multiplierOf, RARITY, RARITY_MULTIPLIERS } from '@shared/rarity';
import { WEAPONS, type Weapon, type WeaponKind } from '@shared/weapons';

import { COMBO_IDS, NEUTRE_HELP, reactionHelp } from './combos';
import { wireDemos } from './demo';
import {
  KIND_HELP,
  malusLabel,
  passiveEffect,
  RARITY_NAMES,
  reactionsOf,
  upgradeLabel,
} from './draft';
import { elementBadge, elementLabel } from './element-icons';
import { iconImg, passiveIcon, verbIcon } from './icons';
import { showTab } from './options';
import { banner, TRAIT_TEXT, VERB_TEXT } from './room';
import { wheelSvg } from './wheel';

/** L'onglet ouvert a chaque entree dans le Guide. */
export const GUIDE_FIRST_TAB = 'bases';

/** Le nom de chaque famille d'arme. */
const KIND_TEXT: Readonly<Record<WeaponKind, string>> = {
  tir: 'Tir',
  halo: 'Halo',
  faisceau: 'Faisceau',
  invocation: 'Invocation',
  onde: 'Onde',
  frappe: 'Frappe',
};

/**
 * Ce que la cadence COMPTE, par famille, AU SINGULIER (`cadence` accorde).
 *
 * ⚠️ **`cooldownTicks` ne mesure pas la meme chose d'une famille a l'autre** :
 * une salve pour un tir, une pulsation pour un halo, une pose pour une
 * invocation. Ecrire « tirs/s » partout dirait qu'un Encensoir lance des
 * projectiles, ce qu'il ne fait pas.
 */
const RATE_WORD: Readonly<Record<WeaponKind, string>> = {
  tir: 'salve',
  halo: 'pulsation',
  faisceau: 'passe',
  invocation: 'pose',
  onde: 'onde',
  frappe: 'frappe',
};

/** La forme d'un tir qui ne va pas droit. */
const MOTION_TEXT: Readonly<Partial<Record<NonNullable<Weapon['motion']>, string>>> = {
  orbite: 'Tourne autour de vous',
  boomerang: 'Revient vers vous',
  mortier: 'Passe au-dessus de la horde, explose à l’arrivée',
  sinus: 'Ondule en vol',
};

/** Au plus une decimale, virgule francaise : une cadence se lit « 7,5 », pas « 7.5 ». */
const nombre = (n: number): string => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });

/** La cadence, accordee : le pluriel francais ne part qu'a DEUX (« 1,3 salve/s », « 2,5 salves/s »). */
const cadence = (weapon: Weapon): string => {
  const parSeconde = TICK_HZ / weapon.cooldownTicks;
  return `${nombre(parSeconde)} ${RATE_WORD[weapon.kind]}${parSeconde >= 2 ? 's' : ''}/s`;
};

/** Une entree du Guide : un dessin, un intitule, des lignes de contexte, des lignes de fond. */
function entry(
  icon: Node | null,
  title: string,
  meta: string[],
  lines: string[],
  className = '',
): HTMLElement {
  const row = el('div', `guide-entry ${className}`.trim());
  const body = el('div', 'grow');
  body.append(el('h3', 'guide-entry__head', title));
  for (const text of meta) {
    body.append(el('span', 'guide-entry__meta', text));
  }
  for (const text of lines) {
    body.append(el('span', 'guide-entry__line', text));
  }
  if (icon) {
    row.append(icon);
  }
  row.append(body);
  return row;
}

function el(tag: string, className = '', text = ''): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

/** Ce que l'arme sait faire SANS carte : seulement ce qui sort de l'ordinaire. */
export function weaponTraits(weapon: Weapon): string[] {
  const traits: string[] = [];
  if (weapon.pierce > 0) {
    traits.push(`Transperce ${weapon.pierce} ennemi${weapon.pierce > 1 ? 's' : ''}`);
  }
  // Pour un halo, un faisceau ou une invocation, `blastRadius` EST la portee :
  // l'annoncer comme une explosion serait faux.
  if (weapon.kind === 'tir' && weapon.blastRadius > 0) {
    traits.push('Explose à l’impact');
  }
  if (weapon.bounces > 0) {
    traits.push(`Ricoche ${weapon.bounces} fois`);
  }
  if (weapon.homing > 0) {
    traits.push('Guidé');
  }
  // `projectileCount` est inerte hors des tirs (voir le catalogue).
  if (weapon.kind === 'tir' && weapon.projectileCount > 1) {
    traits.push(`${weapon.projectileCount} projectiles par salve`);
  }
  // La forme du tir : ce qui distingue une arme au premier regard.
  const forme = weapon.motion ? MOTION_TEXT[weapon.motion] : undefined;
  if (forme) {
    traits.push(forme);
  }
  if (weapon.emission === 'spirale') {
    traits.push('Tire en spirale autour de vous');
  }
  if ((weapon.fragments ?? 0) > 0) {
    traits.push(`Éclate en ${weapon.fragments} éclats`);
  }
  if ((weapon.growth ?? 0) > 0) {
    traits.push('Grossit en vol');
  }
  if (weapon.kind === 'frappe' && weapon.projectileCount > 1) {
    traits.push(`${weapon.projectileCount} éclairs par frappe`);
  }
  return traits;
}

/** Les tablettes du ratelier, du haut en bas. */
const SHELVES: readonly (readonly number[])[] = [
  [ELEMENT.BRAISE, ELEMENT.GIVRE],
  [ELEMENT.FOUDRE, ELEMENT.POIX],
  [ELEMENT.CHAUX, ELEMENT.VIF_ARGENT],
  [ELEMENT.NEUTRE],
];

/** La plus longue barre : huit crans, chaque mesure ramenee a cette echelle. */
const NOTCHES = 8;

/** Une mesure de l'arme : son nom, une barre de crans, son chiffre. */
function gauge(label: string, value: number, text: string): HTMLElement {
  const row = el('div', 'stat');
  const bar = el('span', 'cr');
  bar.setAttribute('aria-hidden', 'true');
  const n = Math.max(1, Math.min(NOTCHES, Math.round(value)));
  for (let i = 0; i < NOTCHES; i++) {
    bar.append(el('i', i < n ? 'on' : ''));
  }
  row.append(el('span', '', label), bar, el('b', 'num', text));
  return row;
}

/** La portee d'une arme : le rayon de sa zone, ou le chemin d'un projectile. */
const reachOf = (w: Weapon): number =>
  Math.round(Math.max(w.blastRadius, (w.projectileSpeed * w.projectileLifeTicks) / TICK_HZ));

/**
 * Les armes : le ratelier a gauche, UNE arme en grand a droite. Toutes les
 * fiches sont dans la page ; seule celle de l'arme choisie se montre.
 */
export function renderGuideWeapons(root: HTMLElement): void {
  const rack = el('div', 'meuble');
  const sheets = el('div', 'guide-fiches');
  const show = (id: number): void => {
    for (const b of rack.querySelectorAll<HTMLElement>('[data-arme]')) {
      b.setAttribute('aria-pressed', `${b.dataset.arme === String(id)}`);
    }
    for (const f of sheets.querySelectorAll<HTMLElement>('[data-weapon-id]')) {
      f.classList.toggle('hidden', f.dataset.weaponId !== String(id));
    }
  };
  for (const [k, shelf] of SHELVES.entries()) {
    const tablette = el('div', 'tablette');
    tablette.style.top = `${40 + k * 200}px`;
    for (const e of shelf) {
      const lot = el('div', 'lot');
      lot.append(banner(e));
      for (const w of WEAPONS.filter((x) => x.element === e)) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'arme';
        b.style.width = e === ELEMENT.NEUTRE ? '86px' : '90px';
        b.dataset.arme = String(w.id);
        b.title = w.name;
        b.setAttribute('aria-label', w.name);
        b.append(iconImg(`arme-${w.id}`, 104));
        b.addEventListener('click', () => show(w.id));
        lot.append(b);
      }
      tablette.append(lot);
    }
    rack.append(tablette);
  }
  sheets.append(...WEAPONS.map(weaponSheet));
  const page = el('div', 'row guide-armes');
  page.append(rack, sheets);
  root.replaceChildren(page);
  show(WEAPONS.find((w) => w.element === ELEMENT.BRAISE)?.id ?? 0);
}

function weaponSheet(weapon: Weapon): HTMLElement {
  const cartes = weapon.perks.map((upgrade) =>
    upgradeLabel({ nature: CARD.WEAPON, refId: weapon.id, upgrade }),
  );
  const salve = weapon.kind === 'tir' || weapon.kind === 'frappe' ? weapon.projectileCount : 1;
  const parSeconde = TICK_HZ / weapon.cooldownTicks;
  const reach = reachOf(weapon);

  const sheet = el('div', 'guide-entry guide-fiche');
  sheet.dataset.weaponId = String(weapon.id);
  const tete = el('div', 'row guide-fiche__tete');
  const grande = el('div', 'grande');
  grande.append(iconImg(`arme-${weapon.id}`, 208));
  const titre = el('div', 'grow');
  titre.append(
    el('h3', 'guide-entry__head', weapon.name),
    el('span', 'guide-entry__meta', `${elementLabel(weapon.element)} · ${KIND_TEXT[weapon.kind]}`),
    el('span', 'guide-entry__line', KIND_HELP[weapon.kind]),
  );
  tete.append(grande, titre);

  const mesures = el('div', 'guide-fiche__mesures');
  mesures.append(
    gauge(
      'Dégâts',
      (weapon.damage * salve) / 4.6,
      `${weapon.damage} dégâts${salve > 1 ? ` × ${salve}` : ''}`,
    ),
    gauge('Cadence', 2 + Math.log2(parSeconde * 2) * 1.4, cadence(weapon)),
    gauge('Portée', reach / 95, `${reach} px`),
  );
  sheet.append(tete, mesures);
  const traits = weaponTraits(weapon);
  if (traits.length > 0) {
    sheet.append(el('span', 'guide-entry__line', `${traits.join(' · ')}.`));
  }
  sheet.append(el('span', 'guide-entry__line', `Ses cartes : ${cartes.join(', ')}.`));
  sheet.append(
    weapon.element === ELEMENT.NEUTRE
      ? el('span', 'guide-entry__line', `Neutre : ${NEUTRE_HELP}.`)
      : reactionsOf(weapon.element, new Set(ELEMENTS.map((e) => e.id))),
  );
  return sheet;
}

/** Ce qu'une page de bonus tient au plus : deux rangees de quatre fiches. */
export const BONUS_PER_PAGE = 8;

/** Ce qui rend les armes plus fortes ; le reste protege, deplace ou ramasse. */
const ATTACK_KINDS: ReadonlySet<PassiveKind> = new Set<PassiveKind>([
  'fireRate',
  'damage',
  'critChance',
  'critDamage',
  'salvo',
  'zone',
  // Se joue en frappant ; et il laisse la page Survie tenir en huit fiches.
  'lifesteal',
]);

export interface BonusPage {
  title: string;
  note: string;
  passives: readonly Passive[];
}

/**
 * Les pages de l'onglet Bonus : deux themes pour ceux qui s'empilent, puis un
 * palier par page.
 *
 * ⚠️ **Un theme trop long se coupe tout seul** (`BONUS_PER_PAGE`) : le catalogue
 * grandit, et une rangee de trop sortait du parchemin.
 */
export function bonusPages(passives: readonly Passive[] = PASSIVES): BonusPage[] {
  const empile = `Vous pouvez en prendre autant que vous voulez. Une carte rare compte ×${multiplierOf(RARITY.RARE)}.`;
  const themes: BonusPage[] = [
    {
      title: 'Attaque',
      note: empile,
      passives: passives.filter((p) => !p.tier && ATTACK_KINDS.has(p.kind)),
    },
    {
      title: 'Survie et ramassage',
      note: empile,
      passives: passives.filter((p) => !p.tier && !ATTACK_KINDS.has(p.kind)),
    },
    {
      title: 'Épiques',
      note: 'Ils changent une règle. Un événement réussi propose des cartes épiques ou légendaires.',
      passives: passives.filter((p) => p.tier === 'epique'),
    },
    {
      title: 'Légendaires',
      note: 'Les plus forts, mais chacun a un coût.',
      passives: passives.filter((p) => p.tier === 'legendaire'),
    },
  ];
  return themes.flatMap((t) => {
    const n = Math.ceil(t.passives.length / BONUS_PER_PAGE);
    return Array.from({ length: n }, (_, k) => ({
      ...t,
      title: n > 1 ? `${t.title} ${k + 1}` : t.title,
      passives: t.passives.slice(k * BONUS_PER_PAGE, (k + 1) * BONUS_PER_PAGE),
    }));
  });
}

function bonusSheet(passive: Passive): HTMLElement {
  const img = iconImg('bonus-gold', passive.tier ? 72 : 56);
  img.src = passiveIcon(passive);
  const row = entry(img, passive.label, [], [passiveEffect(passive)], 'fente guide-bonus');
  const cout = malusLabel(passive);
  if (cout) {
    row.lastElementChild?.append(el('span', 'guide-bonus__cout', cout));
  }
  row.dataset.passiveId = String(passive.id);
  if (passive.tier) {
    row.dataset.tier = passive.tier;
  }
  return row;
}

/**
 * Les bonus, page par page. Toutes les pages sont dans le HTML ; une seule se
 * montre. On tourne aux fleches de l'ecran, a celles du clavier, ou par le nom.
 */
export function renderGuidePassives(root: HTMLElement): void {
  const pages = bonusPages();
  const feuilles = pages.map((p, k) => {
    const page = el('div', 'guide-page');
    page.dataset.page = String(k);
    const grille = el('div', 'guide-page__grille');
    grille.style.setProperty('--col', p.passives.length > 6 ? '4' : '3');
    grille.append(...p.passives.map(bonusSheet));
    page.append(
      el('h2', 'titre guide-titre', p.title),
      el('p', 'guide-page__note', p.note),
      grille,
    );
    return page;
  });

  let ici = 0;
  const bouton = (className: string, label: string, onClick: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = className;
    b.append(el('span', '', label));
    b.addEventListener('click', onClick);
    return b;
  };
  const noms = pages.map((p, k) => bouton('btn', p.title, () => show(k)));
  const avant = bouton('btn guide-pages__fleche', '◀', () => show(ici - 1));
  avant.setAttribute('aria-label', 'Page précédente');
  const apres = bouton('btn guide-pages__fleche', '▶', () => show(ici + 1));
  apres.setAttribute('aria-label', 'Page suivante');
  const barre = el('nav', 'guide-pages');
  barre.setAttribute('aria-label', 'Pages des bonus');
  barre.append(avant, ...noms, apres);

  /** La derniere page ramene a la premiere, et inversement. */
  function show(k: number): void {
    ici = (k + pages.length) % pages.length;
    for (const [n, f] of feuilles.entries()) {
      f.classList.toggle('hidden', n !== ici);
    }
    for (const [n, b] of noms.entries()) {
      b.setAttribute('aria-pressed', `${n === ici}`);
    }
  }
  document.addEventListener('keydown', (e) => {
    const pas = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (pas === 0 || root.closest('.hidden')) {
      return;
    }
    e.preventDefault();
    show(ici + pas);
  });
  root.replaceChildren(...feuilles, barre);
  show(0);
}

/**
 * Les combinaisons : la roue a gauche, UNE reaction a droite, jouee dans une
 * loupe avec les armes qui la permettent. Toutes les fiches sont dans la page.
 */
export function renderGuideCombos(root: HTMLElement): void {
  const roue = el('div', 'guide-roue');
  // Tous les elements : la roue du guide montre les quinze.
  const tout = new Map([
    [1, new Set(ELEMENTS.map((e) => e.id).filter((e) => e !== ELEMENT.NEUTRE))],
  ]);
  roue.innerHTML = wheelSvg(590, tout, {
    node: 108,
    seal: 68,
    width: 9,
    pips: false,
    back: 0.86,
    pick: true,
  });
  const svg = roue.querySelector('svg');
  svg?.classList.add('vise');
  const marks = [...roue.querySelectorAll<SVGElement>('[data-re]')];

  const loupe = el('div', 'loupe');
  const demo = document.createElement('canvas');
  demo.dataset.demo = 'reaction';
  demo.setAttribute('aria-label', 'Démonstration de la réaction');
  loupe.append(demo);

  const sheets = el('div', 'guide-reactions');
  sheets.append(
    ...COMBO_IDS.map((id) => {
      const { a, b, title, effect } = reactionHelp(id);
      const sceau = iconImg(`re-${Math.min(a, b)}-${Math.max(a, b)}`, 104);
      const row = entry(sceau, title, [`${elementLabel(a)} + ${elementLabel(b)}`], [effect], 'row');
      const armes = el('div', 'row guide-reactions__armes');
      armes.append(
        elementBadge(a, 44),
        ...weaponsOf(a),
        el('span', 'titre', '+'),
        elementBadge(b, 44),
        ...weaponsOf(b),
      );
      const fiche = el('div');
      fiche.dataset.reaction = String(id);
      fiche.append(row, armes);
      return fiche;
    }),
  );
  const neutre = entry(
    elementBadge(ELEMENT.NEUTRE, 44),
    'Neutre',
    [],
    [`Ne combine rien, mais ${NEUTRE_HELP}.`],
    'row guide-neutre',
  );
  neutre.dataset.reaction = 'neutre';

  const show = (id: number): void => {
    for (const g of marks) {
      const on = g.dataset.re === String(id);
      g.classList.toggle('on', on);
      if (g.hasAttribute('role')) {
        g.setAttribute('aria-pressed', `${on}`);
      }
    }
    for (const f of sheets.children) {
      f.classList.toggle('hidden', (f as HTMLElement).dataset.reaction !== String(id));
    }
    demo.dataset.id = String(id);
  };
  for (const g of marks) {
    g.addEventListener('click', () => show(Number(g.dataset.re)));
    g.addEventListener('keydown', (e) => {
      const { key } = e as KeyboardEvent;
      if (key === 'Enter' || key === ' ') {
        e.preventDefault();
        show(Number(g.dataset.re));
      }
    });
  }
  const droite = el('div', 'guide-combis__droite');
  droite.append(loupe, sheets, neutre);
  const page = el('div', 'row guide-combis');
  page.append(roue, droite);
  root.replaceChildren(page);
  show(COMBO_IDS[0] ?? 0);
}

const weaponsOf = (element: number): HTMLElement[] =>
  WEAPONS.filter((w) => w.element === element).map((w) => {
    const img = iconImg(`arme-${w.id}`, 60, w.name);
    img.title = w.name;
    return img;
  });

/** Les quatre classes : leur verbe joue en boucle, et les memes textes qu'au salon. */
export function renderGuideClasses(root: HTMLElement): void {
  const grille = el('div', 'guide-grille guide-grille--2');
  grille.append(
    ...CLASSES.map((c) => {
      const loupe = el('div', 'loupe l2');
      const demo = document.createElement('canvas');
      demo.dataset.demo = 'verbe';
      demo.dataset.id = c.verb;
      demo.setAttribute('aria-label', `Démonstration : ${c.label}`);
      loupe.append(demo);
      const row = entry(
        loupe,
        c.label,
        [VERB_TEXT[c.verb]],
        [
          TRAIT_TEXT[c.trait],
          `Recharge : ${ABILITY_COOLDOWN_TICKS[c.verb] / TICK_HZ} s, touche Espace`,
        ],
        'row guide-classe',
      );
      const img = iconImg('verbe-0', 72);
      img.src = verbIcon(c.verb);
      row.lastElementChild?.prepend(img);
      row.dataset.classe = String(c.id);
      return row;
    }),
  );
  root.replaceChildren(grille);
}

/** Les regles que rien n'affiche en jeu, chacune derivee de sa constante, avec l'icone qui l'incarne. */
export function guideRules(): { icone: string; titre: string; lignes: string[] }[] {
  return [
    {
      icone: 'arme-3',
      titre: 'Reprendre une arme',
      lignes: [
        `Chaque carte prise ajoute un exemplaire. Vous portez ${WEAPON_SLOTS} armes au plus, et autant de bonus que vous voulez.`,
      ],
    },
    {
      icone: 're-1-2',
      titre: 'Déclencher une réaction',
      lignes: [
        'Une arme marque l’ennemi de son élément ; un autre élément, porté par vous ou par un allié, déclenche la réaction.',
      ],
    },
    {
      icone: 'bonus-gold',
      titre: 'Garder son or',
      lignes: [
        'L’or ramassé est à vous si vous partez par le portail. Si toute l’équipe meurt, il est perdu.',
      ],
    },
    {
      icone: 'bonus-xp',
      titre: 'Bonus des cartes rares',
      lignes: [`${RARITY_MULTIPLIERS.map((m, r) => `${RARITY_NAMES[r]} ×${m}`).join(', ')}.`],
    },
    {
      icone: 'bonus-armor',
      titre: 'Les falaises',
      lignes: [
        'Elles arrêtent tous les tirs, les vôtres comme ceux des ennemis. On ne les franchit que par les escaliers et les rampes.',
      ],
    },
  ];
}

/** Ce que fait chaque element, sans chiffre : les reglages bougent, la phrase doit rester vraie. */
const ELEMENT_TEXT: Readonly<Record<number, string>> = {
  [ELEMENT.BRAISE]: 'Brûle tant que l’ennemi reste dans la zone.',
  [ELEMENT.GIVRE]: 'Ralentit tout ce qui la traverse.',
  [ELEMENT.FOUDRE]: 'Saute d’un ennemi au voisin.',
  [ELEMENT.POIX]: 'Englue : l’ennemi subit plus de dégâts.',
  [ELEMENT.CHAUX]: 'Fait fuir et ronge l’armure.',
  [ELEMENT.VIF_ARGENT]: 'Lie les ennemis entre eux.',
};

function renderGuideRules(root: HTMLElement): void {
  const regles = el('div', 'guide-regles');
  regles.append(
    ...guideRules().map((r) => entry(iconImg(r.icone, 104), r.titre, [], r.lignes, 'row')),
  );
  const elements = el('div', 'guide-elements');
  const grille = el('div', 'guide-grille guide-grille--2');
  grille.append(
    ...ELEMENTS.filter((e) => e.id !== ELEMENT.NEUTRE).map((e) =>
      entry(
        iconImg(`el-${e.id}`, 104),
        elementLabel(elementOf(e.id).id),
        [],
        [ELEMENT_TEXT[e.id] ?? ''],
        'fente row',
      ),
    ),
  );
  elements.append(el('h2', 'titre guide-titre', 'Six éléments'), grille);
  const page = el('div', 'guide-bases');
  page.append(regles, elements);
  root.replaceChildren(page);
}

const panel = (root: HTMLElement, id: string): HTMLElement => {
  const found = root.querySelector<HTMLElement>(`#${id}`);
  if (!found) {
    throw new Error(`guide : ${id} absent du HTML`);
  }
  return found;
};

/** Remplit les cinq panneaux depuis les catalogues. Rien ne depend d'une partie. */
export function renderGuide(root: HTMLElement): void {
  renderGuideRules(panel(root, 'guide-bases'));
  renderGuideWeapons(panel(root, 'guide-weapons'));
  renderGuidePassives(panel(root, 'guide-passives'));
  renderGuideCombos(panel(root, 'guide-combos'));
  renderGuideClasses(panel(root, 'guide-classes'));
}

/**
 * Peint et branche l'ecran, une fois pour toutes : le contenu ne bouge jamais,
 * donc aucune raison de le repeindre a chaque ouverture.
 */
export function wireGuide(root: HTMLElement): void {
  renderGuide(root);
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
    b.addEventListener('click', () => showTab(root, b.dataset.tab ?? GUIDE_FIRST_TAB));
  }
  showTab(root, GUIDE_FIRST_TAB);
  wireDemos(root);
}
