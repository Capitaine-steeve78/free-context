🇬🇧 [English version](BENCHMARKS.md)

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
- **Tokens** : estimés à 4 caractères par token, la même règle que `ctx_stats`. Les vrais
  tokenizers diffèrent un peu ; c'est le rapport qui compte.

Les scénarios :

| Scénario        | Ce que fait l'agent                                                                 |
| --------------- | ----------------------------------------------------------------------------------- |
| Gros log        | Affiche un log de 12 000 lignes avec `ctx_execute`, intention « ERROR timeout ».     |
| Grep monorepo   | Affiche 3 000 résultats de grep, intention « legacyInitDeprecated ».                 |
| Grosse doc      | Indexe une référence d'API de 300 sections avec `ctx_index`, puis un `ctx_search`.   |

Qualité de recherche : chacun des 20 sujets de la doc est cherché par son nom et doit sortir premier.

## Résultats

Node v26.13.0, Windows 10, 19/12/2026 :

| Scénario                                 | Sans (brut)                | Avec Free-Context      | Économie | Réponse gardée |
| ---------------------------------------- | -------------------------- | ---------------------- | -------- | -------------- |
| Gros log (12k lignes)                    | 931,7 Ko (~238 526 tokens) | 2,6 Ko (~660 tokens)   | 99,7 %   | oui            |
| Grep monorepo (3k résultats)             | 232,2 Ko (~59 432 tokens)  | 2,6 Ko (~662 tokens)   | 98,9 %   | oui            |
| Grosse doc (300 sections) + 1 recherche  | 504,1 Ko (~129 058 tokens) | 4,6 Ko (~1 173 tokens) | 99,1 %   | oui            |

Recherche : 20/20 sujets classés premiers ; médiane 2,1 ms par `ctx_search` (aller-retour MCP compris).

## Limites de ce banc d'essai

- Les données sont générées, pas tirées de vrais projets ; de vrais logs sont moins répétitifs.
- Un agent lance souvent quelques recherches de plus après la première. Chacune coûte à peu près
  autant que la colonne « Avec » du scénario doc.
- Les sorties de plus de 1 Mo sont coupées par le sandbox avant l'indexation : une ligne après le
  premier mégaoctet n'est pas retrouvée. C'est pour ça que le scénario log reste sous 1 Mo.
- La recherche sémantique n'est pas mesurée (elle demande Ollama).
