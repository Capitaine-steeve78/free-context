🇬🇧 [English version](../../../docs/install.md)

# Ce que l'installation change

Pour Claude Code, `install` déclare le serveur MCP (via `claude mcp add`) et ajoute des hooks (`PreToolUse`,
`PostToolUse`, `UserPromptSubmit`, `SessionStart`) dans `~/.claude/settings.json` ; tes autres
hooks ne sont pas touchés. Une copie de l'original est gardée dans `settings.json.free-context.bak`.
Le hook bloque la lecture complète d'un fichier de plus de 50 Ko (outil Read, `cat`, `type`,
`Get-Content`) et propose à l'agent d'utiliser `ctx_index` puis `ctx_search` à la place. Quand
une commande Bash affiche plus de 10 Ko, toute la sortie va dans l'index pour 24 heures et l'agent
n'en voit que le début, la fin, les lignes qui ressemblent à des problèmes, et le nom pour la
chercher (`ctx_search` avec `source`). Les octets gardés hors du contexte sont comptés dans les
stats sous « Bash (hook) ».

D'autres hooks notent la session (demandes de l'utilisateur, fichiers modifiés, commandes lancées).
Quand Claude Code compacte son contexte, un « Session Guide » court lui est réinjecté pour qu'il
reprenne sans perdre le fil. Ce journal reste local et s'efface au bout de 7 jours.

## En plugin Claude Code

Si le binaire `free-context` est déjà dans ton PATH, tu peux le brancher comme plugin au lieu de
lancer `free-context install` :

```
/plugin marketplace add Capitaine-steeve78/free-context
/plugin install free-context@free-context
```

Utilise l'un ou l'autre, pas les deux, sinon chaque hook s'exécute deux fois.
`free-context doctor` vérifie seulement ce qu'écrit `free-context install`, pas le plugin.

## Construire depuis le code source

Pour construire le binaire toi-même : `npm run build:binary` (Node 25.5 ou plus récent) l'écrit
dans `build/`. Le code lancé avec `ctx_execute` en JavaScript ou TypeScript a toujours besoin de
Node.js sur la machine.

Le numéro de version est écrit par le workflow de release après la publication : le code d'un tag
porte encore le numéro précédent (le tag `v0.5.1` indique 0.5.0), alors que les binaires de la
release ont le bon. Pour compiler un tag avec son propre numéro, écris-le avant de compiler :

```
git checkout v0.5.1
node scripts/set-version.mjs v0.5.1
npm run build:binary
```
