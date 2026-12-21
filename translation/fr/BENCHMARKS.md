🇬🇧 [English version](../../BENCHMARKS.md)

# Benchmarks

```sh
npm run bench
```

## Méthode

`bench/bench.mjs` génère ses données à partir d'une graine fixe : chaque lancement mesure les
mêmes données. Il appelle ensuite les vrais outils via un client MCP, comme le ferait un agent.

- **Sans** : la sortie brute qu'une commande shell ou un outil de lecture mettrait dans le contexte.
- **Avec** : le texte que l'outil Free-Context renvoie à l'agent.
- **Réponse gardée** : la ligne que l'agent cherchait (une erreur, un appel obsolète, une section
  de doc) est toujours dans ce que l'outil renvoie. Une économie qui perd la réponse ne vaudrait rien.
- **Tokens** : comptés avec un vrai tokenizer lancé en local, `o200k_base` d'OpenAI
  (`js-tiktoken`). Celui de Claude n'est pas publié, donc les chiffres pour Claude diffèrent un
  peu ; c'est le rapport qui compte. La colonne « Estimation 4 car. » montre la règle de
  `ctx_stats`, pour comparer.

Les scénarios :

| Scénario        | Ce que fait l'agent                                                                 |
| --------------- | ----------------------------------------------------------------------------------- |
| Gros log        | Affiche un log de 40 000 lignes (3 Mo) avec `ctx_execute`, intention « ERROR timeout ». |
| Grep monorepo   | Affiche 3 000 résultats de grep, intention « legacyInitDeprecated ».                 |
| Grosse doc      | Indexe une référence d'API de 300 sections avec `ctx_index`, puis un `ctx_search`.   |

Qualité de recherche : chacun des 20 sujets de la doc est cherché par son nom et doit sortir premier.

## Résultats

Node v26.13.0, Windows 10, 21/12/2026 :

| Scénario                                | Sans (brut)                 | Avec Free-Context    | Économie (tokens) | Estimation 4 car. | Réponse gardée |
| --------------------------------------- | --------------------------- | -------------------- | ----------------- | ----------------- | -------------- |
| Gros log (40k lignes)                   | 3 106,6 Ko, 920 028 tokens  | 2,6 Ko, 789 tokens   | 99,9 %            | 795 281 → 661     | oui            |
| Grep monorepo (3k résultats)            | 232,2 Ko, 71 020 tokens     | 2,6 Ko, 807 tokens   | 98,9 %            | 59 432 → 662      | oui            |
| Grosse doc (300 sections) + 1 recherche | 503,7 Ko, 78 816 tokens     | 4,6 Ko, 756 tokens   | 99,0 %            | 128 947 → 1 173   | oui            |

Recherche : 20/20 sujets classés premiers ; médiane 2,1 ms par `ctx_search` (aller-retour MCP compris).

La règle des 4 caractères se trompe ici jusqu'à 40 % (elle sous-compte les logs et surcompte la
prose), mais la part économisée reste la même à 0,1 point près.

## Fidélité : cas difficiles

L'intention qu'écrit un agent ne partage pas toujours de mots avec la ligne dont il a besoin.
Chaque cas cache une ligne dans 1 500 lignes de log. « Première réponse » est ce que renvoie
`ctx_execute` ; « après une recherche » ajoute un `ctx_search` avec les mêmes mots, comme le
ferait un agent ensuite. Un cas où les deux ratent la ligne est une réponse perdue.

| Cas difficile                     | Intention                 | Première réponse | Après une recherche |
| --------------------------------- | ------------------------- | ---------------- | ------------------- |
| Intention vague (un Traceback)    | "why did it crash"        | trouvée          | trouvée             |
| Autres mots (FATAL)               | "ERROR timeout"           | trouvée          | trouvée             |
| Test en échec, autre formulation  | "test failures"           | trouvée          | trouvée             |
| Panic, sans le mot « error »      | "what went wrong"         | trouvée          | trouvée             |
| Avertissement, pas erreur         | "deprecated calls"        | trouvée          | trouvée             |
| Un nombre à lire                  | "how many tests failed"   | trouvée          | trouvée             |
| Un code, pas des mots             | "connection reset"        | trouvée          | trouvée             |
| Tout au début                     | "error"                   | trouvée          | trouvée             |
| Tout à la fin                     | "error"                   | trouvée          | trouvée             |
| Log français, intention anglaise  | "connection failure"      | trouvée          | trouvée             |
| Tué, sans mot d'erreur*           | "why did the pod restart" | ratée            | perdue              |
| Signal*                           | "crash"                   | ratée            | perdue              |
| Statut HTTP*                      | "server down"             | ratée            | perdue              |
| npm*                              | "install problem"         | ratée            | perdue              |

4 sur 14 perdues (29 %). Avant les deux corrections ci-dessous, 7 des 10 premières étaient
perdues (70 %) :
- `ctx_execute` cherchait l'intention dans tout l'index, puis gardait les passages de sa propre
  sortie : des sorties plus anciennes avec les mêmes mots prenaient toutes les places. Il cherche
  maintenant dans sa sortie seulement (même correction pour `ctx_batch_execute`).
- Les lignes qui ressemblent à un problème (error, warning, exception, failure, panic, Traceback,
  ✗…, 8 au plus) sont maintenant toujours montrées avec une grosse sortie, quelle que soit
  l'intention.

\* Écrits après cette règle, pour la tester sur des cas pour lesquels elle n'a pas été réglée :
les quatre sont perdus. La règle ne connaît que les mots habituels ; un agent doit quand même
chercher avec les mots du problème lui-même. Avec `npm run bench -- --semantic` (modèle intégré
déjà téléchargé, environ 10 minutes), la recherche classe aussi par le sens ; mesurée avant les
corrections, elle sauvait le cas français et celui de fin de log, et en perdait 5 sur 10.

## Graphe de code sur un gros dépôt

`node bench/code-graph.mjs <dépôt>` (après `npm run build`). Django (copie superficielle de
`main`, 21/12/2026), Node v26.13.0, Windows 10 :

| Mesure                                    | Résultat                       |
| ----------------------------------------- | ------------------------------ |
| Fichiers, symboles                        | 3 054 fichiers, 44 882 symboles |
| Première indexation                       | 59 à 84 s                      |
| Réindexation, rien de changé              | 1,2 s                          |
| `code_impact` (profondeur 3), médiane     | 134 ms                         |
| Mémoire maximale du processus             | 338 Mo                         |
| Base de données                           | 25 Mo                          |

## Limites de ce banc d'essai

- Les données sont générées, pas tirées de vrais projets ; de vrais logs sont moins répétitifs.
- Un agent lance souvent quelques recherches de plus après la première. Chacune coûte à peu près
  autant que la colonne « Avec » du scénario doc.
- Les sorties jusqu'à 20 Mo par flux sont indexées en entier. Au-delà, le sandbox garde les 10
  premiers et les 10 derniers Mo et laisse tomber le milieu.
- La recherche sémantique n'est mesurée qu'avec `--semantic`, sur les cas difficiles.
