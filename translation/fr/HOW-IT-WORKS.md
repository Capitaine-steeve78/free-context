🇬🇧 [English version](../../HOW-IT-WORKS.md)

# Comment ça marche

Free-Context se place à trois endroits autour d'un agent de code. Chacun fonctionne sans les autres.

```
            ┌──────────── hooks ────────────┐
 agent ─────┤                               ├──── outils MCP (ctx_*, code_*, memory_*, skill_*)
            └── gateway (option) ── API du modèle
```

## 1. Outils MCP : garder les grosses sorties hors du contexte

L'agent appelle `ctx_execute` au lieu de son shell quand une sortie risque d'être grosse. Le
script tourne dans un sous-processus (`src/core/sandbox.ts`). Une petite sortie revient telle
quelle. Une grosse est découpée en morceaux (`src/core/chunking.ts` : par titres Markdown, puis
par paragraphes, 1 500 caractères au plus) et rangée dans SQLite (`src/core/store.ts`). L'agent
reçoit un aperçu et les passages qui correspondent à son `intent`, puis en demande plus avec
`ctx_search` quand il en a besoin.

La recherche utilise deux index SQLite FTS5 sur les mêmes morceaux : un par mots (avec
racinisation anglaise), un par trigrammes (pour trouver des bouts d'identifiants comme
`UserConfig` dans `parseUserConfig`). Les deux classements sont fusionnés par Reciprocal Rank
Fusion : chaque morceau marque `1 / (60 + rang)` dans chaque liste. Quand la recherche sémantique
est activée, un troisième classement par similarité de vecteurs rejoint la fusion.

Les sorties indexées expirent après 24 heures ; les documents indexés restent jusqu'à leur réindexation.

## 2. Hooks : agir avant et après les outils de l'agent

Un agent appelle `free-context hook --agent <id>` avec un événement JSON sur l'entrée standard.
L'adaptateur de cet agent (`src/adapters/`) le transforme en événement interne (`session_start`,
`user_prompt`, `pre_tool_use`, `post_tool_use`, `pre_compact`, `stop`). Le cœur
(`src/core/hooks.ts`) décide : `allow`, `deny`, `ask`, `rewrite`, `inject`, `replace_output` ou
`notify_user`. L'adaptateur écrit cette décision dans le format de l'agent.

- Avant un outil : règles Protect (`src/core/protect.ts`), puis la garde sur les gros fichiers.
- Après un outil, et à chaque demande : l'événement est noté (`src/core/session.ts`). Une sortie de
  commande de plus de 10 Ko va dans l'index, et l'agent en reçoit le début, la fin et les lignes qui
  ressemblent à des problèmes (Claude Code seulement).
- Avant une compaction : l'agent apprend ce que son résumé doit garder.
- Au début d'une session : le résumé de la mémoire du projet est injecté, et après une compaction,
  le Session Guide (première demande et dernières, longues sorties encore consultables, fichiers
  modifiés, commandes lancées).

Ajouter un agent, c'est écrire un adaptateur et ses fixtures ; le cœur ne change pas.
`test/adapter-contract.ts` fait passer les mêmes vérifications à chaque adaptateur.

## 3. Gateway : un proxy que vous hébergez

`free-context gateway` écoute sur le port 8787. Une requête passe par une liste de middlewares
(`src/gateway/pipeline.ts` : comptes, quota, limite de débit), est transmise à la vraie API avec
la clé du développeur, et la réponse revient en streaming sans modification. Le codec du
fournisseur (`src/providers/`) lit les nombres de tokens dans la réponse pour les noter. Le
dashboard lit les mêmes fichiers SQLite, en lecture seule.

## Données

Tout est dans un seul dossier de données ([où il est](docs/dashboard.md#où-sont-les-données)), en
fichiers SQLite et en lignes JSON : `index.sqlite`, `stats.sqlite`, `sessions.sqlite`,
`gateway.sqlite`, `memory.jsonl`, `protect-audit.jsonl`.

Le réseau ne sert qu'à :

- le gateway, vers l'API que vous avez choisie ;
- `ctx_fetch_and_index` et `ctx_crawl`, vers le site demandé par l'agent ;
- la recherche sémantique, pour télécharger son modèle une fois (ou vers votre Ollama, si vous l'avez choisi) ;
- les mises à jour, pour lire la dernière version sur GitHub et la télécharger ;
- les skills que vous suivez et les listes officielles, lus sur GitHub ([skills](docs/skills.md)) ;
- un client léger, vers votre propre [serveur d'équipe](docs/team-server.md).

Un test échoue si un autre fichier source peut ouvrir une connexion réseau.
