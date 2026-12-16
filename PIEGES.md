# PIÈGES — Bot Kahoot

*Révision : 15/12/2026*

## Sommaire
1. [Kahoot](#kahoot)
2. [GitHub Actions et page](#github-actions-et-page)
3. [Identification automatique](#identification-automatique)
4. [Tests](#tests)

## Kahoot
- Le PIN identifie une session, pas le quiz. Aucune API ne fait PIN → UUID.
- Le titre du quiz n'est pas envoyé aux joueurs en live. Seule l'empreinte (`quizQuestionAnswers`) l'est, à QuizStart.
- Les API `create.kahoot.it/rest/kahoots/…` n'envoient pas d'en-têtes CORS : inutilisables depuis la page.
- Réponses ou questions mélangées par l'hôte : les indices ne correspondent plus. L'élimination des ex aequo ne tranche pas si aucun candidat n'est cohérent (protection volontaire).

## GitHub Actions et page
- Ajouter un input au workflow sans mettre à jour `bot.yml` → `422 Unexpected inputs`. Déployer `index.html` et `bot.yml` ensemble.
- Un input `required: true` laissé vide par la page fait échouer l'envoi : `quiz` est désormais `required: false`.
- Toujours passer les inputs par `env:`, jamais `${{ inputs.x }}` dans un `run:` (injection shell).

## Identification automatique
- Empreinte uniforme (`[4,4,4,…]`) : beaucoup d'ex aequo. Le titre exact et l'élimination en cours de partie les départagent ; la 1re question peut être ratée.
- Des mots-clés dans le score font reculer le bon quiz s'ils sont approximatifs : ils ne servent qu'au départage.
- Le caractère `|` dans un titre ne gêne pas la recherche Kahoot (vérifié).
- Ne pas lancer la recherche à QuizStart : trop lent. Elle se fait dans le lobby, d'où la consigne d'envoyer les bots avant le lancement.

## Tests
- `execFile` : le tampon par défaut (1 Mo) est trop petit pour les lignes `STATUS` → processus tué en silence. Mettre `maxBuffer` large.
- Passer tout `process.env` au processus enfant : sans les variables de proxy, `fetch` échoue et tous les scénarios « ne trouvent rien ».
