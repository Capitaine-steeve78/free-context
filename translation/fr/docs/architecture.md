🇬🇧 [English version](../../../docs/architecture.md)

# Architecture

Le cœur ne connaît aucun agent ni aucun fournisseur de modèle.

| Dossier         | Rôle                                                          |
| --------------- | ------------------------------------------------------------- |
| `src/core`      | Logique pure : sandbox, index, mémoire, règles, statistiques. |
| `src/adapters`  | Un module par agent (Claude Code, OpenClaw).                  |
| `src/providers` | Un module par API de modèle, utilisé par le gateway.          |
| `src/gateway`   | Le proxy self-host, ses comptes et ses quotas.                |
| `src/dashboard` | Le dashboard Insight local.                                   |
| `src/web`       | Téléchargement de pages web (SSRF, robots.txt, HTML en texte). |
| `src/embeddings`| Recherche par le sens : le modèle intégré, ou Ollama.         |
| `src/shared`    | Le serveur d'équipe partagé (MCP en HTTP).                    |
| `src/client`    | Le client léger d'un serveur partagé.                         |
| `src/market`    | Les skills venus de dépôts GitHub, et leurs mises à jour.     |
| `src/code`      | Le graphe de code (tree-sitter, en WebAssembly).              |

`src/core` n'importe jamais `adapters` ni `providers`, et seuls les dossiers ci-dessus qui
en ont besoin peuvent ouvrir ou accepter une connexion réseau : des tests vérifient les deux. Détails dans
[HOW-IT-WORKS.md](../HOW-IT-WORKS.md).
