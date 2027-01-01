import { describe, expect, it } from 'vitest';

import { type CueSnapshot, cuesBetween } from './audio';

const calme: CueSnapshot = {
  kills: 0,
  hits: 0,
  reactions: 0,
  xp: 0,
  level: 1,
  gold: 0,
  hp: 100,
  boss: false,
  bossCharging: false,
  abilityCooldown: 0,
  dashCooldown: 0,
  pings: 0,
  lastPingIntent: -1,
  porteurs: 0,
  evenements: 0,
};

describe('cuesBetween — le son se deduit de ce qui change', () => {
  it('rien a la premiere image, rien sans changement', () => {
    expect(cuesBetween(null, calme)).toEqual([]);
    expect(cuesBetween(calme, calme)).toEqual([]);
  });

  it('chaque compteur qui monte joue son effet', () => {
    expect(cuesBetween(calme, { ...calme, kills: 1, hits: 3 })).toEqual(['kill']);
    expect(cuesBetween(calme, { ...calme, hits: 1 })).toEqual(['hit']);
    expect(cuesBetween(calme, { ...calme, xp: 2 })).toEqual(['xp']);
    expect(cuesBetween(calme, { ...calme, gold: 5 })).toEqual(['coin']);
    expect(cuesBetween(calme, { ...calme, reactions: 1 })).toEqual(['reaction']);
  });

  it('la montee de niveau remplace le ramassage d xp, meme si l xp retombe', () => {
    expect(cuesBetween({ ...calme, xp: 19 }, { ...calme, level: 2, xp: 0 })).toEqual(['levelup']);
  });

  it('une blessure, une chute et une releve ont chacune leur son', () => {
    expect(cuesBetween(calme, { ...calme, hp: 80 })).toEqual(['hurt']);
    expect(cuesBetween(calme, { ...calme, hp: 0 })).toEqual(['mort']);
    expect(cuesBetween({ ...calme, hp: 0 }, { ...calme, hp: 0 })).toEqual([]);
    expect(cuesBetween({ ...calme, hp: 0 }, { ...calme, hp: 50 })).toEqual(['releve']);
  });

  it('le boss s annonce a son arrivee, ni pendant ni a sa mort', () => {
    const avecBoss = { ...calme, boss: true };
    expect(cuesBetween(calme, avecBoss)).toEqual(['boss']);
    expect(cuesBetween(avecBoss, avecBoss)).toEqual([]);
    expect(cuesBetween(avecBoss, calme)).toEqual([]);
  });

  it('la charge du boss sonne a son depart, pas pendant', () => {
    expect(cuesBetween(calme, { ...calme, bossCharging: true })).toEqual(['charge']);
    const enCharge = { ...calme, bossCharging: true };
    expect(cuesBetween(enCharge, enCharge)).toEqual([]);
  });

  it('le verbe sonne quand sa recharge repart, pas quand elle s ecoule', () => {
    expect(cuesBetween(calme, { ...calme, abilityCooldown: 180 })).toEqual(['ability']);
    expect(
      cuesBetween({ ...calme, abilityCooldown: 180 }, { ...calme, abilityCooldown: 179 }),
    ).toEqual([]);
  });

  it('un ping recu joue le son de SON intention', () => {
    expect(cuesBetween(calme, { ...calme, pings: 1, lastPingIntent: 1 })).toEqual(['ping-danger']);
    expect(cuesBetween(calme, { ...calme, pings: 2, lastPingIntent: 3 })).toEqual([
      'ping-jePrends',
    ]);
    expect(cuesBetween({ ...calme, pings: 2 }, { ...calme, pings: 2, lastPingIntent: 0 })).toEqual(
      [],
    );
  });

  it('etape 11 : le porteur annonce sonne une fois, et le coffre ne joue pas le son de niveau', () => {
    expect(cuesBetween(calme, { ...calme, porteurs: 1 })).toEqual(['porteur']);
    expect(cuesBetween({ ...calme, porteurs: 1 }, { ...calme, porteurs: 1 })).toEqual([]);
    // Le LEVEL_UP d'un coffre porte le niveau d'avant-meme-tick (pas une vraie
    // montee) : la garantie est cote serveur, voir back/src/room.test.ts,
    // "coffre et niveau dus au MEME tick...".
  });

  it('etape 14 : un evenement annonce sonne une fois ; sa reussite ne joue pas le son de niveau', () => {
    expect(cuesBetween(calme, { ...calme, evenements: 1 })).toEqual(['evenement']);
    expect(cuesBetween({ ...calme, evenements: 1 }, { ...calme, evenements: 1 })).toEqual([]);
    // Le LEVEL_UP d'un evenement porte le niveau d'avant-meme-tick (pas une
    // vraie montee) : la garantie est cote serveur, voir back/src/room.test.ts,
    // test "coffre, evenement et niveau dus au MEME tick...", niveaux
    // annonces [1, 1, 2] (coffre, evenement, niveau sur le meme tick).
  });
});
