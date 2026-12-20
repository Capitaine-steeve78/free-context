🇬🇧 [English version](../../../docs/install.md)

# Ce que l'installation change

Pour Claude Code, `install` déclare le serveur MCP (via `claude mcp add`) et ajoute des hooks (`PreToolUse`,
`PostToolUse`, `UserPromptSubmit`, `SessionStart`) dans `~/.claude/settings.json` ; tes autres
hooks ne sont pas touchés. Une copie de l'original est gardée dans `settings.json.free-context.bak`.
Le hook bloque la lecture complète d'un fichier de plus de 50 Ko (outil Read, `cat`, `type`,
`Get-Content`) et propose à l'agent d'utiliser `ctx_index` puis `ctx_search` à la place.

D'autres hooks notent la session (demandes de l'utilisateur, fichiers modifiés, commandes lancées).
Quand Claude Code compacte son contexte, un « Session Guide » court lui est réinjecté pour qu'il
reprenne sans perdre le fil. Ce journal reste local et s'efface au bout de 7 jours.

Pour construire le binaire toi-même : `npm run build:binary` (Node 25.5 ou plus récent) l'écrit
dans `build/`. Le code lancé avec `ctx_execute` en JavaScript ou TypeScript a toujours besoin de
Node.js sur la machine.
