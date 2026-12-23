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

Une release part de Actions > Release > Run workflow, jamais à la main : le workflow écrit le numéro
de version, compile, et laisse un brouillon à compléter et publier. Les étapes sont dans
[CONTRIBUTING.md](../CONTRIBUTING.md#publier-une-release).
