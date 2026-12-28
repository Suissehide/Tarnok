import { ABILITY_COOLDOWN_TICKS } from '@shared/abilities';
import { classOf } from '@shared/classes';
import { SYNERGY_MAX, TICK_HZ, WEAPON_SLOTS } from '@shared/constants';
import { EVENT_KIND } from '@shared/evenements';
import type { Loadout } from '@shared/loadout';
import { PASSIVES, type Passive } from '@shared/passives';
import { weaponOf } from '@shared/weapons';

import type { EventView } from '../net/client';
import { formatTimer, type HudInfo } from '../render/stage';
import { passiveTitle, weaponTitle } from './draft';
import { elementBadge, elementLabel } from './element-icons';
import { avatar, iconImg, item, passiveIcon, shapeSvg, verbIcon, weaponIcon } from './icons';
import { formatGold } from './portal';

/**
 * Le HUD, en DOM et pas en Pixi : c'est de l'interface, pas du monde.
 *
 * ⚠️ **Dans un module a part, et pas dans `main.ts`.** `main.ts` fait
 * `await stage.init()` au niveau module : il n'est pas importable en test, et
 * tout ce qu'on y ecrit echappe a la suite. Ici, la regle vit dans des
 * fonctions testables sous jsdom ; il ne reste dans `main.ts` que l'appel.
 */

/**
 * Part de la jauge de Synergie effectivement remplie, dans `[0, 1]`.
 *
 * ⚠️ **Borne HAUTE indispensable** : le serveur plafonne a `SYNERGY_MAX`, mais
 * un serveur plus recent (plafond releve) ferait deborder la barre. La borne
 * basse ne peut pas etre franchie : le total est un `u16` sur le fil.
 */
export function synergyRatio(synergy: number): number {
  return Math.min(1, Math.max(0, synergy / SYNERGY_MAX));
}

/**
 * Peint la jauge : la largeur du remplissage, et le compte en clair. Un joueur
 * qui voit `3 / 20` bouger d'un cran juste apres un flash blanc fait le lien
 * avec la reaction ; une barre qui glisse de trois pixels, non.
 */
export function paintSynergy(fill: HTMLElement, label: HTMLElement, synergy: number): void {
  // `--v` : la jauge (`.jau`) en tire sa largeur.
  fill.style.setProperty('--v', `${synergyRatio(synergy)}`);
  label.textContent = `${synergy} / ${SYNERGY_MAX}`;
}

/**
 * Une ligne de la colonne des passifs : ce qu'on a pris, et **combien de
 * fois** — rien ne monte de niveau, chaque carte s'empile et ajoute une fois
 * sa `magnitude`.
 */
export interface PassiveRow {
  /** L'etiquette affichee (`Passive.label`, accentuee) — jamais l'identifiant `Passive.name`. */
  name: string;
  /** La carte elle-meme : c'est elle qui choisit l'icone (`ui/icons.ts`). */
  passive: Passive;
  stacks: number;
}

/**
 * Ce que le HUD lit du client. Interface structurelle plutot que `GameClient`,
 * comme `FrameClient` et `DraftSource` : le test en fabrique un double sans
 * ouvrir de WebSocket.
 *
 * Les inventaires viennent du miroir `GameClient.loadoutOf`, reconstitue des
 * `DRAFT_RESULT` recus : rien a ajouter au protocole.
 */
export interface HudSource {
  readonly localId: number | null;
  readonly localClassId: number | null;
  /**
   * L'or NON SECURISE de l'equipe, tel que le dernier snapshot le porte.
   *
   * ⚠️ **Lu sur le client, pas sur `RenderState`** : `RenderState` est ce que
   * la PREDICTION produit, et l'or n'est ni predit ni interpole.
   */
  readonly gold: number;
  /** PV max du joueur local : base, cartes de vitalite et achats du compte. */
  readonly localMaxHp: number;
  /** Ennemis abattus depuis le debut de la run, tels que `DEATHS` les a annonces. */
  readonly kills: number;
  /** L'etalage en cours est un coffre : le bandeau de gel le dit. Absent : non. */
  readonly draftIsChest?: boolean;
  /** Le bandeau « un porteur est apparu » est-il allume ? Absent : non. */
  readonly porteurBannerOn?: boolean;
  /** L'etalage en cours est un etalage d'evenement (etape 14). Absent : non. */
  readonly draftIsEvent?: boolean;
  /** Le gel en cours vient d'un portail (etape 17) : le bandeau de gel le dit. Absent : non. */
  readonly freezeIsPortal?: boolean;
  /** Le texte du bandeau d'evenement, ou `null` (etape 14). Absent : rien. */
  readonly eventBanner?: string | null;
  /** L'evenement en cours (etape 14), ou `null`. Absent : rien. */
  readonly event?: EventView | null;
  /** Les joueurs a terre, et ou en est leur releve. Absent : personne. */
  readonly downed?: ReadonlyMap<number, { progress: number }>;
  /** Les cartes de l'etalage en cours : non vide, les bandeaux se taisent. Absent : vide. */
  readonly draftCards?: readonly unknown[];
  loadoutOf(playerId: number): Loadout;
}

/**
 * Les passifs du joueur LOCAL, dans l'ordre du catalogue — stable, donc la
 * colonne se relit d'un coup d'oeil au lieu de se reordonner a chaque carte.
 *
 * ⚠️ `localId` nul rend une colonne vide : `loadoutOf` cree l'entree
 * manquante a la volee, et un identifiant invente garnirait la `Map` du client
 * d'un joueur qui n'existe pas.
 */
export function passiveRows(source: HudSource): PassiveRow[] {
  const id = source.localId;
  if (id === null) {
    return [];
  }
  const loadout = source.loadoutOf(id);
  const rows: PassiveRow[] = [];
  for (const passive of PASSIVES) {
    const stacks = loadout.stacksOf(passive.id);
    if (stacks > 0) {
      rows.push({ name: passive.label, passive, stacks });
    }
  }
  return rows;
}

/**
 * Peint les bonus, dans le menu Echap : une icone par passif POSSEDE et son
 * compte d'empilements — meme a un seul exemplaire : « 1 » puis « 2 » dit
 * qu'on vient d'empiler. Nom et compte complets dans le `title`.
 */
export function paintPassives(list: HTMLElement, rows: readonly PassiveRow[]): void {
  repaint(list, rows.map((r) => `${r.name}${r.stacks}`).join(), () =>
    rows.map((row) =>
      item(
        'hud-passive',
        {
          src: passiveIcon(row.passive),
          count: row.stacks,
          title: passiveTitle(row.passive, row.stacks),
        },
        64,
      ),
    ),
  );
}

/**
 * Menu Echap : dit en clair ce que fait l'objet survole, sinon le premier.
 * L'infobulle du navigateur met une seconde a venir, et rien ne l'annonce.
 */
export function paintItemHelp(items: HTMLElement, line: HTMLElement): void {
  const vise =
    items.querySelector<HTMLElement>('.nu:hover') ?? items.querySelector<HTMLElement>('.nu');
  const texte = vise?.title ?? '';
  if (line.textContent !== texte) {
    line.textContent = texte;
  }
}

/** Remplace le contenu de `root` quand `key` change, et seulement alors : le HUD se peint a chaque image. */
function repaint(root: HTMLElement, key: string, build: () => Node[]): void {
  if (root.dataset.key !== key) {
    root.dataset.key = key;
    root.replaceChildren(...build());
  }
}

/**
 * Peint les armes tenues, dans l'ordre du draft : leur silhouette et leur
 * nombre d'exemplaires, sans case ni emplacement vide — en combat, rien ne se
 * pose derriere. `free` : montre aussi les places libres (menu Echap, etal).
 */
export function paintWeapons(
  list: HTMLElement,
  loadout: Loadout | null,
  size = 60,
  free = false,
): void {
  const ids = loadout ? [...loadout.weaponIds] : [];
  const key = `${size}:${ids.map((id) => `${id}x${loadout?.stacksOfWeapon(id)}`).join()}`;
  repaint(list, key, () => {
    const cells = ids.map((id) => {
      const cell = item(
        'arme-tenue',
        {
          src: weaponIcon(id),
          count: loadout?.stacksOfWeapon(id) ?? 0,
          title: weaponTitle(id),
        },
        size,
      );
      if (free) {
        cell.append(elementBadge(weaponOf(id).element, 30));
      }
      return cell;
    });
    while (free && cells.length < WEAPON_SLOTS) {
      const vide = document.createElement('span');
      vide.className = 'case vide';
      cells.push(vide);
    }
    return cells;
  });
}

/** Un allie, tel que sa plaque le montre. */
export interface AllyView {
  id: number;
  classId: number;
  name: string;
  hp: number;
  maxHp: number;
  /** Les elements de ses armes, sans le neutre. */
  elements: readonly number[];
}

/** Sous cette part de ses PV, un joueur est en danger : jauge qui bat, « ! », bord rouge. */
export const DANGER_RATIO = 0.3;

/**
 * Peint les plaques des allies, en haut a gauche : forme et couleur du joueur,
 * ses elements, sa vie. ⚠️ La structure ne se refait que si l'equipe change ;
 * la jauge, elle, bouge a chaque image.
 */
export function paintAllies(root: HTMLElement, allies: readonly AllyView[]): void {
  const key = allies
    .map((a) => `${a.id}/${a.classId}/${a.name}/${a.elements.join('')}/${a.hp <= 0}`)
    .join();
  repaint(root, key, () =>
    allies.map((a) => {
      const plq = document.createElement('div');
      plq.className = a.hp <= 0 ? 'plq ko' : 'plq';
      const img = document.createElement('img');
      img.src = avatar(a.id, a.classId);
      img.alt = '';
      const body = document.createElement('div');
      const nom = document.createElement('div');
      nom.className = 'nom ol';
      nom.innerHTML = shapeSvg(a.id, 20);
      nom.append(a.name, ...a.elements.map((e) => iconImg(`el-${e}`, 24, elementLabel(e))));
      body.append(nom);
      if (a.hp <= 0) {
        const mort = document.createElement('div');
        mort.className = 'ol';
        mort.textContent = 'À terre';
        body.append(mort);
      } else {
        const jau = document.createElement('div');
        jau.className = 'jau s';
        jau.append(document.createElement('i'));
        const alerte = document.createElement('b');
        alerte.className = 'alerte num hidden';
        alerte.textContent = '!';
        alerte.title = 'Santé basse';
        body.append(jau);
        plq.append(alerte);
      }
      plq.append(img, body);
      return plq;
    }),
  );
  for (const [i, a] of allies.entries()) {
    const plq = root.children[i];
    const ratio = Math.min(1, Math.max(0, a.hp / Math.max(1, a.maxHp)));
    const jau = plq?.querySelector<HTMLElement>('.jau');
    jau?.style.setProperty('--v', `${ratio}`);
    jau?.classList.toggle('vert', ratio >= DANGER_RATIO);
    plq?.querySelector('.alerte')?.classList.toggle('hidden', ratio >= DANGER_RATIO);
  }
}

/**
 * Les elements du HUD, tels que `index.html` les nomme. Passes en argument
 * plutot que cherches ici : le test peut donner le vrai `index.html` monte
 * sous jsdom, et verifier le CABLAGE.
 */
export interface HudElements {
  hp: HTMLElement;
  /** Le remplissage de la barre de PV (`.bar__fill`). */
  hpFill: HTMLElement;
  /** Le conteneur masquable de la barre de bouclier, posee sur celle des PV. */
  shield: HTMLElement;
  /** Le remplissage de la barre de bouclier. */
  shieldFill: HTMLElement;
  /** Le remplissage de la barre d'experience, en haut de l'ecran. */
  xpFill: HTMLElement;
  /** `xp / seuil` sur la jauge d'XP. Optionnel : les anciens HUD de test n'en ont pas. */
  xpLabel?: HTMLElement;
  portrait: HTMLImageElement;
  kills: HTMLElement;
  weapons: HTMLElement;
  level: HTMLElement;
  timer: HTMLElement;
  lateDeaths: HTMLElement;
  synergyFill: HTMLElement;
  synergyLabel: HTMLElement;
  /** La cagnotte non securisee, visible en permanence. */
  gold: HTMLElement;
  freeze: HTMLElement;
  /** Le bandeau du porteur de coffre. Optionnel : les anciens HUD de test n'en ont pas. */
  porteur?: HTMLElement;
  /** Ce qu'un joueur a terre peut faire. Optionnel, comme `porteur`. */
  fantome?: HTMLElement;
  /** Le bandeau passager d'un evenement (etape 14). Optionnel, comme `porteur`. */
  evenement?: HTMLElement;
  /** L'etat d'un evenement en cours (etape 14). Optionnel. */
  evenementEtat?: HTMLElement;
  /** Les bonus portes, dans le menu Echap. */
  passiveList: HTMLElement;
  /** Le bord rouge de l'ecran, et le bloc du bas : tous deux battent en danger. Optionnels. */
  danger?: HTMLElement;
  bottom?: HTMLElement;
}

/**
 * Ecrit tout le HUD a partir du contenu pur calcule par `hudInfo`. Hors de
 * `main.ts` pour qu'une mutation qui retire une seule de ces lignes rougisse.
 *
 * `lateDeaths` et `synergy` ne sont pas dans `HudInfo` : le premier vient de
 * `GameClient.lateDeaths` (compteur de diagnostic), le second de
 * `RenderState.synergy` (donnee d'equipe du snapshot, comme l'xp).
 *
 * ⚠️ **`source` est le client lui-meme, pas une liste deja calculee** : sinon
 * l'appel `passiveRows(client)` retournerait dans `main.ts`, ou rien ne le
 * garde.
 */

/** Le nom de chaque evenement au HUD, par `EVENT_KIND`. */
const EVENT_NAMES: readonly string[] = [
  'Les sceaux',
  'La forge',
  'Le convoi',
  'Le siège',
  'La relique',
  'La chasse',
  'Le noir',
];

/**
 * « La forge — 62 % — 0:41 », « Le convoi — 40 % — chariot 70 % — 0:33 »
 * (etape 14, §7.4) ; « Le siège — 62 % — totem 70 % — 0:41 », « La chasse —
 * 1 / 3 — 0:41 » (etape 16, §9.1). PURE. Le temps est arrondi a la seconde
 * SUPERIEURE : un compte a rebours ne montre « 0:00 » qu'a la fin.
 *
 * La chasse compte ses proies : `round(progres x n)`, exact pour n <= 3
 * puisque l'octet vaut `floor(255 k / n)`.
 */
export function eventStatusText(event: EventView): string {
  const nom = EVENT_NAMES[event.kind] ?? 'Événement';
  const temps = formatTimer(Math.ceil(event.secondsLeft) * TICK_HZ);
  if (event.kind === EVENT_KIND.CHASSE) {
    const n = event.points.length;
    return `${nom} — ${Math.round(event.progress * n)} / ${n} — ${temps}`;
  }
  const avance = `${Math.floor(event.progress * 100)} %`;
  if (event.kind === EVENT_KIND.CONVOI) {
    return `${nom} — ${avance} — chariot ${Math.round(event.cartHp * 100)} % — ${temps}`;
  }
  if (event.kind === EVENT_KIND.SIEGE) {
    return `${nom} — ${avance} — totem ${Math.round(event.cartHp * 100)} % — ${temps}`;
  }
  return `${nom} — ${avance} — ${temps}`;
}

export function paintHud(
  el: HudElements,
  info: HudInfo,
  lateDeaths: number,
  synergy: number,
  source: HudSource,
): void {
  const maxHp = Math.max(1, source.localMaxHp);
  const bas = info.hp > 0 && info.hp / maxHp < DANGER_RATIO;
  // Le mot « Danger » en plus du rouge : la couleur seule ne dit rien a tout le monde.
  el.hp.textContent = `${bas ? 'Danger : ' : ''}${Math.ceil(info.hp)} / ${maxHp}`;
  el.danger?.classList.toggle('hidden', !bas);
  el.bottom?.classList.toggle('bas', bas);
  el.hpFill.style.setProperty('--v', `${Math.min(1, Math.max(0, info.hp / maxHp))}`);
  // La reserve de bouclier (Transcendance), posee par-dessus les PV.
  //
  // ⚠️ **Lue dans `info` (le SNAPSHOT), jamais dans `source`** : un client
  // rejoint en cours de partie n'a pas le `Loadout` des autres dans le miroir,
  // mais voit leur bouclier sur le fil (`PlayerSnapshot.shield`).
  el.shield.classList.toggle('hidden', info.shield <= 0);
  el.shieldFill.style.setProperty(
    '--v',
    `${info.shieldPool > 0 ? Math.min(1, Math.max(0, info.shield / info.shieldPool)) : 0}`,
  );
  el.xpFill.style.setProperty('--v', `${info.xpRatio}`);
  if (el.xpLabel) {
    el.xpLabel.textContent = `${Math.floor(info.xp)} / ${info.xpNeeded}`;
  }
  el.level.textContent = `${info.level}`;
  el.timer.textContent = info.timer;
  el.kills.textContent = formatGold(source.kills);
  const id = source.localId;
  const portrait = id === null ? '' : avatar(id, source.localClassId ?? 0);
  if (el.portrait.getAttribute('src') !== portrait) {
    el.portrait.src = portrait;
  }
  el.lateDeaths.textContent = `${lateDeaths}`;
  paintSynergy(el.synergyFill, el.synergyLabel, synergy);
  // La cagnotte NON SECURISEE, en permanence et pas seulement au vote : c'est
  // un enjeu qui se vit pendant tout le palier. `formatGold` est celui du
  // portail, importe plutot que recopie.
  el.gold.textContent = formatGold(source.gold);
  paintPassives(el.passiveList, passiveRows(source));
  paintWeapons(el.weapons, id === null ? null : source.loadoutOf(id));
  // Seule indication du gel avant l'etalage de cartes : sans elle, la pause
  // se lit comme un plantage.
  // L'etal ouvert le dit deja, en plus grand.
  const etalage = (source.draftCards?.length ?? 0) > 0;
  el.freeze.classList.toggle('hidden', !info.frozen || etalage);
  // Etape 11 : un coffre gele comme un niveau, mais il le dit. Etape 17 : le
  // portail aussi, et il passe AVANT — `draftIsChest` garde la valeur du
  // dernier etalage.
  el.freeze.textContent = source.freezeIsPortal
    ? 'Portail — pause…'
    : source.draftIsChest
      ? 'Coffre — pause…'
      : source.draftIsEvent
        ? 'Événement — pause…'
        : 'Niveau supérieur — pause…';
  // Pendant un etalage, les bandeaux se taisent aussi : le voile les
  // laisserait lire entre les objets.
  el.porteur?.classList.toggle('hidden', etalage || source.porteurBannerOn !== true);
  const tombe = id === null ? undefined : source.downed?.get(id);
  if (el.fantome) {
    el.fantome.classList.toggle('hidden', etalage || tombe === undefined);
    el.fantome.textContent = tombe?.progress
      ? `On te relève… ${Math.round(tombe.progress * 100)} %`
      : 'Tu es un fantôme : ramasse l’XP, un allié peut te relever sur ta tombe';
  }
  // Etape 14 : le bandeau passager, puis l'etat tant qu'un evenement court.
  const banniere = source.eventBanner ?? null;
  if (el.evenement) {
    el.evenement.classList.toggle('hidden', etalage || banniere === null);
    el.evenement.textContent = banniere ?? '';
  }
  const ev = source.event ?? null;
  if (el.evenementEtat) {
    el.evenementEtat.classList.toggle('hidden', etalage || ev === null);
    el.evenementEtat.textContent = ev ? eventStatusText(ev) : '';
  }
}

/** La case du verbe, cherchee une fois par `main.ts`. */
export interface AbilityElements {
  box: HTMLElement;
  icon: HTMLImageElement;
  cooldown: HTMLElement;
  name: HTMLElement;
}

/**
 * Peint la case du verbe : l'icone de la classe, son nom, et la recharge en
 * secondes tant qu'elle court (`data-ready="false"`, icone assombrie par la
 * CSS). Cachee sans classe — un joueur arrive en cours de partie n'a pas de
 * verbe.
 *
 * ⚠️ **La recharge affichee est celle du MIROIR** (`GameClient`, derivee de
 * la derniere annonce) : le client ne decide de rien, il montre quand le salon
 * acceptera de nouveau.
 */
export function paintAbility(
  el: AbilityElements,
  classId: number | null,
  cooldownTicks: number,
): void {
  const classe = classId === null ? undefined : classOf(classId);
  el.box.classList.toggle('hidden', !classe);
  if (!classe) {
    return;
  }
  const src = verbIcon(classe.verb);
  if (el.icon.getAttribute('src') !== src) {
    el.icon.src = src;
  }
  el.name.textContent = classe.label;
  const pret = cooldownTicks <= 0;
  el.box.dataset.ready = pret ? 'true' : 'false';
  // L'aiguille balaie la part de recharge qui reste.
  el.box.style.setProperty(
    '--p',
    `${Math.min(1, cooldownTicks / ABILITY_COOLDOWN_TICKS[classe.verb])}`,
  );
  el.cooldown.textContent = pret ? '' : `${Math.ceil(cooldownTicks / TICK_HZ)}`;
}
