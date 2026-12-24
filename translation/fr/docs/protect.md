🇬🇧 [English version](../../../docs/protect.md)

# Règles Protect

Avant chaque commande shell, lecture ou écriture de fichier de l'agent, Free-Context vérifie des
règles qui laissent passer (`allow`), bloquent (`deny`) ou demandent confirmation (`ask`). Les mêmes
règles s'appliquent aux scripts lancés par `ctx_execute` et `ctx_batch_execute`, dans tous les
langages (c'est le texte du script qui est testé : un script qui construit un nom de fichier pendant
son exécution passe au travers), et les règles de lecture aux fichiers donnés à `ctx_index` ou
montrés par `code_context`.

Règles par défaut : `rm -rf` (ou `Remove-Item -Recurse` dans PowerShell) sur la racine, le dossier personnel, tout le dossier courant ou un
joker (bloqué) ; `git push --force` (confirmation, `--force-with-lease` passe) ; lecture d'un
`.env`, aussi depuis une commande shell ou un script (confirmation) ; écriture hors du dossier du
projet (confirmation) ; changer les réglages de Claude Code ou lancer `free-context permissions` pour
autoriser plus (confirmation) ; changer la liste des dépôts d'où viennent vos [skills](skills.md)
(confirmation).

Vous pouvez en ajouter dans deux fichiers JSON, du plus fort au plus faible :

1. `.free-context/protect.json` dans le projet : règles d'équipe, versionnées avec le code ;
2. `protect.json` dans le dossier de données : vos règles personnelles.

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

`kind` vaut `shell`, `read_file` ou `write_file` (toutes les actions s'il est absent) ; `command`
est une expression régulière, sans différence entre majuscules et minuscules, `path` un motif glob,
`outsideProject: true` vise les fichiers hors du projet. Le premier niveau qui contient une règle
correspondante décide : une règle d'équipe `allow` peut lever une règle par défaut, mais jamais une
de vos règles personnelles `deny` (le fichier d'équipe arrive avec le dépôt cloné). Avec `"mode":
"audit"`, les règles du fichier ne bloquent rien mais chaque action visée est notée dans
<<<<<<< HEAD
`protect-audit.jsonl`, pour tester des règles avant de les activer. Dans le fichier d'équipe, il ne
couvre que les règles d'équipe ; dans votre fichier personnel, il couvre aussi les règles par défaut.
=======
le journal, pour tester des règles avant de les activer. Dans le fichier d'équipe, il ne
couvre que les règles d'équipe ; dans ton fichier personnel, il couvre aussi les règles par défaut.
>>>>>>> origin/main
Un fichier d'équipe invalide est ignoré avec un avertissement, les autres règles s'appliquent
toujours.

Quand une règle demande une confirmation, Claude Code ne propose pas « toujours autoriser » : la
règle perdrait son sens. Pour qu'elle ne demande plus, ajoutez une règle personnelle du même genre
avec l'action `allow`, aussi étroite que possible (dashboard, Réglages, Sécurité, « Règles Protect »,
ou `protect.json`).

## Le journal

Chaque action qu'une règle bloque, soumet à confirmation ou, en mode audit, note seulement devient une
ligne de `protect-audit.jsonl` dans le dossier de données : date, règle, session, projet, et le fichier
ou la commande. Le dashboard l'affiche dans l'onglet Journal. Il ne dit jamais ce qui a été répondu à
une confirmation.

Une machine qui ne dure pas, comme un fil cloud d'un projet Claude, perd ce fichier. Dans le
`protect.json` personnel, `"journal"` désigne un dossier où chaque session laisse aussi son propre
fichier, sans le texte des commandes, qui peut contenir un secret :

```json
{
	"mode": "audit",
	"journal": "/mnt/project-files/free-context-journal",
	"rules": [
		{ "id": "scratch", "kind": "write_file", "path": "/tmp/**", "action": "allow" }
	]
}
```

Ces fichiers se téléchargent puis s'importent dans l'onglet Journal : le nom du fichier devient celui du
fil. La règle `allow` évite de noter les fichiers temporaires. Un fichier d'équipe ne peut pas choisir
ce dossier.

Le journal sert à suivre un agent, pas de preuve : un agent qui écrit des fichiers pourrait le modifier.
Les scripts et fichiers refusés par les outils de Free-Context (`ctx_execute`, `ctx_index`…) n'y sont
pas, ni ce qu'un serveur d'équipe refuse à ses membres.
