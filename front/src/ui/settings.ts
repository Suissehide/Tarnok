/**
 * Les options du joueur, gardees dans CE navigateur.
 *
 * ⚠️ **Seulement ce qui marche** : une option qui ne fait rien ment (pas de
 * langue tant que le jeu n'en a qu'une).
 *
 * `localStorage` peut manquer ou lever (navigation privee, stockage bloque) :
 * chaque acces est garde, et les valeurs par defaut s'appliquent alors.
 */
export interface Settings {
  /** L'aide des combinaisons est depliee en debut de partie. */
  combosOpen: boolean;
  /** La mini-carte est affichee. */
  minimap: boolean;
  /** Taille de la mini-carte, en pour cent (60 a 150). */
  minimapScale: number;
  /** La camera tremble aux impacts et aux reactions. */
  shake: boolean;
  /** Les eclairs blancs sont francs ; sinon adoucis. */
  flashes: boolean;
  /** Les chiffres de degats sont affiches. */
  damage: boolean;
  /** Taille de l'interface de combat, en pour cent (80 a 115). */
  uiScale: number;
  /** Marge de l'ecran, en pour cent (0 a 8) : les televiseurs rognent les bords. */
  margin: number;
  /** Volumes, de 0 a 100 (`audio/audio.ts`). */
  master: number;
  music: number;
  sfx: number;
}

export const DEFAULT_SETTINGS: Settings = {
  combosOpen: false,
  minimap: true,
  minimapScale: 100,
  shake: true,
  flashes: true,
  damage: true,
  uiScale: 100,
  margin: 3.5,
  master: 80,
  music: 50,
  sfx: 80,
};

const KEY = 'tarnok.settings';

/** Lit les options gardees, completees par les valeurs par defaut. */
export function loadSettings(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Settings {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) {
      return { ...DEFAULT_SETTINGS };
    }
    const parsed = JSON.parse(raw) as Partial<Record<keyof Settings, unknown>>;
    const bool = (key: 'combosOpen' | 'minimap' | 'shake' | 'flashes' | 'damage'): boolean => {
      const v = parsed[key];
      return typeof v === 'boolean' ? v : DEFAULT_SETTINGS[key];
    };
    return {
      combosOpen: bool('combosOpen'),
      minimap: bool('minimap'),
      minimapScale: between(parsed.minimapScale, 60, 150, DEFAULT_SETTINGS.minimapScale),
      shake: bool('shake'),
      flashes: bool('flashes'),
      damage: bool('damage'),
      uiScale: between(parsed.uiScale, 80, 115, DEFAULT_SETTINGS.uiScale),
      margin: between(parsed.margin, 0, 8, DEFAULT_SETTINGS.margin),
      master: volume(parsed.master, DEFAULT_SETTINGS.master),
      music: volume(parsed.music, DEFAULT_SETTINGS.music),
      sfx: volume(parsed.sfx, DEFAULT_SETTINGS.sfx),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Garde les options ; rend faux si le navigateur l'a refuse. */
export function saveSettings(
  settings: Settings,
  storage: Pick<Storage, 'setItem'> | null = safeStorage(),
): boolean {
  try {
    storage?.setItem(KEY, JSON.stringify(settings));
    return storage !== null;
  } catch {
    return false;
  }
}

/** Un volume garde, borne a [0, 100] ; sinon la valeur par defaut. */
function volume(v: unknown, fallback: number): number {
  return Math.round(between(v, 0, 100, fallback));
}

/** Un nombre garde, borne a [min, max] ; sinon la valeur par defaut. */
function between(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

/** Pose sur la page les reglages que la CSS lit : taille et marge de l'interface de combat, taille de la mini-carte. */
export function applySettings(
  settings: Settings,
  root: HTMLElement = document.documentElement,
): void {
  root.style.setProperty('--taille-ui', `${settings.uiScale}`);
  root.style.setProperty('--taille-carte', `${settings.minimapScale}`);
  root.style.setProperty('--bord-ecran', `${settings.margin}`);
}

const PICK_KEY = 'tarnok.pick';

/** Le dernier couple (arme, classe) choisi en salle d'attente, ou null. Le serveur revalide chacun. */
export function loadPick(
  storage: Pick<Storage, 'getItem'> | null = safeStorage(),
): { weaponId: number; classId: number } | null {
  try {
    const p = JSON.parse(storage?.getItem(PICK_KEY) ?? 'null') as Record<string, unknown> | null;
    return p && Number.isInteger(p.weaponId) && Number.isInteger(p.classId)
      ? { weaponId: p.weaponId as number, classId: p.classId as number }
      : null;
  } catch {
    return null;
  }
}

export function savePick(
  weaponId: number,
  classId: number,
  storage: Pick<Storage, 'setItem'> | null = safeStorage(),
): void {
  try {
    storage?.setItem(PICK_KEY, JSON.stringify({ weaponId, classId }));
  } catch {
    // Stockage refuse : le choix vaut pour ce salon seulement.
  }
}

const NAME_KEY = 'tarnok.name';

/** Le pseudo garde dans le navigateur, `''` sans ; le serveur le nettoie encore. */
export function loadName(storage: Pick<Storage, 'getItem'> | null = safeStorage()): string {
  try {
    return storage?.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveName(
  name: string,
  storage: Pick<Storage, 'setItem'> | null = safeStorage(),
): void {
  try {
    storage?.setItem(NAME_KEY, name);
  } catch {
    // Stockage refuse : le pseudo vaut pour ce salon seulement.
  }
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Les touches du jeu, pour les options (WASD et les fleches marchent aussi). */
export const CONTROLS: readonly { action: string; keys: readonly string[] }[] = [
  { action: 'Se déplacer', keys: ['Z', 'Q', 'S', 'D'] },
  { action: 'Viser', keys: ['Souris'] },
  { action: 'Dash', keys: ['Maj'] },
  { action: 'Verbe de la classe', keys: ['Espace'] },
  { action: 'Combinaisons', keys: ['H'] },
  { action: 'Menu', keys: ['Échap'] },
];
