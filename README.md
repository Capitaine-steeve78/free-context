# Free-Context

Serveur MCP libre (Apache-2.0) qui garde les grosses sorties d'outils hors de la fenêtre de
contexte des agents de code : exécution isolée, indexation SQLite FTS5 et recherche, hooks par
agent, suivi de session. Aucune télémétrie.

> Projet en démarrage : seule la structure est en place pour l'instant.

## Architecture

Le cœur ne connaît aucun agent ni aucun fournisseur de modèle.

| Dossier         | Rôle                                                          |
| --------------- | ------------------------------------------------------------- |
| `src/core`      | Logique pure : sandbox, index, mémoire, règles, statistiques. |
| `src/adapters`  | Un module par agent (Claude Code, OpenCode, Codex CLI…).      |
| `src/providers` | Un module par API de modèle, utilisé par le gateway.          |

`src/core` n'importe jamais `adapters` ni `providers` : un test le vérifie.

## Développement

Prérequis : Node.js 24 ou plus récent.

```sh
npm install
npm run check   # lint (Biome) + typecheck (tsc) + tests (Vitest)
npm run build   # compile dans dist/
npm run format  # corrige le formatage
```

## Contribuer

Lire d'abord [CLEAN-ROOM.md](CLEAN-ROOM.md) : aucune ligne de code, de texte ou de test ne doit
venir de context-mode.

## Licence

[Apache-2.0](LICENSE). Voir aussi [NOTICE.md](NOTICE.md).
