🇬🇧 [English version](../../CONTRIBUTING.md)

# Contribuer

Merci de ton aide. Quelques règles gardent le projet libre et facile à lire.

## Salle blanche

Free-Context est écrit de zéro. Ne copie et n'adapte jamais de code, de texte ou de test de
context-mode, et ne lis pas sa source pendant que tu travailles sur une fonction équivalente. La
documentation publique des agents et des API est permise. Détails dans [CLEAN-ROOM.md](CLEAN-ROOM.md).

## Pour commencer

```sh
npm install
npm run check   # doit passer avant toute pull request
npm run bench   # si tu touches à la recherche, au découpage ou à la sortie des outils
```

## Style de code

- Le code, les commentaires, les messages et la doc sont en anglais. Chaque doc (`*.md`) a aussi
  une version française au même chemin sous `translation/fr/` (`docs/x.md` →
  `translation/fr/docs/x.md`) ; mets les deux à jour.
- Écris pour un lecteur humain : des noms clairs, et des commentaires qui disent pourquoi, pas quoi.
- `src/core` reste pur : aucun import de `adapters` ni de `providers`, aucun réseau.
- Une limite connue reçoit un commentaire : `shortcut: <la limite>, <quand l'améliorer>`.
- Une nouvelle logique arrive avec un test. Les tests ne lancent jamais de commande dangereuse,
  même censée être bloquée : utilise une commande inoffensive et une règle sur mesure.
- Biome formate le code (`npm run format`) ; le Markdown n'est pas formaté automatiquement.

## Ajouter un agent

1. Écris `src/adapters/<agent>.ts` qui implémente `AgentAdapter` (`src/adapters/types.ts`).
2. Ajoute de vrais exemples de hooks, tirés de la doc publique de l'agent, dans `test/fixtures/<agent>.json`.
3. Déclare-le dans `src/adapters/index.ts` ; `test/adapter-contract.ts` le vérifie alors.

## Publier une release

Ne change pas le numéro de version à la main : il vient du tag de la release. Publie une release
avec le tag `vX.Y.Z` (notes à partir de `.github/RELEASE_TEMPLATE.md`) ; le workflow de release
lance la CI, construit les binaires avec ce numéro, les attache, puis pousse « Version X.Y.Z »
sur `main`. Ce push arrive après le tag : le code du tag porte donc encore le numéro précédent.
Pour compiler un tag toi-même, lance d'abord `node scripts/set-version.mjs vX.Y.Z` (voir
[docs/install.md](docs/install.md#construire-depuis-le-code-source)).

Une version à tester est une version normale publiée en pre-release (`v0.6.0`) ; ses corrections
vont dans le numéro suivant (`v0.6.1`), et une version jugée bonne est ensuite marquée comme
release finale. Pas de suffixe comme `-dev001` : GitHub les liste dans le désordre. Les mises à
jour prennent la version la plus haute du canal (`prerelease` : pre-releases comprises ;
`stable` : releases finales seulement, ou la pre-release la plus récente tant qu'il n'y en a
aucune). Seuls les tags qui commencent par `v`
et un chiffre sont des versions : une autre release n'a pas de binaires et n'est jamais proposée
en mise à jour.

Les scripts d'installation cherchent un fichier `free-context.tgz` sur la dernière release
GitHub. Pour le créer : `npm pack`, renomme le fichier en `free-context.tgz` et attache-le à la
release. Sans lui, les scripts compilent le code de la release.

## Pull requests

Un sujet par pull request, avec ce qui change et comment tu l'as vérifié. La CI tourne sur chaque
pull request ; lance d'abord `npm run check` chez toi.
