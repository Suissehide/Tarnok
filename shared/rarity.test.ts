import { describe, expect, it } from 'vitest';

import { makeRandom } from './random';
import {
  CHEST_RARITY_FLOOR,
  EVENT_RARITY_FLOOR,
  multiplierOf,
  normalizeRarity,
  RARITY,
  RARITY_MULTIPLIERS,
  RARITY_WEIGHTS,
  rollRarity,
} from './rarity';

describe('etape 10 : la rarete', () => {
  it('quatre raretes, dans l ordre du fil, x1 x2 x1 x1, a 74 / 20 / 4,5 / 1,5', () => {
    expect(RARITY).toEqual({ COMMUNE: 0, RARE: 1, EPIQUE: 2, LEGENDAIRE: 3 });
    expect(RARITY_MULTIPLIERS).toEqual([1, 2, 1, 1]);
    expect(RARITY_WEIGHTS).toEqual([74, 20, 4.5, 1.5]);
  });

  it('sur un rng scripte, chaque rarete sort', () => {
    expect(rollRarity(() => 0)).toBe(RARITY.COMMUNE);
    expect(rollRarity(() => 0.5)).toBe(RARITY.COMMUNE);
    expect(rollRarity(() => 0.9)).toBe(RARITY.RARE);
    expect(rollRarity(() => 0.99)).toBe(RARITY.LEGENDAIRE);
    expect(rollRarity(() => 0.999_999)).toBe(RARITY.LEGENDAIRE);
  });

  it('suit les poids sur un grand nombre de tirages', () => {
    const rng = makeRandom(0x10_0a_0001);
    const vus = [0, 0, 0, 0];
    const N = 50_000;
    for (let i = 0; i < N; i++) {
      const r = rollRarity(rng);
      vus[r] = (vus[r] ?? 0) + 1;
    }
    expect((vus[0] ?? 0) / N).toBeCloseTo(0.74, 1);
    expect((vus[1] ?? 0) / N).toBeCloseTo(0.2, 1);
    expect((vus[2] ?? 0) / N).toBeGreaterThan(0.03);
    expect((vus[2] ?? 0) / N).toBeLessThan(0.06);
  });

  /** ⚠️ 3 n'est pas hors table (c'est LEGENDAIRE) : la sonde hors table est 200. */
  it('une rarete absente ou hors table se lit commune, x1', () => {
    expect(normalizeRarity(undefined)).toBe(RARITY.COMMUNE);
    expect(normalizeRarity(200)).toBe(RARITY.COMMUNE);
    expect(normalizeRarity(-1)).toBe(RARITY.COMMUNE);
    expect(normalizeRarity(RARITY.RARE)).toBe(RARITY.RARE);
    expect(multiplierOf(undefined)).toBe(1);
    expect(multiplierOf(200)).toBe(1);
    expect(multiplierOf(RARITY.RARE)).toBe(2);
    expect(multiplierOf(RARITY.LEGENDAIRE)).toBe(1);
  });
});

describe('etape 11 : le plancher de rarete', () => {
  it('le coffre est au plancher rare', () => {
    expect(CHEST_RARITY_FLOOR).toBe(RARITY.RARE);
  });

  /**
   * ⚠️ Ce test garde que le tirage reste reproductible (meme graine, meme rng,
   * meme code -> meme suite), pas que cette suite particuliere est
   * intemporelle : changer les poids change la suite, et il faut la relever.
   */
  it('sans plancher, le rng donne une suite reproductible (relevee le 28/12/2026)', () => {
    const r = makeRandom(0x11_0a_0001);
    expect(Array.from({ length: 40 }, () => rollRarity(r))).toEqual([
      0, 0, 0, 0, 1, 0, 3, 0, 1, 0, 2, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 1, 0, 0, 0, 0, 0,
    ]);
  });

  /**
   * Au plancher rare, le tirage renormalise sur TROIS paliers
   * (rare/epique/legendaire = 20/4,5/1,5 = 26). Frontieres : rare en dessous de
   * 20/26 ≈ 0,7692, epique en dessous de 24,5/26 ≈ 0,9423, legendaire au-dela.
   */
  it('au plancher rare, sur un rng scripte : rare, puis epique, puis legendaire', () => {
    expect(rollRarity(() => 0, RARITY.RARE)).toBe(RARITY.RARE);
    expect(rollRarity(() => 0.76, RARITY.RARE)).toBe(RARITY.RARE);
    expect(rollRarity(() => 0.78, RARITY.RARE)).toBe(RARITY.EPIQUE);
    expect(rollRarity(() => 0.95, RARITY.RARE)).toBe(RARITY.LEGENDAIRE);
    expect(rollRarity(() => 0.999_999, RARITY.RARE)).toBe(RARITY.LEGENDAIRE);
  });

  it('au plancher rare, jamais commune, epique et legendaire visibles', () => {
    const rng = makeRandom(0x11_0a_0002);
    const vus = [0, 0, 0, 0];
    const N = 50_000;
    for (let i = 0; i < N; i++) {
      const r = rollRarity(rng, CHEST_RARITY_FLOOR);
      vus[r] = (vus[r] ?? 0) + 1;
    }
    expect(vus[RARITY.COMMUNE]).toBe(0);
    expect((vus[RARITY.RARE] ?? 0) / N).toBeCloseTo(20 / 26, 1);
    expect((vus[RARITY.EPIQUE] ?? 0) / N).toBeCloseTo(4.5 / 26, 1);
    expect((vus[RARITY.LEGENDAIRE] ?? 0) / N).toBeCloseTo(1.5 / 26, 1);
  });
});

describe('etape 13 : quatre paliers', () => {
  it('epique s intercale, legendaire monte a 3', () => {
    expect(RARITY.EPIQUE).toBe(2);
    expect(RARITY.LEGENDAIRE).toBe(3);
  });

  /**
   * ⚠️ Les deux paliers hauts valent 1 : une carte de REGLE ne se multiplie
   * jamais. C'est la table qui le dit, pas un cas particulier dans `cards.ts`.
   */
  it('seule la rare multiplie', () => {
    expect(RARITY_MULTIPLIERS).toEqual([1, 2, 1, 1]);
    expect(multiplierOf(RARITY.EPIQUE)).toBe(1);
    expect(multiplierOf(RARITY.LEGENDAIRE)).toBe(1);
  });

  it('les poids couvrent les quatre paliers et somment a 100', () => {
    expect(RARITY_WEIGHTS).toHaveLength(4);
    expect(RARITY_WEIGHTS.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('normalise ramene un octet hors table a commune, 3 compris desormais', () => {
    expect(normalizeRarity(3)).toBe(RARITY.LEGENDAIRE);
    expect(normalizeRarity(4)).toBe(RARITY.COMMUNE);
    expect(normalizeRarity(undefined)).toBe(RARITY.COMMUNE);
  });

  it('tire les quatre paliers a leurs poids', () => {
    const rng = makeRandom(0x13_0a_0001);
    const vus = [0, 0, 0, 0];
    const N = 100_000;
    for (let i = 0; i < N; i++) {
      const r = rollRarity(rng);
      vus[r] = (vus[r] ?? 0) + 1;
    }
    expect((vus[RARITY.COMMUNE] ?? 0) / N).toBeCloseTo(0.74, 2);
    expect((vus[RARITY.RARE] ?? 0) / N).toBeCloseTo(0.2, 2);
    expect((vus[RARITY.EPIQUE] ?? 0) / N).toBeCloseTo(0.045, 2);
    expect((vus[RARITY.LEGENDAIRE] ?? 0) / N).toBeCloseTo(0.015, 2);
  });

  /** Le plancher du coffre renormalise sur {20, 4,5, 1,5} = 26. */
  it('au plancher du coffre : 77 % rare, 17 % epique, 6 % legendaire', () => {
    const rng = makeRandom(0x13_0a_0002);
    const vus = [0, 0, 0, 0];
    const N = 100_000;
    for (let i = 0; i < N; i++) {
      const r = rollRarity(rng, CHEST_RARITY_FLOOR);
      vus[r] = (vus[r] ?? 0) + 1;
    }
    expect(vus[RARITY.COMMUNE]).toBe(0);
    expect((vus[RARITY.RARE] ?? 0) / N).toBeCloseTo(20 / 26, 2);
    expect((vus[RARITY.EPIQUE] ?? 0) / N).toBeCloseTo(4.5 / 26, 2);
    expect((vus[RARITY.LEGENDAIRE] ?? 0) / N).toBeCloseTo(1.5 / 26, 2);
  });
});

describe('etape 14 : le plancher d un evenement', () => {
  it('est epique', () => {
    expect(EVENT_RARITY_FLOOR).toBe(RARITY.EPIQUE);
  });

  /** {6, 2} renormalise : epique sous 6/8 = 0,75, legendaire au-dela. */
  it('frontiere : epique sous 0,75, legendaire au-dela', () => {
    expect(rollRarity(() => 0, EVENT_RARITY_FLOOR)).toBe(RARITY.EPIQUE);
    expect(rollRarity(() => 0.74, EVENT_RARITY_FLOOR)).toBe(RARITY.EPIQUE);
    expect(rollRarity(() => 0.76, EVENT_RARITY_FLOOR)).toBe(RARITY.LEGENDAIRE);
    expect(rollRarity(() => 0.999_999, EVENT_RARITY_FLOOR)).toBe(RARITY.LEGENDAIRE);
  });

  it('ne rend qu epique ou legendaire, a 75 / 25, sur 50 000 tirages', () => {
    const rng = makeRandom(0x14_0a_0001);
    const vus = [0, 0, 0, 0];
    const N = 50_000;
    for (let i = 0; i < N; i++) {
      const r = rollRarity(rng, EVENT_RARITY_FLOOR);
      vus[r] = (vus[r] ?? 0) + 1;
    }
    expect(vus[RARITY.COMMUNE]).toBe(0);
    expect(vus[RARITY.RARE]).toBe(0);
    expect((vus[RARITY.EPIQUE] ?? 0) / N).toBeCloseTo(0.75, 1);
    expect((vus[RARITY.LEGENDAIRE] ?? 0) / N).toBeCloseTo(0.25, 1);
  });

  it('consomme UN seul rng() par tirage, comme tout plancher', () => {
    let appels = 0;
    rollRarity(() => {
      appels++;
      return 0.5;
    }, EVENT_RARITY_FLOOR);
    expect(appels).toBe(1);
  });
});
