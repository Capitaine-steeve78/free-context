# Free-Context pour OpenClaw

> **État : pas encore testé avec un vrai OpenClaw.** Écrit d'après la documentation publique des
> plugins OpenClaw ([hooks](https://docs.openclaw.ai/plugins/hooks), [outils](https://docs.openclaw.ai/tools)).
> Les noms des paramètres des outils `read`, `write` et `edit` n'y sont pas documentés : le plugin
> suppose `path`. Signalez ce que vous observez.

Ce plugin transmet les hooks d'OpenClaw à la CLI Free-Context, pour qu'OpenClaw ait les mêmes
protections que Claude Code :

| Hook OpenClaw | Ce que fait Free-Context |
| --- | --- |
| `before_tool_call` | Règles Protect (blocage ou demande d'approbation) et redirection des lectures complètes de gros fichiers |
| `after_tool_call`, `message_received` | Journal de session (fichiers modifiés, commandes, demandes) |
| `session_start` | Mémoire du projet, ajoutée au premier prompt |
| `after_compaction` | Session Guide, ajouté au prompt suivant (les hooks de compaction d'OpenClaw ne peuvent pas injecter de texte) |

## Installation

1. Compilez Free-Context : `npm install && npm run build` à la racine du dépôt.
2. Indiquez au plugin comment lancer la CLI, par exemple
   `FREE_CONTEXT_CLI="node /chemin/vers/free-context/dist/cli.js"` (par défaut : `free-context` dans le PATH).
3. Installez ce dossier comme plugin OpenClaw, en suivant la documentation des plugins d'OpenClaw.
4. `message_received` demande l'accès aux conversations : le manifeste le demande
   (`contracts.conversationAccess`) ; selon votre configuration d'OpenClaw, il peut aussi falloir
   `hooks.allowConversationAccess: true`.

Chaque hook lance la CLI (environ 0,2 s sur un portable de 2014). Si Free-Context échoue, le plugin
écrit un avertissement et ne bloque jamais OpenClaw.
