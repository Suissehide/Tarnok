import { MAP_SIZE, PLAYER_SPEED, RECONCILE_TAU_MS, TICK_HZ } from '@shared/constants';
import { DASH_SPEED_FACTOR, DASH_TICKS } from '@shared/dash';
import { moveOnMap } from '@shared/worldmap';

/** Sans `DASHED` au bout de ce delai, le dash est tenu pour refuse, en secondes. */
const DASH_ACK_TIMEOUT_S = 0.5;

/** Le masque que le serveur applique au deplacement (`Room.step`), meme geometrie. */
export interface MoveMap {
  mask: Uint8Array;
  /** Les cotes fermes (`WALL`), comme `Room.step`. */
  walls?: Uint8Array;
  cols: number;
  rows: number;
  cellSize: number;
}

/**
 * Prediction locale du joueur, et reconciliation avec l'autorite serveur.
 *
 * Le joueur voit sa commande prendre effet a l'image suivante, sans attendre
 * l'aller-retour reseau — sans ca, le personnage traine derriere la manette et
 * le jeu se sent mou quelle que soit la qualite du reste.
 *
 * Quand le serveur contredit la prediction, on ne teleporte pas. On accepte la
 * position serveur dans la simulation, et on garde l'ecart de cote pour le
 * laisser s'eteindre exponentiellement a l'ecran : la correction devient une
 * derive de quelques pixels au lieu d'un saut.
 */
export class PredictedPlayer {
  #x: number;
  #y: number;
  /** Ecart entre ce qu'on affiche et ce que la simulation locale croit. */
  #errorX = 0;
  #errorY = 0;
  /** Le dash en cours : secondes restantes et direction unitaire. */
  #dashLeft = 0;
  #dashX = 0;
  #dashY = 0;
  /** Secondes pendant lesquelles les snapshots, en retard sur le dash, sont ignores. */
  #hold = 0;
  /** La poussee des gardiens (`pushOutOfGuards` sur la horde locale) ; absente en test. */
  guards: ((x: number, y: number) => { dx: number; dy: number }) | null = null;

  /**
   * `map` : le decor qui bloque le joueur, le MEME que celui du serveur. Sans
   * lui (tests, avant le WELCOME), seuls les bords de la carte bloquent.
   */
  constructor(
    x: number,
    y: number,
    private readonly map: MoveMap | null = null,
  ) {
    this.#x = x;
    this.#y = y;
  }

  /** Position retenue par la simulation locale, deja recalee sur le serveur. */
  get simX(): number {
    return this.#x;
  }

  get simY(): number {
    return this.#y;
  }

  /** Position a dessiner : la simulation, plus l'ecart en cours d'extinction. */
  get renderX(): number {
    return this.#x + this.#errorX;
  }

  get renderY(): number {
    return this.#y + this.#errorY;
  }

  /** Part en dash vers `(dirX, dirY)`, non nul, comme `Room.dash`. */
  dash(dirX: number, dirY: number): void {
    const len = Math.hypot(dirX, dirY);
    this.#hold = DASH_ACK_TIMEOUT_S;
    this.#dashLeft = DASH_TICKS / TICK_HZ;
    this.#dashX = dirX / len;
    this.#dashY = dirY / len;
  }

  /**
   * Le salon a accepte le dash : ses snapshots l'auront parcouru dans
   * `DASH_TICKS`. Les croire avant ramenerait le joueur en arriere en plein
   * elan (jusqu'a -21 px par image, mesure a 120 ms d'aller-retour).
   */
  dashAccepted(): void {
    this.#hold = DASH_TICKS / TICK_HZ;
  }

  /**
   * `moveX` et `moveY` sont normalises dans [-1, 1]. `scale` est le meme
   * facteur que `Room#movementScale` cote serveur (`0` pendant le gel de la
   * montee de niveau, une rampe a la reprise). Il ne module QUE le
   * deplacement, jamais l'extinction de l'ecart, pure animation d'affichage.
   *
   * ⚠️ **`speed` doit valoir celle du serveur** :
   * `PLAYER_SPEED + loadout.bonus('speed') + accountBonuses.speed` (voir
   * `Room.step`). Une prediction qui omet un terme avance moins vite que
   * l'autorite, et chaque snapshot ramene le joueur en arriere.
   * `GameClient#localSpeed` somme les trois termes ; le defaut `PLAYER_SPEED`
   * vaut un inventaire vide sur un compte sans achat.
   */
  predict(moveX: number, moveY: number, dt: number, scale = 1, speed = PLAYER_SPEED): void {
    let nx = moveX;
    let ny = moveY;
    const len = Math.hypot(nx, ny);
    if (len > 1) {
      nx /= len;
      ny /= len;
    }

    // Le dash prend sa part de l'image, la marche le reste : la distance ne
    // depend pas de la cadence. Un monde fige ne l'entame pas.
    const dashing = scale > 0 ? Math.min(dt, this.#dashLeft) : 0;
    this.#dashLeft -= dashing;
    if (scale > 0) {
      this.#hold = Math.max(0, this.#hold - dt);
    }
    const boost = dashing * DASH_SPEED_FACTOR;
    const walking = dt - dashing;
    const dx = (nx * walking + this.#dashX * boost) * speed * scale;
    const dy = (ny * walking + this.#dashY * boost) * speed * scale;
    if (this.map) {
      const m = this.map;
      const pos = moveOnMap(
        this.#x,
        this.#y,
        dx,
        dy,
        m.mask,
        m.cols,
        m.rows,
        m.cellSize,
        MAP_SIZE,
        m.walls,
      );
      this.#x = pos.x;
      this.#y = pos.y;
    } else {
      this.#x = clamp(this.#x + dx, 0, MAP_SIZE);
      this.#y = clamp(this.#y + dy, 0, MAP_SIZE);
    }
    // Les gardiens font mur, comme sur le serveur (`Room.step`).
    const pousse = this.guards?.(this.#x, this.#y);
    if (pousse && (pousse.dx !== 0 || pousse.dy !== 0)) {
      const m = this.map;
      const pos = m
        ? moveOnMap(
            this.#x,
            this.#y,
            pousse.dx,
            pousse.dy,
            m.mask,
            m.cols,
            m.rows,
            m.cellSize,
            MAP_SIZE,
            m.walls,
          )
        : {
            x: clamp(this.#x + pousse.dx, 0, MAP_SIZE),
            y: clamp(this.#y + pousse.dy, 0, MAP_SIZE),
          };
      this.#x = pos.x;
      this.#y = pos.y;
    }

    // Extinction exponentielle : monotone par construction, donc jamais
    // d'oscillation autour de la position serveur, et independante de la
    // cadence d'appel — ce qui compte quand le rendu est a 60 fps et la
    // simulation a 30 Hz.
    const decay = Math.exp((-dt * 1000) / RECONCILE_TAU_MS);
    this.#errorX *= decay;
    this.#errorY *= decay;
  }

  /** Le serveur a parle. On le croit, mais on ne le montre pas d'un coup. */
  reconcile(serverX: number, serverY: number): void {
    if (this.#hold > 0) {
      return;
    }
    this.#errorX += this.#x - serverX;
    this.#errorY += this.#y - serverY;
    this.#x = serverX;
    this.#y = serverY;
  }

  /** Recale sans adoucir : a la connexion, il n'y a rien a corriger. */
  teleport(x: number, y: number): void {
    this.#x = x;
    this.#y = y;
    this.#errorX = 0;
    this.#errorY = 0;
    this.#hold = 0;
    this.#dashLeft = 0;
  }
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
