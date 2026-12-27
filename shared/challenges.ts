import { CLASSES } from './classes';
import { TICK_HZ } from './constants';

/**
 * Ce qu'un compte garde de ses runs : ses records (`best*`, le meilleur d'UNE
 * run) et ses totaux. Les defis n'ont aucun stockage a eux : chacun est un
 * seuil sur l'un de ces nombres.
 *
 * ⚠️ **Les noms sont ceux des colonnes de `AccountStats`** (`schema.prisma`).
 */
export interface AccountStats {
  runs: number;
  extractions: number;
  kills: number;
  bestTicks: number;
  bestLevel: number;
  bestKills: number;
  bestBosses: number;
  /** La cagnotte d'une extraction, multiplicateur compris, sans le bonus « Fortune ». */
  bestGold: number;
  /** Couples d'elements DIFFERENTS qui ont reagi dans une meme run. */
  bestPairs: number;
  /** Reactions entre les elements de DEUX joueurs dans une meme run. */
  bestShared: number;
  /** Portails refuses avant une extraction reussie. */
  bestStays: number;
  /** Taille de la plus grande equipe extraite. */
  bestTeam: number;
  /** Un bit par classe (`1 << classId`) avec laquelle ce compte s'est extrait. */
  classes: number;
}

export const STATS_ZERO: Readonly<AccountStats> = Object.freeze({
  runs: 0,
  extractions: 0,
  kills: 0,
  bestTicks: 0,
  bestLevel: 0,
  bestKills: 0,
  bestBosses: 0,
  bestGold: 0,
  bestPairs: 0,
  bestShared: 0,
  bestStays: 0,
  bestTeam: 0,
  classes: 0,
});

/** Le bilan d'une run finie, vu du salon : les memes chiffres pour toute l'equipe. */
export interface RunFacts {
  ticks: number;
  level: number;
  kills: number;
  bosses: number;
  /** L'or acquis : `0` apres un effacement. */
  gold: number;
  extracted: boolean;
  pairs: number;
  shared: number;
  stays: number;
  players: number;
}

/** Les chiffres d'un compte apres cette run, jouee avec `classId`. Pure. */
export function foldRun(s: AccountStats, run: RunFacts, classId: number): AccountStats {
  const out: AccountStats = {
    ...s,
    runs: s.runs + 1,
    kills: s.kills + run.kills,
    bestTicks: Math.max(s.bestTicks, run.ticks),
    bestLevel: Math.max(s.bestLevel, run.level),
    bestKills: Math.max(s.bestKills, run.kills),
    bestBosses: Math.max(s.bestBosses, run.bosses),
    bestPairs: Math.max(s.bestPairs, run.pairs),
    bestShared: Math.max(s.bestShared, run.shared),
  };
  if (run.extracted) {
    out.extractions = s.extractions + 1;
    out.bestGold = Math.max(s.bestGold, run.gold);
    out.bestStays = Math.max(s.bestStays, run.stays);
    out.bestTeam = Math.max(s.bestTeam, run.players);
    out.classes = s.classes | (1 << classId);
  }
  return out;
}

export interface Challenge {
  id: string;
  label: string;
  text: string;
  target: number;
  /** L'or verse UNE fois, a la run qui franchit le seuil. */
  gold: number;
  progress: (s: AccountStats) => number;
  /** Vrai si `progress` et `target` sont des ticks, a afficher en `m:ss`. */
  time?: boolean;
}

const classesPlayed = (s: AccountStats): number =>
  CLASSES.filter((c) => (s.classes >> c.id) & 1).length;

/**
 * ⚠️ **Seuils et primes sont des REGLAGES DE JEU**, a confronter au playtest,
 * comme les prix de la boutique.
 *
 * ponytail: rien ne memorise qu'une prime a ete versee, elle part au
 * franchissement du seuil. Relever le seuil d'un defi deja en service la
 * paierait donc une seconde fois : creer un nouveau defi a la place, ou une
 * table des defis accomplis le jour ou il faut vraiment en retoucher un.
 */
export const CHALLENGES: readonly Challenge[] = Object.freeze([
  {
    id: 'premier-butin',
    label: 'Premier butin',
    text: 'Partir une fois avec l’or.',
    target: 1,
    gold: 100,
    progress: (s) => s.extractions,
  },
  {
    id: 'habitues',
    label: 'Habitués du portail',
    text: 'Partir dix fois avec l’or.',
    target: 10,
    gold: 400,
    progress: (s) => s.extractions,
  },
  {
    id: 'tenir',
    label: 'Tenir l’île',
    text: 'Survivre dix minutes en une partie.',
    target: 10 * 60 * TICK_HZ,
    gold: 300,
    progress: (s) => s.bestTicks,
    time: true,
  },
  {
    id: 'faucheurs',
    label: 'Faucheurs',
    text: 'Abattre 5 000 ennemis en une partie.',
    target: 5000,
    gold: 300,
    progress: (s) => s.bestKills,
  },
  {
    id: 'tueurs-de-boss',
    label: 'Tueurs de boss',
    text: 'Abattre cinq boss en une partie.',
    target: 5,
    gold: 400,
    progress: (s) => s.bestBosses,
  },
  {
    id: 'gros-lot',
    label: 'Le gros lot',
    text: 'Partir avec 2 000 or d’un coup.',
    target: 2000,
    gold: 500,
    progress: (s) => s.bestGold,
  },
  {
    id: 'encore-une-vague',
    label: 'Encore une vague',
    text: 'Rester à trois portails, puis partir avec l’or.',
    target: 3,
    gold: 500,
    progress: (s) => s.bestStays,
  },
  {
    id: 'main-dans-la-main',
    label: 'Main dans la main',
    text: 'Déclencher 100 réactions entre deux joueurs en une partie.',
    target: 100,
    gold: 300,
    progress: (s) => s.bestShared,
  },
  {
    id: 'alchimistes',
    label: 'Alchimistes',
    text: 'Déclencher dix réactions différentes en une partie.',
    target: 10,
    gold: 400,
    progress: (s) => s.bestPairs,
  },
  {
    id: 'grand-tableau',
    label: 'Le grand tableau',
    text: 'Déclencher les quinze réactions en une partie.',
    target: 15,
    gold: 800,
    progress: (s) => s.bestPairs,
  },
  {
    id: 'au-complet',
    label: 'Au complet',
    text: 'Partir avec l’or à quatre joueurs.',
    target: 4,
    gold: 300,
    progress: (s) => s.bestTeam,
  },
  {
    id: 'quatre-metiers',
    label: 'Quatre métiers',
    text: 'Partir avec l’or avec chacune des quatre classes.',
    target: CLASSES.length,
    gold: 600,
    progress: classesPlayed,
  },
]);

export const isDone = (c: Challenge, s: AccountStats): boolean => c.progress(s) >= c.target;

/** Les defis franchis entre deux etats d'un compte. */
export function newlyDone(before: AccountStats, after: AccountStats): Challenge[] {
  return CHALLENGES.filter((c) => !isDone(c, before) && isDone(c, after));
}
