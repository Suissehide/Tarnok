import { TICK_HZ } from './constants';

/**
 * Le dash, commun a toutes les classes : une poussee breve, dans une direction
 * figee au depart. Il passe par `moveOnMap` comme la marche, donc ni falaise
 * ni gardien ne se traverse, et il n'accorde AUCUNE invulnerabilite.
 *
 * ⚠️ **Reglages d'equilibrage, a confronter au playtest** : aucun test ne doit
 * les coder en dur.
 */
export const DASH_TICKS = 6;

/** Multiplie la vitesse ENTIERE du joueur : cartes, relique et gel comptent aussi. */
export const DASH_SPEED_FACTOR = 3.5;

/** Recharge, comptee depuis le depart du dash. */
export const DASH_COOLDOWN_TICKS = 3 * TICK_HZ;

/**
 * Ce que le salon pardonne sur la recharge : le client compte la sienne depuis
 * SON depart, et la gigue du reseau peut rapprocher deux demandes legitimes.
 * Un refus ferait reculer le joueur, qui a deja predit son dash.
 */
export const DASH_COOLDOWN_GRACE_TICKS = 6;
