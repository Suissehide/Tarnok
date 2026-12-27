# Défis et records : règles et résultats

**Demande :** Léo, 26 décembre 2026 — « Ajoute des défis et records ». Les choix ci-dessous sont
des propositions, à corriger après une run.

⚠️ **Ce document est ouvert.** Le §4 attend la run de l'auteur.

## 1. Les règles

- **Par compte, sur des faits d'équipe.** Comme l'or : chaque joueur encore connecté (ou en grâce)
  à la fin de la run reçoit le bilan entier de l'équipe, même arrivé en cours de route.
- **Records** (le meilleur d'une seule partie) : temps, niveau, ennemis abattus, boss abattus, or
  emporté (multiplicateur compris, sans « Fortune »). Plus les totaux du compte.
- **Douze défis**, chacun un seuil sur un de ces nombres (`shared/challenges.ts`). Une prime en or,
  versée une fois : 4 900 or au total. Quatre demandent de jouer à plusieurs ou d’accorder les
  éléments.
- **Aucun bonus de puissance** : les défis n'alimentent que la boutique.
- Le bilan de fin annonce les défis accomplis et les records battus. Pas de record annoncé sur la
  toute première partie d'un compte : tous le seraient.

## 2. Comment

- `Room#runFacts` fait le bilan ; `Session` appelle `settleRun` là où elle verse déjà l'or.
- `recordRun` lit, replie (`foldRun`), écrit et verse la prime dans une transaction, sous
  `FOR UPDATE` du compte : deux onglets qui finissent ensemble ne perdent rien et ne paient pas
  deux fois.
- **Rien sur le fil de jeu.** Le client lit `GET /accounts/me/stats` au chargement puis à
  `RUN_OVER`, et compare. La route attend l'écriture en vol, donc la réponse compte déjà la run.
- Rien ne mémorise qu'une prime est versée : elle part au franchissement. **Relever le seuil d'un
  défi en service le paierait une seconde fois** ; en créer un autre à la place.
- La table `AccountStats` est à part : sans sa migration, le jeu, l'or et la boutique marchent,
  l'écran dit « Records indisponibles ».

## 3. Les seuils

Réglés sur une simulation de 11 minutes à 1, 2 et 4 joueurs invincibles qui tournent en rond (une
graine chacune, donc un ordre de grandeur) : 5 000 abattus entre 5 et 8 minutes, 8 boss entre 7 et
10 minutes à plusieurs, et de 49 à 292 réactions entre deux joueurs. Un premier seuil de 300
réactions a été ramené à 100, et celui de dix boss à huit. Il est passé à cinq
quand les boss se sont espacés (un toutes les 102 s en moyenne, contre 30) : le cinquième arrive vers
7 min 40.

## 4. Vérification manuelle — ouverte

1. Les seuils et les primes : trop faciles, trop longs ?
2. S'extraire à plusieurs : chacun voit ses défis et ses records au bilan.
3. La lisibilité du cadre des annonces, en haut à gauche du bilan, quand beaucoup tombent d'un coup.
