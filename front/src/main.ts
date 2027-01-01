import { chargeWindsUpAt } from '@shared/boss';
import type { AccountStats } from '@shared/challenges';
import { classOf } from '@shared/classes';
import { DASH_COOLDOWN_TICKS } from '@shared/dash';
import { maxShieldOf } from '@shared/loadout';
import { type LobbyMessage, NO_WEAPON } from '@shared/protocol';
import { bonusesOf } from '@shared/shop';
import { weaponOf } from '@shared/weapons';

import { Keyboard } from './input/keyboard';
import { Mouse } from './input/mouse';
import { PingWheel } from './input/ping-wheel';
import { acheter, fetchCompte, fetchStats, tokenBytes, tokenText } from './net/account';
import { type ConnectionStatus, GameClient, type InputAxes, type RenderState } from './net/client';
import {
  DEFINITIVE_CLOSE_CODES,
  forgetRejoin,
  REJOIN_RETRY_MS,
  readRejoin,
  readReplay,
  rejoinDeadline,
  rememberRejoin,
  shouldRejoin,
  writeReplay,
} from './net/rejoin';
import { composeFrame } from './render/frame';
import { livePings } from './render/ping-renderer';
import { unitSheets } from './render/player-renderer';
import { formatTimer, hudInfo, Stage } from './render/stage';
import { preloadSheets, terrainSheets } from './render/terrain-renderer';
import '@fontsource/grenze-gotisch/500.css';
import '@fontsource/grenze-gotisch/600.css';
import '@fontsource/grenze-gotisch/800.css';
import '@fontsource/jersey-15';
import '@fontsource/alegreya-sans/500.css';
import '@fontsource/alegreya-sans/700.css';
import '@fontsource/alegreya-sans/800.css';
import './styles/main.css';

import { AudioEngine, type CueSnapshot, cuesBetween } from './audio/audio';
import { paintNews, renderChallenges, runNews } from './ui/challenges';
import { COMBO_IDS, renderCombos } from './ui/combos';
import { API_URL, ASSETS_BASE, gameSocketUrl } from './ui/config';
import { DraftScreen } from './ui/draft';
import { EventPanel } from './ui/event-panel';
import { wireGuide } from './ui/guide';
import { wireHold } from './ui/hold';
import {
  type AbilityElements,
  type HudElements,
  paintAbility,
  paintAllies,
  paintCooldown,
  paintHud,
  paintItemHelp,
  paintWeapons,
} from './ui/hud';
import { bonusIcon, iconUrl, unitSprite } from './ui/icons';
import {
  easeBar,
  funnyLine,
  LOADING_MIN_MS,
  type LoadingState,
  loadingProgress,
  paintLoading,
  tipFor,
} from './ui/loading';
import { eventMark, Minimap, minimapEnemies, minimapPorteur } from './ui/minimap';
import { wireOptions } from './ui/options';
import { formatGold, PortalScreen, portalKeyChoice } from './ui/portal';
import { refusalFor } from './ui/refusal';
import { lobbyTeam, playerName, type RoomStep, renderRoom } from './ui/room';
import { paintScene, type SceneName } from './ui/scenes';
import {
  applySettings,
  loadName,
  loadPick,
  loadSettings,
  saveName,
  savePick,
  saveSettings,
} from './ui/settings';
import { type EtatBoutique, messageAchat, renderShop } from './ui/shop';
import { applySkin } from './ui/skin';
import { paintSummary, type SummaryElements, summaryTone } from './ui/summary';
import { freshReaction, paintWheel, teamOf } from './ui/team-wheel';
import { coveredCombos, type Team, wheelSvg } from './ui/wheel';

/**
 * Le DEMARRAGE, et rien d'autre : recherches DOM, `await stage.init()`,
 * gestionnaires de clic, et le cablage des trois objets vivants (client,
 * scene, ecrans) vers `composeFrame`.
 *
 * ⚠️ **Ce module n'est pas importable en test.** Son `await stage.init()` au
 * niveau module construirait une `Application` Pixi qu'aucun environnement de
 * test ne sait instancier ; ce qui vit ici n'est garde par aucune assertion.
 * Seul `main.test.ts` l'importe, `./render/stage` remplace par un double,
 * pour le `catch` autour de `stage.init()`.
 *
 * D'ou la regle : **tout ce qui DECIDE vit ailleurs** — `composeFrame`
 * (`render/frame.ts`) pour ce qui est dessine, `paintHud` (`ui/hud.ts`) pour
 * ce qui est ecrit, `Stage.composeWorld` pour les calques. Ici, il ne reste
 * que les appels.
 */

const el = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`element #${id} absent de index.html`);
  }
  return node as T;
};

/**
 * Le voile `#boot` couvre la page des sa premiere image (`index.html`) et se
 * leve quand le menu est habille et ses boutons cables — ou au bout de
 * `BOOT_MAX_MS` : une planche ou un compte qui traine ne bloque pas l'entree.
 *
 * ⚠️ **Un fond uni d'abord, le reste d'un bloc (`pret`).** Peint a mesure, le
 * voile se chargeait lui-meme sous les yeux, et deux fois : avant puis apres
 * le rechargement. Une attente plus courte que `BOOT_CALM_MS` reste unie.
 * Montre, il reste `BOOT_SHOWN_MS` : jamais un clignotement.
 */
const BOOT_CALM_MS = 600;
const BOOT_SHOWN_MS = 600;
const delay = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
let bootShown: Promise<void> | null = null;
const BOOT_MAX_MS = 8000;
const boot = el('boot');
let wired!: () => void;
const wiring = new Promise<void>((resolve) => {
  wired = resolve;
});
/** Les images du voile, lues la ou `main.css` les pose. */
const bootImages = [...boot.querySelectorAll('.nuage, .boot__course')].map((node) => {
  const img = new Image();
  img.src = getComputedStyle(node).backgroundImage.slice(5, -2);
  return img.decode?.();
});
void Promise.allSettled([
  ...bootImages,
  document.fonts?.load('600 64px "Grenze Gotisch"'),
  delay(BOOT_CALM_MS),
]).then(() => {
  boot.classList.add('pret');
  bootShown = delay(BOOT_SHOWN_MS);
});
/** Retour au menu (ou au salon, au rejeu) : le voile d'abord, la page se recharge dessous. */
function reloadPage(): void {
  boot.classList.remove('hidden', 'pret');
  window.location.reload();
}

/** Replie ou deplie l'aide des combinaisons (un onglet, replie par defaut). */
function toggleCombos(): void {
  const panel = el('hud-combos-panel');
  const open = panel.classList.toggle('hidden') === false;
  el('hud-combos-toggle').setAttribute('aria-expanded', String(open));
}

// Sans attendre : les menus s'affichent d'abord en cadres unis, puis
// s'habillent d'un bloc (voir `ui/skin.ts`).
const dressing: Promise<unknown>[] = [applySkin(), document.fonts?.ready];
for (const img of document.querySelectorAll<HTMLImageElement>('img[data-icon]')) {
  img.src = iconUrl(img.dataset.icon ?? '');
}
for (const canvas of document.querySelectorAll<HTMLCanvasElement>('canvas[data-scene]')) {
  dressing.push(paintScene(canvas, canvas.dataset.scene as SceneName));
}
void Promise.race([Promise.allSettled([...dressing, wiring]), delay(BOOT_MAX_MS)])
  .then(() => bootShown)
  .then(() => boot.classList.add('hidden'));
// Les quatre chevaliers attendent sur l'ile du menu : `[joueur, classe, x, y]`.
for (const [player, classId, x, y] of [
  [3, 2, 950, 645],
  [1, 0, 1100, 665],
  [4, 3, 1420, 660],
  [2, 1, 1260, 690],
] as const) {
  const unit = unitSprite(player, classId);
  unit.style.left = `${x}px`;
  unit.style.top = `${y}px`;
  el('menu-units').append(unit);
}

// Le canevas des ecrans fait 1920 x 1080 (maquette) : on le met a l'echelle
// uniformement plutot que de reflower, comme le demande le README de la maquette.
const fitCanvas = (): void => {
  const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  document.documentElement.style.setProperty('--ui-scale', `${scale}`);
};
fitCanvas();
window.addEventListener('resize', fitCanvas);

const lobby = el('lobby');
const room = el('room');
const pause = el('pause');
const rejoinScreen = el('rejoin');
const refusalScreen = el('refusal');
const hud = el('hud');
const hudCode = el('hud-code');
const hudStatus = el('hud-status');
const hudHp = el('hud-hp');
const hudLevel = el('hud-level');
const hudTimer = el('hud-timer');
const hudFreeze = el('hud-freeze');
const hudLateDeaths = el('hud-late-deaths');
const hudGold = el('hud-gold');
const hudSynergyFill = el('hud-synergy-fill');
const hudSynergyLabel = el('hud-synergy-label');
const hudPassiveList = el('hud-passive-list');
const summary = el('summary');
const errorLine = el('error');
const codeInput = el<HTMLInputElement>('code');
const goldLine = el('account-gold');
const shopGold = el('shop-gold');
const shopError = el('shop-error');
const shopRoot = el('shop');
const shopScreen = el('shop-screen');
const challengesScreen = el('challenges-screen');

/** Le solde du compte, partout ou il s'affiche (menu et boutique). */
const paintAccountGold = (texte: string): void => {
  const lisible = /^\d+$/.test(texte) ? formatGold(Number(texte)) : texte;
  goldLine.textContent = lisible;
  shopGold.textContent = lisible;
};

el<HTMLButtonElement>('open-shop').addEventListener('click', () => {
  shopError.textContent = '';
  lobby.classList.add('hidden');
  shopScreen.classList.remove('hidden');
});
// Les options (maquette 07) : gardees dans ce navigateur, appliquees au
// depart de chaque partie.
let settings = loadSettings();
applySettings(settings);
// Le son : synthetise (`audio/audio.ts`), reveille au premier geste du joueur
// — les navigateurs refusent de jouer avant. La musique du menu d'abord.
const audio = new AudioEngine(settings);
audio.playMusic('menu');
const unlockAudio = (): void => audio.unlock();
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);
// Un petit clic sur chaque bouton de l'interface.
document.addEventListener('click', (e) => {
  if ((e.target as HTMLElement | null)?.closest('button')) {
    audio.play('click');
  }
});
const optionsScreen = el('options-screen');
const options = wireOptions(
  optionsScreen,
  () => settings,
  (draft) => {
    settings = draft;
    audio.setVolumes(draft);
    applySettings(draft);
    stage.comfort = draft;
    // Appliquer depuis le menu Echap vaut aussi pour la partie en cours.
    el('hud-minimap').parentElement?.classList.toggle('hidden', !draft.minimap);
    el('options-status').textContent = saveSettings(draft)
      ? 'Options enregistrées.'
      : 'Options appliquées pour cette session (stockage indisponible).';
  },
  () => {
    optionsScreen.classList.add('hidden');
    backToCaller();
  },
  // Les volumes s'entendent, la taille et la marge se voient pendant qu'on les regle.
  (draft) => {
    audio.setVolumes(draft);
    applySettings(draft);
  },
);
const openOptions = (): void => {
  el('options-status').textContent = '';
  options.open();
  lobby.classList.add('hidden');
  optionsScreen.classList.remove('hidden');
};
el<HTMLButtonElement>('open-options').addEventListener('click', openOptions);
el<HTMLButtonElement>('close-shop').addEventListener('click', () => {
  shopScreen.classList.add('hidden');
  lobby.classList.remove('hidden');
});

el<HTMLButtonElement>('open-challenges').addEventListener('click', () => {
  lobby.classList.add('hidden');
  challengesScreen.classList.remove('hidden');
});
el<HTMLButtonElement>('close-challenges').addEventListener('click', () => {
  challengesScreen.classList.add('hidden');
  lobby.classList.remove('hidden');
});

// Le Guide (maquette 18) : peint une fois, son contenu ne depend d'aucune partie.
const guideScreen = el('guide-screen');
wireGuide(guideScreen);
const openGuide = (): void => {
  lobby.classList.add('hidden');
  guideScreen.classList.remove('hidden');
};
el<HTMLButtonElement>('open-guide').addEventListener('click', openGuide);
el<HTMLButtonElement>('guide-back').addEventListener('click', () => {
  guideScreen.classList.add('hidden');
  backToCaller();
});
/** Les options et le guide s'ouvrent du menu comme du menu Echap : on rend la main au bon. */
function backToCaller(): void {
  if (hud.classList.contains('hidden')) {
    lobby.classList.remove('hidden');
  }
}
// Le salon refuse : la page se recharge sur l'accueil, comme `leave`.
el<HTMLButtonElement>('refusal-back').addEventListener('click', reloadPage);
// Echap ferme l'ecran de menu ouvert (options, guide, boutique), comme son
// bouton « Retour » ; en jeu, le menu de pause a sa propre gestion plus bas.
const MENU_BACKS: readonly [HTMLElement, string][] = [
  [optionsScreen, 'options-back'],
  [guideScreen, 'guide-back'],
  [shopScreen, 'close-shop'],
  [challengesScreen, 'close-challenges'],
  [refusalScreen, 'refusal-back'],
];
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') {
    return;
  }
  for (const [screen, back] of MENU_BACKS) {
    if (!screen.classList.contains('hidden')) {
      // Pas le menu Echap derriere : une touche, un ecran ferme.
      e.stopImmediatePropagation();
      el<HTMLButtonElement>(back).click();
      return;
    }
  }
});

/** Les cases du HUD, cherchees une fois — c'est `paintHud` qui decide de leur contenu. */
const hudElements: HudElements = {
  hp: hudHp,
  hpFill: el('hud-hp-fill'),
  shield: el('hud-shield'),
  shieldFill: el('hud-shield-fill'),
  xpFill: el('hud-xp-fill'),
  xpLabel: el('hud-xp-label'),
  portrait: el<HTMLImageElement>('hud-portrait'),
  kills: el('hud-kills'),
  weapons: el('hud-weapons'),
  level: hudLevel,
  timer: hudTimer,
  lateDeaths: hudLateDeaths,
  synergyFill: hudSynergyFill,
  synergyLabel: hudSynergyLabel,
  gold: hudGold,
  freeze: hudFreeze,
  porteur: el('hud-porteur'),
  fantome: el('hud-fantome'),
  passiveList: hudPassiveList,
  danger: el('hud-danger'),
  bottom: el('hud-bas'),
};

const eventPanel = new EventPanel(el('hud-event'));

const summaryElements: SummaryElements = {
  root: summary,
  title: el('summary-title'),
  time: el('summary-time'),
  level: el('summary-level'),
  kills: el('summary-kills'),
  gold: el('summary-gold'),
  goldLabel: el('summary-gold-label'),
  reactions: el('summary-reactions'),
  scene: el<HTMLCanvasElement>('summary-scene'),
  actors: el('summary-actors'),
  players: el('summary-players'),
  wheel: el('summary-wheel'),
  replay: el('summary-replay-label'),
};

const keyboard = new Keyboard();
const stage = new Stage();
stage.comfort = settings;
try {
  await stage.init(el('stage'));
} catch (cause) {
  // ⚠️ Un `await` de niveau module qui rejette ARRETE le module : ni compte,
  // ni ecouteurs, ni boutique. Sans canevas il n'y a pas de jeu, mais le
  // joueur VOIT pourquoi, au lieu d'une page blanche.
  errorLine.textContent = `Affichage impossible : ${(cause as Error).message}`;
  throw cause;
}
// Le canevas du jeu sert de reference aux coordonnees ecran de la souris, et
// `Stage.screenToWorld` partage la meme camera.
const mouse = new Mouse(stage.canvas);

/**
 * Frappe le compte si besoin, puis affiche son solde.
 *
 * ⚠️ **Un echec de LECTURE du solde ne doit pas empecher de jouer** : on joue
 * sans le voir.
 *
 * ⚠️ **Mais un echec de `mint` rejette** : sans jeton, rien a faire tourner.
 * L'appelant, au niveau module, l'attrape pour que l'ecran d'accueil reste
 * vivant, message dans `#error`, jeton `null`.
 *
 * ⚠️ **Un `401` de `GET /accounts/me` fait re-frapper le jeton** (voir
 * `tokenText` dans `net/account.ts`). `verifie` ne traite QUE le 401 comme un
 * jeton mort : un 500 ou une panne reseau ne doivent pas faire perdre un
 * compte valide.
 */
async function chargeSolde(): Promise<string> {
  async function mint(): Promise<string> {
    const res = await fetch(`${API_URL}/accounts`, { method: 'POST' });
    if (!res.ok) {
      throw new Error(`POST /accounts : ${res.status}`);
    }
    return (await res.json()).token as string;
  }
  async function verifie(texte: string): Promise<boolean> {
    try {
      const res = await fetch(`${API_URL}/accounts/me`, {
        headers: { Authorization: `Bearer ${texte}` },
      });
      return res.status !== 401;
    } catch {
      return true;
    }
  }

  const texte = await tokenText(window.localStorage, mint, verifie);
  try {
    const compte = await fetchCompte(API_URL, texte);
    if (compte) {
      paintAccountGold(compte.gold);
      accountPurchases = compte.purchases;
      renderShop(shopRoot, etatBoutique(compte), (itemId) => onBuy(texte, itemId));
    } else {
      paintAccountGold('—');
    }
  } catch {
    paintAccountGold('—');
  }
  return texte;
}

/** `CompteEtat` (gold en texte, cote fil) -> `EtatBoutique` (gold en `bigint`, cote boutique). */
function etatBoutique(compte: { gold: string; purchases: Record<string, number> }): EtatBoutique {
  return { gold: BigInt(compte.gold), purchases: compte.purchases };
}

/**
 * Le clic d'achat de la boutique : POST, puis reaffiche depuis la REPONSE
 * (qui porte `{ gold, purchases }`) plutot que de relire.
 *
 * ⚠️ **Un echec d'achat ne doit pas casser l'ecran** : le message va dans
 * `#shop-error`, jamais une exception.
 */
async function onBuy(texte: string, itemId: string): Promise<void> {
  shopError.textContent = '';
  try {
    const reponse = await acheter(API_URL, texte, itemId);
    if (reponse.ok) {
      paintAccountGold(reponse.gold);
      accountPurchases = reponse.purchases;
      renderShop(shopRoot, etatBoutique(reponse), (id) => onBuy(texte, id));
    } else {
      // 402 (gagner plus d'or) et 409 (rafraichir et retenter) ne disent PAS
      // la meme chose : voir `messageAchat`.
      shopError.textContent = messageAchat(reponse.status);
    }
  } catch (cause) {
    shopError.textContent = `Achat impossible : ${(cause as Error).message}`;
  }
}

/**
 * Les records tels qu'ils etaient AVANT la partie de cette page (elle se
 * recharge a chaque partie) : le bilan annonce ce qui a change depuis.
 */
let accountStats: Promise<AccountStats | null> = Promise.resolve(null);
let accountText = '';
let accountToken: Uint8Array | null = null;
/**
 * Les achats de ce compte, tels que lus (ou rafraichis par un achat) au fil
 * de la session — la meme donnee que la boutique, au meme instant. Fixes
 * pour la duree d'un salon : la boutique disparait de l'ecran une fois
 * `join()` appelee, donc les bonus du miroir client ne bougent plus.
 */
let accountPurchases: Record<string, number> = {};
try {
  accountText = await chargeSolde();
  accountToken = tokenBytes(accountText);
  // Sans attendre : la partie ne depend pas des records.
  accountStats = fetchStats(API_URL, accountText);
} catch (cause) {
  // Base injoignable au tout premier chargement (mint echoue) : pas de
  // jeton, mais l'ecran reste vivant plutot que de s'arreter en silence.
  // Le serveur refusera la socket (pas de HELLO) : voulu.
  errorLine.textContent = `Connexion impossible : ${(cause as Error).message}`;
}
void accountStats.then((stats) => renderChallenges(el('records'), el('challenges'), stats));

el<HTMLButtonElement>('create').addEventListener('click', () => {
  void createRoom();
});
el<HTMLButtonElement>('join').addEventListener('click', () => {
  join(codeInput.value.trim().toUpperCase());
});
// Les quatre tuiles du code montrent ce que tape le champ, transparent, pose dessus.
const codeTiles = codeInput.parentElement?.querySelectorAll('i') ?? [];
const paintCode = (): void => {
  for (const [i, tile] of [...codeTiles].entries()) {
    tile.textContent = codeInput.value[i]?.toUpperCase() ?? '';
    tile.dataset.on = `${document.activeElement === codeInput && i === Math.min(3, codeInput.value.length)}`;
  }
};
for (const type of ['input', 'focus', 'blur'] as const) {
  codeInput.addEventListener(type, paintCode);
}
codeInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    join(codeInput.value.trim().toUpperCase());
  }
});

async function createRoom(): Promise<void> {
  errorLine.textContent = '';
  try {
    const res = await fetch(`${API_URL}/rooms`, { method: 'POST' });
    if (!res.ok) {
      throw new Error(`le serveur a repondu ${res.status}`);
    }
    const { code } = (await res.json()) as { code: string };
    join(code);
  } catch (cause) {
    errorLine.textContent = `Impossible de créer le salon : ${(cause as Error).message}`;
  }
}

/**
 * Etape 18 : si la page s'est rechargee sur une coupure en run et que la
 * fenetre de grace court encore, on rejoint tout seul (voir `net/rejoin.ts`).
 */
const rejoinCode = readRejoin(window.sessionStorage, Date.now());
if (rejoinCode) {
  join(rejoinCode, true);
}
// « Rejouer ensemble » : la page s'est rechargee sur le LOBBY du rejeu, on
// retombe dans la salle d'attente du meme salon (voir `net/rejoin.ts`).
const replayCode = readReplay(window.sessionStorage);
if (replayCode && !rejoinCode) {
  join(replayCode, false, true);
}

function join(code: string, rejoining = false, replaying = false): void {
  if (!/^[A-Z]{4}$/.test(code)) {
    errorLine.textContent = 'Un code de salon fait quatre lettres.';
    return;
  }

  const minimap = new Minimap(el<HTMLCanvasElement>('hud-minimap'));
  const abilityElements: AbilityElements = {
    box: el('hud-ability'),
    icon: el<HTMLImageElement>('hud-ability-icon'),
    cooldown: el('hud-ability-cooldown'),
    name: el('hud-ability-name'),
  };
  const dashElements = { box: el('hud-dash'), cooldown: el('hud-dash-cooldown') };
  el<HTMLImageElement>('hud-dash-icon').src = bonusIcon('speed');
  const alliesRoot = el('hud-allies');
  const wheelElements = { wheel: el('hud-wheel'), name: el('hud-reaction') };
  let lastMinimap = 0;
  let lastKnownKey: string | null = null;

  // L'ecran de chargement (maquette 03) : il couvre le depart, de « Lancer la
  // partie » a la premiere image ou le joueur se voit. Les planches du
  // terrain se prechargent DES la salle d'attente, pour que le depart soit court.
  const loadingEl = {
    root: el('loading'),
    label: el('loading-label'),
    percent: el('loading-percent'),
    fill: el('loading-fill'),
  };
  el('loading-tip').textContent = tipFor(code);
  const loadingWheel = el('loading-wheel');
  const loading: LoadingState = {
    launched: false,
    mapReady: false,
    assetsLoaded: 0,
    assetsTotal: 0,
    terrainReady: false,
    firstSnapshot: false,
  };
  let terrainLoaded = 0;
  let unitsLoaded = 0;
  let unitsTotal = 0;
  const terrainTotal = terrainSheets().length;
  const syncAssets = (): void => {
    loading.assetsLoaded = terrainLoaded + unitsLoaded;
    loading.assetsTotal = terrainTotal + unitsTotal;
  };
  void preloadSheets(ASSETS_BASE, terrainSheets(), (n) => {
    terrainLoaded = n;
    syncAssets();
  });
  let loadingTimer: number | null = null;
  const showLoading = (): void => {
    if (loadingTimer !== null) {
      return;
    }
    loadingEl.root.classList.remove('hidden');
    rejoinScreen.classList.add('hidden');
    const team: Team = lastLobby ? lobbyTeam(lastLobby) : new Map();
    loadingWheel.innerHTML = wheelSvg(620, team, { node: 100, pips: false, back: 0.5 });
    const depuis = performance.now();
    const tick = (): void => {
      // Le salon n'a jamais demarre (depart refuse, socket coupee) : on rend
      // la salle d'attente plutot que de charger indefiniment.
      if (!loading.mapReady && performance.now() - depuis > 15_000 && loadingTimer !== null) {
        window.clearInterval(loadingTimer);
        loadingTimer = null;
        loading.launched = false;
        loadingEl.root.classList.add('hidden');
        roomElements.hint.textContent = 'Le salon n’a pas démarré — réessayez.';
        return;
      }
      loading.firstSnapshot = client.localPosition !== null;
      const view = loadingProgress(loading);
      const now = performance.now();
      // La jauge AFFICHEE court vers la vraie, sans sauter ni se figer, et une
      // phrase du theme defile dessous.
      shown = easeBar(shown, view.ratio, now - lastTick);
      lastTick = now;
      paintLoading(loadingEl, {
        label: funnyLine(now - depuis, code.charCodeAt(0)),
        ratio: shown,
        done: view.done,
      });
      if (view.done && shown >= 0.995 && now - depuis >= LOADING_MIN_MS && loadingTimer !== null) {
        window.clearInterval(loadingTimer);
        loadingEl.root.classList.add('hidden');
        room.classList.add('hidden');
        hud.classList.remove('hidden');
        audio.playMusic('game');
        // Les options du joueur, au depart de la partie.
        el('hud-minimap').parentElement?.classList.toggle('hidden', !settings.minimap);
        if (settings.combosOpen) {
          toggleCombos();
        }
      }
    };
    let shown = 0;
    let lastTick = depuis;
    tick();
    loadingTimer = window.setInterval(tick, 50);
  };

  /** Menu Echap ouvert : les entrees de CE joueur sont coupees (le monde, lui, tourne). */
  let paused = false;
  const setPaused = (value: boolean): void => {
    paused = value;
    pause.classList.toggle('hidden', !value);
    // Sous le voile, le HUD et l'etalage ne doivent plus repondre a Tab/Entree.
    hud.toggleAttribute('inert', value);
    el('draft').toggleAttribute('inert', value);
    // Etape 17 : la carte du portail reprend le pointeur ; sous le menu Echap,
    // ses boutons ne doivent pas non plus repondre a Tab/Entree.
    el('portal-layer').toggleAttribute('inert', value);
  };
  /** Vrai des que CE joueur a demande a partir : un depart voulu ne rejoint pas. */
  let quitting = false;
  const leave = (): void => {
    quitting = true;
    forgetRejoin(window.sessionStorage);
    client.disconnect();
    // Meme reinitialisation que le bilan : `Stage`/`Keyboard` ne se
    // demontent pas proprement, et le lobby se recharge de toute facon.
    reloadPage();
  };

  /**
   * Etape 18 : une socket qui tombe EN RUN, sans que `leave()` l'ait demande
   * et sans refus du serveur, recharge la page avec un mot pour la suite.
   * Pendant une reprise, un serveur encore injoignable se retente apres
   * `REJOIN_RETRY_MS` tant que la fenetre court ; un refus ou la fenetre
   * passee rendent la main a l'affichage ordinaire.
   */
  const onClientStatus = (status: ConnectionStatus, closeCode?: number): void => {
    if (status === 'closed') {
      const inRun =
        (loading.mapReady || !hud.classList.contains('hidden')) &&
        summary.classList.contains('hidden');
      if (shouldRejoin(closeCode, inRun, quitting)) {
        rememberRejoin(window.sessionStorage, code, Date.now());
        reloadPage();
        return;
      }
      if (rejoining && !loading.mapReady) {
        const definitif = closeCode !== undefined && DEFINITIVE_CLOSE_CODES.has(closeCode);
        if (!definitif && readRejoin(window.sessionStorage, Date.now()) === code) {
          window.setTimeout(() => client.connect(), REJOIN_RETRY_MS);
          return;
        }
        forgetRejoin(window.sessionStorage);
      }
    }
    onStatus(status, closeCode);
  };

  const client = new GameClient(
    gameSocketUrl(code),
    () => (paused ? { x: 0, y: 0 } : keyboard.axes()),
    onClientStatus,
    (result) => {
      setPaused(false);
      hud.toggleAttribute('inert', true);
      el('draft').toggleAttribute('inert', true);
      el('portal-layer').toggleAttribute('inert', true);
      const tone = summaryTone(client.portalDecision, client.portalGold, client.gold);
      audio.playMusic(tone.victory ? 'victoire' : 'defaite');
      paintSummary(
        summaryElements,
        result,
        tone,
        client.roster.map(({ playerId, classId }) => ({
          id: playerId,
          classId,
          name: client.nameOf(playerId),
          loadout: client.loadoutOf(playerId),
        })),
        client.reactionTally,
      );
      void Promise.all([accountStats, fetchStats(API_URL, accountText)]).then(([before, after]) => {
        if (before && after) {
          paintNews(el('summary-news'), runNews(before, after));
        }
      });
    },
    () => (paused ? { x: 0, y: 0 } : aimHeld()),
    // La carte n'existe qu'a partir du WELCOME (graine recue) : c'est l'instant
    // ou l'on dessine les obstacles, et ou la salle d'attente cede la place au
    // jeu.
    (map) => {
      loading.launched = true;
      loading.mapReady = true;
      // Un choix d'arme ou de classe parti trop tard pour le lancement : le
      // dire, plutot que de laisser le joueur decouvrir sa dague en jeu.
      const tard = client.lateChoice;
      if (tard) {
        const arme = tard.weaponId === NO_WEAPON ? 'la dague' : weaponOf(tard.weaponId).name;
        hudStatus.textContent = `choix arrivé trop tard — tu pars avec ${arme} (${classOf(tard.classId)?.label ?? 'classe par défaut'})`;
      }
      showLoading();
      // Les unites de CETTE partie : une par joueur, sa classe et sa couleur.
      preloadUnits(lastLobby?.players ?? []);
      void stage.drawObstacles(map).then(() => {
        loading.terrainReady = true;
      });
      minimap.setObstacles(map);
      stage.setPaths(map);
    },
    accountToken,
    // Les bonus permanents du compte, pour le miroir de prediction : la meme
    // fonction que `Room` (`bonusesOf`, `shared/shop.ts`), rien de plus sur le
    // fil.
    //
    // ⚠️ **Calcules une seule fois, a la construction.** Le serveur les pose
    // au `join`, constants sur toute la run ; la boutique disparait des que
    // `join()` est appelee, donc `accountPurchases` ne change plus.
    bonusesOf(new Map(Object.entries(accountPurchases))),
  );
  /** Les planches des unites de ces joueurs, comptees dans l'ecran de chargement. */
  const preloadUnits = (joueurs: readonly { playerId: number; classId: number }[]): void => {
    const unites = joueurs.flatMap((p) => {
      const u = unitSheets(p.playerId, p.classId);
      return [u.idle, u.run];
    });
    unitsTotal = unites.length;
    syncAssets();
    void preloadSheets(ASSETS_BASE, unites, (n) => {
      unitsLoaded = n;
      syncAssets();
    });
  };
  // Etape 18 : sans salle d'attente (reprise, entree en cours de run), c'est
  // le `RESYNC` qui dit qui joue quoi.
  client.onResync = () => {
    preloadUnits(client.roster);
  };
  const roomElements = {
    players: el('room-players'),
    stepClass: el<HTMLButtonElement>('room-step-class'),
    stepWeapon: el<HTMLButtonElement>('room-step-weapon'),
    classes: el('room-classes'),
    weapons: el('room-weapons'),
    start: el<HTMLButtonElement>('room-start'),
    hint: el('room-hint'),
    wheel: el('room-wheel'),
    combos: el('room-combos'),
    missing: el('room-missing'),
  };
  // La classe d'abord, l'arme ensuite (`ui/room.ts`) : l'etape courante vit
  // ici, et l'ecran se repeint a chaque `LOBBY` comme a chaque changement d'etape.
  let roomStep: RoomStep = 'classe';
  let lastLobby: LobbyMessage | null = null;
  const paintRoom = (): void => {
    if (lastLobby) {
      renderRoom(
        roomElements,
        lastLobby,
        roomStep,
        (weaponId, classId) => {
          savePick(weaponId, classId);
          client.pick(weaponId, classId);
        },
        (step) => {
          roomStep = step;
          paintRoom();
        },
        (name) => {
          saveName(name);
          client.rename(name);
        },
      );
    }
  };
  // Le pseudo garde : `rename` avant `connect()` le fait partir juste apres le HELLO.
  client.rename(loadName());
  client.onLobby = (state) => {
    // Un LOBBY sur le bilan : le salon rejoue. La page se recharge pour
    // repartir propre, avec le code pour rejoindre (`net/rejoin.ts`).
    if (!summary.classList.contains('hidden')) {
      quitting = true;
      writeReplay(window.sessionStorage, code);
      client.disconnect();
      reloadPage();
      return;
    }
    // Premier LOBBY de la page (quitter recharge) : on rejoue le dernier choix
    // garde — sauf au rejeu, ou le serveur vient de reposer le dernier choix.
    const saved = lastLobby === null && !replaying ? loadPick() : null;
    if (saved) {
      client.pick(saved.weaponId, saved.classId);
    }
    lastLobby = state;
    paintRoom();
  };
  roomElements.start.addEventListener('click', () => {
    loading.launched = true;
    showLoading();
    client.startRun();
  });
  el<HTMLButtonElement>('room-leave').addEventListener('click', leave);
  el<HTMLButtonElement>('pause-resume').addEventListener('click', () => setPaused(false));
  // Les options et le guide passent au-dessus du menu Echap, le jeu continue dessous.
  el<HTMLButtonElement>('pause-options').addEventListener('click', openOptions);
  el<HTMLButtonElement>('pause-guide').addEventListener('click', openGuide);
  wireHold(el<HTMLButtonElement>('pause-quit'), leave);
  window.addEventListener('keydown', (e) => {
    // En jeu seulement : ni en salle d'attente, ni sur le bilan.
    if (
      e.key === 'Escape' &&
      !hud.classList.contains('hidden') &&
      summary.classList.contains('hidden')
    ) {
      setPaused(!paused);
    }
    // Espace : le verbe de la classe, vise au curseur (a defaut, sur soi). Le
    // client PROPOSE ; c'est l'annonce du salon qui dira s'il a eu lieu.
    if (e.code === 'Space' && !hud.classList.contains('hidden') && !paused) {
      e.preventDefault();
      if (!e.repeat) {
        const screen = mouse.screenPosition();
        const vise = screen ? stage.screenToWorld(screen.x, screen.y) : client.localPosition;
        if (vise) {
          client.useAbility(vise.x, vise.y);
        }
      }
    }
    if (e.key === 'Shift' && !e.repeat && !hud.classList.contains('hidden') && !paused) {
      client.dash();
    }
    // H replie ou deplie l'aide des combinaisons, en jeu seulement.
    if (
      e.key.toLowerCase() === 'h' &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !hud.classList.contains('hidden') &&
      !paused
    ) {
      toggleCombos();
    }
  });
  // Et au clic sur son titre : la touche seule ne se decouvre pas.
  el('hud-combos-toggle').addEventListener('click', toggleCombos);

  // La roue de ping : en jeu seulement, et jamais pendant l'etalage, qui a
  // deja ses jetons visibles.
  const pingWheel = new PingWheel({
    element: el('ping-wheel'),
    canOpen: () =>
      !hud.classList.contains('hidden') &&
      summary.classList.contains('hidden') &&
      !paused &&
      !client.isFrozen,
    toWorld: (cx, cy) => {
      const rect = stage.canvas.getBoundingClientRect();
      return stage.screenToWorld(cx - rect.left, cy - rect.top);
    },
    onPing: (intent, x, y) => client.sendPing(intent, x, y),
  });
  // Le menu du navigateur ne doit pas recouvrir la roue.
  window.addEventListener('contextmenu', (e) => {
    if (!hud.classList.contains('hidden')) {
      e.preventDefault();
    }
  });

  client.connect();

  // L'etalage des cartes, mis a jour a chaque image dans `renderFrame`. Un
  // ecran a part entiere plutot qu'un bout de HUD : il doit montrer les jetons
  // des quatre joueurs.
  const draftScreen = new DraftScreen(el('draft'), el('draft-status'), el('draft-cards'), client);

  // Le vote d'extraction : une carte au centre, le monde gele (etape 17, voir
  // `ui/portal.ts`).
  const portalScreen = new PortalScreen(
    el('portal'),
    el('portal-status'),
    el('portal-choices'),
    el('portal-voters'),
    client,
  );

  // Etape 17 : 1 part, 2 reste, tant que la carte est ouverte et non tranchee
  // (`PortalScreen#vote`) — jamais menu Echap ouvert, bilan affiche ou touche
  // tenue (`portalKeyChoice`).
  window.addEventListener('keydown', (e) => {
    const choice = portalKeyChoice(
      e.code,
      e.repeat ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        paused ||
        hud.classList.contains('hidden') ||
        !summary.classList.contains('hidden'),
    );
    if (choice !== null) {
      portalScreen.vote(choice);
    }
  });

  lobby.classList.add('hidden');
  room.classList.remove('hidden');
  el('room-code').textContent = code;
  const copy = el<HTMLButtonElement>('room-copy');
  const copyFace = (texte: string): void => {
    copy.firstElementChild?.replaceChildren(texte);
  };
  copy.onclick = () => {
    void navigator.clipboard
      .writeText(code)
      .then(() => {
        copyFace('Copié !');
      })
      .catch(() => {
        // Presse-papiers refuse (page non securisee) : on montre le code a la place.
        copyFace(code);
      })
      .finally(() => {
        window.setTimeout(() => {
          copyFace('Copier');
        }, 1500);
      });
  };
  roomElements.hint.textContent = 'Connexion au salon…';
  // Une reprise : la place est gardee, le compte a rebours le dit.
  if (rejoining) {
    rejoinScreen.classList.remove('hidden');
    const until = rejoinDeadline(window.sessionStorage, Date.now());
    const span = Math.max(1, until - Date.now());
    const tick = window.setInterval(() => {
      const left = Math.max(0, until - Date.now());
      el('rejoin-fill').style.setProperty('--v', `${left / span}`);
      el('rejoin-seconds').textContent = `${Math.ceil(left / 1000)} s`;
      if (left === 0 || rejoinScreen.classList.contains('hidden')) {
        window.clearInterval(tick);
        rejoinScreen.classList.add('hidden');
      }
    }, 200);
    el('rejoin-quit').addEventListener('click', leave);
  }
  hudCode.textContent = code;

  /**
   * Direction visee : du joueur local vers le curseur en monde, normalisee.
   * `(0, 0)` (« pas de tir » pour `GameClient`) tant que la souris n'a jamais
   * bouge ou que le joueur local n'existe pas encore.
   *
   * `stage.screenToWorld` convertit avec la MEME camera que celle qui dessine,
   * sinon la visee deriverait des que la camera bouge.
   */
  function readAim(): InputAxes {
    const screen = mouse.screenPosition();
    const local = client.localPosition;
    if (!screen || !local) {
      return { x: 0, y: 0 };
    }
    const world = stage.screenToWorld(screen.x, screen.y);
    const dx = world.x - local.x;
    const dy = world.y - local.y;
    const len = Math.hypot(dx, dy);
    return len === 0 ? { x: 0, y: 0 } : { x: dx / len, y: dy / len };
  }

  /**
   * La visee, figee tant que la roue de ping est ouverte : sans ca, glisser
   * vers un secteur ferait tourner les tirs vers la roue.
   */
  let lastAim: InputAxes = { x: 0, y: 0 };
  function aimHeld(): InputAxes {
    if (!pingWheel.isOpen) {
      lastAim = readAim();
    }
    return lastAim;
  }

  /**
   * Les trois ecrans HTML de l'image : le HUD, l'etalage de cartes et le vote
   * d'extraction. Aucune regle ici : elle vit dans `paintHud`,
   * `DraftScreen.update` et `PortalScreen.update`, gardees sous jsdom ; leur
   * appel est garde par `frame.test.ts`.
   */
  const screens = {
    updateHud: (state: RenderState): void => {
      paintHud(
        hudElements,
        hudInfo(
          state,
          client.level,
          client.hordeTick,
          client.isFrozen,
          state.localId === null ? 0 : maxShieldOf(client.loadoutOf(state.localId)),
        ),
        client.lateDeaths,
        state.synergy,
        // La colonne des passifs lit le miroir d'inventaires du client.
        client,
      );
      paintAbility(abilityElements, client.localClassId, client.abilityCooldownTicks);
      paintCooldown(dashElements, client.dashCooldownTicks, DASH_COOLDOWN_TICKS);
      eventPanel.update(
        client.event,
        client.eventResult,
        state.players,
        client.localId,
        (id) => client.nameOf(id) || playerName({ playerId: id }),
        client.isFrozen && client.draftCards.length > 0,
        performance.now(),
      );
      // La mini-carte a 10 Hz : des milliers de points, inutile a chaque image.
      const now = performance.now();
      if (now - lastMinimap > 100) {
        lastMinimap = now;
        const carte = el('hud-minimap').getBoundingClientRect();
        stage.setMinimapSize(carte.height > 0 ? window.innerHeight - carte.top : 0);
        minimap.draw({
          localId: client.localId,
          players: state.players,
          enemies: minimapEnemies(client.event, client.horde),
          boss: null,
          porteur: minimapPorteur(client.event, client.porteur),
          event: eventMark(client.event, state.players, client.localId),
          sanctuaryReady: client.hordeTick >= client.sanctuaryReadyTick,
          graves: client.downed.values(),
          // `pingClock`, pas `hordeTick` : voir `GameClient#pingClock`.
          pings: livePings(client.pings, client.pingClock),
          blinkOn: Math.floor(now / 250) % 2 === 0,
        });
      }
      // La roue et l'aide montrent ce que l'equipe peut declencher : les
      // elements de toutes les armes tenues. Repeintes seulement s'ils
      // changent, ou quand une reaction vient d'avoir lieu.
      const team = teamOf(
        state.players.map((p) => p.id),
        (id) => client.loadoutOf(id).weaponIds,
      );
      paintWheel(wheelElements, team, freshReaction(client.lastReaction, now));
      const known = new Set([...team.values()].flatMap((e) => [...e]));
      const knownKey = [...known].sort().join(',');
      if (knownKey !== lastKnownKey) {
        lastKnownKey = knownKey;
        renderCombos(el('hud-combos'), known);
        el('hud-combos-count').textContent =
          `${coveredCombos(team).length} sur ${COMBO_IDS.length}`;
        el('hud-combos-wheel').innerHTML = wheelSvg(400, team, { node: 72, seal: 44, pips: false });
      }
      paintAllies(
        alliesRoot,
        state.players
          .filter((p) => p.id !== client.localId)
          .map((p) => ({
            id: p.id,
            classId: client.classOf(p.id) ?? 0,
            name: client.nameOf(p.id) || playerName({ playerId: p.id }),
            hp: p.hp,
            maxHp: client.maxHpOf(p.id),
            elements: [...(team.get(p.id) ?? [])],
          })),
      );
      // Le menu Echap montre la partie en cours (ecran 06) : il se lit par-dessus
      // un monde qui continue, donc il se repeint a chaque image.
      if (paused) {
        el('pause-allies').classList.toggle('hidden', state.players.length < 2);
        el('pause-time').textContent = formatTimer(client.hordeTick);
        el('pause-kills').textContent = formatGold(client.kills);
        el('pause-gold').textContent = formatGold(client.gold);
        el('pause-level').textContent = `${client.level}`;
        const id = client.localId;
        paintWeapons(el('pause-weapons'), id === null ? null : client.loadoutOf(id), 68, true);
        paintItemHelp(el('pause-items'), el('pause-item-help'));
      }
    },
    updateDraft: (): void => draftScreen.update(),
    updatePortal: (): void => portalScreen.update(),
  };

  /**
   * Une image complete ; son contenu vit dans `composeFrame`
   * (`render/frame.ts`). Partagee entre le ticker Pixi (`stage.run`) et la
   * poignee de debogage `step()`, qui n'emprunte pas le ticker.
   */
  let lastCues: CueSnapshot | null = null;
  function renderFrame(now: number, dt: number): RenderState {
    pingWheel.update();
    const state = composeFrame(client, stage, screens, now, dt);
    // Le son de la partie, deduit de ce qui a change depuis l'image d'avant.
    if (!hud.classList.contains('hidden')) {
      const cur: CueSnapshot = {
        kills: client.kills,
        hits: client.hitCount,
        reactions: client.reactionCount,
        xp: state.xp,
        level: client.level,
        gold: client.gold,
        hp: state.players.find((p) => p.id === state.localId)?.hp ?? 0,
        boss: client.boss !== null,
        bossCharging:
          client.bossCharge !== null && chargeWindsUpAt(client.bossCharge, client.hordeTick),
        abilityCooldown: client.abilityCooldownTicks,
        dashCooldown: client.dashCooldownTicks,
        pings: client.pingCount,
        lastPingIntent: client.lastPingIntent,
        porteurs: client.porteurCount,
        evenements: client.eventCount,
      };
      for (const cue of cuesBetween(lastCues, cur)) {
        audio.play(cue);
      }
      // Au bilan, la victoire ou la defaite garde la main.
      if (cur.boss !== (lastCues?.boss ?? false) && summary.classList.contains('hidden')) {
        audio.playMusic(cur.boss ? 'boss' : 'game');
      }
      lastCues = cur;
    }
    return state;
  }

  stage.run(renderFrame);

  el<HTMLButtonElement>('summary-restart').addEventListener('click', leave);
  el<HTMLButtonElement>('summary-replay').addEventListener('click', () => client.replay());

  // Poignee de debogage, en developpement seulement. Le ticker Pixi passe par
  // `requestAnimationFrame`, suspendu dans un onglet en arriere-plan : une
  // capture d'un onglet cache montre une image perimee, d'ou le besoin
  // d'avancer les images a la main.
  if (import.meta.env.DEV) {
    (window as unknown as { __tarnok?: unknown }).__tarnok = {
      client,
      stage,
      /**
       * Avance et dessine `count` images, sans dependre de rAF.
       *
       * Rend aussi a chaque image : `composeFrame` ne fait que mettre a jour
       * la scene en memoire, c'est le ticker Pixi (rAF, donc suspendu hors
       * focus) qui la peint d'ordinaire. Sans ce rendu force, `step`
       * avancerait la simulation sans que le canevas ne le montre jamais.
       */
      step(count = 1, dt = 1 / 60): void {
        for (let i = 0; i < count; i++) {
          renderFrame(performance.now(), dt);
          stage.renderNow();
        }
      },
      /** Force un rendu immediat, sans attendre le ticker (suspendu hors focus). */
      render(): void {
        stage.renderNow();
      },
    };
  }
}

function onStatus(status: ConnectionStatus, code?: number): void {
  const label: Record<ConnectionStatus, string> = {
    connecting: 'connexion…',
    // Rien a dire quand tout va bien.
    open: '',
    // Le serveur coupé fige le monde : c'est la preuve que l'autorite est
    // serveur et pas locale, pas un bug a masquer.
    closed: 'serveur injoignable — le monde se fige',
  };
  hudStatus.textContent = label[status];
  // Socket fermee en salle d'attente : une page qui dit pourquoi, plutot qu'un
  // salon vide ou plus rien ne repond.
  if (status === 'closed' && !room.classList.contains('hidden')) {
    const { title, text } = refusalFor(code, hudCode.textContent ?? '');
    el('refusal-title').textContent = title;
    el('refusal-text').textContent = text;
    room.classList.add('hidden');
    refusalScreen.classList.remove('hidden');
    el('refusal-back').focus();
  }
}

wired();
