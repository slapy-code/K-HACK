# CLAUDE.md — Bot Kahoot

*Révision : 15/12/2026*

## Sommaire
1. [Contexte](#contexte)
2. [Architecture](#architecture)
3. [Constats techniques vérifiés](#constats-techniques-vérifiés)
4. [Décisions](#décisions)
5. [État actuel](#état-actuel)

## Contexte
Site perso pour envoyer des bots dans des parties Kahoot entre amis. Depuis le 15/12/2026, le site sait aussi retrouver le quiz (et son lien `create.kahoot.it/details/<uuid>`) à partir du seul PIN et du titre lu sur l'écran de l'hôte.

## Architecture
- `index.html` (GitHub Pages) déclenche `bot.yml` via l'API GitHub (`workflow_dispatch`) et relit l'état publié dans un *check run* toutes les 4 s.
- `bot.js` (Actions, Node 22, `kahoot.js-latest` 1.0.9) fait jouer les bots.
- `finder.js` : identification automatique.
  1. **Lobby** : recherche publique avec le titre (2 × 100 résultats) et préchargement de 60 détails.
  2. **QuizStart** : comparaison de `quizQuestionAnswers` avec l'empreinte des candidats. Classement instantané ; recherche élargie si rien n'atteint 85 %.
  3. **Partie** : élimination des ex aequo par le texte des questions, par `correctChoices` (QuestionEnd), sinon par le verdict de la réponse du bot. Le quiz utilisé est corrigé à chaud.
- Statut v4 : `quiz` (avec `url`, `auto`, `score`, `ambiguous`), `search`, `candidates`, `mode`.

## Constats techniques vérifiés
- Aucune API ne donne PIN → UUID ; le titre n'est pas envoyé aux joueurs en live.
- `QuizStart` → `quizQuestionAnswers` ; `QuestionEnd` → `correctChoices`, `pointsData.lastGameBlockIndex`.
- Recherche et détail `create.kahoot.it/rest/kahoots/…` : sans compte, mais **sans CORS** → impossible depuis la page, tout se fait dans l'Action.
- `card.number_of_questions` compte aussi les slides de contenu.

## Décisions
| Date | Décision | Pourquoi |
|---|---|---|
| 15/12/2026 | Identification dans `bot.js` (Action), pas dans la page | Pas de CORS côté Kahoot |
| 15/12/2026 | Recherche et préchargement pendant le lobby | Le classement à QuizStart est instantané, prêt avant la 1re question |
| 15/12/2026 | Mots-clés hors score (départage seulement) | Des mots-clés approximatifs faisaient reculer le bon quiz |
| 15/12/2026 | Seuil de confiance 85 % ; en dessous, les bots répondent au hasard | Mieux vaut le hasard qu'un mauvais quiz suivi « avec certitude » |
| 15/12/2026 | Mode `find` = 1 observateur sans réponse, départ dès identification | Besoin initial : obtenir juste le lien |
| 15/12/2026 | Prototype autonome « kahoot-pin-finder » (serveur Node) abandonné au profit de l'intégration | Un seul outil, hébergement gratuit déjà en place |

## État actuel
- 8/8 scénarios bout-en-bout OK (faux serveur Kahoot + vraies API de recherche), dont deux quiz Harry Potter de même empreinte départagés en cours de partie.
- **Pas encore testé sur une vraie partie live** : voir BACKLOG P0.
