import { CLOSE_CODES } from '@shared/protocol';

/** Ce que dit la page qui remplace la salle d'attente quand on ne peut pas y etre. */
export interface Refusal {
  title: string;
  text: string;
}

/** Le motif d'une fermeture en salle d'attente ; sans code connu, une coupure. */
export function refusalFor(closeCode: number | undefined, roomCode: string): Refusal {
  switch (closeCode) {
    case CLOSE_CODES.UNKNOWN_ROOM:
      return {
        title: 'Salon introuvable',
        text: `Aucun salon ouvert ne porte le code ${roomCode}. Un salon se ferme dès que tout le monde l’a quitté.`,
      };
    case CLOSE_CODES.ROOM_FULL:
      return { title: 'Salon plein', text: `Il n’y a plus de place dans le salon ${roomCode}.` };
    case CLOSE_CODES.ROOM_CLOSED:
      return { title: 'Salon fermé', text: 'La partie est terminée ou tout le monde est parti.' };
    default:
      return { title: 'Connexion perdue', text: 'Le serveur ne répond plus.' };
  }
}
