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

La CI GitHub Actions tourne à chaque push sur `main` et sur chaque pull request (gratuit pour un
dépôt public sur les runners standards), et à la main : onglet Actions, workflow CI, « Run
workflow ». Un push plus récent annule le run qu'il remplace. Linux
fait tout (lint, types, tous les tests, build, Node 24 et 26). Windows lance les tests une fois,
pour ses chemins et son dossier de données ; macOS ne lance que les tests du sandbox. Une fois
ceux-ci passés, le binaire autonome est construit et essayé, pour Linux et Windows à chaque run,
pour qu'un build cassé se voie avant une release. Une release lance la même CI et construit tous
les systèmes (un runner chacun : Node construit un binaire à partir du node qui le lance), puis
attache ces binaires : rien n'est construit deux fois.

Le numéro de version suit tout seul le tag de la release : publier une release avec le tag
`v0.6.0` écrit 0.6.0 dans le projet avant de construire les binaires (`scripts/set-version.mjs`),
puis pousse ce changement sur `main`. Plus besoin de le changer à la main avant une release.
Ses notes partent de `.github/RELEASE_TEMPLATE.md`, à copier dans la release.
