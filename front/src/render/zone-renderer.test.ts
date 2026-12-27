import {
  MAP_SIZE,
  ROLLBACK_DEPTH_TICKS,
  ZONE_LIFETIME_TICKS,
  ZONE_RADIUS,
} from '@shared/constants';
import { ELEMENT, ELEMENTS } from '@shared/elements';
import { ZoneField } from '@shared/zones';
import { describe, expect, it } from 'vitest';

import { lookOf, MAX_PULSE_AMP, RIM_MIN, selectZones } from './zone-renderer';

/** Une vue qui couvre toute la carte : le culling ne doit alors rien retirer. */
const TOUTE_LA_CARTE = { x: 0, y: 0, width: MAP_SIZE, height: MAP_SIZE };

/** Quelles zones se dessinent. Le dessin, lui, est dans `fx/`. */
describe('selectZones — quelles zones se dessinent, au tick courant', () => {
  it('retient une zone vivante, et rend son creneau', () => {
    const zones = new ZoneField();
    zones.spawn(ELEMENT.BRAISE, 1000, 1000, 1, 50);
    const out = new Int32Array(zones.capacity);

    expect(selectZones(zones, 50, TOUTE_LA_CARTE, out)).toBe(1);
    expect(out[0]).toBe(0);
  });

  /**
   * ⚠️ **LE test de ce fichier.** Le client garde volontairement ses zones
   * mortes `ROLLBACK_DEPTH_TICKS` ticks de plus dans le tableau, pour pouvoir
   * rejouer un tick ou elles vivaient encore (voir `GameClient#advanceHorde`).
   * Un renderer qui dessinerait `zones.count` disques — au lieu de ne retenir
   * que ceux que `aliveAt` juge vivants — les laisserait donc tous a l'ecran
   * un quart de seconde de trop, en permanence, sans que rien ne le signale.
   *
   * Le decor reproduit exactement cet etat : une zone perimee que `expire` n'a
   * pas encore retiree, parce que le client expire EN RETARD.
   */
  it('ne retient PAS une zone perimee que le tableau contient encore (expiration en retard du client)', () => {
    const zones = new ZoneField();
    zones.spawn(ELEMENT.BRAISE, 1000, 1000, 1, 50);
    const out = new Int32Array(zones.capacity);

    const mort = 50 + ZONE_LIFETIME_TICKS;
    // Ce que fait le client, mot pour mot : il expire `ROLLBACK_DEPTH_TICKS`
    // ticks en arriere, donc la zone est encore la.
    zones.expire(mort - ROLLBACK_DEPTH_TICKS);
    expect(zones.count).toBe(1);

    expect(selectZones(zones, mort, TOUTE_LA_CARTE, out)).toBe(0);
  });

  it('retient la zone jusqu au dernier tick de sa vie, pas un de moins', () => {
    const zones = new ZoneField();
    zones.spawn(ELEMENT.BRAISE, 1000, 1000, 1, 50);
    const out = new Int32Array(zones.capacity);

    expect(selectZones(zones, 50 + ZONE_LIFETIME_TICKS - 1, TOUTE_LA_CARTE, out)).toBe(1);
  });

  it('ecarte une zone hors du cadre, et garde celle qui y est', () => {
    const zones = new ZoneField();
    zones.spawn(ELEMENT.BRAISE, 100, 100, 1, 50);
    // Meme element : il faut donc l'eloigner de plus de `ZONE_RADIUS`, sans
    // quoi `spawn` fusionnerait les deux au lieu d'en creer une seconde.
    zones.spawn(ELEMENT.BRAISE, 4000, 4000, 1, 50);
    // ⚠️ **Compte les zones creees, ne les suppose pas.** `spawn` FUSIONNE
    // deux zones du meme element dont les centres sont a moins de
    // `ZONE_RADIUS` : un decor mal espace ne poserait qu'UNE zone, et le
    // « 1 » attendu plus bas serait alors le compte du culling ou celui de la
    // fusion, indistinctement.
    expect(zones.count).toBe(2);
    const out = new Int32Array(zones.capacity);

    const vue = { x: 0, y: 0, width: 800, height: 800 };
    expect(selectZones(zones, 50, vue, out)).toBe(1);
    expect(out[0]).toBe(0);
  });

  /**
   * La marge de culling vaut `ZONE_RADIUS` : un disque dont le CENTRE vient de
   * sortir du cadre teint encore le bord de l'ecran, et le faire disparaitre
   * d'un coup se verrait.
   */
  it('garde une zone dont le centre est juste hors cadre mais dont le disque mord dedans', () => {
    const zones = new ZoneField();
    zones.spawn(ELEMENT.BRAISE, 800 + ZONE_RADIUS - 1, 400, 1, 50);
    const out = new Int32Array(zones.capacity);

    expect(selectZones(zones, 50, { x: 0, y: 0, width: 800, height: 800 }, out)).toBe(1);
  });

  it('ne deborde jamais du tampon fourni', () => {
    const zones = new ZoneField();
    for (let i = 0; i < 5; i++) {
      // Espacees de plus d'un `ZONE_RADIUS` : cinq zones distinctes, pas une
      // seule rafraichie cinq fois (regle de fusion de `spawn`).
      zones.spawn(ELEMENT.GIVRE, 500 + i * 3 * ZONE_RADIUS, 500, 1, 10);
    }
    expect(zones.count).toBe(5);
    const out = new Int32Array(2);

    // Cinq zones vivantes et visibles, un tampon de deux : c'est le tampon qui
    // borne, pas le champ.
    expect(selectZones(zones, 10, TOUTE_LA_CARTE, out)).toBe(2);
  });
});

/**
 * Chaque element a sa silhouette et son animation, et une zone de
 * reaction se distingue d'une zone d'element simple.
 */
describe('lookOf — une silhouette par element, et le bord reste sur la regle', () => {
  const ANGLES = Array.from({ length: 360 }, (_, k) => (k * Math.PI) / 180);

  /**
   * ⚠️ **L'essentiel.** La signature d'un element est sa silhouette
   * echantillonnee, son trace et son animation : deux elements qui la
   * partageraient ne se distingueraient plus que par la teinte. Un element ajoute a `ELEMENT_DEFS` sans ligne
   * dans la table retombe sur le Neutre et fait rougir ce test.
   */
  it('donne a chaque element une forme ET une animation qu aucun autre ne partage', () => {
    const formes = ELEMENTS.map((e) => {
      const look = lookOf(e.id);
      return `${look.stroke}:${ANGLES.map((t) => look.rim(t).toFixed(3)).join(',')}`;
    });
    const animations = ELEMENTS.map((e) => {
      const l = lookOf(e.id);
      return [l.spin, l.pulseHz, l.pulseAmp, l.flicker, l.flickerHz].join(',');
    });

    expect(new Set(formes).size).toBe(ELEMENTS.length);
    expect(new Set(animations).size).toBe(ELEMENTS.length);
  });

  /**
   * ⚠️ **Le bord dit toujours la verite.** Les silhouettes
   * ondulent vers l'INTERIEUR, jamais au-dela du rayon de la case — que
   * `zoneScale` place a `ZONE_RADIUS` — et chacune touche ce rayon quelque
   * part : l'enveloppe exterieure est la regle.
   */
  it('garde chaque silhouette entre RIM_MIN et le rayon, et la fait toucher le rayon', () => {
    for (const e of ELEMENTS) {
      const rayons = ANGLES.map((t) => lookOf(e.id).rim(t));
      expect(Math.min(...rayons)).toBeGreaterThanOrEqual(RIM_MIN - 1e-3);
      expect(Math.max(...rayons)).toBeLessThanOrEqual(1 + 1e-9);
      expect(Math.max(...rayons)).toBeGreaterThan(0.97);
    }
  });

  it('ne laisse aucune respiration deborder de plus de MAX_PULSE_AMP', () => {
    for (const e of ELEMENTS) {
      expect(lookOf(e.id).pulseAmp).toBeLessThanOrEqual(MAX_PULSE_AMP);
    }
  });
});
