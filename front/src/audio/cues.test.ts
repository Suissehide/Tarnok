import { describe, expect, it } from 'vitest';

import { scaleStep, vary } from './cues';

describe('les effets frequents varient', () => {
  it('jamais deux fois de suite la meme version, et toutes servent', () => {
    const list = ['a', 'b', 'c', 'd'];
    const heard = Array.from({ length: 400 }, () => vary(list));
    expect(heard.some((v, i) => v === heard[i - 1])).toBe(false);
    expect(new Set(heard).size).toBe(list.length);
  });

  it('les orbes montent la gamme puis la redescendent, sans buter sur la note haute', () => {
    expect(Array.from({ length: 9 }, (_, k) => scaleStep(k, 4))).toEqual([
      0, 1, 2, 3, 2, 1, 0, 1, 2,
    ]);
  });
});
