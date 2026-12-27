import { elementOf } from '@shared/elements';

import { iconImg } from './icons';

/** « vif-argent » -> « Vif-argent » : le nom de la table, capitalise. */
export function elementLabel(elementId: number): string {
  const name = elementOf(elementId).name;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** L'icone dans un `<span class="element-badge">`, nom de l'element en infobulle. */
export function elementBadge(elementId: number, size = 28): HTMLElement {
  const badge = document.createElement('span');
  badge.className = 'element-badge';
  badge.title = elementLabel(elementId);
  badge.dataset.element = String(elementId);
  badge.append(iconImg(`el-${elementId}`, size, elementLabel(elementId)));
  return badge;
}
