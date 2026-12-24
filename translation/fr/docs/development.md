🇬🇧 [English version](../../../docs/development.md)

# Développement

Prérequis : Node.js 24 ou plus récent.

```sh
npm install
npm run check   # lint (Biome) + typecheck (tsc) + tests (Vitest)
npm run build   # compile dans dist/
npm run format  # corrige le formatage
npm run bench   # banc d'essai reproductible (translation/fr/BENCHMARKS.md)
```

La CI GitHub Actions tourne à chaque push sur `main` ou sur une branche `dev/`, et sur chaque pull
request (gratuit pour un dépôt public sur les runners standards), et à la main : onglet Actions,
workflow CI, « Run workflow ». Un push plus récent annule le run qu'il remplace. Linux fait tout
(lint, types, tous les tests, build, Node 24 et 26). Windows lance les tests et le script
d'installation une fois, pour ses chemins et son dossier de données ; macOS ne lance que les tests
du sandbox. Un autre job installe le service systemd, met à jour une version en retard de plusieurs
releases, et construit une version depuis le code source. Une fois ceux-ci passés, le binaire
autonome est construit et essayé, pour Linux et Windows à chaque run, pour qu'un build cassé se voie
avant une release. Une release lance la même CI et construit tous les systèmes (un runner chacun :
Node construit un binaire à partir du node qui le lance), puis met ces binaires dans un brouillon :
rien n'est construit deux fois.

## Trouver un bug : le mode dev

Réglages > Général > Mode dev, dans le dashboard, ou `{ "enabled": true }` dans `dev.json` du dossier
de données. Désactivé par défaut. Chaque processus de Free-Context ajoute alors une ligne de JSON à
`debug.log`, dans le même dossier, pour chaque démarrage et arrêt, appel d'outil, hook, requête HTTP,
mise à jour, message sur stderr et plantage, avec sa durée et son résultat ou son erreur.

- Le fichier reste sur la machine : rien dans Free-Context ne l'envoie, et le dashboard ne le sert pas.
- Les jetons, clés et mots de passe de forme connue sont masqués, et le dossier personnel est écrit `~`.
  Ce n'est pas une garantie : relisez le fichier avant de le partager. Un agent à qui vous demandez de le
  lire envoie ce qu'il lit à son modèle.
- Chaque texte est coupé à 2 000 caractères. Au-delà de 5 Mo, le fichier devient `debug.log.old`, à la
  place du précédent : 10 Mo au maximum.
- Sur un serveur d'équipe, seul un admin peut l'activer, et il contient les requêtes de tous les
  membres. Les processus d'un client léger suivent le `dev.json` de leur machine, à écrire à la main.

Dans le code, `debug()` et `traced()` de `src/core/debug.ts` ajoutent un événement.

## Données enregistrées

Un admin peut revenir à une version précédente : elle doit donc pouvoir lire ce que celle-ci a écrit.
Ajoutez des tables et des colonnes (avec une valeur par défaut), sans jamais retirer, renommer ni changer
le sens d'une de celles que lit une version précédente. La CI le vérifie avec la dernière release
(`scripts/test-upgrade.mjs`).

## Releases

Une release part de Actions > Release > Run workflow, jamais à la main : le workflow écrit le numéro
de version, compile, et laisse un brouillon à compléter et publier. Les étapes sont dans
[CONTRIBUTING.md](../CONTRIBUTING.md#publier-une-release).
