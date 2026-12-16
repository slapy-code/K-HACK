# BACKLOG — Bot Kahoot

*Révision : 15/12/2026*

## Sommaire
1. [P0 — Tout de suite](#p0--tout-de-suite)
2. [P1 — Ensuite](#p1--ensuite)
3. [P2 — Plus tard](#p2--plus-tard)

## P0 — Tout de suite
- [ ] **Test live réel du mode automatique** : héberger un kahoot public, onglet « Un autre anime », taper son titre, envoyer 1 bot, lancer la partie. Dans le log de l'exécution GitHub, vérifier :
  - la ligne `Quiz identifié : …` ;
  - `status.debug.quizStart` : `quizQuestionAnswers` contient-il les slides de contenu (0) ?
  - `status.debug.questionEnd` : `correctChoices` est-il présent pour une question à réponse unique ?
- [ ] Tester « Trouver seulement le lien » : l'observateur doit repartir après identification. Vérifier aussi si `correctChoices` arrive **sans** réponse envoyée (sinon, en cas d'ex aequo, le mode find attend 3 questions).

## P1 — Ensuite
- [ ] Si `correctChoices` n'arrive jamais sans réponse : faire répondre l'observateur au hasard en mode find pour profiter du verdict.
- [ ] Afficher dans la page le temps de démarrage restant de l'Action (évite d'envoyer trop tard).

## P2 — Plus tard
- [ ] Mémoriser les quiz déjà identifiés (titre → UUID) pour les parties suivantes.
- [ ] Gérer les quiz privés partagés par lien (impossible aujourd'hui via la recherche publique).
