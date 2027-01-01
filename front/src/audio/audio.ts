/**
 * Le son et la musique, SYNTHETISES dans le navigateur (Web Audio) : aucun
 * fichier, donc ni licence ni depot sur MinIO. Les musiques sont ecrites dans
 * `score.ts`, les effets dans `cues.ts`, et `band.ts` joue les deux.
 *
 * ⚠️ **Le contexte audio nait au premier geste du joueur.** Les navigateurs
 * refusent de jouer un son avant une interaction (`unlock`) ; tout appel avant
 * ne fait rien, sans erreur.
 *
 * Ce qui DECLENCHE un effet est `cuesBetween`, pur et teste.
 */

import { PING_INTENTS } from '@shared/ping';

import { Band } from './band';
import { playCue } from './cues';
import { barNotes, PIECES, type Track } from './score';

export type Cue =
  | 'hit'
  | 'kill'
  | 'xp'
  | 'coin'
  | 'levelup'
  | 'hurt'
  | 'mort'
  | 'releve'
  | 'reaction'
  | 'charge'
  | 'boss'
  | 'ability'
  | 'dash'
  | 'click'
  | 'ping-viens'
  | 'ping-danger'
  | 'ping-boss'
  | 'ping-jePrends'
  | 'porteur'
  | 'evenement';

/** Ce que le jeu observe a chaque image, pour en deduire les effets. */
export interface CueSnapshot {
  kills: number;
  hits: number;
  reactions: number;
  xp: number;
  level: number;
  gold: number;
  hp: number;
  /** Un boss est-il en vie ? */
  boss: boolean;
  bossCharging: boolean;
  abilityCooldown: number;
  dashCooldown: number;
  /** Pings recus depuis la connexion. */
  pings: number;
  /** Intention du dernier ping recu, `-1` si aucun. */
  lastPingIntent: number;
  /** Porteurs de coffre annonces depuis la connexion. */
  porteurs: number;
  /** Evenements annonces depuis la connexion (etape 14). */
  evenements: number;
}

/**
 * Les effets a jouer entre deux images. PURE : un compteur qui monte, une
 * jauge qui baisse, un etat qui bascule. `prev` nul (premiere image) ne joue
 * rien — sinon l'arrivee en partie sonnerait comme un festin.
 */
export function cuesBetween(prev: CueSnapshot | null, cur: CueSnapshot): Cue[] {
  if (!prev) {
    return [];
  }
  const out: Cue[] = [];
  if (cur.level > prev.level) {
    out.push('levelup');
  } else if (cur.xp > prev.xp) {
    out.push('xp');
  }
  if (cur.kills > prev.kills) {
    out.push('kill');
  } else if (cur.hits > prev.hits) {
    out.push('hit');
  }
  if (cur.reactions > prev.reactions) {
    out.push('reaction');
  }
  if (cur.gold > prev.gold) {
    out.push('coin');
  }
  if (cur.hp < prev.hp && cur.hp > 0) {
    out.push('hurt');
  }
  if (cur.hp <= 0 && prev.hp > 0) {
    out.push('mort');
  }
  if (cur.hp > 0 && prev.hp <= 0) {
    out.push('releve');
  }
  if (cur.boss && !prev.boss) {
    out.push('boss');
  }
  if (cur.bossCharging && !prev.bossCharging) {
    out.push('charge');
  }
  if (cur.abilityCooldown > prev.abilityCooldown) {
    out.push('ability');
  }
  if (cur.dashCooldown > prev.dashCooldown) {
    out.push('dash');
  }
  if (cur.pings > prev.pings) {
    const cue = PING_CUES[cur.lastPingIntent];
    if (cue) {
      out.push(cue);
    }
  }
  if (cur.porteurs > prev.porteurs) {
    out.push('porteur');
  }
  if (cur.evenements > prev.evenements) {
    out.push('evenement');
  }
  return out;
}

/** Les volumes, de 0 a 100. */
export interface Volumes {
  master: number;
  music: number;
  sfx: number;
}

/** Le son de chaque intention, dans l'ordre de `PING_INTENTS`. */
const PING_CUES: readonly Cue[] = PING_INTENTS.map((i) => `ping-${i}` as Cue);

/** Un effet ne se rejoue pas plus souvent que ca, en secondes : une rafale de coups reste un son. */
const MIN_GAP_S: Record<Cue, number> = {
  hit: 0.07,
  kill: 0.06,
  xp: 0.05,
  coin: 0.08,
  levelup: 0.5,
  hurt: 0.25,
  mort: 1,
  releve: 1,
  reaction: 0.12,
  charge: 0.5,
  boss: 1,
  ability: 0.2,
  dash: 0.2,
  click: 0.05,
  'ping-viens': 0.15,
  'ping-danger': 0.15,
  'ping-boss': 0.15,
  'ping-jePrends': 0.15,
  porteur: 1,
  evenement: 1,
};

/** Des orbes ramassees a moins de ca l'une de l'autre montent la gamme, en secondes. */
const STREAK_S = 0.6;
/** Fondu d'une musique a l'autre, en secondes. */
const FADE_S = 1.2;
/**
 * Avance de pose des mesures, en secondes. Plus d'une seconde : un onglet cache
 * ne reveille ses minuteries qu'une fois par seconde, et la musique y tient.
 */
const AHEAD_S = 1.3;

export class AudioEngine {
  #ctx: AudioContext | null = null;
  #master: GainNode | null = null;
  #musicBus: GainNode | null = null;
  #sfxBus: GainNode | null = null;
  #music: Band | null = null;
  #sfx: Band | null = null;
  #sfxStrip: GainNode | null = null;
  #volumes: Volumes;
  #last = new Map<Cue, number>();
  #streak = 0;
  #track: Track | null = null;
  #wanted: Track | null = null;
  #strip: GainNode | null = null;
  #timer: number | null = null;
  #nextBar = 0;
  #bar = 0;

  constructor(volumes: Volumes) {
    this.#volumes = volumes;
  }

  /** A appeler sur un geste du joueur : cree ou reveille le contexte. */
  unlock(): void {
    if (!this.#ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) {
        return;
      }
      const ctx = new Ctor();
      this.#ctx = ctx;
      // Vingt morts d'un coup s'additionnent : le compresseur evite la saturation.
      const limiter = ctx.createDynamicsCompressor();
      limiter.connect(ctx.destination);
      this.#master = ctx.createGain();
      this.#master.connect(limiter);
      this.#musicBus = ctx.createGain();
      this.#musicBus.connect(this.#master);
      this.#sfxBus = ctx.createGain();
      this.#sfxBus.connect(this.#master);
      this.#music = new Band(ctx, this.#musicBus);
      this.#sfx = new Band(ctx, this.#sfxBus);
      this.#sfxStrip = this.#sfx.strip();
      this.setVolumes(this.#volumes);
      if (this.#wanted) {
        this.playMusic(this.#wanted);
      }
    }
    void this.#ctx.resume();
  }

  setVolumes(v: Volumes): void {
    this.#volumes = v;
    const t = this.#ctx?.currentTime ?? 0;
    // Courbe au carre : l'oreille entend le volume en logarithme.
    this.#master?.gain.setTargetAtTime((v.master / 100) ** 2, t, 0.02);
    this.#musicBus?.gain.setTargetAtTime(0.8 * (v.music / 100) ** 2, t, 0.02);
    this.#sfxBus?.gain.setTargetAtTime((v.sfx / 100) ** 2, t, 0.02);
  }

  /** Joue un effet, s'il n'a pas deja sonne a l'instant. */
  play(cue: Cue): void {
    const ctx = this.#ctx;
    if (!ctx || !this.#sfx || !this.#sfxStrip || ctx.state !== 'running') {
      return;
    }
    const now = ctx.currentTime;
    const since = now - (this.#last.get(cue) ?? Number.NEGATIVE_INFINITY);
    if (since < MIN_GAP_S[cue]) {
      return;
    }
    this.#last.set(cue, now);
    if (cue === 'xp') {
      this.#streak = since < STREAK_S ? this.#streak + 1 : 0;
    }
    playCue(this.#sfx, this.#sfxStrip, cue, now, this.#streak);
  }

  /** Lance une piste en fondu (ou la garde pour le premier geste) ; `null` coupe. */
  playMusic(track: Track | null): void {
    this.#wanted = track;
    const ctx = this.#ctx;
    if (!ctx || !this.#music || track === this.#track) {
      return;
    }
    this.#track = track;
    if (this.#timer !== null) {
      window.clearInterval(this.#timer);
      this.#timer = null;
    }
    const old = this.#strip;
    if (old) {
      // Les notes deja posees s'eteignent avec leur tranche.
      old.gain.setTargetAtTime(0, ctx.currentTime, FADE_S / 4);
      window.setTimeout(() => old.disconnect(), FADE_S * 2000);
      this.#strip = null;
    }
    if (!track) {
      return;
    }
    this.#strip = this.#music.strip();
    this.#nextBar = ctx.currentTime + (old ? FADE_S / 2 : 0.1);
    this.#bar = 0;
    this.#schedule();
    this.#timer = window.setInterval(() => this.#schedule(), 200);
  }

  /** Pose les mesures a venir jusqu'a `AHEAD_S`. */
  #schedule(): void {
    const ctx = this.#ctx;
    if (!ctx || !this.#music || !this.#strip || !this.#track) {
      return;
    }
    // Minuterie en retard (page gelee) : on reprend ici, sans rejouer le manque d'un bloc.
    this.#nextBar = Math.max(this.#nextBar, ctx.currentTime + 0.02);
    while (this.#nextBar < ctx.currentTime + AHEAD_S) {
      const piece = PIECES[this.#track];
      const length = playBar(this.#music, this.#strip, this.#track, this.#bar, this.#nextBar);
      if (length === null) {
        // Finie : la suivante attend que la derniere note posee ait sonne.
        const next = piece.next ?? null;
        if (ctx.currentTime >= this.#nextBar - 0.1) {
          this.playMusic(next);
        }
        return;
      }
      this.#nextBar += length;
      this.#bar++;
    }
  }
}

/** Joue la mesure `bar` de `track` a l'instant `t` ; rend sa duree, `null` si la piece est finie. */
export function playBar(
  band: Band,
  strip: AudioNode,
  track: Track,
  bar: number,
  t: number,
): number | null {
  const piece = PIECES[track];
  const notes = barNotes(piece, bar);
  if (!notes) {
    return null;
  }
  const eighth = 30 / piece.bpm;
  for (const n of notes) {
    // Une main humaine : ni la meme force, ni l'instant exact.
    const late = Math.random() * 0.008;
    const force = 0.85 + Math.random() * 0.3;
    band.note(
      strip,
      n.instrument,
      n.midi,
      t + n.at * eighth + late,
      n.len * eighth,
      n.gain * force,
    );
  }
  return piece.meter * eighth;
}
