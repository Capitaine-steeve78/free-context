🇬🇧 [English version](../../../../docs/design/15-code-graph.md)

# Idée 15 : graphe de code

Ceci est la conception. Toutes ses étapes sont faites ; ce qui existe aujourd'hui est dans
[la page des outils](../tools.md).

## Problème
Les agents lisent des fichiers entiers pour répondre à des questions de structure (« qui appelle
ça ? », « qu'est-ce qui casse si je change ça ? »). Lire du code est souvent le plus gros poste de
contexte, plus que la sortie des commandes que Free-Context compresse déjà.

## Idée
Indexer le code comme un graphe : symboles (fonctions, classes, méthodes) en nœuds, appels,
imports et héritages en arêtes. L'agent pose une question de structure et reçoit une réponse
courte et bornée au lieu de lire des fichiers.

C'est une technique générale et classique (analyse statique, graphes d'appels). On écrit notre
propre conception et notre propre code. Aucun code, texte, nom d'outil ou identité de GitNexus
(PolyForm Noncommercial, non libre) ni d'un autre projet n'est repris.

## Outils MCP (noms à nous)
| Outil | Répond à |
| --- | --- |
| `code_search` | Trouver des symboles et du code lié par nom ou texte |
| `code_context` | Appelants, appelés et imports d'un symbole |
| `code_impact` | Ce qu'un changement peut affecter (appelants transitifs) |
| `code_changes` | Impact du `git diff` courant |

Chaque réponse a une taille maximale et signale quand elle est tronquée ou ambiguë.

## Conception
- Analyse : tree-sitter (MIT) avec un extracteur par langage. D'abord TypeScript/JavaScript et
  Python, les autres plus tard via une interface `LanguageProvider`.
- Stockage : la base SQLite existante (tables `symbols`, `edges`), le même fichier que l'index FTS.
- Fraîcheur : on stocke le hash et la date des fichiers ; seuls les fichiers modifiés sont
  réindexés (incrémental). Un mode watch est optionnel, plus tard.
- Résolution au mieux : les appels non résolus restent des arêtes « inconnues », jamais devinées.
- Tourne sur le serveur partagé : une équipe indexe un dépôt une seule fois.
- Dashboard : un onglet « Code » avec la fraîcheur de l'index et une recherche de symboles.

## Questions ouvertes
- tree-sitter natif ou WASM (poids d'installation du client léger).
- Gérer plusieurs projets sur un serveur partagé (pour l'instant : un serveur par réseau).
- Recherche par embeddings sur les symboles (embedder Ollama existant) ou FTS seul au début.

## Étapes proposées
1. Schéma + extracteur TypeScript + `code_context`. **Fait** : tree-sitter tourne en WebAssembly
   (aucune compilation native, installation légère), tables dans `index.sqlite`, et l'indexation
   est déjà incrémentale (taille et date). Mode local seulement pour l'instant : le serveur
   partagé n'a pas les fichiers du développeur.
2. `code_impact`, `code_search`. **Fait** : l'impact suit les liens certains niveau par niveau
   (profondeur 3 par défaut, 10 au plus) et compte les usages non reliés ; la recherche trouve
   tous les mots de la requête dans le nom, la classe ou le fichier, les noms exacts d'abord.
3. `code_changes` (git diff). **Fait** : `git diff -U0` par rapport à HEAD ou à une base donnée,
   fichiers non suivis compris ; les lignes modifiées sont reliées aux symboles les plus internes,
   puis à leurs utilisateurs (profondeur 2 par défaut). Les fichiers supprimés sont cités par nom.
4. Provider Python, indexation incrémentale, onglet dashboard. **Fait** : fichiers Python (`.py`,
   `.pyi`) avec méthodes, appels `self.`, imports relatifs et absolus et classes parentes ; un
   onglet « Code » liste les projets indexés (fichiers, symboles, dernière mise à jour) et
   cherche dans leurs symboles.
5. Providers Go, Rust et Java. **Fait** : les types écrits dans le code relient `store.get()` à une
   seule méthode ; les noms d'un package (Go, Java) et les réexports (`pub use`, un `__init__.py`
   Python) sont suivis. Ce qui est relié et ce qui ne l'est pas : [la page des langages](../languages.md).
