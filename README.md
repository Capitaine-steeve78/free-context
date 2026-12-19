# Free-Context

Serveur MCP libre (Apache-2.0) qui garde les grosses sorties d'outils hors de la fenêtre de
contexte des agents de code : exécution isolée, indexation SQLite FTS5 et recherche, hooks par
agent, suivi de session. Aucune télémétrie.

> Projet en démarrage : premier MVP utilisable, pas encore publié sur npm.

## Outils MCP

| Outil         | Rôle                                                                                  |
| ------------- | ------------------------------------------------------------------------------------- |
| `ctx_execute` | Exécute un script (JS, TS, Python, shell, PowerShell). Une grosse sortie est indexée. |
| `ctx_index`   | Range un texte ou un fichier dans la base de recherche locale.                        |
| `ctx_search`  | Retrouve les passages pertinents (SQLite FTS5, mots + trigrammes, fusion RRF).        |
| `ctx_stats`   | Montre combien d'octets ont été gardés hors du contexte.                              |

Attention : le sandbox est pour l'instant un simple sous-processus (délai maximal, sortie plafonnée,
environnement nettoyé). Il n'empêche pas l'accès aux fichiers ni au réseau.

## Essayer avec Claude Code

```sh
npm install && npm run build
node dist/cli.js install              # pour tous tes projets (--scope project : seulement le dossier courant)
node dist/cli.js doctor               # vérifie que tout est en place
node dist/cli.js uninstall            # retire tout
```

`install` déclare le serveur MCP (via `claude mcp add`) et ajoute un hook `PreToolUse` dans
`~/.claude/settings.json`. Une copie de l'original est gardée dans `settings.json.free-context.bak`.
Le hook bloque la lecture complète d'un fichier de plus de 50 Ko (outil Read, `cat`, `type`,
`Get-Content`) et propose à l'agent d'utiliser `ctx_index` puis `ctx_search` à la place.

D'autres hooks notent la session (demandes de l'utilisateur, fichiers modifiés, commandes lancées).
Quand Claude Code compacte son contexte, un « Session Guide » court lui est réinjecté pour qu'il
reprenne sans perdre le fil. Ce journal reste local et s'efface au bout de 7 jours.

Les données sont rangées dans `%LOCALAPPDATA%\free-context` (Windows), `~/.local/share/free-context`
(Linux) ou `~/Library/Application Support/free-context` (macOS). La variable
`FREE_CONTEXT_DATA_DIR` permet de changer ce dossier.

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

La CI GitHub Actions se lance à la main : onglet Actions, workflow CI, « Run workflow ».

## Contribuer

Lire d'abord [CLEAN-ROOM.md](CLEAN-ROOM.md) : aucune ligne de code, de texte ou de test ne doit
venir de context-mode.

## Licence

[Apache-2.0](LICENSE). Voir aussi [NOTICE.md](NOTICE.md).
