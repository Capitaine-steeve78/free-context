🇬🇧 [English version](../../../docs/protect.md)

# Règles Protect

Avant chaque commande shell, lecture ou écriture de fichier de l'agent, Free-Context vérifie des
règles qui laissent passer (`allow`), bloquent (`deny`) ou demandent confirmation (`ask`). Les mêmes
règles s'appliquent aux scripts shell lancés par `ctx_execute`.

Règles par défaut : `rm -rf` sur la racine, le dossier personnel ou un joker (bloqué) ;
`git push --force` (confirmation, `--force-with-lease` passe) ; lecture d'un `.env` (confirmation) ;
écriture hors du dossier du projet (confirmation).

Tu peux en ajouter dans deux fichiers JSON, du plus fort au plus faible :

1. `.free-context/protect.json` dans le projet : règles d'équipe, versionnées avec le code ;
2. `protect.json` dans le dossier de données : tes règles personnelles.

```json
{
	"mode": "enforce",
	"rules": [
		{
			"id": "pas-de-prod",
			"kind": "shell",
			"command": "kubectl .*--context=prod",
			"action": "deny",
			"message": "Pas de commande sur la prod depuis un agent."
		},
		{
			"id": "migrations",
			"kind": "write_file",
			"path": "**/migrations/**",
			"action": "ask",
			"message": "Modification d'une migration de base de données."
		}
	]
}
```

`kind` vaut `shell`, `read_file` ou `write_file` ; `command` est une expression régulière, `path` un
motif glob, `outsideProject: true` vise les fichiers hors du projet. Le premier niveau qui contient
une règle correspondante décide : une règle d'équipe `allow` peut lever une règle par défaut.
Avec `"mode": "audit"`, rien n'est bloqué mais chaque action visée est notée dans
`protect-audit.jsonl`, pour tester des règles avant de les activer.
