🇬🇧 [English version](../../../docs/languages.md)

# Langages

Ce que Free-Context fait avec chaque langage. Deux parties en dépendent : le graphe de code, qui lit
vos fichiers source, et `ctx_execute`, qui exécute les scripts de l'agent. Tout le reste marche avec
n'importe quel langage.

| Langage | Graphe de code (`code_context`, `code_impact`, `code_search`, `code_changes`) | Scripts lancés par `ctx_execute` |
| --- | --- | --- |
| TypeScript | ✅ `.ts`, `.tsx`, `.mts`, `.cts` | ✅ avec Node.js |
| JavaScript | ✅ `.js`, `.jsx`, `.mjs`, `.cjs` | ✅ avec Node.js |
| Python | ✅ `.py`, `.pyi` | ✅ avec Python 3 |
| Shell | ❌ | ✅ avec `bash` ou `sh` (sous Windows, celui de Git pour Windows) |
| PowerShell | ❌ | ✅ avec `pwsh` ou Windows PowerShell |
| Go, Rust, Java, C, C++, C#, PHP, Ruby, Kotlin, Swift et les autres | ❌ | ❌ pas directement : un script shell peut appeler leurs outils (`go test`, `cargo build`…) là où le sandbox les laisse marcher |
| Code dans un autre fichier (`.vue`, `.svelte`, `.astro`, notebooks) | ❌ | ❌ |

Le langage d'un script doit être installé sur la machine : `free-context doctor` montre ceux qu'il
trouve.

## Isolation des scripts

Ce qui limite un script à son dossier temporaire et au projet, sans réseau ([détails](../SECURITY.md)) :

| Système | JavaScript, TypeScript | Python, shell, PowerShell |
| --- | --- | --- |
| Linux avec bubblewrap | ✅ | ✅ |
| Linux sans bubblewrap | ✅ par Node.js lui-même : 22 ou plus récent pour les fichiers, 25 ou plus récent pour le réseau | ❌ |
| macOS | ✅ | ✅ |
| Windows | ✅ par Node.js lui-même, mêmes versions | ❌ |
| Linux ou macOS avec `"isolation": "docker"` | ✅ | ✅ |

## Sans le graphe de code

Sur un projet dans un autre langage, tout cela marche pareil : l'index de recherche (`ctx_index`,
`ctx_search`), les pages web, les longues sorties de commandes gardées hors du contexte, le blocage de
la lecture de très gros fichiers, la mémoire de projet, les skills d'équipe, les règles Protect, le
résumé de session après une compaction, la gateway et le dashboard. L'agent cherche et lit votre code avec
ses propres outils.
