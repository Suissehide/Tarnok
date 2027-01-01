import { type AbilityUsed, VERB_IDS } from '@shared/abilities';
import {
  archetypeIdOf,
  BOSS_ARCHETYPE,
  NECRO_RADIUS,
  SHOTS,
  type ShotDef,
} from '@shared/archetypes';
import { ATTACK, FROST_TICKS, makeBossCharge } from '@shared/boss';
import { TICK_HZ } from '@shared/constants';
import { ELEMENT } from '@shared/elements';
import { Horde } from '@shared/horde';
import { Projectiles } from '@shared/projectiles';
import { packElementPair, packZoneKind } from '@shared/protocol';
import { REACTION, REACTION_DEFS, zoneLifetimeTicks } from '@shared/reactions';
import { FORMATION } from '@shared/waves';
import { WEAPONS } from '@shared/weapons';
import { ZoneField } from '@shared/zones';
import { Texture, TextureSource } from 'pixi.js';
import { describe, expect, it } from 'vitest';

import {
  type BlastFlash,
  BOSS_FALL_MS,
  ChainFlashes,
  HitFlashes,
  RAISE_FLASH_MS,
  ReactionFlashes,
} from '../../net/client';
import {
  type EffectsFrame,
  EffectsRenderer,
  FULL_BURSTS,
  MAX_BLASTS,
  MAX_BURSTS,
  MAX_IMPACTS,
  marked,
  raisable,
  VEIL_FLOOR,
  veilOf,
} from './effects-renderer';
import { BOOM_TICKS } from './foes';
import { REVIVED_TICKS } from './moments';
import { BURST_TICKS, reactionBurst, reactionZone } from './reactions';
import { blastTicks } from './weapons';

const VIEW = { x: 0, y: 0, width: 1600, height: 900 };
const CHOC = packElementPair(ELEMENT.BRAISE, ELEMENT.GIVRE);

function ready(): EffectsRenderer {
  const fx = new EffectsRenderer();
  const sheet = (): TextureSource => new TextureSource({ width: 2048, height: 4096 });
  fx.pen.adopt(sheet(), sheet(), sheet(), new Texture({ source: sheet() }), sheet(), sheet);
  return fx;
}

function frame(over: Partial<EffectsFrame> = {}): EffectsFrame {
  return {
    zones: new ZoneField(),
    tick: 100,
    abilities: [],
    reactions: new ReactionFlashes(64),
    hits: new HitFlashes(128),
    chains: new ChainFlashes(16),
    ondes: [],
    frappes: [],
    guards: [],
    players: [{ id: 1, x: 800, y: 450, hp: 100 }],
    localId: 1,
    level: 3,
    horde: new Horde(8),
    boss: null,
    portalOpen: false,
    chestOpen: false,
    ...over,
  };
}

/** Combien d'objets poses pour cette image. */
function posed(fx: EffectsRenderer, f: EffectsFrame, now: number): number {
  fx.draw(f, VIEW, now, 1);
  return fx.pen.posed;
}

describe('EffectsRenderer — les reactions', () => {
  it('joue une reaction jusqu a sa fin, bien apres que le client a oublie son flash', () => {
    const fx = ready();
    const reactions = new ReactionFlashes(64);
    reactions.spawn(800, 450, CHOC, false, 1000);
    expect(posed(fx, frame({ reactions }), 1200)).toBeGreaterThan(0);
    // Le flash a expire chez le client : la scene continue sur sa propre horloge.
    expect(fx.bursts).toHaveLength(1);
    fx.draw(frame(), VIEW, 1000 + ((BURST_TICKS - 2) * 1000) / TICK_HZ, 1);
    expect(fx.bursts).toHaveLength(1);
    fx.draw(frame(), VIEW, 1001 + (BURST_TICKS * 1000) / TICK_HZ, 1);
    expect(fx.bursts).toHaveLength(0);
  });

  it('ne compte pas deux fois un flash qui vit plusieurs images', () => {
    const fx = ready();
    const reactions = new ReactionFlashes(64);
    reactions.spawn(800, 450, CHOC, true, 1000);
    for (const now of [1000, 1016, 1033]) {
      fx.draw(frame({ reactions }), VIEW, now, 1);
    }
    expect(fx.bursts).toHaveLength(1);
    expect(fx.bursts[0]?.charged).toBe(true);
  });

  it('borne le cout d une salve : quelques chocs entiers, puis discrets, puis plus rien', () => {
    const fx = ready();
    const reactions = new ReactionFlashes(64);
    for (let i = 0; i < 40; i++) {
      reactions.spawn(800, 450, CHOC, false, 1000 + i * 0.01);
    }
    fx.draw(frame({ reactions }), VIEW, 1002, 1);
    expect(fx.bursts).toHaveLength(MAX_BURSTS);
    expect(fx.bursts.filter((b) => !b.quiet)).toHaveLength(FULL_BURSTS);
  });

  it('une reaction qui se repete s efface, sans jamais disparaitre', () => {
    expect(veilOf(-1)).toBe(1);
    expect(veilOf(0)).toBe(1);
    expect(veilOf(3)).toBeLessThan(veilOf(1));
    expect(veilOf(60)).toBe(VEIL_FLOOR);

    const fx = ready();
    const reactions = new ReactionFlashes(64);
    reactions.spawn(400, 400, CHOC, false, 1000);
    fx.draw(frame({ reactions }), VIEW, 1010, 1);
    reactions.spawn(500, 400, CHOC, false, 1100);
    fx.draw(frame({ reactions }), VIEW, 1110, 1);
    expect(fx.bursts.map((b) => b.repeat)).toEqual([0, 1]);
    // Bien plus tard, elle redevient une premiere fois.
    reactions.spawn(500, 400, CHOC, false, 9000);
    fx.draw(frame({ reactions }), VIEW, 9010, 1);
    expect(fx.bursts.map((b) => b.repeat)).toEqual([0]);
  });

  it('chaque reaction a son choc ET sa zone, sans rien laisser au hasard', () => {
    const fx = ready();
    for (const id of [REACTION.AUCUNE, ...REACTION_DEFS.map((d) => d.id)]) {
      fx.pen.begin();
      for (let u = 0; u < BURST_TICKS; u += 3) {
        reactionBurst(fx.pen, id, 1, 2, 800, 450, 90, u);
      }
      expect(fx.pen.posed, `choc ${id}`).toBeGreaterThan(0);
    }
    for (const { id } of REACTION_DEFS) {
      expect(reactionZone(fx.pen, id, 800, 450, 80, 20, 90), `zone ${id}`).toBe(true);
    }
  });
});

describe('EffectsRenderer — les zones', () => {
  it('ne dessine plus une zone perimee que le tableau contient encore', () => {
    const fx = ready();
    const zones = new ZoneField();
    const kind = packZoneKind(ELEMENT.BRAISE, REACTION.EMBRASEMENT);
    zones.spawn(kind, 800, 450, 1, 100);
    expect(posed(fx, frame({ zones, tick: 120 }), 1000)).toBeGreaterThan(0);
    expect(posed(fx, frame({ zones, tick: 100 + zoneLifetimeTicks(kind) }), 2000)).toBe(0);
  });

  it('l ecran plein, les zones se reduisent a leur tache au lieu de couter sans fin', () => {
    const fx = ready();
    const zones = new ZoneField();
    for (let i = 0; i < zones.capacity; i++) {
      zones.spawn(
        packZoneKind(ELEMENT.BRAISE, REACTION.EMBRASEMENT),
        100 + (i % 16) * 90,
        60 + Math.floor(i / 16) * 100,
        1,
        100,
      );
    }
    expect(posed(fx, frame({ zones, tick: 130 }), 1000)).toBeLessThan(1000);
  });
});

describe('EffectsRenderer — les verbes et les moments', () => {
  const used = (verb: number, over: Partial<AbilityUsed> = {}): AbilityUsed => ({
    tick: 100,
    playerId: 1,
    verb,
    x: 800,
    y: 450,
    targetId: 0,
    ...over,
  });

  it('chaque verbe se voit, puis s arrete', () => {
    for (const verb of Object.values(VERB_IDS)) {
      const fx = ready();
      const abilities = [used(verb)];
      fx.draw(frame({ abilities, tick: 106 }), VIEW, 1000, 1);
      const alive = fx.pen.under.children.concat(fx.pen.over.children);
      expect(alive.length).toBeGreaterThan(0);
      expect(posed(fx, frame({ abilities, tick: 400 }), 2000), `verbe ${verb}`).toBe(0);
    }
  });

  it('la montee de niveau se joue, l arrivee en partie non', () => {
    const fx = ready();
    // Le premier niveau VU n'est pas une montee : un joueur qui se reconnecte.
    expect(posed(fx, frame({ level: 5 }), 1000)).toBe(0);
    fx.draw(frame({ level: 6 }), VIEW, 1100, 1);
    expect(posed(fx, frame({ level: 6 }), 1700)).toBeGreaterThan(0);
  });

  it('la tombe reste ou le joueur est tombe', () => {
    const fx = ready();
    fx.draw(frame(), VIEW, 1000, 1);
    const mort = [{ id: 1, x: 800, y: 450, hp: 0 }];
    fx.draw(frame({ players: mort }), VIEW, 1100, 1);
    expect(posed(fx, frame({ players: mort }), 9000)).toBeGreaterThan(0);
  });
});

describe('EffectsRenderer — la releve', () => {
  const tombe = (progress: number) => new Map([[1, { id: 1, x: 800, y: 450, progress }]]);
  const fantome = { id: 1, x: 500, y: 300, hp: 0 };

  it('se joue une fois au releve, sur la tombe, puis s arrete', () => {
    const fx = ready();
    fx.draw(frame({ players: [fantome], downed: tombe(0.9) }), VIEW, 1000, 1);
    // Le client oublie la tombe avant que l'image du releve n'arrive.
    fx.draw(frame({ players: [fantome], downed: new Map() }), VIEW, 1050, 1);
    const debout = frame({ players: [{ id: 1, x: 800, y: 450, hp: 50 }], downed: new Map() });
    expect(posed(fx, debout, 1100)).toBeGreaterThan(0);
    expect(posed(fx, debout, 1100 + (REVIVED_TICKS * 1000) / TICK_HZ + 1)).toBe(0);
  });

  it('un joueur qui repasse au-dessus de 0 pv sans tombe ne joue rien', () => {
    const fx = ready();
    fx.draw(frame({ players: [fantome] }), VIEW, 1000, 1);
    expect(posed(fx, frame(), 1100)).toBe(0);
  });
});

describe('EffectsRenderer — les armes', () => {
  it('chaque arme a SON impact et SON souffle', () => {
    for (const w of WEAPONS) {
      const fx = ready();
      const hits = new HitFlashes(8);
      hits.spawn(800, 450, w.look.tint, 0, w.damage, 1000);
      hits.spawn(700, 450, w.look.tint, 80, w.damage, 1000);
      expect(posed(fx, frame({ hits }), 1100), w.name).toBeGreaterThan(1);
      // ⚠️ La teinte est le seul lien entre un flash et son arme.
      expect(fx.hits.impacts.map((h) => h.weapon)).toEqual([w.id]);
      expect(fx.hits.blasts.map((h) => h.weapon)).toEqual([w.id]);
      // Un souffle dure ce que dure SON animation, puis s'arrete.
      const end = 1000 + (blastTicks(w.id) * 1000) / TICK_HZ;
      fx.draw(frame(), VIEW, end - 40, 1);
      expect(fx.hits.blasts).toHaveLength(1);
      fx.draw(frame(), VIEW, end + 1, 1);
      expect(fx.hits.blasts).toHaveLength(0);
      expect(posed(fx, frame(), 9000)).toBe(0);
    }
  });

  it('borne les impacts, quelle que soit la melee', () => {
    const fx = ready();
    const hits = new HitFlashes(128);
    for (let i = 0; i < 128; i++) {
      hits.spawn(800, 450, WEAPONS[i % 19]?.look.tint ?? 0, i % 2 ? 60 : 0, 10, 1000);
    }
    fx.draw(frame({ hits }), VIEW, 1001, 1);
    expect(fx.hits.impacts.length).toBeLessThanOrEqual(MAX_IMPACTS);
    expect(fx.hits.blasts).toHaveLength(MAX_BLASTS);
  });

  it('dessine la chaine de Foudre et le faisceau, puis plus rien', () => {
    const fx = ready();
    const chains = new ChainFlashes(8);
    chains.spawn(
      [
        { x: 700, y: 400 },
        { x: 800, y: 450 },
        { x: 900, y: 420 },
      ],
      1000,
    );
    const chaine = posed(fx, frame({ chains }), 1100);
    // Une etoile sur chaque ennemi touche ; les traits, eux, ne sont pas des sprites.
    expect(chaine).toBe(2);
    chains.spawn(
      [
        { x: 800, y: 450 },
        { x: 1200, y: 450 },
      ],
      1000,
      0x28e6d0,
      52,
      1,
    );
    expect(posed(fx, frame({ chains }), 1100)).toBeGreaterThan(chaine);
    expect(posed(fx, frame(), 1200)).toBe(0);
  });

  it('ne dessine qu une aura par invocateur', () => {
    const fx = ready();
    const guard = {
      x: 800,
      y: 450,
      bornTick: 0,
      lifeTicks: 300,
      radius: 120,
      damage: 1,
      element: ELEMENT.VIF_ARGENT,
      by: 1,
      tint: 0xd7dcf5,
      bornMs: 900,
    };
    const une = posed(fx, frame({ guards: [guard] }), 1000);
    expect(une).toBeGreaterThan(0);
    expect(posed(fx, frame({ guards: [guard, guard] }), 1000)).toBe(une);
  });

  it('l eclat du canon part une fois par salve, et s eteint', () => {
    const fx = ready();
    const projectiles = new Projectiles(16);
    const tromblon = WEAPONS[7];
    if (!tromblon) {
      throw new Error('le tromblon a disparu');
    }
    const tire = (n: number): void => {
      for (let i = 0; i < n; i++) {
        projectiles.fireSalvoDirected(tromblon, 100, 800, 450, 1, i * 0.1, 10, 1);
      }
    };
    tire(1);
    const un = posed(fx, frame({ projectiles }), 1000);
    expect(un).toBeGreaterThan(0);
    tire(4);
    expect(projectiles.count).toBeGreaterThan(1);
    expect(posed(fx, frame({ projectiles }), 1000)).toBe(un);
  });

  it('une pulsation d Encensoir suit son porteur, un souffle reste ou il a eclate', () => {
    const fx = ready();
    const hits = new HitFlashes(128);
    hits.spawn(800, 450, WEAPONS[11]?.look.tint ?? 0, 110, 4, 1000);
    hits.spawn(800, 450, WEAPONS[4]?.look.tint ?? 0, 70, 4, 1000);
    const at = (x: number) => [
      { id: 2, x: 1100, y: 450, hp: 100 },
      { id: 1, x, y: 450, hp: 100 },
    ];
    fx.draw(frame({ hits, players: at(800) }), VIEW, 1000, 1);
    fx.draw(frame({ hits, players: at(860) }), VIEW, 1100, 1);
    expect(fx.hits.blasts.map((b) => [b.weapon, b.x])).toEqual([
      [11, 860],
      [4, 800],
    ]);
  });
});

describe('EffectsRenderer — la chute d un boss', () => {
  it('se dessine jusqu a sa fin, sans l explosion des kamikazes derriere elle', () => {
    const fx = ready();
    const blasts: BlastFlash[] = [
      { x: 800, y: 450, bornMs: 1000, kind: 'boss', boss: { id: 7, archetype: BOSS_ARCHETYPE } },
    ];
    const foes = { shots: [], aims: [], impacts: [], fuses: new Map(), charge: null };
    expect(posed(fx, frame({ foes: { ...foes, blasts } }), 1700)).toBeGreaterThan(10);
    expect(posed(fx, frame({ foes: { ...foes, blasts } }), 1000 + BOSS_FALL_MS)).toBe(0);
    expect(posed(fx, frame({ foes: { ...foes, blasts: [] } }), 1700)).toBe(0);
  });
});

describe('EffectsRenderer — la Cloche', () => {
  it('l onde se dessine autour de son tireur, pas au point de tir', () => {
    const onde = {
      x: 800,
      y: 450,
      bornTick: 0,
      speed: 460,
      maxRadius: 170,
      damage: 15,
      element: 0,
      by: 1,
      struck: new Set<number>(),
      tint: 0,
      bornMs: 1000,
    };
    const joueur = (x: number) => [{ id: 1, x, y: 450, hp: 100 }];
    const vide = posed(ready(), frame({ players: joueur(800) }), 1200);
    expect(posed(ready(), frame({ ondes: [onde], players: joueur(800) }), 1200)).toBeGreaterThan(
      vide,
    );
    // Le tireur est loin hors du champ : l'onde l'est avec lui.
    const loin = posed(ready(), frame({ players: joueur(90_000) }), 1200);
    expect(posed(ready(), frame({ ondes: [onde], players: joueur(90_000) }), 1200)).toBe(loin);
  });
});

describe('EffectsRenderer — les attaques des ennemis', () => {
  const foes = (over: Partial<NonNullable<EffectsFrame['foes']>> = {}): Partial<EffectsFrame> => ({
    foes: {
      shots: [],
      aims: [],
      impacts: [],
      blasts: [],
      fuses: new Map(),
      charge: null,
      ...over,
    },
  });
  const rien = posed(ready(), frame(foes()), 1000);

  it('une explosion de kamikaze dure plus que son flash, une seule fois, puis s eteint', () => {
    const fx = ready();
    const blasts = [{ x: 800, y: 450, bornMs: 1000 }];
    expect(posed(fx, frame(foes({ blasts })), 1100)).toBeGreaterThan(rien);
    const deuxieme = posed(fx, frame(foes({ blasts })), 1100);
    // Le client a oublie son flash : la scene continue, a l'identique.
    expect(posed(fx, frame(foes()), 1100)).toBe(deuxieme);
    expect(posed(fx, frame(foes()), 1001 + (BOOM_TICKS * 1000) / TICK_HZ)).toBe(rien);
  });

  it('le sol gele se voit tant qu il ralentit, et pas avant le coup', () => {
    const fx = ready();
    const charge = makeBossCharge(1, 800, 450, 900, 450, 100, ATTACK.GIVRE);
    const a = (tick: number): number => posed(fx, frame({ ...foes({ charge }), tick }), 1000);
    expect(a(charge.startTick - 1)).toBe(rien);
    expect(a(charge.startTick + 12)).toBeGreaterThan(rien);
    expect(a(charge.endTick + FROST_TICKS - 5)).toBeGreaterThan(rien);
    expect(a(charge.endTick + FROST_TICKS)).toBe(rien);
  });

  it('chaque attaque de boss dessine quelque chose, puis s efface', () => {
    for (const [nom, kind] of Object.entries(ATTACK)) {
      const fx = ready();
      const charge = makeBossCharge(1, 800, 450, 1000, 450, 100, kind);
      const a = (tick: number): number => posed(fx, frame({ ...foes({ charge }), tick }), 1000);
      expect(a(charge.startTick + 12), nom).toBeGreaterThan(rien);
      expect(a(charge.endTick + FROST_TICKS + 60), nom).toBe(rien);
    }
  });

  it('la terre des morts marque ceux qu elle relevera, et eux seuls', () => {
    const horde = new Horde(8);
    const pose = (waveId: number, nom: string, dx: number): void => {
      horde.spawn({
        waveId,
        spawnTick: 0,
        seed: 1,
        archetype: archetypeIdOf(nom),
        formation: FORMATION.POINT,
        anchorX: 800 + dx,
        anchorY: 450,
        count: 1,
      });
      horde.x[horde.count - 1] = 800 + dx;
      horde.y[horde.count - 1] = 450;
    };
    pose(1, 'torch-goblin', 0);
    pose(2, 'gnome', NECRO_RADIUS / 2);
    pose(3, 'gnome', NECRO_RADIUS + 60);
    pose(4, 'troll', -NECRO_RADIUS / 2);
    const centre = [{ x: 800, y: 450 }];
    const marques = marked(horde, centre, NECRO_RADIUS, VIEW, raisable);
    expect(marques.map((m) => m.x)).toEqual([800 + NECRO_RADIUS / 2]);
    expect(marked(horde, [], NECRO_RADIUS, VIEW)).toEqual([]);
    // L'aura du chaman, elle, couvre tout le monde, boss compris.
    expect(marked(horde, centre, NECRO_RADIUS, VIEW)).toHaveLength(3);
  });

  it('un mort releve se voit, le temps de sa releve', () => {
    const blasts = [{ x: 800, y: 450, bornMs: 1000, kind: 'releve' as const }];
    expect(posed(ready(), frame(foes({ blasts })), 1200)).toBeGreaterThan(rien);
    expect(posed(ready(), frame(foes({ blasts })), 1000 + RAISE_FLASH_MS)).toBe(rien);
  });

  it('un tir de boss est un eclat, un impact seme sa matiere', () => {
    const { speed, radius, damage } = SHOTS.gnoll as ShotDef;
    const shot = { x: 800, y: 450, ux: 1, uy: 0, life: 1, speed, radius, damage };
    const glace = { ...shot, archetype: archetypeIdOf('minotaur') };
    const os = { ...shot, archetype: archetypeIdOf('gnoll') };
    expect(posed(ready(), frame(foes({ shots: [glace] })), 1000)).toBe(rien + 1);
    expect(posed(ready(), frame(foes({ shots: [os] })), 1000)).toBe(rien);
    const impacts = [{ shot: os, bornMs: 900 }];
    expect(posed(ready(), frame(foes({ impacts })), 1000)).toBeGreaterThan(rien);
  });
});
