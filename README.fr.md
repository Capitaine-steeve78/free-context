🇬🇧 [English version](README.md)

# Free-Context

Serveur MCP libre (Apache-2.0) qui garde les grosses sorties d'outils hors de la fenêtre de
contexte des agents de code : exécution isolée, indexation SQLite FTS5 et recherche, hooks par
agent, suivi de session. Aucune télémétrie.

> Projet en démarrage : premier MVP utilisable, pas encore publié sur npm.

## Outils MCP

| Outil                 | Rôle                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------ |
| `ctx_execute`         | Exécute un script (JS, TS, Python, shell, PowerShell). Une grosse sortie est indexée.      |
| `ctx_batch_execute`   | Lance jusqu'à 20 scripts (4 à la fois), indexe les sorties et répond à des requêtes dessus. |
| `ctx_index`           | Range un texte ou un fichier dans la base de recherche locale.                             |
| `ctx_fetch_and_index` | Télécharge une page web, la convertit en texte et l'indexe (cache, protection SSRF).       |
| `ctx_search`          | Retrouve les passages pertinents (SQLite FTS5, mots + trigrammes, fusion RRF ; en option, par le sens). |
| `ctx_stats`           | Montre combien d'octets ont été gardés hors du contexte.                                   |
| `ctx_doctor`          | Vérifie l'installation (Node.js, SQLite FTS5, dossier de données, langages, agents).       |
| `memory_save`, `memory_search`, `memory_list`, `memory_delete` | Notes courtes sur le projet, gardées d'une session à l'autre. |
| `code_context`        | Où une fonction, une classe ou une méthode est définie, qui l'utilise et ce qu'elle utilise, sans lire les fichiers (TypeScript, JavaScript et Python). |
| `code_impact`         | Ce qu'un changement d'un symbole peut toucher : ses utilisateurs, puis les leurs, niveau par niveau. |
| `code_search`         | Trouve des symboles par des mots de leur nom, de leur classe ou de leur fichier (`protect refusal` → protectRefusal). |
| `skill_list`, `skill_read` | Les skills de l'équipe : la liste (nom et quand s'en servir), puis les instructions d'un skill à la demande. |
| `code_changes`        | Ce que touchent les modifications non commitées (`git diff`, ou par rapport à une branche), puis ce qui l'utilise. |

Mesuré sur des données générées (`npm run bench`, voir [BENCHMARKS.fr.md](BENCHMARKS.fr.md)) : un
log de 3 Mo, un grep de 230 Ko et une page de documentation de 500 Ko arrivent chacun dans le
contexte en moins de 5 Ko, et la ligne que cherchait l'agent est toujours dans la réponse.

Attention : le sandbox est pour l'instant un simple sous-processus (délai maximal, sortie plafonnée
à 20 Mo par flux en gardant le début et la fin, environnement nettoyé). Il n'empêche pas l'accès aux fichiers ni au réseau. Voir
[SECURITY.fr.md](SECURITY.fr.md).

## Installation

Rien à installer avant : chaque release GitHub contient un binaire autonome pour Windows (x64),
Linux (x64, arm64) et macOS (puces Apple). Aucun registre npm n'est utilisé.

```sh
# Linux, macOS
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh
```

```powershell
# Windows
irm https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.ps1 | iex
```

Le script télécharge le binaire de la dernière release pour ton système, dans `~/.local/bin`
(Linux, macOS) ou `%LOCALAPPDATA%\Programs\free-context` (Windows, ajouté à ton PATH), puis lance
`free-context install`. Sans binaire pour ton système, ou avant la première release, il lui faut
Node.js 24 ou plus récent : il installe l'archive de la release avec npm, ou compile la branche
`main`.

Pour construire le binaire toi-même : `npm run build:binary` (Node 25.5 ou plus récent) l'écrit
dans `build/`. Le code lancé avec `ctx_execute` en JavaScript ou TypeScript a toujours besoin de
Node.js sur la machine.

Tant que le dépôt est privé, les commandes ci-dessus ne peuvent pas télécharger le script : clone
le dépôt et lance `sh install.sh` ou `.\install.ps1` depuis celui-ci. Le script télécharge alors
avec tes identifiants git, ou avec un jeton dans `GITHUB_TOKEN`.

`free-context install` trouve les agents présents sur ta machine (Claude Code aujourd'hui) et y
branche Free-Context, pour tous tes projets (`--scope project` : seulement le dossier courant).
Redémarre ensuite l'agent. `free-context doctor` vérifie que tout est en place,
`free-context uninstall` retire tout, et relancer le script fait la mise à jour.

Pour Claude Code, `install` déclare le serveur MCP (via `claude mcp add`) et ajoute des hooks (`PreToolUse`,
`PostToolUse`, `UserPromptSubmit`, `SessionStart`) dans `~/.claude/settings.json` ; tes autres
hooks ne sont pas touchés. Une copie de l'original est gardée dans `settings.json.free-context.bak`.
Le hook bloque la lecture complète d'un fichier de plus de 50 Ko (outil Read, `cat`, `type`,
`Get-Content`) et propose à l'agent d'utiliser `ctx_index` puis `ctx_search` à la place.

D'autres hooks notent la session (demandes de l'utilisateur, fichiers modifiés, commandes lancées).
Quand Claude Code compacte son contexte, un « Session Guide » court lui est réinjecté pour qu'il
reprenne sans perdre le fil. Ce journal reste local et s'efface au bout de 7 jours.

## Mémoire de projet

Les outils `memory_*` gardent des faits courts sur un projet d'une session à l'autre : une
décision, une commande de build, un piège connu. Un résumé est injecté au début de chaque session.

- les notes `personal` restent sur ta machine (`memory.jsonl` dans le dossier de données) ;
- les notes `team` vont dans `.free-context/memory.jsonl` dans le projet, pour être commitées et partagées.

Une note fait au plus 1 000 caractères, et une note qui ressemble à un secret (clé d'API, clé
privée, mot de passe) est refusée.

## Autres agents : OpenClaw

[integrations/openclaw](integrations/openclaw/README.fr.md) contient un plugin qui transmet les
hooks d'OpenClaw à `free-context hook --agent openclaw` : mêmes règles Protect, même garde sur
les gros fichiers, même suivi de session. Pas encore testé sur un vrai OpenClaw.

## Recherche sémantique (option)

Par défaut, `ctx_search` cherche des mots. Avec un [Ollama](https://ollama.com) local, il peut
aussi chercher par le sens (chercher « voiture » trouve un passage qui parle d'« automobile ») :

```sh
ollama pull nomic-embed-text
FREE_CONTEXT_EMBEDDINGS=ollama free-context serve
```

| Variable                       | Défaut                   |
| ------------------------------ | ------------------------ |
| `FREE_CONTEXT_EMBEDDINGS`      | `off` (ou `ollama`)      |
| `FREE_CONTEXT_OLLAMA_URL`      | `http://127.0.0.1:11434` |
| `FREE_CONTEXT_EMBEDDING_MODEL` | `nomic-embed-text`       |

Les mêmes réglages peuvent être enregistrés dans `embeddings.json` dans le dossier de données
(depuis le dashboard) ; les variables gagnent quand les deux sont définis. Les vecteurs sont
rangés dans le même fichier SQLite. Si Ollama ne répond pas, la recherche
continue sur les mots seuls et le signale. Pas encore testé avec un vrai Ollama.

## Serveur d'équipe partagé (option)

Par défaut tout tourne sur ta machine et rien d'autre n'est nécessaire. Une équipe peut à la
place faire tourner Free-Context sur un serveur et ne garder qu'un client léger sur chaque machine :

| Sur la machine de chaque développeur : le client léger | Sur le serveur : tout le reste |
| ------------------------------------------------------ | ------------------------------ |
| Démarré par l'agent comme la version locale. Exécute les commandes de `ctx_execute` et `ctx_batch_execute` (c'est là que se trouve le projet) et envoie leur sortie brute au serveur. Relaie les hooks et les autres appels d'outils. Aucune base de données. | Indexation et recherche, aperçus et passages, mémoire (notes d'équipe, et notes personnelles par membre), règles Protect, statistiques, journal de session, gateway et dashboard. |

**Sur le serveur**, une seule commande lance le serveur partagé (port 8789), le gateway (8787) et
le dashboard (8788) :

```sh
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh -s -- --server
free-context server --host 0.0.0.0
```

Au premier démarrage, elle crée un compte `admin` et affiche son jeton ; ajoute un compte par
développeur avec `free-context team add <nom>` ou depuis le dashboard. Sans `--token`, le
dashboard reçoit un nouveau jeton à chaque démarrage, affiché dans la sortie. Le gateway ne
démarre au-delà de cette machine qu'une fois `"auth": "required"` mis dans `gateway.json`. Chaque
partie peut aussi tourner seule : `free-context serve --http`, `free-context gateway`,
`free-context dashboard`.

**Sur la machine de chaque développeur**, installe comme d'habitude en donnant le serveur et ton jeton :

```sh
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh -s -- --connect http://<serveur>:8789 --token fc_...
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.ps1))) -Connect http://<serveur>:8789 -Token fc_...
```

(Déjà installé : `free-context install --connect http://<serveur>:8789 --token fc_...`.)
L'adresse et le jeton sont enregistrés dans `client.json` dans le dossier de données ;
`free-context uninstall` le supprime. Les variables `FREE_CONTEXT_SERVER` et `FREE_CONTEXT_TOKEN`
peuvent remplacer ce fichier.

**Si le serveur ne répond pas** (au démarrage sous 5 secondes, ou pendant une session), le client
bascule sur le mode tout-local pour le reste de la session : mêmes outils, avec les données de
cette machine. Une commande n'est jamais lancée deux fois dans ce cas. Redémarre l'agent pour
réutiliser le serveur.

Les règles d'équipe du projet (`.free-context/protect.json`) s'appliquent toujours : le client
les envoie à chaque vérification. Le `protect.json` du serveur (modifiable dans le dashboard) sert
de niveau personnel. Les sorties des commandes partent vers le serveur : mets-le derrière HTTPS
(un reverse proxy) dès qu'il sort de ton réseau local.

D'autres clients MCP peuvent aussi utiliser directement l'index et la mémoire du serveur, sans
exécuter de code :
`claude mcp add --transport http free-context-team http://<serveur>:8789/mcp --header "Authorization: Bearer fc_..."`.

## Connecteur Claude.ai et mobile (option)

Le serveur partagé peut être ajouté à Claude.ai comme connecteur personnalisé, puis utilisé depuis
le web, l'application de bureau et le mobile : recherche dans l'index, pages web, mémoire. Les
commandes ne tournent toujours que par le client léger, sur ta machine.

1. **L'accès distant doit être activé.** Il est désactivé par défaut sur un serveur qui écoute
   sur 127.0.0.1, et activé par défaut pour une installation « server only » (`--server`). Vérifie
   ou change-le avec `free-context remote`, `free-context remote on|off`, ou dans les réglages du
   dashboard. Ça s'applique tout de suite ; le client léger est toujours servi.
2. **Le serveur a besoin d'une adresse HTTPS publique**, car Claude se connecte depuis les serveurs
   d'Anthropic. Mets un reverse proxy devant le port 8789, par exemple avec Caddy :
   `free-context.example.com { reverse_proxy 127.0.0.1:8789 }`.
3. **Dans Claude.ai** : Paramètres, Connecteurs, Ajouter un connecteur personnalisé. Adresse :
   `https://free-context.example.com/mcp`. Connexion : clé API, en-tête `Authorization`, valeur
   `Bearer fc_...` (ton jeton d'équipe, avec le mot Bearer).

Tous ceux qui utilisent le même connecteur avec le même jeton sont la même personne pour le
serveur (notes personnelles partagées). Pas encore testé avec le vrai Claude.ai.

## Règles Protect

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

## Gateway self-host

Un proxy local entre tes agents et les API de modèles : chaque requête passe par des middlewares
(comptes, quotas, limite de débit), est journalisée (modèle, tokens, coût estimé) et repart vers
l'API d'origine avec ta propre clé, qui n'est jamais stockée. Le streaming est transmis tel quel.

```sh
free-context gateway                       # écoute sur http://127.0.0.1:8787
ANTHROPIC_BASE_URL=http://127.0.0.1:8787 claude  # Claude Code passe par le gateway
```

| Route                  | API d'origine par défaut    | Variable pour la changer          |
| ---------------------- | --------------------------- | --------------------------------- |
| `/v1/messages`         | `https://api.anthropic.com` | `FREE_CONTEXT_ANTHROPIC_UPSTREAM` |
| `/v1/chat/completions` | `https://api.openai.com`    | `FREE_CONTEXT_OPENAI_UPSTREAM`    |

Le journal est dans `gateway.sqlite`. Pour avoir les coûts, crée `prices.json` dans le dossier de
données (dollars par million de tokens) ; aucun prix n'est fourni par défaut car ils changent souvent :

```json
{
	"nom-exact-du-modele": {
		"input": 3,
		"output": 15,
		"cacheRead": 0.3,
		"cacheWrite": 3.75
	}
}
```

### Équipes

Pour partager un gateway entre plusieurs développeurs, crée `gateway.json` dans le dossier de données :

```json
{
	"auth": "required",
	"quota": { "monthlyRequests": 5000, "mode": "hard", "overage": 500 },
	"requestsPerMinute": 60,
	"retentionDays": 30
}
```

```sh
free-context team add alice           # affiche le jeton d'alice une seule fois (fc_...)
free-context team list
free-context team remove alice
free-context gateway --host 0.0.0.0   # refusé tant que "auth" vaut "off"
```

Chaque développeur envoie son jeton dans l'en-tête `x-free-context-token` ; le gateway le retire
avant de transmettre. Un quota `soft` prévient seulement, `hard` refuse au-delà de
`monthlyRequests + overage`. Le journal est purgé après `retentionDays` jours.

## Dashboard Insight

```sh
free-context dashboard    # http://127.0.0.1:8788
```

Une page locale pour voir et gérer Free-Context. Elle ne charge rien depuis internet.

| Onglet   | Ce que tu peux faire                                                                     |
| -------- | ---------------------------------------------------------------------------------------- |
| Activity | Octets économisés par jour et par outil, requêtes et coûts du gateway, sessions récentes ; supprimer une source indexée. |
| Team     | Ajouter un compte du gateway (son jeton n'est affiché qu'une fois) ou en retirer un.     |
| Memory   | Voir et supprimer tes notes personnelles, tous projets confondus.                        |
| Skills   | Écrire, activer ou désactiver, modifier et supprimer les skills de l'équipe (`SKILL.md` avec un nom et une description). |
| Code     | Voir les projets du graphe de code (fichiers, symboles, dernière mise à jour) et chercher dans leurs symboles. |
| Settings | Modifier `protect.json`, `gateway.json`, `prices.json` et `embeddings.json` ; chaque fichier est vérifié avant d'être enregistré. |

Pour l'ouvrir au-delà de cette machine, donne un jeton (`--token` ou `FREE_CONTEXT_DASHBOARD_TOKEN`).
Chaque modification demande en plus une clé d'écriture que seule la page servie par le dashboard
connaît : un autre site ouvert dans ton navigateur ne peut rien changer.

Les données sont rangées dans `%LOCALAPPDATA%\free-context` (Windows), `~/.local/share/free-context`
(Linux) ou `~/Library/Application Support/free-context` (macOS). La variable
`FREE_CONTEXT_DATA_DIR` permet de changer ce dossier.

## Architecture

Le cœur ne connaît aucun agent ni aucun fournisseur de modèle.

| Dossier         | Rôle                                                          |
| --------------- | ------------------------------------------------------------- |
| `src/core`      | Logique pure : sandbox, index, mémoire, règles, statistiques. |
| `src/adapters`  | Un module par agent (Claude Code, OpenClaw).                  |
| `src/providers` | Un module par API de modèle, utilisé par le gateway.          |
| `src/gateway`   | Le proxy self-host, ses comptes et ses quotas.                |
| `src/dashboard` | Le dashboard Insight local.                                   |
| `src/web`       | Téléchargement de pages web (SSRF, robots.txt, HTML en texte). |
| `src/embeddings`| Recherche sémantique optionnelle via Ollama.                  |
| `src/shared`    | Le serveur d'équipe partagé (MCP en HTTP).                    |
| `src/client`    | Le client léger d'un serveur partagé.                         |
| `src/code`      | Le graphe de code (tree-sitter, en WebAssembly).              |

`src/core` n'importe jamais `adapters` ni `providers`, et seuls les dossiers ci-dessus qui
en ont besoin peuvent ouvrir ou accepter une connexion réseau : des tests vérifient les deux. Détails dans
[HOW-IT-WORKS.fr.md](HOW-IT-WORKS.fr.md).

## Développement

Prérequis : Node.js 24 ou plus récent.

```sh
npm install
npm run check   # lint (Biome) + typecheck (tsc) + tests (Vitest)
npm run build   # compile dans dist/
npm run format  # corrige le formatage
npm run bench   # banc d'essai reproductible (BENCHMARKS.fr.md)
```

La CI GitHub Actions se lance à la main : onglet Actions, workflow CI, « Run workflow ».

## Contribuer

Lire d'abord [CONTRIBUTING.fr.md](CONTRIBUTING.fr.md) et [CLEAN-ROOM.fr.md](CLEAN-ROOM.fr.md) :
aucune ligne de code, de texte ou de test ne doit venir de context-mode. Failles de sécurité :
[SECURITY.fr.md](SECURITY.fr.md).

## Licence

[Apache-2.0](LICENSE). Voir aussi [NOTICE.md](NOTICE.fr.md).
