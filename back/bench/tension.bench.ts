/**
 * Banc de la tension : la pression monte-t-elle, culmine-t-elle, puis
 * retombe-t-elle — et les pics grandissent-ils avec le temps de jeu ?
 *
 * Des robots mobiles (ils reculent devant la horde et vont chercher les orbes)
 * jouent le pipeline reel. Chaque seconde VIVANTE (hors gel, etalage et vote)
 * releve les ennemis a moins de `PRES` d'un joueur, les morts et les degats
 * recus. Le profil est cale sur l'arrivee de chaque boss : c'est le seul repere
 * qui survit a un changement de cycle.
 *
 * `JOUEURS=4`, `SECONDES=600`, `GRAINES=1-12`. `IMMORTEL=1` : les robots ne
 * meurent pas, et les degats recus mesurent la pression a toute heure ; sans
 * lui, on lit les durees de survie.
 *
 * ⚠️ Un robot n'esquive ni les coups de boss ni les tirs : comparer deux
 * reglages, ne pas lire une survie comme celle d'un joueur.
 *
 *   IMMORTEL=1 npm run bench:tension -w back
 */
import { TICK_HZ } from '@shared/constants';
import { VOTE_CHOICE } from '@shared/protocol';
import { makeRandom } from '@shared/random';

import { Room } from '../src/room';

const DT = 1 / TICK_HZ;
const JOUEURS = Number(process.env.JOUEURS ?? 1);
const SECONDES = Number(process.env.SECONDES ?? 600);
const IMMORTEL = process.env.IMMORTEL === '1';
const [G0 = 1, G1 = 12] = (process.env.GRAINES ?? '1-12').split('-').map(Number);
/** « A l'ecran », a peu pres. */
const PRES = 800;
/** Pas des profils, en secondes : une vague. */
const PAS = 6;
/** Fenetre autour de l'arrivee d'un boss, en secondes. */
const AVANT = 60;
const APRES = 72;

interface Releve {
  pres: number;
  morts: number;
  degats: number;
}

interface Run {
  releves: Releve[];
  /** Seconde vivante de l'arrivee de chaque boss. */
  boss: number[];
  /** Niveau a chaque minute. */
  niveaux: number[];
  /** Seconde vivante de la fin, `-1` si la run tient. */
  fin: number;
  tronquees: number;
  hordeMax: number;
}

function joue(graine: number): Run {
  const room = new Room(graine);
  const rng = makeRandom(graine ^ 0x7e45);
  const ids = Array.from({ length: JOUEURS }, (_, i) => i + 1);
  for (const id of ids) {
    room.join(id);
  }
  const orbes = new Map<number, { x: number; y: number }>();
  const run: Run = { releves: [], boss: [], niveaux: [], fin: -1, tronquees: 0, hordeMax: 0 };
  const bossVus = new Set<number>();
  let courant: Releve = { pres: 0, morts: 0, degats: 0 };
  let vivants = 0;

  for (let t = 1; vivants < SECONDES * TICK_HZ; t++) {
    const h = room.horde;
    const corps = new Map<number, { x: number; y: number }>();
    for (let i = 0; i < h.count; i++) {
      corps.set(h.entityIdAt(i), { x: h.x[i] ?? 0, y: h.y[i] ?? 0 });
    }
    const avant: number[] = [];
    for (const id of ids) {
      const p = room.positionOf(id);
      avant.push(room.hpOf(id));
      if (!p) {
        continue;
      }
      // Recul devant les corps proches, avec un pas de cote.
      let mx = 0;
      let my = 0;
      let cible = Number.POSITIVE_INFINITY;
      let ax = 0;
      let ay = 0;
      for (const c of corps.values()) {
        const dx = p.x - c.x;
        const dy = p.y - c.y;
        const d = Math.hypot(dx, dy) || 1;
        if (d < cible) {
          cible = d;
          ax = -dx / d;
          ay = -dy / d;
        }
        if (d < 260) {
          const w = (1 - d / 260) / d;
          mx += (dx - dy * 0.6) * w;
          my += (dy + dx * 0.6) * w;
        }
      }
      const n = Math.max(1, Math.hypot(mx, my));
      mx /= n;
      my /= n;
      // L'orbe le plus proche, puis le centre de l'ile pour ne pas finir au bord.
      let o: { x: number; y: number } | null = null;
      let od = 700;
      for (const c of orbes.values()) {
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < od) {
          od = d;
          o = c;
        }
      }
      const but = o ?? { x: 3520, y: 3520 };
      const bd = Math.hypot(but.x - p.x, but.y - p.y) || 1;
      const envie = o ? 0.6 : Math.min(0.5, bd / 3000);
      mx += ((but.x - p.x) / bd) * envie;
      my += ((but.y - p.y) / bd) * envie;
      room.applyInput(id, t, mx * 127, my * 127, ax * 127, ay * 127);
    }

    const gele = room.portalOpen;
    room.step(DT);
    for (const lot of room.drainDeaths()) {
      for (const id of lot.ids) {
        const c = corps.get(id);
        if (c) {
          orbes.set(id, c);
        }
        courant.morts++;
      }
    }
    for (const lot of room.drainPickups()) {
      for (const id of lot.ids) {
        orbes.delete(id);
      }
    }
    let etalage = false;
    for (const ouverture of room.drainDraftOpens()) {
      etalage = true;
      for (const id of ids) {
        room.setDraftToken(id, Math.floor(rng() * ouverture.cards.length));
      }
    }
    room.drainDraftResults();
    room.drainLevelUps();
    room.drainWaveOrders();
    if (room.portalOpen) {
      for (const id of ids) {
        room.setVote(id, VOTE_CHOICE.STAY);
      }
    }
    ids.forEach((id, i) => {
      const hp = room.hpOf(id);
      courant.degats += Math.max(0, (avant[i] ?? 0) - hp);
      if (IMMORTEL) {
        room.debugSetHp(id, room.maxHpOf(id));
      }
    });
    if (room.drainRunOver()) {
      run.fin = vivants / TICK_HZ;
      break;
    }
    if (gele || etalage) {
      continue;
    }
    vivants++;
    run.hordeMax = Math.max(run.hordeMax, h.count);
    const boss = room.bossEntityId;
    if (boss !== null && !bossVus.has(boss)) {
      bossVus.add(boss);
      run.boss.push(Math.floor(vivants / TICK_HZ));
    }
    if (vivants % TICK_HZ === 0) {
      for (let i = 0; i < h.count; i++) {
        for (const id of ids) {
          const p = room.positionOf(id);
          if (p && Math.hypot((h.x[i] ?? 0) - p.x, (h.y[i] ?? 0) - p.y) < PRES) {
            courant.pres++;
            break;
          }
        }
      }
      run.releves.push(courant);
      courant = { pres: 0, morts: 0, degats: 0 };
    }
    if (vivants % (60 * TICK_HZ) === 0) {
      run.niveaux.push(room.runFacts.level);
    }
  }
  run.tronquees = room.metrics.truncatedSpawns;
  return run;
}

const moyenne = (v: readonly number[]): number =>
  v.length > 0 ? v.reduce((a, b) => a + b, 0) / v.length : Number.NaN;
const arrondi = (v: number): number => Math.round(v * 10) / 10;

const runs: Run[] = [];
for (let g = G0; g <= G1; g++) {
  runs.push(joue(g));
}

if (process.env.JSON === '1') {
  console.log(JSON.stringify(runs));
} else {
  const profil = (debut: number, fin: number): Record<string, unknown>[] => {
    const lignes: Record<string, unknown>[] = [];
    for (let s = -AVANT; s < APRES; s += PAS) {
      const v = runs.flatMap((r) =>
        r.boss
          .filter((b) => b >= debut && b < fin)
          .flatMap((b) => r.releves.slice(Math.max(0, b + s), Math.max(0, b + s + PAS))),
      );
      lignes.push({
        's autour du boss': s,
        'ennemis proches': arrondi(moyenne(v.map((x) => x.pres))),
        'morts/s': arrondi(moyenne(v.map((x) => x.morts))),
        'degats/s': arrondi(moyenne(v.map((x) => x.degats))),
      });
    }
    return lignes;
  };
  console.log(`Tension — ${JOUEURS} joueur(s), ${runs.length} graines, ${SECONDES} s`);
  console.log('Premier boss :');
  console.table(profil(0, 60));
  console.log('Boss suivants :');
  console.table(profil(60, SECONDES));
  const minutes = Array.from({ length: Math.ceil(SECONDES / 60) }, (_, m) => {
    const parRun = runs.map((r) => r.releves.slice(m * 60, (m + 1) * 60)).filter((v) => v.length);
    return {
      minute: m + 1,
      'niveau a la fin': arrondi(moyenne(runs.flatMap((r) => r.niveaux.slice(m, m + 1)))),
      'proches, moyenne': arrondi(moyenne(parRun.flat().map((x) => x.pres))),
      'proches, pic': arrondi(moyenne(parRun.map((v) => Math.max(...v.map((x) => x.pres))))),
      'proches, creux': arrondi(moyenne(parRun.map((v) => Math.min(...v.map((x) => x.pres))))),
      'morts/s': arrondi(moyenne(parRun.flat().map((x) => x.morts))),
      'degats/s': arrondi(moyenne(parRun.flat().map((x) => x.degats))),
    };
  });
  console.table(minutes);
  const fins = runs.map((r) => (r.fin < 0 ? SECONDES : r.fin)).sort((a, b) => a - b);
  console.log(
    `-> survie mediane ${Math.round(fins[Math.floor(fins.length / 2)] ?? 0)} s ; ` +
      `horde max ${Math.max(...runs.map((r) => r.hordeMax))} ; ` +
      `ordres tronques ${runs.reduce((n, r) => n + r.tronquees, 0)}`,
  );
}
