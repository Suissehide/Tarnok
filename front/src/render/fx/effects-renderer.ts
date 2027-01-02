import {
  type AbilityUsed,
  DECOY_LIFETIME_TICKS,
  REMPART_LIFETIME_TICKS,
  VERB_IDS,
} from '@shared/abilities';
import {
  archetypeOf,
  BOSS_ARCHETYPES,
  KAMIKAZE_FUSE_S,
  KAMIKAZE_RADIUS,
  NECRO_RADIUS,
  SHAMAN_AURA_RADIUS,
} from '@shared/archetypes';
import type { BossCharge } from '@shared/boss';
import { REACTION_RADIUS, REVIVE_RADIUS, TICK_HZ } from '@shared/constants';
import { ELEMENT } from '@shared/elements';
import type { Aim, EnemyShot } from '@shared/enemy-shots';
import { EVENT_KIND } from '@shared/evenements';
import type { Horde } from '@shared/horde';
import type { Projectiles } from '@shared/projectiles';
import { type Grave, unpackElementPair, zoneElement, zoneReaction } from '@shared/protocol';
import { REACTION, reactionForPair, zoneLifetimeTicks, zoneRadius } from '@shared/reactions';
import { nearSanctuary, SANCTUARY, SANCTUARY_COOLDOWN_TICKS } from '@shared/sanctuary';
import { GUARD_PULSE_TICKS, weaponOf } from '@shared/weapons';
import type { ZoneField } from '@shared/zones';
import { type Container, Rectangle } from 'pixi.js';

import {
  BEAM_FLASH_LIFETIME_MS,
  type BlastFlash,
  type BossVitals,
  type ChainFlashes,
  type EventView,
  FRAPPE_DELAY_MS,
  type FrappeTrace,
  type GuardTrace,
  type HitFlashes,
  type OndeTrace,
  type ReactionFlashes,
  type ShotFlash,
} from '../../net/client';
import type { EventBrief } from '../../ui/event-guide';
import { eventShapes } from '../behavior-renderer';
import { PATH_REACH, type PathMark } from '../event-path';
import { selectZones, slotSeed, type ViewBounds } from '../zone-renderer';
import { activeRadius, eventSite, lantern, preyMark, trail } from './evenements';
import {
  AURAS_DRAWN,
  aimWarning,
  auraMotes,
  BOOM_TICKS,
  boom,
  bossFall,
  bossStrike,
  deathMark,
  fuseSpark,
  graveRing,
  MARK_SPACING,
  MARKS_DRAWN,
  raise,
  shotImpact,
  shotTrail,
  wardMark,
} from './foes';
import {
  APPAT_TAIL_TICKS,
  amorce,
  appat,
  BLESSING_TICKS,
  blessing,
  CHEST_TICKS,
  chest,
  fallen,
  LEVEL_TICKS,
  levelUp,
  mended,
  portal,
  RELAIS_TICKS,
  REVIVED_TICKS,
  relais,
  rempart,
  revived,
  reviveZone,
  sanctuary,
  wraith,
} from './moments';
import { clamp01 } from './pen';
import { PixiPen } from './pixi-pen';
import { BURST_TICKS, elementZone, reactionBurst, reactionZone } from './reactions';
import {
  aura,
  beam,
  blast,
  blastTicks,
  censer,
  IMPACT_TICKS,
  impact,
  lightning,
  MUZZLE_TICKS,
  muzzle,
  strikeWarning,
  wave,
  weaponOfTint,
} from './weapons';

/** Ce que les effets lisent d'une image. */
export interface EffectsFrame {
  zones: ZoneField;
  /** Le tick de horde : c'est lui qui dit quelles zones vivent encore. */
  tick: number;
  abilities: readonly AbilityUsed[];
  reactions: ReactionFlashes;
  hits: HitFlashes;
  /** Chaines de Foudre et faisceaux. */
  chains: ChainFlashes;
  ondes: readonly OndeTrace[];
  frappes: readonly FrappeTrace[];
  guards: readonly GuardTrace[];
  /** Les tirs en vol : leur depart se lit a leur age. */
  projectiles?: Projectiles;
  players: readonly { id: number; x: number; y: number; hp: number }[];
  /** Les tombes des joueurs a terre, telles que le salon les annonce. */
  downed?: ReadonlyMap<number, Grave>;
  /** Le tick ou le monastere resservira ; passe, il est pret. */
  sanctuaryReadyTick?: number;
  localId: number | null;
  level: number;
  horde: Horde;
  boss: BossVitals | null;
  /** Les attaques ennemies. */
  foes?: {
    shots: readonly EnemyShot[];
    aims: readonly Aim[];
    impacts: readonly ShotFlash[];
    blasts: readonly BlastFlash[];
    /** Secondes de meche restantes, par kamikaze. */
    fuses: ReadonlyMap<number, number>;
    charge: BossCharge | null;
  };
  /** Le vote d'extraction est ouvert. */
  portalOpen: boolean;
  /** L'etal ouvert est celui d'un coffre. */
  chestOpen: boolean;
  /** L'evenement en cours, et ce qu'il demande a ce joueur (`ui/event-guide.ts`). */
  event?: EventView | null;
  brief?: EventBrief | null;
  /** Les chevrons de la piste, poses par `Stage` qui connait la carte. */
  trail?: readonly PathMark[];
}

/** Au-dela, un choc de plus se contente de son etoile et de son sceau. */
export const FULL_BURSTS = 6;
/** Au-dela, on n'ajoute plus de choc : la plus vieille scene finit d'abord. */
export const MAX_BURSTS = 20;
/** Memoire d'une reaction : rejouee dans ce delai, elle se repete. */
const REPEAT_MS = 4000;
/** La presence d'une reaction, au plus bas. */
export const VEIL_FLOOR = 0.62;
/** Combien le voile rattrape sa cible a chaque image : jamais de saut. */
const VEIL_EASE = 0.08;
/**
 * La presence d'une reaction quand `crowd` autres sont a l'ecran : pleine
 * seule, elle s'efface a mesure que l'ecran se remplit.
 */
export function veilOf(crowd: number): number {
  return Math.max(VEIL_FLOOR, 1 / (1 + 0.1 * Math.max(0, crowd)));
}
/** Combien d'objets poses avant que les zones se reduisent a leur tache. */
const POSE_BUDGET = 900;

/** Impacts simples dessines a la fois : au-dela, le plus vieux laisse sa place. */
export const MAX_IMPACTS = 72;
export const MAX_BLASTS = 24;

/** L'Encensoir : le seul halo du catalogue. */
const CENSER = 11;

const MS_PER_TICK = 1000 / TICK_HZ;
const GUARD_PULSE_MS = GUARD_PULSE_TICKS * MS_PER_TICK;

interface Hit {
  weapon: number;
  x: number;
  y: number;
  radius: number;
  power: number;
  seed: number;
  bornMs: number;
  /** Le porteur d'une pulsation d'Encensoir : elle le suit. */
  by?: number;
}

interface Burst {
  id: number;
  a: number;
  b: number;
  x: number;
  y: number;
  radius: number;
  charged: boolean;
  quiet: boolean;
  /** Combien de fois la meme a deja joue dans les dernieres secondes. */
  repeat: number;
  bornMs: number;
}

/**
 * Toutes les animations de la partie : zones au sol, reactions, verbes et
 * moments. Un seul crayon (`PixiPen`), deux calques — sous la horde, et
 * au-dessus d'elle.
 *
 * ⚠️ **Rien ici ne decide de la partie** : ce qui vit, ou, et jusqu'a quand
 * vient du client ; ce fichier ne garde que l'instant ou il l'a vu pour la
 * premiere fois.
 */
interface Point {
  x: number;
  y: number;
}

/**
 * Les monstres a marquer dans le rayon `r` d'un des `centers`. Un seul par
 * paquet serre : dans une melee, les marques se couvriraient l'une l'autre.
 */
export function marked(
  horde: Horde,
  centers: readonly Point[],
  r: number,
  view: ViewBounds,
  keep: (archetype: number) => boolean = () => true,
): (Point & { id: number })[] {
  const marks: (Point & { id: number })[] = [];
  for (let i = 0; centers.length > 0 && i < horde.count && marks.length < MARKS_DRAWN; i++) {
    const [x, y] = [horde.x[i] ?? 0, horde.y[i] ?? 0];
    if (
      keep(horde.archetype[i] ?? 0) &&
      visible(x, y, view) &&
      centers.some((c) => Math.hypot(c.x - x, c.y - y) < r) &&
      !marks.some((m) => Math.hypot(m.x - x, m.y - y) < MARK_SPACING)
    ) {
      marks.push({ id: horde.entityIdAt(i), x, y });
    }
  }
  return marks;
}

/** Le plus loin qu'une attaque de boss se dessine de son origine. */
const BOSS_REACH_PX = 1160;

/** Ce que `Room#behaviorsBeforeDamage` releverait : ni boss, ni necromancien. */
export const raisable = (archetype: number): boolean =>
  archetypeOf(archetype).behavior !== 'necro' && !BOSS_ARCHETYPES.includes(archetype);

export class EffectsRenderer {
  readonly pen = new PixiPen();
  readonly #selected = new Int32Array(256);
  readonly #bursts: Burst[] = [];
  /** Par reaction : ses derniers declenchements. */
  readonly #recent = new Map<number, number[]>();
  /** Presence des zones de reaction, lissee. */
  #veil = 1;
  #lastBorn = Number.NEGATIVE_INFINITY;
  readonly #impacts: Hit[] = [];
  readonly #blasts: Hit[] = [];
  /** Les explosions de kamikaze : recopiees a leur naissance, elles survivent a leur flash. */
  #booms: BlastFlash[] = [];
  #lastHit = Number.NEGATIVE_INFINITY;
  #hits = 0;
  /** D'ou partait le lanceur d'un Relais : sa position l'image d'avant. */
  readonly #departures = new WeakMap<AbilityUsed, { x: number; y: number }>();
  /** Le dernier endroit ou chaque joueur a ete vu, et depuis quand il est a terre. */
  readonly #seen = new Map<
    number,
    { x: number; y: number; hp: number; diedMs: number; grave: Grave | null }
  >();
  /** Les releves en cours de jeu, a l'endroit de leur tombe. */
  readonly #revivals = new Map<number, { x: number; y: number; ms: number }>();
  #level = 0;
  #levelMs = Number.NEGATIVE_INFINITY;
  #bossAt: { x: number; y: number } | null = null;
  #portal: { x: number; y: number; ms: number } | null = null;
  #chest: { x: number; y: number; ms: number } | null = null;
  #loading = false;

  readonly under = {
    attach: (parent: Container): void => {
      parent.addChild(this.pen.under);
    },
    isLoaded: (): boolean => this.#loading,
    get loaded(): boolean {
      return this.isLoaded();
    },
    load: (): void => this.load(),
  };

  readonly over = {
    attach: (parent: Container): void => {
      parent.addChild(this.pen.over);
    },
    isLoaded: (): boolean => this.#loading,
    get loaded(): boolean {
      return this.isLoaded();
    },
    load: (): void => this.load(),
  };

  /** Demande les planches, une fois. Tant qu'elles manquent, rien ne se dessine. */
  load(): void {
    if (this.#loading) {
      return;
    }
    this.#loading = true;
    this.pen.load().catch((cause: unknown) => {
      console.error('planches des effets indisponibles', cause);
    });
  }

  /** Les chocs vivants, pour les tests. */
  get bursts(): readonly { quiet: boolean; charged: boolean; repeat: number }[] {
    return this.#bursts;
  }

  /** Les coups vivants, pour les tests. */
  get hits(): {
    impacts: readonly { weapon: number }[];
    blasts: readonly { weapon: number; x: number }[];
  } {
    return { impacts: this.#impacts, blasts: this.#blasts };
  }

  draw(f: EffectsFrame, view: ViewBounds, nowMs: number, flash: number): void {
    // ⚠️ Avant la garde : les evenements s'observent meme si les planches ne
    // sont pas encore la, sinon ils partiraient tous a leur arrivee.
    this.#observe(f, nowMs);
    this.#observeHits(f, nowMs);
    this.#observeBooms(f, nowMs);
    const pen = this.pen;
    if (!pen.ready) {
      return;
    }
    pen.flash = flash;
    pen.begin();
    this.#drawSanctuary(f, view, nowMs);
    this.#drawEvent(f, view, nowMs);
    this.#drawMoments(f, nowMs);
    this.#drawAbilities(f, view);
    this.#drawFoes(f, view, nowMs);
    this.#drawWeapons(f, view, nowMs);
    for (const b of this.#bursts) {
      if (visible(b.x, b.y, view)) {
        pen.veil = Math.min(this.#veil + 0.15, veilOf(b.repeat));
        reactionBurst(
          pen,
          b.id,
          b.a,
          b.b,
          b.x,
          b.y,
          b.radius,
          Math.floor((nowMs - b.bornMs) / MS_PER_TICK),
          { quiet: b.quiet, charged: b.charged },
        );
      }
    }
    pen.veil = 1;
    // Les zones en dernier : ce sont elles qui cedent quand l'ecran est plein.
    this.#drawZones(f, view);
    pen.end();
  }

  /** Les lieux de l'evenement, ce qui marque ses cibles, et la piste qui y mene. */
  #drawEvent(f: EffectsFrame, view: ViewBounds, nowMs: number): void {
    const { event, brief } = f;
    if (!event) {
      return;
    }
    const pen = this.pen;
    const t = nowMs / MS_PER_TICK;
    trail(pen, f.trail ?? [], PATH_REACH, brief?.tone === 'alerte');
    const living = f.players.filter((p) => p.hp > 0);
    const shapes = eventShapes(
      event,
      f.players,
      new Rectangle(view.x, view.y - 120, view.width, view.height + 620),
    );
    for (const s of shapes) {
      const r = activeRadius(s);
      eventSite(pen, s, t, {
        active: living.some((p) => Math.hypot(p.x - s.x, p.y - s.y) <= r),
        left: (event.points[1]?.x ?? s.x) < s.x,
        carried: event.carrierId !== 0,
      });
    }
    if (event.kind === EVENT_KIND.CHASSE) {
      for (const p of event.targets) {
        if (visible(p.x, p.y, view)) {
          preyMark(pen, p.x, p.y, t);
        }
      }
    } else if (event.kind === EVENT_KIND.NOIR) {
      const bearer = living.find((p) => p.id === event.carrierId);
      if (bearer) {
        lantern(pen, bearer.x, bearer.y, t);
      }
    }
  }

  #observe(f: EffectsFrame, nowMs: number): void {
    const { reactions } = f;
    let last = this.#lastBorn;
    for (let i = 0; i < reactions.count; i++) {
      const bornMs = reactions.bornMs[i] ?? 0;
      if (bornMs <= this.#lastBorn) {
        continue;
      }
      last = Math.max(last, bornMs);
      if (this.#bursts.length >= MAX_BURSTS) {
        continue;
      }
      const pair = reactions.pair[i] ?? 0;
      // Hors de la table : le Choc thermique, la reaction generique.
      const def = reactionForPair(pair);
      const [a, b] = unpackElementPair(pair);
      const id = def?.id ?? REACTION.AUCUNE;
      const past = (this.#recent.get(id) ?? []).filter((ms) => bornMs - ms < REPEAT_MS);
      this.#recent.set(id, [...past, bornMs]);
      this.#bursts.push({
        id,
        a,
        b,
        x: reactions.x[i] ?? 0,
        y: reactions.y[i] ?? 0,
        // `radius` vaut 0 pour une reaction sans degats : son choc prend le rayon de sa zone.
        radius: def?.radius || def?.zoneRadius || REACTION_RADIUS,
        charged: reactions.charged[i] === 1,
        quiet: this.#bursts.filter((o) => !o.quiet).length >= FULL_BURSTS,
        repeat: past.length,
        bornMs,
      });
    }
    this.#lastBorn = last;
    for (let i = this.#bursts.length - 1; i >= 0; i--) {
      if (nowMs - (this.#bursts[i]?.bornMs ?? 0) >= BURST_TICKS * MS_PER_TICK) {
        this.#bursts.splice(i, 1);
      }
    }

    for (const e of f.abilities) {
      if (e.verb === VERB_IDS.relais && !this.#departures.has(e)) {
        // ⚠️ La position d'AVANT : `#seen` n'est rafraichi qu'en dessous.
        this.#departures.set(e, this.#seen.get(e.playerId) ?? { x: e.x, y: e.y });
      }
    }
    for (const p of f.players) {
      const old = this.#seen.get(p.id);
      const down = p.hp <= 0;
      if (!down && old?.grave) {
        this.#revivals.set(p.id, { x: old.grave.x, y: old.grave.y, ms: nowMs });
      }
      this.#seen.set(p.id, {
        // La tombe reste ou il est tombe.
        x: down && old && old.hp <= 0 ? old.x : p.x,
        y: down && old && old.hp <= 0 ? old.y : p.y,
        hp: p.hp,
        diedMs: down ? (old && old.hp <= 0 ? old.diedMs : nowMs) : 0,
        // Garde la derniere connue : le client l'oublie un peu avant l'image du releve.
        grave: down ? (f.downed?.get(p.id) ?? old?.grave ?? null) : null,
      });
    }

    if (f.level > this.#level && this.#level > 0) {
      this.#levelMs = nowMs;
    }
    this.#level = f.level;

    const slot = f.boss ? f.horde.slotOf(f.boss.id) : -1;
    if (slot >= 0) {
      this.#bossAt = { x: f.horde.x[slot] ?? 0, y: f.horde.y[slot] ?? 0 };
    }
    const me = f.players.find((p) => p.id === f.localId) ?? f.players[0];
    if (!f.portalOpen) {
      this.#portal = null;
    } else if (!this.#portal && me) {
      // Il s'ouvre la ou le boss est tombe, s'il n'est pas a l'autre bout de l'ile.
      const at = this.#bossAt;
      const near = at && Math.hypot(at.x - me.x, at.y - me.y) < 900;
      this.#portal = { ...(near ? at : { x: me.x, y: me.y - 130 }), ms: nowMs };
    }
    if (!f.chestOpen) {
      if (this.#chest && nowMs - this.#chest.ms > CHEST_TICKS * MS_PER_TICK) {
        this.#chest = null;
      }
    } else if (!this.#chest && me) {
      this.#chest = { x: me.x + 70, y: me.y + 20, ms: nowMs };
    }
  }

  /**
   * Un flash d'impact vit 220 ms chez le client, un souffle dessine bien plus :
   * on le recopie a sa naissance, comme une reaction.
   */
  #observeHits({ hits, players }: EffectsFrame, nowMs: number): void {
    let last = this.#lastHit;
    for (let i = 0; i < hits.count; i++) {
      const bornMs = hits.bornMs[i] ?? 0;
      if (bornMs <= this.#lastHit) {
        continue;
      }
      last = Math.max(last, bornMs);
      const radius = hits.radius[i] ?? 0;
      const list = radius > 0 ? this.#blasts : this.#impacts;
      if (list.length >= (radius > 0 ? MAX_BLASTS : MAX_IMPACTS)) {
        list.shift();
      }
      const weapon = weaponOfTint(hits.tint[i] ?? 0);
      const [x, y] = [hits.x[i] ?? 0, hits.y[i] ?? 0];
      const by = weapon === CENSER && radius > 0 ? nearest(players, x, y)?.id : undefined;
      list.push({
        weapon,
        x,
        y,
        ...(by === undefined ? {} : { by }),
        radius,
        power: hits.power[i] ?? 0,
        seed: this.#hits++,
        bornMs,
      });
    }
    this.#lastHit = last;
    expire(this.#impacts, nowMs, () => IMPACT_TICKS);
    expire(this.#blasts, nowMs, blastTicks);
  }

  #observeBooms({ foes }: EffectsFrame, nowMs: number): void {
    this.#booms = this.#booms.filter((b) => nowMs - b.bornMs < BOOM_TICKS * MS_PER_TICK);
    for (const b of foes?.blasts ?? []) {
      if (b.kind === undefined && !this.#booms.includes(b)) {
        this.#booms.push(b);
      }
    }
  }

  #drawFoes({ foes, horde, tick }: EffectsFrame, view: ViewBounds, nowMs: number): void {
    if (!foes) {
      return;
    }
    const pen = this.pen;
    const age = (ms: number): number => Math.max(0, Math.floor((nowMs - ms) / MS_PER_TICK));
    const clock = Math.floor(nowMs / MS_PER_TICK);
    const { charge } = foes;
    if (charge && visible(charge.x, charge.y, view, BOSS_REACH_PX)) {
      bossStrike(pen, charge, tick - charge.startTick);
    }
    let auras = 0;
    const necros: Point[] = [];
    const chamans: Point[] = [];
    for (let i = 0; i < horde.count && auras < AURAS_DRAWN; i++) {
      const { behavior } = archetypeOf(horde.archetype[i] ?? 0);
      const [x, y] = [horde.x[i] ?? 0, horde.y[i] ?? 0];
      if ((behavior !== 'chaman' && behavior !== 'necro') || !visible(x, y, view)) {
        continue;
      }
      auras++;
      const t = clock + horde.entityIdAt(i) * 7;
      if (behavior === 'chaman') {
        auraMotes(pen, x, y, SHAMAN_AURA_RADIUS, t);
        chamans.push({ x, y });
      } else {
        graveRing(pen, x, y, NECRO_RADIUS, t);
        necros.push({ x, y });
      }
    }
    for (const m of marked(horde, necros, NECRO_RADIUS, view, raisable)) {
      deathMark(pen, m.x, m.y, clock + m.id * 7);
    }
    for (const m of marked(horde, chamans, SHAMAN_AURA_RADIUS, view)) {
      // Dans les deux zones a la fois, le bouclier passe au-dessus du crane.
      const both = necros.some((n) => Math.hypot(n.x - m.x, n.y - m.y) < NECRO_RADIUS);
      wardMark(pen, m.x, m.y - (both ? 24 : 0), clock + m.id * 7);
    }
    for (const b of foes.blasts) {
      if (b.kind === 'releve' && visible(b.x, b.y, view)) {
        const from = necros.find((n) => Math.hypot(n.x - b.x, n.y - b.y) < NECRO_RADIUS * 1.2);
        raise(pen, b.x, b.y, from ?? null, age(b.bornMs));
      } else if (b.kind === 'boss' && visible(b.x, b.y, view, 300)) {
        bossFall(pen, b.x, b.y, age(b.bornMs));
      }
    }
    for (const [id, left] of foes.fuses) {
      const slot = horde.slotOf(id);
      if (slot >= 0) {
        const k = 1 - clamp01(left / KAMIKAZE_FUSE_S);
        fuseSpark(pen, horde.x[slot] ?? 0, horde.y[slot] ?? 0, k, clock);
      }
    }
    for (const a of foes.aims) {
      const slot = horde.slotOf(a.entityId);
      const [x, y] = [horde.x[slot] ?? 0, horde.y[slot] ?? 0];
      if (slot >= 0 && visible(x, y, view)) {
        aimWarning(pen, x, y, a, 1 - clamp01(a.wait / a.def.windup));
      }
    }
    for (const b of this.#booms) {
      if (visible(b.x, b.y, view)) {
        boom(pen, b.x, b.y, KAMIKAZE_RADIUS, age(b.bornMs));
      }
    }
    for (const s of foes.shots) {
      if (visible(s.x, s.y, view, 60)) {
        shotTrail(pen, s);
      }
    }
    for (const { shot, bornMs } of foes.impacts) {
      if (visible(shot.x, shot.y, view, 60)) {
        shotImpact(pen, shot, age(bornMs));
      }
    }
  }

  #drawWeapons(f: EffectsFrame, view: ViewBounds, nowMs: number): void {
    const pen = this.pen;
    const age = (ms: number): number => Math.max(0, Math.floor((nowMs - ms) / MS_PER_TICK));
    const clock = Math.floor(nowMs / MS_PER_TICK);
    for (const [i, g] of f.guards.entries()) {
      // Une aura par invocateur : deux homoncules empiles dessineraient deux
      // fois le meme cercle.
      if (f.guards.findIndex((o) => o.by === g.by) !== i) {
        continue;
      }
      const at = f.players.find((p) => p.id === g.by) ?? g;
      if (visible(at.x, at.y, view)) {
        const beat = ((nowMs - g.bornMs) % GUARD_PULSE_MS) / GUARD_PULSE_MS;
        aura(pen, at.x, at.y, g.radius, age(g.bornMs), beat, GUARD_PULSE_TICKS);
      }
    }
    for (const o of f.ondes) {
      // Un anneau suivant attend son tour : il n'est pas encore ne.
      const at = f.players.find((p) => p.id === o.by) ?? o;
      if (nowMs >= o.bornMs && visible(at.x, at.y, view, 260 + o.maxRadius)) {
        const run = (o.speed * Math.max(0, nowMs - o.bornMs)) / 1000;
        const r = o.speed > 0 ? Math.min(o.maxRadius, run) : o.maxRadius;
        wave(pen, at.x, at.y, r, o.maxRadius, age(o.bornMs));
      }
    }
    for (const s of f.frappes) {
      if (s.struckMs < 0 && visible(s.x, s.y, view)) {
        const k = clamp01((nowMs - s.bornMs) / FRAPPE_DELAY_MS);
        strikeWarning(pen, s.x, s.y, s.radius, k);
      }
    }
    this.#drawCensers(f, nowMs, clock);
    if (f.projectiles) {
      this.#drawMuzzles(f.projectiles, view);
    }
    for (const b of this.#blasts) {
      if (visible(b.x, b.y, view)) {
        blast(pen, b.weapon, b.x, b.y, b.radius, age(b.bornMs));
      }
    }
    for (const h of this.#impacts) {
      if (visible(h.x, h.y, view, 60)) {
        impact(pen, h.weapon, h.x, h.y, age(h.bornMs), h.power, h.seed);
      }
    }
    this.#drawChains(f, nowMs);
  }

  /** L'Encensoir brule tant que ses pulsations se suivent, autour de qui le porte. */
  #drawCensers(f: EffectsFrame, nowMs: number, clock: number): void {
    const lit = new Set<number>();
    for (let i = this.#blasts.length - 1; i >= 0; i--) {
      const b = this.#blasts[i];
      const by = b?.by === undefined ? undefined : f.players.find((p) => p.id === b.by);
      if (!b || !by) {
        continue;
      }
      b.x = by.x;
      b.y = by.y;
      if (by.hp > 0 && !lit.has(by.id) && nowMs - b.bornMs <= 16 * MS_PER_TICK) {
        lit.add(by.id);
        censer(this.pen, by.x, by.y, b.radius, clock);
      }
    }
  }

  /** L'eclat au depart du tir : lu a l'age du projectile, a l'endroit d'ou il est parti. */
  #drawMuzzles(shots: Projectiles, view: ViewBounds): void {
    let last = -1;
    for (let i = 0; i < shots.count; i++) {
      const u = shots.ageAt(i);
      const w = weaponOf(shots.weaponAt(i));
      if (
        u >= MUZZLE_TICKS ||
        w.cooldownTicks <= 8 ||
        w.projectileSpeed === 0 ||
        w.motion === 'orbite'
      ) {
        continue;
      }
      // Une salve n'a qu'un eclat.
      const salvo = shots.ownerAt(i) * 1000 + w.id * 32 + u;
      if (salvo === last) {
        continue;
      }
      last = salvo;
      const a = shots.headingAt(i);
      const back = (w.projectileSpeed * u) / TICK_HZ - 16;
      const x = (shots.x[i] ?? 0) - Math.cos(a) * back;
      const y = (shots.y[i] ?? 0) - Math.sin(a) * back;
      if (visible(x, y, view, 60)) {
        muzzle(this.pen, w.id, x, y, a, u);
      }
    }
  }

  #drawChains({ chains, players }: EffectsFrame, nowMs: number): void {
    for (let i = 0; i < chains.count; i++) {
      const n = chains.pointCount[i] ?? 0;
      if (n < 2) {
        continue;
      }
      const ms = Math.max(0, nowMs - (chains.bornMs[i] ?? 0));
      const u = Math.floor(ms / MS_PER_TICK);
      const by = chains.owner[i] ?? -1;
      const x0 = chains.pointX(i, 0);
      const y0 = chains.pointY(i, 0);
      if (by >= 0) {
        // Le faisceau reste accroche a son tireur DESSINE, direction figee.
        const at = players.find((p) => p.id === by) ?? { x: x0, y: y0 };
        beam(
          this.pen,
          at.x,
          at.y,
          at.x + chains.pointX(i, 1) - x0,
          at.y + chains.pointY(i, 1) - y0,
          chains.width[i] || 24,
          clamp01(ms / BEAM_FLASH_LIFETIME_MS),
        );
        continue;
      }
      const points: number[] = [];
      for (let p = 0; p < n; p++) {
        points.push(chains.pointX(i, p), chains.pointY(i, p));
      }
      lightning(this.pen, points, u);
    }
  }

  /** L'instant du soin se deduit : `sanctuaryReadyTick` moins le repos. */
  #drawSanctuary(f: EffectsFrame, view: ViewBounds, nowMs: number): void {
    const { x, y } = SANCTUARY;
    if (f.sanctuaryReadyTick === undefined || !visible(x, y, view)) {
      return;
    }
    const left = f.sanctuaryReadyTick - f.tick;
    const clock = Math.floor(nowMs / MS_PER_TICK);
    sanctuary(this.pen, x, y, clock, clamp01(left / SANCTUARY_COOLDOWN_TICKS));
    const u = SANCTUARY_COOLDOWN_TICKS - left;
    if (u < 0 || u >= BLESSING_TICKS) {
      return;
    }
    blessing(this.pen, x, y, u);
    for (const p of f.players) {
      if (p.hp > 0 && nearSanctuary(p.x, p.y)) {
        mended(this.pen, p.x, p.y, u);
      }
    }
  }

  #drawMoments(f: EffectsFrame, nowMs: number): void {
    const age = (ms: number): number => Math.floor((nowMs - ms) / MS_PER_TICK);
    const up = age(this.#levelMs);
    for (const p of f.players) {
      if (up < LEVEL_TICKS && p.hp > 0) {
        levelUp(this.pen, p.x, p.y + 14, up);
      }
      const seen = this.#seen.get(p.id);
      if (seen && p.hp <= 0) {
        // La tombe du salon des qu'on la connait : c'est elle que le cercle entoure.
        const { x, y } = seen.grave ?? seen;
        fallen(this.pen, x, y + 14, age(seen.diedMs));
        if (seen.grave) {
          const held = f.players.some(
            (a) => a.hp > 0 && Math.hypot(a.x - x, a.y - y) <= REVIVE_RADIUS,
          );
          reviveZone(this.pen, x, y, age(seen.diedMs), seen.grave.progress, held);
        }
        wraith(this.pen, p.x, p.y, age(0) + p.id * 11);
      }
    }
    for (const [id, r] of this.#revivals) {
      if (age(r.ms) >= REVIVED_TICKS) {
        this.#revivals.delete(id);
      } else {
        revived(this.pen, r.x, r.y + 14, age(r.ms));
      }
    }
    if (this.#portal) {
      portal(this.pen, this.#portal.x, this.#portal.y, age(this.#portal.ms));
    }
    if (this.#chest && age(this.#chest.ms) < CHEST_TICKS) {
      chest(this.pen, this.#chest.x, this.#chest.y, age(this.#chest.ms));
    }
  }

  #drawAbilities(f: EffectsFrame, view: ViewBounds): void {
    const { zones, tick } = f;
    for (const e of f.abilities) {
      const u = tick - e.tick;
      if (u < 0 || !visible(e.x, e.y, view)) {
        continue;
      }
      if (e.verb === VERB_IDS.rempart) {
        if (u < REMPART_LIFETIME_TICKS) {
          rempart(this.pen, e.x, e.y, u, REMPART_LIFETIME_TICKS);
        }
      } else if (e.verb === VERB_IDS.appat) {
        if (u < DECOY_LIFETIME_TICKS + APPAT_TAIL_TICKS) {
          appat(this.pen, e.x, e.y, elementAt(zones, e), u, DECOY_LIFETIME_TICKS);
        }
      } else if (e.verb === VERB_IDS.relais) {
        const from = this.#departures.get(e) ?? e;
        if (u < RELAIS_TICKS) {
          relais(this.pen, from.x, from.y, e.x, e.y, u);
        }
      } else {
        const life = zoneLifetimeTicks(0);
        if (u < life) {
          amorce(this.pen, e.x, e.y, elementAt(zones, e), u, life);
        }
      }
    }
  }

  #drawZones(f: EffectsFrame, view: ViewBounds): void {
    const { zones, tick } = f;
    const pen = this.pen;
    const count = selectZones(zones, tick, view, this.#selected);
    let crowd = -1;
    for (let n = 0; n < count; n++) {
      crowd += zoneReaction(zones.kind[this.#selected[n] ?? 0] ?? 0) ? 1 : 0;
    }
    this.#veil += (veilOf(crowd) - this.#veil) * VEIL_EASE;
    for (let n = 0; n < count; n++) {
      const i = this.#selected[n] ?? 0;
      const kind = zones.kind[i] ?? 0;
      const x = zones.x[i] ?? 0;
      const y = zones.y[i] ?? 0;
      const r = zoneRadius(kind);
      const u = tick - (zones.bornTick[i] ?? 0);
      const life = zoneLifetimeTicks(kind);
      const reaction = zoneReaction(kind);
      pen.veil = reaction ? this.#veil : 1;
      if (reaction && pen.posed < POSE_BUDGET && reactionZone(pen, reaction, x, y, r, u, life)) {
        continue;
      }
      const full = pen.posed > POSE_BUDGET;
      elementZone(pen, zoneElement(kind), x, y, r, u, life, slotSeed(i), full);
    }
    pen.veil = 1;
  }
}

/** Le joueur debout le plus proche : une pulsation part de son porteur. */
function nearest(
  players: EffectsFrame['players'],
  x: number,
  y: number,
): EffectsFrame['players'][number] | undefined {
  const d = (p: { x: number; y: number }): number => Math.hypot(p.x - x, p.y - y);
  return players.filter((p) => p.hp > 0).sort((a, b) => d(a) - d(b))[0];
}

/** Retire de `list` ce qui a fini de jouer. */
function expire(list: Hit[], nowMs: number, ticks: (weapon: number) => number): void {
  for (let i = list.length - 1; i >= 0; i--) {
    const h = list[i];
    if (h && nowMs - h.bornMs >= ticks(h.weapon) * MS_PER_TICK) {
      list.splice(i, 1);
    }
  }
}

function visible(x: number, y: number, v: ViewBounds, margin = 260): boolean {
  return (
    x > v.x - margin &&
    x < v.x + v.width + margin &&
    y > v.y - margin &&
    y < v.y + v.height + margin
  );
}

/** L'element que porte un verbe : celui de la zone qu'il a posee au meme endroit. */
function elementAt(zones: ZoneField, e: AbilityUsed): number {
  for (let i = 0; i < zones.count; i++) {
    const dx = (zones.x[i] ?? 0) - e.x;
    const dy = (zones.y[i] ?? 0) - e.y;
    if (dx * dx + dy * dy < 9 && zoneReaction(zones.kind[i] ?? 0) === 0) {
      return zoneElement(zones.kind[i] ?? 0);
    }
  }
  return ELEMENT.NEUTRE;
}
