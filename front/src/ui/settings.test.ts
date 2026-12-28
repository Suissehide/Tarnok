import { describe, expect, it } from 'vitest';

import {
  CONTROLS,
  DEFAULT_SETTINGS,
  loadName,
  loadPick,
  loadSettings,
  saveName,
  savePick,
  saveSettings,
} from './settings';

/** Un stockage en memoire, a la place de `localStorage`. */
function memoire(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      m.set(k, v);
    },
  } as unknown as Storage;
}

describe('les options gardees dans le navigateur', () => {
  it('rend les valeurs par defaut sans rien de garde', () => {
    expect(loadSettings(memoire())).toEqual(DEFAULT_SETTINGS);
  });

  it('relit ce qui a ete garde', () => {
    const s = memoire();
    const gardees = {
      combosOpen: true,
      minimap: false,
      minimapScale: 130,
      shake: false,
      flashes: false,
      damage: false,
      uiScale: 90,
      margin: 5,
      master: 30,
      music: 0,
      sfx: 100,
    };
    expect(saveSettings(gardees, s)).toBe(true);
    expect(loadSettings(s)).toEqual(gardees);
  });

  it('ignore un contenu abime ou d un mauvais type, valeur par valeur', () => {
    const s = memoire();
    s.setItem('tarnok.settings', '{pas du json');
    expect(loadSettings(s)).toEqual(DEFAULT_SETTINGS);
    s.setItem('tarnok.settings', JSON.stringify({ combosOpen: 'oui', minimap: false }));
    expect(loadSettings(s)).toEqual({ ...DEFAULT_SETTINGS, minimap: false });
  });

  it('borne un volume a [0, 100] et ignore une valeur qui n en est pas une', () => {
    const s = memoire();
    s.setItem('tarnok.settings', JSON.stringify({ master: 250, music: -4, sfx: 'fort' }));
    expect(loadSettings(s)).toMatchObject({ master: 100, music: 0, sfx: DEFAULT_SETTINGS.sfx });
  });

  it('borne la taille de l interface et la marge de l ecran', () => {
    const s = memoire();
    s.setItem('tarnok.settings', JSON.stringify({ uiScale: 400, margin: -2 }));
    expect(loadSettings(s)).toMatchObject({ uiScale: 115, margin: 0 });
    s.setItem('tarnok.settings', JSON.stringify({ minimapScale: 900 }));
    expect(loadSettings(s).minimapScale).toBe(150);
  });

  it('survit a un stockage qui leve ou qui manque', () => {
    const casse = {
      getItem: () => {
        throw new Error('bloque');
      },
      setItem: () => {
        throw new Error('bloque');
      },
    };
    expect(loadSettings(casse)).toEqual(DEFAULT_SETTINGS);
    expect(saveSettings(DEFAULT_SETTINGS, casse)).toBe(false);
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(saveSettings(DEFAULT_SETTINGS, null)).toBe(false);
  });

  it('liste les touches du jeu', () => {
    expect(CONTROLS.flatMap((c) => c.keys)).toContain('Espace');
  });
});

describe('le dernier choix de salle d attente', () => {
  it('relit la classe et l arme gardees, et ignore un contenu abime', () => {
    const s = memoire();
    expect(loadPick(s)).toBeNull();
    savePick(3, 2, s);
    expect(loadPick(s)).toEqual({ weaponId: 3, classId: 2 });
    s.setItem('tarnok.pick', '{"weaponId":"x"');
    expect(loadPick(s)).toBeNull();
  });
});

describe('le pseudo garde', () => {
  it('relit le nom garde, vide sans rien, et survit a un stockage qui leve', () => {
    const s = memoire();
    expect(loadName(s)).toBe('');
    saveName('Léo', s);
    expect(loadName(s)).toBe('Léo');
    const casse = {
      getItem: () => {
        throw new Error('non');
      },
      setItem: () => {
        throw new Error('non');
      },
    };
    expect(() => saveName('x', casse)).not.toThrow();
    expect(loadName(casse)).toBe('');
    expect(loadName(null)).toBe('');
  });
});
