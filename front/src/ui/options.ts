import { CONTROLS, type Settings } from './settings';

/**
 * L'ecran d'options : un brouillon que les bascules modifient,
 * et que seul « Appliquer » garde (`saveSettings`). Ce module peint ; il ne
 * garde rien lui-meme.
 */

/** Peint l'etat de chaque bascule : le bouton de la valeur courante est enfonce. */
export function paintToggles(root: HTMLElement, draft: Settings): void {
  for (const group of root.querySelectorAll<HTMLElement>('[data-setting]')) {
    const key = group.dataset.setting as keyof Settings;
    for (const b of group.querySelectorAll<HTMLButtonElement>('[data-value]')) {
      b.setAttribute('aria-pressed', String(b.dataset.value === String(draft[key])));
    }
  }
}

/** Peint les curseurs de volume et leur valeur. */
export function paintVolumes(root: HTMLElement, draft: Settings): void {
  for (const input of root.querySelectorAll<HTMLInputElement>('[data-volume]')) {
    const key = input.dataset.volume as 'master' | 'music' | 'sfx';
    input.value = String(draft[key]);
    const label = root.querySelector(`[data-volume-value="${key}"]`);
    if (label) {
      label.textContent = String(draft[key]);
    }
  }
}

/** L'unite de chaque curseur de lisibilite : des pour-cent, a la virgule francaise. */
const reglage = (v: number): string => `${v.toLocaleString('fr-FR')} %`;

/** Peint les curseurs de lisibilite (tailles, marge) et leur valeur. */
export function paintSliders(root: HTMLElement, draft: Settings): void {
  for (const input of root.querySelectorAll<HTMLInputElement>('[data-reglage]')) {
    const key = input.dataset.reglage as 'uiScale' | 'margin' | 'minimapScale';
    input.value = String(draft[key]);
    const label = root.querySelector(`[data-reglage-value="${key}"]`);
    if (label) {
      label.textContent = reglage(draft[key]);
    }
  }
}

/** Montre l'onglet `tab`, enfonce son bouton (le guide). */
export function showTab(root: HTMLElement, tab: string): void {
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
    b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
  }
  for (const p of root.querySelectorAll<HTMLElement>('[data-panel]')) {
    p.classList.toggle('hidden', p.dataset.panel !== tab);
  }
}

/** Remplit la liste des commandes. */
export function renderControls(list: HTMLElement): void {
  list.replaceChildren(
    ...CONTROLS.map(({ action, keys }) => {
      const li = document.createElement('li');
      li.className = 'lig';
      const label = document.createElement('span');
      label.textContent = action;
      const k = document.createElement('span');
      k.className = 'row touches';
      for (const key of keys) {
        const kbd = document.createElement('kbd');
        kbd.textContent = key;
        k.append(kbd);
      }
      li.append(label, k);
      return li;
    }),
  );
}

/**
 * Branche l'ecran : onglets, bascules, plein ecran. `onApply` recoit le
 * brouillon a garder ; `onBack` ferme sans garder.
 */
export function wireOptions(
  root: HTMLElement,
  current: () => Settings,
  onApply: (draft: Settings) => void,
  onBack: () => void,
  /** Le brouillon a entendre et voir tout de suite (volumes, tailles, marge) ; Retour rend l'ancien. */
  onPreview: (draft: Settings) => void = () => undefined,
): { open: () => void } {
  let draft: Settings = current();
  const list = root.querySelector<HTMLElement>('#options-controls');
  if (list) {
    renderControls(list);
  }
  for (const group of root.querySelectorAll<HTMLElement>('[data-setting]')) {
    const key = group.dataset.setting as keyof Settings;
    for (const b of group.querySelectorAll<HTMLButtonElement>('[data-value]')) {
      b.addEventListener('click', () => {
        draft = { ...draft, [key]: b.dataset.value === 'true' };
        paintToggles(root, draft);
      });
    }
  }
  for (const input of root.querySelectorAll<HTMLInputElement>('[data-volume]')) {
    const key = input.dataset.volume as 'master' | 'music' | 'sfx';
    input.addEventListener('input', () => {
      draft = { ...draft, [key]: Number(input.value) };
      paintVolumes(root, draft);
      onPreview(draft);
    });
  }
  for (const input of root.querySelectorAll<HTMLInputElement>('[data-reglage]')) {
    const key = input.dataset.reglage as 'uiScale' | 'margin' | 'minimapScale';
    input.addEventListener('input', () => {
      draft = { ...draft, [key]: Number(input.value) };
      paintSliders(root, draft);
      onPreview(draft);
    });
  }
  root.querySelector('#options-fullscreen')?.addEventListener('click', () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void document.documentElement.requestFullscreen?.();
    }
  });
  root.querySelector('#options-apply')?.addEventListener('click', () => onApply(draft));
  root.querySelector('#options-back')?.addEventListener('click', () => {
    onPreview(current());
    onBack();
  });
  return {
    open: () => {
      draft = current();
      paintToggles(root, draft);
      paintVolumes(root, draft);
      paintSliders(root, draft);
    },
  };
}
