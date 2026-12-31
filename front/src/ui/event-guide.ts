import { TICK_HZ } from '@shared/constants';
import {
  CONVOI_ESCORT_RADIUS,
  EVENT_DURATION_TICKS,
  EVENT_KIND,
  FORGE_RADIUS,
  lightRadius,
  RELIQUE_ALTAR_RADIUS,
  SCEAU_RADIUS,
  SIEGE_DEFEND_RADIUS,
} from '@shared/evenements';

import type { EventView } from '../net/client';

/**
 * Ce qu'un joueur doit savoir d'un evenement, a cet instant : ou aller, quoi
 * faire, ou ca en est. PUR : le panneau du HUD, le repere de bord, la piste au
 * sol et la mini-carte lisent tous CETTE reponse, donc ils ne se contredisent
 * jamais.
 *
 * ⚠️ Rien ici ne decide de l'evenement : les rayons viennent de `shared/`, le
 * reste du miroir (`EventView`). Le salon seul arbitre.
 */

export interface GuidePlayer {
  id: number;
  x: number;
  y: number;
  hp: number;
}

export interface Spot {
  x: number;
  y: number;
}

/** Ou en est le joueur : en chemin, sur place, ou en train de perdre quelque chose. */
export type EventTone = 'aller' | 'agir' | 'alerte';

export interface EventBrief {
  kind: number;
  title: string;
  /** La consigne, a l'imperatif. Elle change des que la situation change. */
  task: string;
  tone: EventTone;
  /** Ou CE joueur doit aller ; `null` : il y est, ou il n'y a nulle part ou aller. */
  goal: Spot | null;
  /** Distance jusqu'a `goal`, en metres ; `null` sans but. */
  meters: number | null;
  progress: number;
  /** L'avancement en clair : « 62 % », « 1 sur 3 ». */
  value: string;
  /** Les PV de ce qu'on protege, de 0 a 1 ; `null` : rien a proteger. */
  hp: number | null;
  seconds: number;
  /** La part de temps qui reste, de 1 a 0. */
  time: number;
}

/** Un metre : 20 px monde. Le site nait a 60 m, un joueur court a 13 m/s. */
export const PX_PER_METER = 20;
/** Sous ce seuil, ce qu'on protege va tomber : la consigne le dit. */
const HP_ALERT = 0.35;

export const EVENT_TITLES: readonly string[] = [
  'Les sceaux',
  'La forge',
  'Le convoi',
  'Le siège',
  'La relique',
  'La chasse',
  'La nuit',
];
export const EVENT_REWARD = 'Récompense : une carte épique ou légendaire';

const far = (a: Spot, b: Spot): number => Math.hypot(a.x - b.x, a.y - b.y);

function nearest(from: Spot, spots: readonly Spot[]): Spot | null {
  let best: Spot | null = null;
  for (const s of spots) {
    if (!best || far(from, s) < far(from, best)) {
      best = s;
    }
  }
  return best;
}

interface Plan {
  task: string;
  tone: EventTone;
  goal: Spot | null;
}

const go = (task: string, goal: Spot | null | undefined): Plan => ({
  task,
  tone: 'aller',
  goal: goal ?? null,
});
const act = (task: string): Plan => ({ task, tone: 'agir', goal: null });
const alert = (task: string, goal: Spot | null = null): Plan => ({ task, tone: 'alerte', goal });

function plan(
  ev: EventView,
  me: GuidePlayer | null,
  living: readonly GuidePlayer[],
  nameOf: (id: number) => string,
): Plan {
  const at: Spot = me ?? ev.points[0] ?? { x: 0, y: 0 };
  const site = ev.points[0];
  const within = (s: Spot | null | undefined, r: number): boolean =>
    me !== null && s !== null && s !== undefined && far(me, s) <= r;
  switch (ev.kind) {
    case EVENT_KIND.SCEAUX: {
      const n = ev.points.length;
      if (n <= 1) {
        return within(site, SCEAU_RADIUS)
          ? act('Reste dans le sceau')
          : go('Va dans le sceau et restes-y', site);
      }
      const held = ev.points.filter((s) => living.some((p) => far(p, s) <= SCEAU_RADIUS));
      if (ev.points.some((s) => within(s, SCEAU_RADIUS))) {
        return act(
          held.length === n
            ? 'Tous les sceaux sont occupés, reste dedans'
            : `Reste dans ton sceau : ${held.length} sur ${n} occupés`,
        );
      }
      const free = ev.points.filter((s) => !held.includes(s));
      return go(
        'Il faut un joueur dans chaque sceau, en même temps',
        nearest(at, free.length > 0 ? free : ev.points),
      );
    }
    case EVENT_KIND.FORGE:
      return within(site, FORGE_RADIUS)
        ? act('Reste immobile dans le cercle')
        : go('Va à la forge et reste immobile dans le cercle', site);
    case EVENT_KIND.CONVOI: {
      const cart = ev.cart ?? site;
      if (ev.cartHp < HP_ALERT) {
        return alert(
          'Le chariot va casser, protège-le',
          within(cart, CONVOI_ESCORT_RADIUS) ? null : cart,
        );
      }
      if (within(cart, CONVOI_ESCORT_RADIUS)) {
        return act('Reste près du chariot pour qu’il avance');
      }
      const escorted = cart && living.some((p) => far(p, cart) <= CONVOI_ESCORT_RADIUS);
      return go(
        escorted
          ? 'Un allié escorte le chariot, rejoins-le'
          : 'Rejoins le chariot : il n’avance qu’avec un joueur à côté',
        cart,
      );
    }
    case EVENT_KIND.SIEGE:
      if (ev.cartHp < HP_ALERT) {
        return alert(
          'La tour va tomber, protège-la',
          within(site, SIEGE_DEFEND_RADIUS) ? null : site,
        );
      }
      return within(site, SIEGE_DEFEND_RADIUS)
        ? act('Défends la tour sans sortir du cercle')
        : go('Va à la tour et défends-la contre les monstres', site);
    case EVENT_KIND.RELIQUE: {
      const altar = ev.points[1];
      if (ev.carrierId === 0) {
        return go('Ramasse la relique', ev.relic ?? site);
      }
      if (me && ev.carrierId === me.id) {
        return within(altar, RELIQUE_ALTAR_RADIUS)
          ? act('Pose la relique devant le château')
          : go('Porte la relique au château. Tu ne peux pas tirer', altar);
      }
      const bearer = living.find((p) => p.id === ev.carrierId);
      return within(bearer, 320)
        ? act(`Protège ${nameOf(ev.carrierId)}, qui porte la relique`)
        : go(`Rejoins ${nameOf(ev.carrierId)}, qui porte la relique`, bearer);
    }
    case EVENT_KIND.CHASSE:
      return go(
        ev.points.length > 1
          ? `Tue les ${ev.points.length} proies marquées d’une cible`
          : 'Tue la proie marquée d’une cible',
        nearest(at, ev.targets),
      );
    default: {
      if (me && ev.carrierId === me.id) {
        return act('Tu portes la lanterne : ne meurs pas');
      }
      const bearer = living.find((p) => p.id === ev.carrierId);
      if (!bearer) {
        return act('Reste dans la lumière');
      }
      return within(bearer, lightRadius(ev.solo))
        ? act(`Reste dans la lumière de ${nameOf(ev.carrierId)}`)
        : alert('Reviens dans la lumière, tu perds de la vie', bearer);
    }
  }
}

export function eventBrief(
  ev: EventView,
  players: readonly GuidePlayer[],
  localId: number | null,
  nameOf: (id: number) => string = (id) => `J${id}`,
): EventBrief {
  const living = players.filter((p) => p.hp > 0);
  const me = living.find((p) => p.id === localId) ?? null;
  const p = plan(ev, me, living, nameOf);
  const n = ev.points.length;
  const guarded = ev.kind === EVENT_KIND.CONVOI || ev.kind === EVENT_KIND.SIEGE;
  return {
    kind: ev.kind,
    title: EVENT_TITLES[ev.kind] ?? 'Événement',
    ...p,
    // Un fantome n'a nulle part ou aller : la consigne reste, sans la piste.
    goal: me ? p.goal : null,
    meters: me && p.goal ? Math.round(far(me, p.goal) / PX_PER_METER) : null,
    progress: ev.progress,
    value:
      ev.kind === EVENT_KIND.CHASSE
        ? `${Math.round(ev.progress * n)} sur ${n}`
        : `${Math.floor(ev.progress * 100)} %`,
    hp: guarded ? ev.cartHp : null,
    seconds: Math.ceil(ev.secondsLeft),
    time: Math.min(1, (ev.secondsLeft * TICK_HZ) / EVENT_DURATION_TICKS),
  };
}
