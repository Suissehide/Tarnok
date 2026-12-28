/**
 * L'orchestre : joue une note d'un instrument dans un contexte audio, avec sa
 * salle. Cordes pincees, cloches et peaux viennent de `samples.ts` ; les sons
 * TENUS (flute, vielle, cor, cordes) sont des oscillateurs filtres, calcules
 * par le navigateur hors du fil du jeu.
 */

import { bell, drum, hall, lute, noise, pluck } from './samples';
import type { Instrument } from './score';

export const hzOf = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** Un son tenu : ses oscillateurs, son filtre, son enveloppe (secondes). */
interface Voice {
  type: OscillatorType;
  /** Desaccord de chaque oscillateur, en centiemes de demi-ton. */
  detune: readonly number[];
  /** Coupure du filtre a l'attaque puis une fois la note posee, en harmoniques. */
  from: number;
  to: number;
  attack: number;
  release: number;
  /** Profondeur du vibrato, en centiemes de demi-ton. */
  vibrato: number;
}

const VOICES = {
  flute: { type: 'triangle', detune: [0], from: 3, to: 6, attack: 0.05, release: 0.12, vibrato: 9 },
  vielle: {
    type: 'sawtooth',
    detune: [-5, 5],
    from: 3,
    to: 7,
    attack: 0.04,
    release: 0.1,
    vibrato: 7,
  },
  cor: {
    type: 'sawtooth',
    detune: [-4, 4],
    from: 1.5,
    to: 5,
    attack: 0.07,
    release: 0.18,
    vibrato: 0,
  },
  cordes: {
    type: 'sawtooth',
    detune: [-9, 0, 9],
    from: 2,
    to: 4,
    attack: 0.3,
    release: 0.5,
    vibrato: 0,
  },
} satisfies Partial<Record<Instrument, Voice>>;

/** Part de chaque note envoyee dans la salle. */
const ROOM = 0.25;
/** Un echantillon de corde sert trois demi-tons : au-dela, le timbre se deforme. */
const PITCH_STEP = 3;

export class Band {
  readonly ctx: BaseAudioContext;
  readonly #out: AudioNode;
  readonly #room: ConvolverNode;
  #take = 0;
  readonly #cache = new Map<string, AudioBuffer>();

  constructor(ctx: BaseAudioContext, out: AudioNode) {
    this.ctx = ctx;
    this.#out = out;
    const response = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 1.8), ctx.sampleRate);
    for (const side of [0, 1]) {
      response.copyToChannel(hall(ctx.sampleRate, 1.8), side);
    }
    this.#room = ctx.createConvolver();
    this.#room.buffer = response;
    this.#room.connect(out);
  }

  /** Une tranche de mixage, branchee sur la sortie et sur la salle : une par morceau. */
  strip(): GainNode {
    const strip = this.ctx.createGain();
    const send = this.ctx.createGain();
    send.gain.value = ROOM;
    strip.connect(this.#out);
    strip.connect(send).connect(this.#room);
    return strip;
  }

  /** Joue `midi` a l'instant `t`, pendant `dur` secondes (les sons brefs l'ignorent). */
  note(
    strip: AudioNode,
    instrument: Instrument,
    midi: number,
    t: number,
    dur: number,
    gain: number,
  ): void {
    switch (instrument) {
      case 'luth':
        // Trois prises en rotation : la meme note repetee a l'identique trahit la machine.
        this.#take = (this.#take + 1) % 3;
        this.#string(strip, `luth${this.#take}-`, midi, t, gain, lute);
        break;
      case 'harpe':
        this.#string(strip, instrument, midi, t, gain, (hz, r) => pluck(hz, r, 0.8, 2.6));
        break;
      case 'basse':
        this.#string(strip, instrument, midi, t, gain, (hz, r) => pluck(hz, r, 0.12, 1.4));
        break;
      case 'cloche':
        this.#sample(strip, `cloche${midi}`, (r) => bell(hzOf(midi), r, 1.6), t, gain, 1);
        break;
      case 'grosse':
        this.#sample(strip, 'grosse', (r) => drum(130, 52, r, 0.5, 0.5), t, gain, 1);
        break;
      case 'tambour':
        this.#sample(strip, 'tambour', (r) => drum(260, 150, r, 0.22, 1.1), t, gain, 1);
        break;
      case 'tambourin':
        this.hiss(strip, t, 0.07, gain, 7500, 7500);
        break;
      default:
        this.#held(strip, VOICES[instrument], hzOf(midi), t, dur, gain);
    }
  }

  /** Bruit filtre dont la bande glisse de `from` a `to` Hz : souffle, etoffe, gravats. */
  hiss(strip: AudioNode, t: number, dur: number, gain: number, from: number, to: number): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.#buffer('bruit', (r) => noise(r, 1.5));
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.02, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(strip);
    // Un depart au hasard dans le bruit : deux coups de suite ne sont pas le meme.
    src.start(t, Math.random() * 0.5, dur + 0.05);
  }

  /** Une peau dont la hauteur tombe de `from` a `to` Hz : coups et chutes. */
  thud(strip: AudioNode, t: number, dur: number, gain: number, from: number, to: number): void {
    const key = `coup${from}-${to}-${dur}`;
    const rate = 0.9 + Math.random() * 0.2;
    this.#sample(strip, key, (r) => drum(from, to, r, dur, 0.8), t, gain, rate);
  }

  #string(
    strip: AudioNode,
    key: string,
    midi: number,
    t: number,
    gain: number,
    make: (hz: number, rate: number) => Float32Array<ArrayBuffer>,
  ): void {
    const base = Math.round(midi / PITCH_STEP) * PITCH_STEP;
    this.#sample(
      strip,
      `${key}${base}`,
      (r) => make(hzOf(base), r),
      t,
      gain,
      2 ** ((midi - base) / 12),
    );
  }

  #sample(
    strip: AudioNode,
    key: string,
    make: (rate: number) => Float32Array<ArrayBuffer>,
    t: number,
    gain: number,
    rate: number,
  ): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.#buffer(key, make);
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(strip);
    src.start(t);
  }

  #buffer(key: string, make: (rate: number) => Float32Array<ArrayBuffer>): AudioBuffer {
    let buffer = this.#cache.get(key);
    if (!buffer) {
      const data = make(this.ctx.sampleRate);
      buffer = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
      buffer.copyToChannel(data, 0);
      this.#cache.set(key, buffer);
    }
    return buffer;
  }

  #held(strip: AudioNode, v: Voice, hz: number, t: number, dur: number, gain: number): void {
    const end = t + dur + v.release;
    const attack = Math.min(v.attack, dur * 0.5);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(hz * v.from, t);
    f.frequency.linearRampToValueAtTime(hz * v.to, t + attack * 1.5);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.setValueAtTime(gain, t + dur * 0.8);
    g.gain.linearRampToValueAtTime(0, end);
    f.connect(g).connect(strip);
    const oscillators = v.detune.map((cents) => {
      const o = this.ctx.createOscillator();
      o.type = v.type;
      o.frequency.value = hz;
      o.detune.value = cents;
      o.connect(f);
      return o;
    });
    if (v.vibrato > 0 && dur > 0.3) {
      const lfo = this.ctx.createOscillator();
      const depth = this.ctx.createGain();
      lfo.frequency.value = 5.2;
      // Le vibrato entre apres l'attaque, comme sous les doigts d'un joueur.
      depth.gain.setValueAtTime(0, t + 0.15);
      depth.gain.linearRampToValueAtTime(v.vibrato, t + 0.4);
      lfo.connect(depth);
      for (const o of oscillators) {
        depth.connect(o.detune);
      }
      oscillators.push(lfo);
    }
    for (const o of oscillators) {
      o.start(t);
      o.stop(end + 0.02);
    }
  }
}
