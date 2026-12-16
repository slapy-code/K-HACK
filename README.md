# Bot Kahoot

*Révision : 15/12/2026*

## Sommaire
1. [Ce que fait le site](#ce-que-fait-le-site)
2. [Installation sur GitHub](#installation-sur-github)
3. [Utilisation](#utilisation)
4. [Documents du dépôt](#documents-du-dépôt)
5. [Arborescence](#arborescence)

## Ce que fait le site
Page statique (GitHub Pages) qui envoie des bots dans une partie Kahoot via GitHub Actions et suit leur état en direct.

Deux façons de donner le quiz :
- **J'anime la partie** : coller le lien de la page d'hôte (il contient l'ID du quiz).
- **Un autre anime** : taper le titre affiché sur l'écran de l'hôte. Les bots retrouvent le quiz tout seuls au lancement (empreinte « nombre de choix par question ») et publient son lien `create.kahoot.it/details/…`.

Le bouton **Trouver seulement le lien du quiz** envoie un seul observateur qui ne répond pas : il identifie le quiz, affiche le lien et repart.

## Installation sur GitHub
1. Remplacer dans le dépôt : `index.html`, `bot.js`, `.github/workflows/bot.yml`.
2. Ajouter : `finder.js` (à la racine, à côté de `bot.js`) et le dossier `test/`.
3. Committer sur `main`. Rien à changer côté token ni GitHub Pages.

`bot.yml` doit être mis à jour en même temps que la page : sinon GitHub refuse l'envoi (« Unexpected inputs »).

## Utilisation
1. Entrer le PIN.
2. Choisir « J'anime la partie » (coller le lien) ou « Un autre anime » (taper le titre).
3. Envoyer les bots **avant** que l'hôte lance la partie (20 à 40 s de démarrage).

Tests locaux (Node 22, Internet requis) :
```bash
npm install --no-save kahoot.js-latest@1.0.9
node test/scenarios.js
```

## Documents du dépôt
| Document | Rôle |
|---|---|
| [CLAUDE.md](CLAUDE.md) | Contexte, décisions, état actuel |
| [BACKLOG.md](BACKLOG.md) | Actions prévues, priorisées |
| [PIEGES.md](PIEGES.md) | Pièges rencontrés, par thème |
| `ARCHIVES/` | Documents obsolètes |

## Arborescence
```
index.html                  page (GitHub Pages)
bot.js                      bots, exécutés par GitHub Actions
finder.js                   identification automatique du quiz (recherche + empreinte)
.github/workflows/bot.yml   workflow déclenché par la page
test/fake-kahoot.js         faux serveur Kahoot qui rejoue un vrai quiz
test/scenarios.js           8 scénarios bout-en-bout
```
