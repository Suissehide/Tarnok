// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HOLD_MS, wireHold } from './hold';

describe('un bouton a maintenir', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('un clic bref ne fait rien ; tenir une seconde agit, une seule fois', () => {
    const b = document.createElement('button');
    const tenu = vi.fn();
    wireHold(b, tenu);
    b.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(HOLD_MS / 2);
    b.dispatchEvent(new Event('pointerup'));
    vi.advanceTimersByTime(HOLD_MS * 2);
    expect(tenu).not.toHaveBeenCalled();
    expect(b.style.getPropertyValue('--h')).toBe('0');

    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    vi.advanceTimersByTime(HOLD_MS * 3);
    expect(tenu).toHaveBeenCalledTimes(1);
  });
});
