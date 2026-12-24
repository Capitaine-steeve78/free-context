🇬🇧 [English version](../../../docs/install.md)

# Ce que l'installation change

Pour Claude Code, `install` déclare le serveur MCP (via `claude mcp add`) et ajoute des hooks
(`PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `PreCompact`, `SessionStart`) dans
`~/.claude/settings.json` ; vos autres hooks ne sont pas touchés. Une copie de l'original est gardée
dans `settings.json.free-context.bak`. Le hook bloque la lecture complète d'un fichier de plus de 50
Ko (outil Read, `cat`, `type`, `Get-Content`) et propose à l'agent d'utiliser `ctx_index` puis
`ctx_search` à la place. Quand une commande Bash ou PowerShell affiche plus de 10 Ko, toute la sortie va dans
l'index pour 24 heures et l'agent n'en voit que le début, la fin, les lignes qui ressemblent à des
problèmes, et le nom pour la chercher (`ctx_search` avec `source`, ou `free-context search` dans le terminal quand la
session a les hooks mais pas les outils MCP, comme les fils cloud d'un projet Claude). Les octets gardés hors du
contexte sont comptés dans les stats sous « Bash (hook) ». Au-delà de 2 Mo, l'agent a sa réponse
tout de suite et la sortie peut être cherchée quelques secondes plus tard. Une commande qui ne fait
qu'afficher des fichiers source (`cat`, `sed -n`, `Get-Content`…, pas un `.log` ni un `.csv`) garde sa sortie jusqu'à
50 Ko, comme une lecture de fichier : coupée, l'agent relirait les mêmes fichiers.

D'autres hooks notent la session (demandes de l'utilisateur, fichiers modifiés, commandes lancées).
Quand Claude Code compacte son contexte, il reçoit la liste de ce que son résumé doit garder (votre
but, vos décisions et vos règles, ce qui est fait et vérifié, l'étape suivante), puis un « Session
Guide » (6 000 caractères au plus) lui est réinjecté : votre première demande et les dernières, les
longues sorties encore consultables, les fichiers modifiés, les commandes lancées. Ce journal
s'efface au bout de 7 jours. Il reste sur votre machine, ou sur le serveur d'équipe pour un [client
léger](team-server.md).

À chaque étape, le modèle relit toute la session : une longue session coûte donc bien plus que
n'importe quelle sortie de commande. Quand la vôtre dépasse 120 000 tokens, Free-Context vous
prévient,
vous et pas l'agent, que c'est le bon moment pour `/compact` : une fois, puis une fois par tranche de
120 000 en plus. La taille vient de la dernière réponse notée dans le journal de Claude Code, sur votre
machine ; seul ce nombre part vers un serveur d'équipe. Ce conseil se règle ou se coupe dans le
dashboard (Réglages, « Sessions trop lourdes ») ou dans `session.json` : `{ "alertTokens": 0 }`.
Free-Context ne compacte jamais à votre place : pour que Claude Code le fasse plus tôt tout seul, voir
son
propre réglage `autoCompactWindow`.

Les agents, sous-agents compris, reçoivent un court texte qui dit quand les outils de Free-Context
valent mieux que leurs outils habituels, et `ctx_execute` et `code_context` sont décrits dès le
début : Claude Code ne montre que le nom des autres [outils](tools.md) tant qu'ils ne servent pas.
Cela ajoute environ 550 tokens à chaque requête envoyée au modèle. Rien n'est bloqué : l'agent garde
le choix.

Un hook qui échoue ne bloque jamais l'agent : il continue, et l'erreur est écrite dans
`hook-errors.log`, dans le dossier de données.

**Après une mise à jour**, les hooks suivent tout seuls la nouvelle version la première fois que votre
agent démarre Free-Context : redémarrez-le. Seuls les hooks ajoutés pour vous par `install`
(`--scope user`) sont changés, une fois par version ; celui que vous retirez reste retiré jusqu'à la
version suivante.

Les hooks demandent Claude Code 2.1.139 ou plus récent. Vous venez de la v0.6.1 ou d'avant ? Relancez une
fois `free-context install` pour ajouter la commande `/free-context`.

## En plugin Claude Code

Si le binaire `free-context` est déjà dans votre PATH, vous pouvez le brancher comme plugin au lieu de
lancer `free-context install` :

```
/plugin marketplace add Capitaine-steeve78/free-context
/plugin install free-context@free-context
```

Utilisez l'un ou l'autre, pas les deux, sinon chaque hook s'exécute deux fois.
`free-context doctor` vérifie seulement ce qu'écrit `free-context install`, pas le plugin.

## Mises à jour

Pendant qu'il tourne, le binaire autonome lit toutes les cinq minutes un petit fichier public du
dépôt, [`docs/updates.json`](../../../docs/updates.json) : la dernière version de chaque canal, et
la
plus ancienne sans faille critique connue. Rien sur vous ou votre machine n'est envoyé. Ensuite :

- une **mise à jour de sécurité critique** est installée tout de suite, donc en 15 minutes après sa
  sortie ;
- **une autre version** est installée environ une heure après sa sortie : une mauvaise version peut
  être retirée avant.

Une machine éteinte ou hors ligne se rattrape à son retour. Une fois par jour, le binaire demande
aussi directement à GitHub, au cas où ce fichier ne pourrait pas être lu. Ce qui est installé est
toujours la release officielle de votre canal, vérifiée par son SHA-256. Le programme lancé garde
l'ancienne version jusqu'au redémarrage de votre agent (un dashboard
[redémarre tout seul](dashboard.md)) ; pour une mise à jour critique, l'agent et le dashboard le
disent.

`free-context update` met à jour tout de suite, `--check` regarde seulement.
`free-context update auto off` arrête les installations automatiques : une mise à jour critique est
alors seulement annoncée.

### Revenir à une version précédente

Une mise à jour garde le binaire qu'elle remplace, jusqu'à trois (environ 50 Mo chacun, compressés),
dans le dossier `versions` du [dossier de données](dashboard.md#où-sont-les-données). Pour revenir à
l'un d'eux : dashboard, Réglages > Général > Mises à jour > Versions précédentes, puis redémarrez votre
agent. Sur un serveur d'équipe, seul un admin le peut, pour le serveur. Bon à savoir :

- vos données restent comme elles sont ;
- la version que vous quittez ne revient pas toute seule : seule une plus récente s'installe d'elle-même.
  « Mettre à jour maintenant » ou `free-context update` l'installent quand même. Une faille critique
  corrigée dans la version quittée est donc seulement annoncée : mettez à jour quand on vous le dit ;
- une version qui a une faille critique connue est signalée, et demande une confirmation ;
- la première version gardée est la première remplacée par la v0.9.0 ou une plus récente. Les scripts
  d'installation remplacent le binaire sans le garder.

## La commande /free-context dans Claude Code

`free-context install` ajoute aussi une commande `/free-context` à Claude Code (dans
`~/.claude/skills/free-context/`, ou dans le `.claude/` du projet avec `--scope project`), et
`free-context uninstall` la retire. Un fichier à vous qui porte le même nom n'est jamais remplacé ni
supprimé.

| Commande                         | Ce qu'elle fait                                                     |
| -------------------------------- | ------------------------------------------------------------------- |
| `/free-context status`           | Ce que Free-Context a économisé dans cette session.                 |
| `/free-context doctor`           | Vérifie l'installation.                                             |
| `/free-context update`           | Installe la dernière version. Sur un serveur d'équipe : admins seulement. |
| `/free-context dashboard`        | Ouvre le dashboard, en arrière-plan : la session continue.          |
| `/free-context search <mots>`    | Cherche dans ce que Free-Context a indexé.                          |

Sans mot, ou avec un autre mot, elle affiche ces commandes. Vous seul pouvez la lancer : l'agent ne la
lance jamais de lui-même. Chaque commande appelle un outil de Free-Context, elle marche donc pareil
sous Windows et sur un client léger. Ce que vous tapez après n'est jamais lancé par un shell : ce
n'est qu'une recherche.

Le plugin apporte la même commande. Claude Code la nomme alors d'après le plugin,
`/free-context:free-context`, et `/free-context` marche aussi tant qu'aucune autre commande ne porte
ce nom. Avec le plugin, ne lancez pas aussi `free-context install`, comme dit plus haut : vous auriez
la commande deux fois.

## Ne plus être interrogé pour chaque outil par Claude Code

« Toujours autoriser », dans Claude Code, vaut pour un outil dans un projet : la question revient
donc au projet suivant. Pour répondre une fois pour tous :

```sh
free-context permissions        # demande quels outils ; ou donnez ask, read ou run
```

| Choix  | Claude Code ne demande plus pour |
| ------ | -------------------------------- |
| `ask`  | rien : il demande à chaque fois (par défaut ; annule aussi un choix précédent). |
| `read` | les outils qui ne font que lire : `code_*`, `ctx_search`, `ctx_stats`, `ctx_doctor`, `memory_search`, `memory_list`, `skill_list`, `skill_read`. |
| `run`  | les mêmes, plus `ctx_execute` et `ctx_batch_execute` : l'agent exécute alors du code sans votre accord. |

Vous seul pouvez autoriser plus : la commande refuse `read` et `run` hors d'un terminal. `run` est fait
pour une machine qui isole tous les scripts (macOS, ou Linux avec bubblewrap). Sous Windows, ou sous
Linux sans bubblewrap, un script peut faire tout ce que vous pouvez faire, comme s'autoriser plus de
choses : la commande le dit et demande une deuxième fois.

Les mises à jour, le chat, l'ajout ou la suppression de notes, l'indexation et les pages web
demandent toujours, et vos propres règles `deny` et `ask` dans Claude Code s'appliquent toujours. Les
[règles Protect](protect.md) vérifient toujours chaque script, mais un script peut leur cacher ce
qu'il fait : avec `run`, un fichier du projet comme `.env` peut être lu sans qu'on vous le demande. Le
choix est écrit dans `~/.claude/settings.json`, quel que soit le projet.
`free-context install` le propose aussi, et `free-context uninstall` le retire.

## Désinstaller

```sh
free-context uninstall
```

La commande demande d'abord quoi supprimer, et ne fait rien avant votre réponse :

1. **Free-Context seulement** (par défaut) : il est retiré de vos agents et le programme est supprimé.
   Vos données restent dans le [dossier de données](dashboard.md#où-sont-les-données), et une
   prochaine installation les retrouve.
2. **Tout** : le dossier de données aussi, avec l'index, les notes de la mémoire, les skills, les
   statistiques, les réglages et les comptes d'équipe. C'est définitif : vous devez taper `yes` pour
   confirmer. Fermez d'abord vos agents et le dashboard : sous Windows, un fichier utilisé ne peut pas
   être supprimé.

Si vous changez d'avis, rien n'est supprimé. Ce qui est dans vos projets (`.free-context/`) reste
toujours, tout comme les données d'un serveur d'équipe auquel vous étiez connecté.

Pour passer d'un client léger au mode local, gardez le programme :
`free-context uninstall --agent claude-code`, puis `free-context install`.

Avec `--agent <id>` ou `--scope project`, la commande retire seulement Free-Context de cet agent ou de
ce projet. Sans terminal (un script, un agent), elle le retire seulement de vos agents : ni le
programme ni vos données ne sont supprimés. Un programme construit depuis le code source se retire avec
`npm uninstall -g free-context`, que la commande vous rappelle. Un serveur d'équipe lancé comme service
a [sa propre commande](team-server.md).

## Construire depuis le code source

Le script d'installation construit la branche main, ou une version de votre choix, avec Node.js 24 ou
plus récent :

```sh
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | FREE_CONTEXT_CHANNEL=v0.8.1 sh
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.ps1))) -Channel v0.8.1
```

Cette version remplace le binaire autonome et ne se met jamais à jour toute seule : le dashboard
affiche le tag ou le commit dont elle vient, et dit quand il y a plus récent. Relancez le script pour
changer de version, ou pour revenir au binaire.

Pour construire le binaire vous-même : `npm run build:binary` (Node 25.5 ou plus récent) l'écrit
dans `build/`. Le code lancé avec `ctx_execute` en JavaScript ou TypeScript a toujours besoin de
Node.js sur la machine.

```
git checkout v0.8.1
npm run build:binary
```
