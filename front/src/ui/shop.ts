import { priceOf, SHOP_ITEMS, type ShopItem } from '@shared/shop';

import { bonusIcon, iconImg } from './icons';
import { formatGold } from './portal';
import { keepFocus } from './room';

/**
 * La boutique du lobby.
 *
 * ⚠️ **L'etalage montre TOUT** : un article trop cher ou au palier maximum
 * reste dans la liste, grise, plutot que retire — on voit ce qu'on pourra
 * debloquer plus tard.
 *
 * ⚠️ **Aucun slot d'arme n'est vendu** : `SHOP_ITEMS` n'a pas de nature pour
 * ca, et cette boutique ne fait qu'afficher le catalogue.
 */

/** L'etat d'un compte, tel que la boutique en a besoin pour decider ce qui est grise. */
export interface EtatBoutique {
  /**
   * ⚠️ **`bigint`, jamais `number`.** L'or arrive en TEXTE sur le fil : un
   * nombre JSON perdrait la precision au-dela de 2^53, la colonne tient
   * jusqu'a 2^63. Convertir en `number` ici referait la meme perte.
   */
  gold: bigint;
  /** Palier atteint par article possede — absent si rien n'a encore ete achete. */
  purchases: Record<string, number>;
}

/** Ce joueur peut-il acheter le palier suivant de cet article ? */
export function achetable(item: ShopItem, etat: EtatBoutique): boolean {
  const palier = (etat.purchases[item.id] ?? 0) + 1;
  if (palier > item.levels) {
    return false;
  }
  return etat.gold >= BigInt(priceOf(item, palier));
}

/**
 * Le message d'un achat refuse, par code HTTP.
 *
 * ⚠️ **402 et 409 ne disent PAS la meme chose** : un 402 (solde insuffisant
 * ou palier maximum) demande de gagner plus d'or ; un 409 est un conflit
 * d'achat concurrent — rien n'a ete debite, il faut rafraichir et retenter.
 */
export function messageAchat(status: number): string {
  if (status === 402) {
    return 'Pas assez d’or, ou déjà au palier maximum.';
  }
  if (status === 409) {
    return 'Achat en conflit — réessayez.';
  }
  return 'Achat impossible.';
}

/**
 * L'effet d'un palier, dans l'unite que `Room` applique : les fractions en
 * pourcentage, les PV, px et PV/s en clair.
 */
export function effetLabel(item: ShopItem): string {
  const v = item.perLevel;
  switch (item.bonusKind) {
    case 'damage':
      return `+${Math.round(v * 100)} % dégâts`;
    case 'armor':
      return `−${Math.round(v * 100)} % dégâts subis`;
    case 'maxHp':
      return `+${v} PV max`;
    case 'regen':
      return `+${v.toLocaleString('fr-FR')} PV/s`;
    case 'speed':
      return `+${v} px/s`;
    case 'pickupRadius':
      return `+${v} px de ramassage`;
    case 'fireRate':
      return `−${Math.round(v * 100)} % recharge`;
    case 'xp':
      return `+${Math.round(v * 100)} % expérience`;
    case 'gold':
      return `+${Math.round(v * 100)} % d’or extrait`;
  }
}

/**
 * Peint l'etalage : une carte par article, son effet par palier, le palier
 * atteint, et un bouton de prix desactive quand `achetable` est faux.
 *
 * ⚠️ **Un achat est definitif : il se confirme.** Le premier clic arme le
 * bouton (« Confirmer ? »), le second achete. Un clic ailleurs ou un
 * repeint desarme.
 *
 * ⚠️ **`onBuy` rend une promesse : c'est la garde anti-double-clic.** Deux
 * `POST` rapides donneraient un 200 et un 409, et le joueur pourrait lire
 * « conflit » pour un achat reussi. Le bouton se desactive AVANT l'appel et
 * se reactive dans un `finally`, quelle que soit l'issue : un `then` de
 * succes seul laisserait un bouton mort apres un refus.
 */
export function renderShop(
  root: HTMLElement,
  etat: EtatBoutique,
  onBuy: (itemId: string) => Promise<void>,
): void {
  keepFocus(root, 'data-item-id', () =>
    root.replaceChildren(
      ...SHOP_ITEMS.map((item) => {
        const palierPossede = etat.purchases[item.id] ?? 0;
        const auMax = palierPossede >= item.levels;
        const peut = achetable(item, etat);
        const prix = auMax ? 0 : priceOf(item, palierPossede + 1);

        const card = document.createElement('div');
        card.className = 'fente shop-card shop-item';
        card.dataset.itemId = item.id;
        card.dataset.achetable = peut ? 'true' : 'false';

        const frame = document.createElement('span');
        frame.className = 'case';
        const img = document.createElement('img');
        img.src = bonusIcon(item.bonusKind);
        img.alt = '';
        img.width = 68;
        img.height = 68;
        frame.append(img);

        const label = document.createElement('h3');
        label.className = 'shop-card__name';
        label.textContent = item.label;

        const effet = document.createElement('p');
        effet.className = 'shop-card__effect';
        effet.textContent = `${effetLabel(item)} par palier`;

        // Une case par palier : le compte se voit, et se lit a l'oreille.
        const palier = document.createElement('div');
        palier.className = item.levels > 6 ? 'paliers paliers--long' : 'paliers';
        palier.setAttribute('role', 'img');
        palier.setAttribute('aria-label', `Palier ${palierPossede} sur ${item.levels}`);
        for (let i = 0; i < item.levels; i++) {
          const case_ = document.createElement('i');
          case_.classList.toggle('on', i < palierPossede);
          palier.append(case_);
        }

        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn shop-card__buy';
        button.disabled = !peut;
        const paint = (texte: string): void => {
          const face = document.createElement('span');
          face.append(texte);
          if (!auMax) {
            const montant = document.createElement('b');
            montant.className = 'num';
            montant.textContent = formatGold(prix);
            face.append(iconImg('bonus-gold', 34, 'or'), montant);
          }
          button.replaceChildren(face);
        };
        const repos = auMax ? 'Tous les paliers sont acquis' : `Palier ${palierPossede + 1}`;
        paint(repos);
        const desarme = (): void => {
          delete button.dataset.confirm;
          button.classList.remove('on');
          paint(repos);
        };
        button.addEventListener('blur', desarme);
        button.addEventListener('click', () => {
          if (button.dataset.confirm !== 'true') {
            button.dataset.confirm = 'true';
            button.classList.add('on');
            paint('Confirmer ?');
            return;
          }
          desarme();
          button.disabled = true;
          onBuy(item.id)
            .finally(() => {
              button.disabled = false;
            })
            .catch(() => {
              // L'appelant (`main.ts`, `onBuy`) affiche deja l'echec ; ce
              // `catch` n'existe que pour que la promesse rejetee ne remonte pas
              // en erreur non geree une fois le bouton reactive.
            });
        });

        const titre = document.createElement('div');
        titre.append(label, effet);
        const haut = document.createElement('div');
        haut.className = 'row shop-card__haut';
        haut.append(frame, titre);

        card.append(haut, palier, button);
        return card;
      }),
    ),
  );
}
