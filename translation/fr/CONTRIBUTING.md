🇬🇧 [English version](../../CONTRIBUTING.md)

# Contribuer

Merci de votre aide. Quelques règles gardent le projet libre et facile à lire.

## Salle blanche

Free-Context est écrit de zéro. Ne copiez et n'adaptez jamais de code, de texte ou de test de
context-mode, et ne lisez pas sa source pendant que vous travaillez sur une fonction équivalente. La
documentation publique des agents et des API est permise. Détails dans [CLEAN-ROOM.md](CLEAN-ROOM.md).

## Pour commencer

```sh
npm install
npm run check   # doit passer avant toute pull request
npm run bench   # si vous touchez à la recherche, au découpage ou à la sortie des outils
```

## Style de code

- Le code, les commentaires, les messages et la doc sont en anglais. Chaque doc (`*.md`) a aussi
  une version française au même chemin sous `translation/fr/` (`docs/x.md` →
  `translation/fr/docs/x.md`) ; mettez les deux à jour.
- Écrivez pour un lecteur humain : des noms clairs, et des commentaires qui disent pourquoi, pas quoi.
- `src/core` reste pur : aucun import de `adapters` ni de `providers`, aucun réseau.
- Une limite connue reçoit un commentaire : `shortcut: <la limite>, <quand l'améliorer>`.
- Une nouvelle logique arrive avec un test. Les tests ne lancent jamais de commande dangereuse,
  même censée être bloquée : utilisez une commande inoffensive et une règle sur mesure.
- Biome formate le code (`npm run format`) ; le Markdown n'est pas formaté automatiquement.

## Ajouter un agent

1. Écrivez `src/adapters/<agent>.ts` qui implémente `AgentAdapter` (`src/adapters/types.ts`).
2. Ajoutez de vrais exemples de hooks, tirés de la doc publique de l'agent, dans `test/fixtures/<agent>.json`.
3. Déclarez-le dans `src/adapters/index.ts` ; `test/adapter-contract.ts` le vérifie alors.

## Les listes officielles de skills

`assets/skill-repos.txt` contient les dépôts vérifiés, et `assets/skill-blocks.txt` les skills
désactivés partout ([à quoi ils servent](docs/skills.md)). Les installations les lisent sur `main`
toutes les heures : un changement prend effet dès qu'il est fusionné, sans release. Seul le
propriétaire du projet décide de leur contenu. Après l'ajout d'un dépôt, lancez
`node scripts/skill-repos.mjs` pour écrire son numéro GitHub : une ligne sans numéro est ignorée.

Un changement dans un skill de `assets/skills/` arrive aussi aux installations depuis `main`, après
trois jours.

## Publier une release

Ne changez pas le numéro de version à la main, et ne créez pas la release depuis la page Releases de
GitHub : elle n'aurait pas de binaires. À la place :

1. Pour une version qui apporte du nouveau (`vX.Y.0`), écrivez quoi dans `.github/RELEASE_NOTES.md`,
   sous `# vX.Y.0 - Titre` : sans cela, le workflow s'arrête. Un patch n'en a pas besoin.
2. **Actions > Release > Run workflow** : choisissez la branche (`main`) et donnez la version,
   `vX.Y.Z`. Le workflow écrit le numéro dans un commit « Version X.Y.Z » sur sa propre branche
   (`release/vX.Y.Z`), lance la CI, compile les binaires avec ce numéro, signe une preuve de leur
   origine (une attestation), et les met dans une release en **brouillon**.
3. Dans **Releases**, ouvrez le brouillon, relisez ses notes (ce fichier, puis les commits depuis la
   version précédente), puis **Publish release**. GitHub crée le tag sur ce commit : le
   code d'un tag porte donc son propre numéro. Le workflow écrit ensuite le numéro sur `main` et
   supprime la branche.

Une fois la release publiée, le workflow écrit aussi `docs/updates.json` sur `main` : chaque
Free-Context qui tourne le lit et installe la version environ une heure plus tard. Pour retirer une
mauvaise version, supprimez sa release dans cette heure. Pour une faille à corriger partout tout de
suite, cochez **Critical security update** en lançant le workflow : cela ajoute une ligne aux notes,
et la version s'installe alors en 15 minutes (gardez cette ligne telle quelle). Quand il y aura des
releases finales, publie une telle correction en release finale : le canal `stable` ne reçoit pas les
pre-releases.

Pour abandonner un brouillon, supprimez-le : `main` n'a pas changé, et le même numéro peut resservir.
Pour essayer la compilation sans rien publier, lancez le workflow avec un numéro comme
`v0.0.1-test`, puis supprimez le brouillon et sa branche `release/`. Ne supprimez pas la branche d'un
brouillon que vous voulez encore publier. Rien ne change dans une release une fois publiée : le dépôt
peut donc utiliser les
[releases immuables](https://docs.github.com/fr/code-security/concepts/supply-chain-security/immutable-releases).

Une version à tester est une version normale publiée en pre-release (`v0.6.0`) ; ses corrections
vont dans le numéro suivant (`v0.6.1`), et une version jugée bonne est ensuite marquée comme
release finale. Pas de suffixe comme `-dev001` : GitHub les liste dans le désordre. Les mises à
jour prennent la version la plus haute du canal (`prerelease` : pre-releases comprises ;
`stable` : releases finales seulement, ou la pre-release la plus récente tant qu'il n'y en a
aucune). Seuls les tags qui commencent par `v`
et un chiffre sont des versions : une autre release n'a pas de binaires et n'est jamais proposée
en mise à jour.

## Pull requests

Un sujet par pull request, avec ce qui change et comment vous l'avez vérifié. La CI tourne sur chaque
pull request ; lancez d'abord `npm run check` chez vous.
