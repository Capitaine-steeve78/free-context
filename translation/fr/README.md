🇬🇧 [English version](../../README.md)

# Free-Context

[![GitHub Release](https://img.shields.io/github/v/release/Capitaine-steeve78/free-context?include_prereleases&display_name=release&style=flat&link=https%3A%2F%2Fgithub.com%2FCapitaine-steeve78%2Ffree-context%2Freleases)](https://github.com/Capitaine-steeve78/free-context/releases)
[![GitHub repo size](https://img.shields.io/github/repo-size/Capitaine-steeve78/free-context?link=https%3A%2F%2Fgithub.com%2FCapitaine-steeve78%2Ffree-context)](https://github.com/Capitaine-steeve78/free-context)
[![GitHub License](https://img.shields.io/github/license/Capitaine-steeve78/free-context?link=https%3A%2F%2Fgithub.com%2FCapitaine-steeve78%2Ffree-context%3Ftab%3DApache-2.0-1-ov-file)](https://github.com/Capitaine-steeve78/free-context?tab=Apache-2.0-1-ov-file)
[![GitHub Downloads (all assets, all releases)](https://img.shields.io/github/downloads/Capitaine-steeve78/free-context/total?color=darkblue&link=https%3A%2F%2Fgithub.com%2FCapitaine-steeve78%2Ffree-context)](https://github.com/Capitaine-steeve78/free-context)

Free-Context garde les grosses sorties d'outils hors de la fenêtre de contexte des agents de
code comme Claude Code. L'agent lance ses commandes, lit ses logs et ses pages web à travers lui,
et seuls les passages utiles arrivent dans son contexte. Libre (Apache-2.0), auto-hébergeable,
sans télémétrie.

> [!CAUTION]
> Free-Context est encore en plein développement. Il peut encore contenir des failles de
> sécurité, y compris dans son sandbox : ne comptez pas sur lui seul pour protéger une machine ou
> des données sensibles. Signalez toute faille trouvée comme expliqué dans
> [SECURITY.md](SECURITY.md).

## Installation

Chaque release GitHub contient un binaire autonome pour Windows (x64), Linux (x64, arm64) et macOS
(puces Apple) : rien d'autre à installer. Seuls les scripts que lance votre agent ont besoin de leur
langage sur la machine (Node.js, Python...).

```sh
# Linux, macOS
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh
```

```powershell
# Windows
irm https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.ps1 | iex
```

Le script télécharge le binaire de la dernière release pour votre système, dans `~/.local/bin`
(Linux, macOS) ou `%LOCALAPPDATA%\Programs\free-context` (Windows), ajoute ce dossier à votre PATH, puis
branche Free-Context sur les agents qu'il trouve. Redémarrez ensuite votre agent. Sans binaire pour
votre système, il faut Node.js 24 ou plus récent. Le binaire se met ensuite à jour tout seul
pendant qu'il tourne, vers la dernière version du canal choisi : environ une heure après sa sortie,
ou en 15 minutes pour une mise à jour de sécurité critique. La nouvelle version sert une fois votre
agent redémarré. [Comment marchent les mises à jour](docs/install.md#mises-à-jour).

Le script pose deux questions. D'abord, comment vous allez l'utiliser : tout sur cette machine, branché
sur vos agents (par défaut) ; un [serveur d'équipe](docs/team-server.md) seulement, sans réglage
d'agent ; ou un client léger d'un serveur d'équipe, qui demande ensuite l'adresse du serveur et votre
jeton. Ensuite, quoi installer : la dernière release (par défaut), la dernière pre-release, ou,
construite depuis le code source avec Node.js 24+, la branche main ou une version de votre choix. Sans
terminal, les choix par défaut s'appliquent. Des variables répondent sans demander :
`FREE_CONTEXT_MODE=all|server|client` (avec `FREE_CONTEXT_SERVER` et `FREE_CONTEXT_TOKEN` pour un
client) et `FREE_CONTEXT_CHANNEL=stable|prerelease|main|v0.7.0`. [Ce que l'installation
change](docs/install.md).

## Commandes de base

| Commande                          | Ce qu'elle fait                                                     |
| --------------------------------- | ------------------------------------------------------------------- |
| `free-context install`            | Branche Free-Context sur vos agents (`--scope project` : ce dossier seulement). |
| `free-context uninstall`          | Le désinstalle, et demande s'il faut [garder vos données](docs/install.md#désinstaller). |
| `free-context doctor`             | Vérifie l'installation.                                             |
| `free-context dashboard`          | Lance le dashboard local : ouvre http://127.0.0.1:8788.             |
| `free-context server`             | Lance un serveur d'équipe : serveur partagé, gateway et dashboard ensemble. |
| `free-context team add <nom>`     | Crée un compte d'équipe et affiche son jeton.                       |
| `free-context install --connect <url> --token <fc_...>` | Fait de cette machine un client léger d'un serveur d'équipe. |
| `free-context remote on\|off`     | Ouvre ou ferme le serveur d'équipe à Claude.ai et aux applis mobiles. |
| `free-context config`             | Affiche et change les réglages dans le terminal, comme l'onglet Réglages du dashboard. |
| `free-context permissions`       | Choisit les outils que Claude Code peut utiliser sans demander.       |
| `free-context embeddings`         | Choisit le modèle de la recherche sémantique (multilingue, toutes langues, léger ou aucun). |
| `free-context update`             | Installe tout de suite la dernière version (`--check` pour seulement regarder). |

Dans Claude Code, tapez `/free-context` pour voir ce qui a été économisé, vérifier l'installation,
mettre à jour, ouvrir le dashboard ou chercher
([la commande](docs/install.md#la-commande-free-context-dans-claude-code)).

## Ce que fait Free-Context

Un agent qui lit un log de 3 Mo ou une longue page web remplit son contexte de texte qu'il
n'utilisera jamais, puis oublie le début de la conversation. Free-Context est un serveur MCP avec
des hooks qui l'évite : les scripts tournent dans un processus à part ([outils MCP](docs/tools.md)),
les grosses sorties sont indexées dans une base SQLite locale, et l'agent y cherche les lignes dont
il a besoin. Sur des données générées, un log de 3 Mo arrive dans le contexte en moins de 5 Ko
(sans lui, Claude Code montre les 2 premiers Ko d'une sortie aussi longue, puis l'agent lit le fichier
par morceaux). Sur
une session entière, l'économie est bien plus petite : les sorties de commandes ne sont qu'une
partie de ce que lit le modèle ([banc d'essai et ses limites](BENCHMARKS.md)). Les hooks bloquent la
lecture complète des fichiers de plus de 50 Ko, et un court résumé de la session est rendu à l'agent
après qu'il a compacté son contexte. Vous êtes prévenu quand une session est devenue si grosse que la
compacter ferait gagner beaucoup.

Autour de ce cœur : une [mémoire de projet](docs/memory.md) gardée d'une session à l'autre, un
[graphe de code](docs/tools.md) qui dit qui utilise une fonction sans lire les fichiers, la
[recherche sémantique](docs/semantic-search.md) avec un modèle intégré, des [règles Protect](docs/protect.md)
qui bloquent les commandes risquées, [trois skills prêts à l'emploi](../../assets/skills)
et [un marketplace](docs/skills.md) qui en tient d'autres à jour depuis les dépôts que vous suivez, une [gateway auto-hébergée](docs/gateway.md) qui compte les
jetons et les coûts par développeur, et un [dashboard Insight](docs/dashboard.md). Une équipe peut
partager un [serveur](docs/team-server.md), avec des clients légers, l'accès depuis
[Claude.ai et le mobile](docs/claude-ai-connector.md) et, si un admin l'active, un [chat entre les
IA](docs/team-server.md#chat-entre-les-ia). Claude Code est pris en charge aujourd'hui,
et [OpenClaw](docs/openclaw.md) par un plugin : voir [ce qui marche dans quelle
app](docs/compatibility.md) et [avec quels langages](docs/languages.md). Comment c'est construit :
[architecture](docs/architecture.md), [fonctionnement](HOW-IT-WORKS.md),
[développement](docs/development.md).

Le code lancé par l'agent ne voit que son dossier temporaire et le projet, sans réseau : dans tous
les langages sous Linux (avec bubblewrap installé) et macOS, seulement pour JavaScript et TypeScript
sous Windows. Voir [SECURITY.md](SECURITY.md).

## Inspiration

Free-Context s'inspire de [context-mode](https://github.com/mksglu/context-mode) (garder les
sorties d'outils hors du contexte) et de [GitNexus](https://github.com/abhigyanpatwari/GitNexus)
(un graphe de code pour les agents) ; l'idée d'explorer un site entier vient de
[Firecrawl](https://github.com/firecrawl/firecrawl). C'est une réécriture clean-room : aucun code,
texte ou test n'a été repris de ces projets. Les règles sont dans [CLEAN-ROOM.md](CLEAN-ROOM.md).

## Contribuer

Lire d'abord [CONTRIBUTING.md](CONTRIBUTING.md) et [CLEAN-ROOM.md](CLEAN-ROOM.md). Failles de
sécurité : [SECURITY.md](SECURITY.md).

## Licence

[Apache-2.0](../../LICENSE). Voir aussi [NOTICE.md](NOTICE.md).
