import { INTERP_DELAY_MS } from '@shared/constants';
import type { PlayerSnapshot, SnapshotMessage } from '@shared/protocol';

/**
 * Tampon d'interpolation des entites repliquees.
 *
 * On n'affiche jamais le dernier snapshot recu : on affiche l'etat du monde tel
 * qu'il etait `INTERP_DELAY_MS` plus tot, ce qui garantit d'avoir deux snapshots
 * encadrant l'instant qu'on dessine. Sans ce retard, chaque snapshot en retard
 * ou perdu produit un a-coup, et tout tremble.
 *
 * Le prix est `INTERP_DELAY_MS` (60 ms) de latence visuelle sur les *autres*
 * joueurs. Le sien est predit localement (voir `prediction.ts`), donc le joueur
 * ne sent pas ce retard sur ses propres commandes.
 */

interface Sample {
  tick: number;
  receivedAt: number;
  players: readonly PlayerSnapshot[];
}

/**
 * Profondeur d'historique. A SNAPSHOT_HZ = 30, huit echantillons couvrent
 * environ 267 ms, soit plus de quatre fois le retard d'interpolation : de quoi
 * encaisser une rafale de retard sans laisser l'historique grossir
 * indefiniment.
 */
const MAX_SAMPLES = 8;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class SnapshotBuffer {
  readonly #samples: Sample[] = [];

  get size(): number {
    return this.#samples.length;
  }

  push(snapshot: SnapshotMessage, receivedAt: number): void {
    const newest = this.#samples[this.#samples.length - 1];
    // UDP-like dans l'esprit : un snapshot plus vieux que le dernier connu
    // n'apporte rien et le faire regresser produirait un saut en arriere.
    if (newest && snapshot.tick <= newest.tick) {
      return;
    }

    this.#samples.push({ tick: snapshot.tick, receivedAt, players: snapshot.players });
    if (this.#samples.length > MAX_SAMPLES) {
      this.#samples.shift();
    }
  }

  /**
   * Le snapshot le plus recent, sans interpolation ni retard.
   *
   * Rend aussi `tick` : le tick SERVEUR de ces positions, pas celui du client.
   * Les reenregistrer sous un tick local associerait deux ticks sans rapport ;
   * `PlayerHistory` exige que les deux cotes indexent sous le meme tick (voir
   * `GameClient#advanceHorde`).
   */
  latest(): { tick: number; players: readonly PlayerSnapshot[] } | null {
    const newest = this.#samples[this.#samples.length - 1];
    return newest ? { tick: newest.tick, players: newest.players } : null;
  }

  /** Positions interpolees a l'instant `now`, avec INTERP_DELAY_MS de retard. */
  sample(now: number): PlayerSnapshot[] {
    if (this.#samples.length === 0) {
      return [];
    }

    const renderTime = now - INTERP_DELAY_MS;
    const oldest = this.#samples[0];
    const newest = this.#samples[this.#samples.length - 1];
    if (!oldest || !newest) {
      return [];
    }

    // Pas encore assez d'historique : on s'accroche au plus ancien.
    if (renderTime <= oldest.receivedAt) {
      return oldest.players.map((p) => ({ ...p }));
    }
    // Rien de neuf n'arrive : on fige au dernier connu. Extrapoler
    // inventerait des positions.
    if (renderTime >= newest.receivedAt) {
      return newest.players.map((p) => ({ ...p }));
    }

    let from = oldest;
    let to = newest;
    for (let i = 0; i < this.#samples.length - 1; i++) {
      const a = this.#samples[i];
      const b = this.#samples[i + 1];
      if (a && b && renderTime >= a.receivedAt && renderTime <= b.receivedAt) {
        from = a;
        to = b;
        break;
      }
    }

    const span = to.receivedAt - from.receivedAt;
    const t = span > 0 ? (renderTime - from.receivedAt) / span : 1;

    // On boucle sur le snapshot d'arrivee : un joueur qui vient de partir ne
    // doit pas rester affiche, et un joueur qui vient d'arriver apparait a sa
    // position plutot que de glisser depuis un point qu'il n'a jamais occupe.
    //
    // Seuls x et y sont interpoles. hp, aimX/aimY, pickupRadius et shield sont
    // discrets et pris au snapshot d'arrivee : `#fireWeapons` doit utiliser la
    // visee annoncee, et `DerivedOrbs#capture` le rayon annonce, pas un
    // melange qui ferait rater ou mentir une capture.
    return to.players.map((target) => {
      const previous = from.players.find((p) => p.id === target.id);
      // Un releve reparait sur sa tombe : glisser depuis son fantome lui ferait
      // ramasser a l'ecran (`DerivedOrbs.capture`) les orbes du trajet.
      if (!previous || (previous.hp <= 0 && target.hp > 0)) {
        return { ...target };
      }
      return {
        id: target.id,
        x: lerp(previous.x, target.x, t),
        y: lerp(previous.y, target.y, t),
        hp: target.hp,
        aimX: target.aimX,
        aimY: target.aimY,
        pickupRadius: target.pickupRadius,
        shield: target.shield,
      };
    });
  }
}
