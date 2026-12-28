import { CLOSE_CODES } from '@shared/protocol';
import { describe, expect, it } from 'vitest';

import { refusalFor } from './refusal';

describe('la page de refus du salon', () => {
  it('chaque refus a son titre, et le salon introuvable rappelle le code tape', () => {
    expect(refusalFor(CLOSE_CODES.UNKNOWN_ROOM, 'ABCD').title).toBe('Salon introuvable');
    expect(refusalFor(CLOSE_CODES.UNKNOWN_ROOM, 'ABCD').text).toContain('ABCD');
    expect(refusalFor(CLOSE_CODES.ROOM_FULL, 'ABCD').title).toBe('Salon plein');
    expect(refusalFor(CLOSE_CODES.ROOM_CLOSED, 'ABCD').title).toBe('Salon fermé');
  });

  it('une fermeture sans motif connu se dit comme une coupure', () => {
    expect(refusalFor(undefined, 'ABCD').title).toBe('Connexion perdue');
    expect(refusalFor(1006, 'ABCD').title).toBe('Connexion perdue');
  });
});
