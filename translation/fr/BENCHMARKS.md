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

## Quelle version pour quelle mesure

| Mesure | Free-Context | Date | Testé sur |
| ------ | ------------ | ---- | --------- |
| [Résultats](#résultats) | v0.4.0 en développement (commit `2404f5a`) | 21/12/2026 | données générées |
| [Fidélité : cas difficiles](#fidélité--cas-difficiles) | v0.4.0 en développement (commit `2404f5a`) | 21/12/2026 | données générées |
| [Graphe de code sur un gros dépôt](#graphe-de-code-sur-un-gros-dépôt) | v0.4.0 en développement (commit `2404f5a`) | 21/12/2026 | Django, `main` de ce jour-là (commit non noté) |
| [Vitesse et mémoire](#vitesse-et-mémoire-v040-contre-v050-21122026) | v0.4.0 contre v0.5.0 (commit `f570948`) | 21/12/2026 | données générées |
| [Vitesse et mémoire](#vitesse-et-mémoire-v052-22122026) | v0.5.2, en partant de la v0.5.1 | 22/12/2026 | données générées |
| [Une tâche entière](#une-tâche-entière--les-agents-utilisent-ils-ces-outils-et-quest-ce-que-ça-économise-v070-22122026) | v0.7.0, sans et avec un changement | 22/12/2026 | ce dépôt |
| [La même chose](#la-même-chose-v080-contre-v070-23122026) | v0.7.0 contre v0.8.0 | 23/12/2026 | ce dépôt, Hono 5.0.5, Django 5.2, TypeORM 0.3.20 |

« En développement » : le code de ce commit, sorti dans la version nommée. Rien n'a été remesuré sur
une version plus récente, sauf si elle a sa propre ligne.

## Résultats

v0.4.0 en développement (commit `2404f5a`), Node v26.13.0, Windows 10, 21/12/2026 :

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
Mêmes version et date que les résultats ci-dessus.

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

4 sur 14 perdues (29 %). Avant les deux corrections ci-dessous, faites le même jour pour la v0.4.0, 7 des 10 premières étaient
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
`main`, 21/12/2026, commit non noté), Free-Context v0.4.0 en développement (commit `2404f5a`),
Node v26.13.0, Windows 10 :

| Mesure                                    | Résultat                       |
| ----------------------------------------- | ------------------------------ |
| Fichiers, symboles                        | 3 054 fichiers, 44 882 symboles |
| Première indexation                       | 59 à 84 s                      |
| Réindexation, rien de changé              | 1,2 s                          |
| `code_impact` (profondeur 3), médiane     | 134 ms                         |
| Mémoire maximale du processus             | 338 Mo                         |
| Base de données                           | 25 Mo                          |

## Vitesse et mémoire, v0.4.0 contre v0.5.0 (21/12/2026)

Portable avec un Intel i5-4210U (2 cœurs, 2014), Windows 10, Node v26.13.0. La v0.5.0 a été
mesurée juste avant sa sortie (commit `f570948`). Les chiffres sur Django ci-dessus datent d'avant ces
changements.

| Quoi                                             | v0.4.0          | v0.5.0         | Pourquoi |
| ------------------------------------------------ | --------------- | -------------- | -------- |
| Un appel de hook, binaire (médiane de 12)        | 478 ms          | 336 ms         | Un hook ne charge que le code des hooks, et le binaire embarque son code déjà compilé |
| Un appel de hook, avec Node (`dist/cli.js`)      | 719 ms          | 313 ms         | Idem |
| Mémoire du serveur MCP avec la recherche par le sens | environ 870 Mo | environ 50 Mo | Le modèle tourne dans son propre processus, arrêté après 5 minutes sans travail |
| `ctx_search` juste après un crawl de 30 pages    | attend tous les vecteurs (plus d'une minute) | 5 s au plus, puis mots-clés et vecteurs déjà prêts | Les vecteurs sont calculés en tâche de fond dès l'indexation ; la question d'une recherche passe devant |
| Graphe de code, premier index (projet Python synthétique : 3 030 fichiers, 90 000 symboles) | 94 s | 24 s | Fichiers écrits 200 par 200, journal WAL |
| Graphe de code, pic de mémoire (même projet)     | 434 Mo          | 226 Mo         | Liens entre références calculés 5 000 par 5 000 au lieu de tous d'un coup |
| Indexer 200 documents de 6 Ko                    | 2,8 s           | 1,1 s          | Journal WAL pour l'index de recherche |

Calculer un vecteur avec le modèle intégré prend toujours environ 1,3 s pour un passage de
1,5 Ko sur cette machine, et le processus du modèle utilise toujours environ 800 Mo pendant
qu'il travaille.

## Vitesse et mémoire, v0.5.2 (22/12/2026)

Même portable. Un changement par ligne, chacun mesuré seul, sans puis avec, pendant que la v0.5.2
était faite à partir de la v0.5.1.

| Quoi | v0.5.2, sans le changement | v0.5.2, avec | Pourquoi |
| ---- | ----- | ----- | -------- |
| Modèle d'embeddings par défaut : place sur le disque | 135 Mo | 68 Mo | Seul le vocabulaire en alphabet latin est gardé, fabriqué sur la machine (`src/embeddings/latin.ts`, 1,5 s, pic de 500 Mo) |
| Modèle d'embeddings par défaut : mémoire de son processus | 839 Mo | 516 Mo | Idem |
| Modèle d'embeddings par défaut : chargement | 3,0 s | 1,8 s | Idem |
| Un vecteur, passage d'environ 300 mots | 749 ms | 716 ms | Idem ; l'encodeur lui-même ne change pas |
| Un appel de hook, binaire (médiane de 9) | 412 ms | 184 ms | Le binaire est empaqueté en CommonJS : un hook ne charge que son propre code et les modules Node qu'il utilise |
| Démarrage du serveur MCP, binaire (médiane de 9) | 389 ms | 426 ms | Même changement ; payé une fois par session, contre chaque appel de hook |
| ctx_search juste après l'indexation d'une sortie de 2 Mo (médiane de 5) | 5 719 ms | 945 ms | Il n'attend plus les passages qui ne pourraient pas avoir leur vecteur dans le délai (plus de 5) : ils sont trouvés par leurs mots en attendant, et la réponse le dit |
| Temps de processeur pour les vecteurs d'une sortie de commande de 2 Mo (1 060 passages, 0,8 s chacun) | environ 14 min | 40 s | Seuls ses 25 premiers et 25 derniers passages ont un vecteur ; le reste est trouvé par ses mots. Cas difficiles avec `--semantic` : 4 sur 14 perdus avant et après (leurs logs ont moins de 50 passages) |

Les vecteurs des textes en français, anglais, code, espagnol et allemand sont identiques à ceux du
modèle complet (similarité cosinus 1,0000) ; ceux du russe, du chinois et de l'arabe tombent à
environ 0,83, d'où le choix `all-languages`.

## Une tâche entière : les agents utilisent-ils ces outils, et qu'est-ce que ça économise (v0.7.0, 22/12/2026)

Les chiffres ci-dessus portent sur une seule sortie. Ceux-ci portent sur des tâches entières :
8 questions et petits changements sur ce dépôt, donnés deux fois chacun au même modèle dans Claude
Code 2.1.356, sous Linux. Les deux colonnes sont la v0.7.0 en développement, sans et avec le changement
qui dit aux agents quand choisir ces outils.

| Quoi | v0.7.0, sans le changement | v0.7.0, avec |
| ---- | ----- | ----- |
| Tâches réussies | 16 sur 16 | 16 sur 16 |
| Appels aux outils de Free-Context | 10 sur 122 | 27 sur 120 |
| Tokens lus par le modèle, toutes requêtes | 2 370 212 | 2 270 248 (-4 %) |
| Idem, les 6 tâches courtes | | +9 % |
| Idem, les 2 tâches longues | | -12 % |
| Coût | 1,66 $ | 1,81 $ |

Le gain vient donc des tâches longues. Sur les courtes, décrire les outils (environ 550 tokens dans
chaque requête) coûte plus que ça n'économise. Deux essais de la même tâche diffèrent d'environ
autant que le coût ici : ces essais ne montrent pas une facture plus basse.

## La même chose, v0.8.0 contre v0.7.0 (23/12/2026)

Toute cette section : Claude Code 2.1.357, sous Linux. La v0.8.0 a été mesurée en développement, avant
sa sortie.

La v0.8.0 répond pour plusieurs fonctions ou un fichier en un seul appel à `code_context`, donne la
valeur des constantes dont une fonction a besoin, et ne coupe plus les fichiers source affichés par
une commande. 11 tâches, 3 fois chacune par version, même modèle : 8 sur ce dépôt, et 3 sur
[Hono](https://github.com/honojs/hono) 5.0.5, un projet jamais regardé pendant ce travail. Ces essais
datent d'avant le dernier changement de `code_context`, décrit plus bas.

| Quoi | v0.7.0 | v0.8.0, avant le dernier changement |
| ---- | ------ | ------ |
| Tâches réussies | 33 sur 33 | 33 sur 33 |
| Appels aux outils de Free-Context | 65 sur 274 (24 %) | 108 sur 212 (51 %) |
| Tokens lus par le modèle, toutes requêtes | 5 474 094 | 4 877 551 (-11 %) |
| Idem, les 6 tâches qui expliquent ou parcourent du code | | -17 % |
| Idem, les 5 tâches courtes | | +9 % |
| Idem, les 3 tâches sur Hono | | -8 % |
| Coût | 4,34 $ | 4,29 $ (-1 %) |
| Coût sans le premier essai de chaque tâche | 2,74 $ | 2,56 $ (-7 %) |

Les premiers essais des tâches courtes de la v0.8.0 ont payé un cache de prompt vide, pas ceux de la
v0.7.0 : d'où la dernière ligne. Deux essais d'une même tâche diffèrent souvent de plus que ces
écarts de coût : la facture plus basse est probable, pas prouvée. Les questions courtes coûtent
encore un peu plus qu'elles n'économisent.

Sur un gros projet, Django 5.2 (2 818 fichiers Python), 3 autres tâches, deux fois chacune par
version. Avant le dernier changement de `code_context`, un nom déclaré dans
plusieurs fichiers, une fonction de plus de 150 lignes et une constante exportée revenaient alors sans
leur code, ou coupés, et l'agent relisait les fichiers.

| Quoi | v0.7.0 | v0.8.0, avant le dernier changement | v0.8.0 |
| ---- | ------ | ----- | ------ |
| Tâches réussies | 6 sur 6 | 6 sur 6 | 6 sur 6 |
| Appels aux outils de Free-Context | 24 sur 101 (24 %) | 24 sur 54 (44 %) | 25 sur 36 (69 %) |
| Tokens lus par le modèle | 1 738 588 | 1 438 915 (-17 %) | 1 050 496 (-40 %) |
| Coût | 1,49 $ | 1,37 $ (-8 %) | 1,14 $ (-24 %) |

Ce changement a été fait après lecture des essais sur Django. Pour le vérifier ailleurs : TypeORM
0.3.20 (3 162 fichiers TypeScript et JavaScript), 2 tâches, deux fois chacune.

| Quoi | v0.8.0, avant le dernier changement | v0.8.0 |
| ---- | ----- | ------ |
| Tâches réussies | 4 sur 4 | 4 sur 4 |
| Appels aux outils de Free-Context | 26 sur 40 (65 %) | 28 sur 34 (82 %) |
| Tokens lus par le modèle | 1 107 382 | 937 499 (-15 %) |
| Coût | 1,01 $ | 1,10 $ (+9 %) |

Moins de tokens, donc, mais pas une facture plus basse : le premier essai est parti avec un cache de
prompt vide, et le second a coûté à peu près autant qu'avant le changement.

Dire à l'agent, sur les gros projets, de commencer par `code_context` et de s'y tenir a aussi été
essayé : plus d'appels, mais plus de tokens (+22 %) que sans cette phrase. Elle n'est pas dans la
v0.8.0. Avec 4 à 6 essais par version, seuls les gros écarts veulent dire quelque chose.

## Limites de ce banc d'essai

- « Sans (brut) » est la sortie entière. À partir de 30 000 caractères, Claude Code enregistre
  lui-même la sortie d'une commande dans un fichier et en montre les 2 premiers Ko. Par rapport à ça,
  Free-Context n'économise rien sur la première réponse du gros log ou du grep : ce qu'il apporte,
  c'est la ligne cherchée, sans lire le fichier.
- Les données sont générées, pas tirées de vrais projets ; de vrais logs sont moins répétitifs.
- Un agent lance souvent quelques recherches de plus après la première. Chacune coûte à peu près
  autant que la colonne « Avec » du scénario doc.
- Les sorties jusqu'à 20 Mo par flux sont indexées en entier. Au-delà, le sandbox garde les 10
  premiers et les 10 derniers Mo et laisse tomber le milieu.
- La recherche sémantique n'est mesurée qu'avec `--semantic`, sur les cas difficiles.
