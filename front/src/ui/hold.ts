/** Combien de temps tenir le bouton. */
export const HOLD_MS = 1000;

/**
 * Un bouton qui se MAINTIENT : quitter perd l'or de l'equipe, un faux
 * mouvement ne doit pas suffire. La jauge (`--h`) se remplit sous le doigt ;
 * relacher annule. Souris, tactile et clavier (Entree ou Espace).
 */
export function wireHold(button: HTMLButtonElement, onHeld: () => void): void {
  let timer: number | null = null;
  const paint = (v: number): void => button.style.setProperty('--h', `${v}`);
  const stop = (): void => {
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    paint(0);
  };
  const start = (): void => {
    if (timer !== null || button.disabled) {
      return;
    }
    const from = performance.now();
    timer = window.setInterval(() => {
      const k = (performance.now() - from) / HOLD_MS;
      paint(Math.min(1, k));
      if (k >= 1) {
        stop();
        onHeld();
      }
    }, 33);
  };
  button.addEventListener('pointerdown', start);
  for (const type of ['pointerup', 'pointerleave', 'pointercancel', 'blur', 'keyup'] as const) {
    button.addEventListener(type, stop);
  }
  button.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      start();
    }
  });
}
