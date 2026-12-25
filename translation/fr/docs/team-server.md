🇬🇧 [English version](../../../docs/team-server.md)

# Serveur d'équipe partagé (option)

Par défaut tout tourne sur votre machine et rien d'autre n'est nécessaire. Une équipe peut à la
place faire tourner Free-Context sur un serveur et ne garder qu'un client léger sur chaque machine :

| Sur la machine de chaque développeur : le client léger | Sur le serveur : tout le reste |
| ------------------------------------------------------ | ------------------------------ |
| Démarré par l'agent comme la version locale. Exécute les commandes de `ctx_execute` et `ctx_batch_execute` (c'est là que se trouve le projet) et envoie leur sortie brute au serveur. Relaie les hooks et les autres appels d'outils. Aucune base de données, sauf pendant que le serveur ne répond pas. | Indexation et recherche, aperçus et passages, mémoire (notes d'équipe, et notes personnelles par membre), règles Protect, statistiques, journal de session, gateway et dashboard. |

**Sur le serveur**, une seule commande lance le serveur partagé (port 8789), le gateway (8787) et
le dashboard (8788) s'il est activé :

```sh
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh -s -- --server
free-context server
```

Il ne répond alors qu'à cette machine, par exemple pour un reverse proxy avec HTTPS. Pour l'ouvrir
au réseau, donnez-lui un certificat : `free-context server --host 0.0.0.0 --tls-cert <fichier>
--tls-key <fichier>`. Sans certificat, les jetons et les sorties de commandes peuvent être lus en
chemin.

Au premier démarrage, la commande crée un compte `admin` et affiche son jeton (sans terminal, elle
l'écrit dans `first-admin-token.txt` dans le dossier de données, pas dans les logs) ; ajoutez un
compte par développeur avec `free-context team add <nom>` (`--admin` pour un admin) ou depuis le
dashboard. Le gateway ne démarre au-delà de cette machine qu'une fois `"auth": "required"` mis dans
`gateway.json`. Chaque partie peut aussi tourner seule : `free-context serve --http`, `free-context
gateway`, `free-context dashboard`.

**En service systemd (Linux).** Quand systemd tourne, l'installation du serveur demande s'il faut
le lancer en service (`FREE_CONTEXT_SERVICE=yes` ou `no` répond d'avance). Il :

- tourne sous son propre utilisateur `free-context`, sans droits root, avec son binaire et ses
  données dans `/var/lib/free-context` (il peut ainsi se mettre à jour lui-même) ;
- démarre au boot et redémarre après un plantage ;
- redémarre quand son binaire change, donc une mise à jour (l'automatique, `ctx_update` par un
  admin, ou une nouvelle installation) sert tout de suite ;
- garde qui peut le joindre dans `/etc/free-context/server.env`, lisible par root seulement ;
- donne la commande `free-context` à tous les utilisateurs de la machine qui ont droit à `sudo`, par
  `/usr/local/bin/free-context` : elle tourne sous l'utilisateur du service, sur les données du
  serveur. La copie que le script avait mise dans votre `~/.local/bin` est retirée, sauf si l'un de
  vos agents s'en sert.

**Qui peut joindre le service.** L'installation le demande : cette machine seulement (par défaut),
le réseau en HTTPS (elle demande le certificat et sa clé, que l'utilisateur `free-context` doit
pouvoir lire), ou le réseau en HTTP simple. `FREE_CONTEXT_HOST` (`127.0.0.1` ou `0.0.0.0`),
`FREE_CONTEXT_TLS_CERT` et `FREE_CONTEXT_TLS_KEY` répondent d'avance. Une nouvelle installation garde
la réponse, et un service installé avant la v0.7.0 reste ouvert au réseau comme avant. Pour changer,
modifiez ces mêmes noms dans `/etc/free-context/server.env`, puis
`sudo systemctl restart free-context`.

Le premier jeton `admin` est dans
`/var/lib/free-context/.local/share/free-context/first-admin-token.txt` : lisez-le avec `sudo cat`,
puis supprimez le fichier. Les comptes s'ajoutent avec
`free-context team add <nom>`, ou depuis le
dashboard. Pour retirer le service, lancez la commande ci-dessous. Elle demande s'il faut garder les
données (dans `/var/lib/free-context`) et les réglages (dans `/etc/free-context`), le choix par défaut,
ou les supprimer aussi ; sans terminal, elle les garde. `FREE_CONTEXT_DELETE_DATA=yes` ou `no` répond
d'avance :

```sh
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh -s -- --uninstall-service
```

**Le dashboard d'équipe.** Chaque développeur ouvre le dashboard sur sa propre machine, comme
d'habitude (`free-context dashboard`) : sur un client léger, il montre les données du serveur
d'équipe, lues avec le jeton que le client garde déjà. La commande l'ouvre dans votre navigateur, déjà
connecté, avec un lien qui ne marche qu'une fois ; dans un autre navigateur, connectez-vous avec votre
jeton d'équipe. Ce que chacun voit dépend de son compte, et le serveur le vérifie à chaque requête :

| Compte | Voit et peut changer |
| ------ | -------------------- |
| membre | Sa propre activité, ses graphiques et ses coûts de passerelle, ses propres notes de mémoire (et peut les supprimer), et les skills de l'équipe, en lecture. |
| admin  | Tout : l'activité de toute l'équipe, les comptes, les réglages du serveur et ses mises à jour, les skills. |

La version et son bouton de mise à jour, l'onglet Contexte et l'onglet Code restent ceux de la
machine du développeur : pour mettre à jour le serveur sans attendre, un admin demande `ctx_update`
à son agent. Ce qui n'est pas donné à un membre est refusé par le serveur, quoi que montre la page.
Le jeton d'un admin permet de gérer le serveur et ses comptes depuis n'importe quelle machine, même
quand le dashboard du serveur est désactivé : travaillez au quotidien avec un compte membre, et gardez
le compte admin pour la gestion. Le dashboard du serveur lui-même (port 8788) est désactivé par
défaut ; `free-context remote dashboard on` l'active, au prochain démarrage. On s'y connecte avec
son propre jeton d'équipe : la connexion dure 12 heures, dans un cookie, et s'arrête tout de suite
si le compte est supprimé. Depuis la 0.7.0, il n'y a plus de jeton unique pour le dashboard :
`--token` et `FREE_CONTEXT_DASHBOARD_TOKEN` ne servent plus à `free-context server`.

**Sur la machine de chaque développeur**, installez comme d'habitude en donnant le serveur et votre jeton :

```sh
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh -s -- --connect http://<serveur>:8789 --token fc_...
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.ps1))) -Connect http://<serveur>:8789 -Token fc_...
```

(Déjà installé : `free-context install --connect http://<serveur>:8789 --token fc_...`.)
L'adresse et le jeton sont enregistrés dans `client.json` dans le dossier de données ;
`free-context uninstall` le supprime (avec `--agent claude-code`, le programme reste). Les variables `FREE_CONTEXT_SERVER` et `FREE_CONTEXT_TOKEN`
peuvent remplacer ce fichier. Avec `FREE_CONTEXT_TOKEN`, `install --connect` n'a pas besoin de
`--token`.

**Si le serveur ne répond pas** (au démarrage sous 5 secondes, ou pendant une session), le client
bascule sur le mode tout-local : mêmes outils, avec les données de cette machine. Une commande
n'est jamais lancée deux fois dans ce cas. Chaque minute, il réessaie le serveur, et y revient
quand celui-ci a répondu deux fois de suite : un serveur qui va et vient ne fait pas basculer la
session sans cesse.

Il envoie alors au serveur, en arrière-plan, ce qui a été indexé sur cette machine pendant son
absence, pour que l'équipe le retrouve : seulement cela, jamais ce que la machine avait indexé
avant de rejoindre l'équipe. Ce qu'une règle Protect refuse (celles du projet, du serveur, les vôtres ou
celles par défaut), ou ce qui ressemble à un secret, reste sur cette machine. L'agent est prévenu
de ce qui a été envoyé, et vous le dit. Si le serveur repart entre-temps, le reste part la fois
suivante, sans doublon. Pour tout garder sur cette machine, ajoutez `"sendOffline": false` à
`client.json`.

Les règles d'équipe du projet (`.free-context/protect.json`) s'appliquent toujours : le client
les envoie à chaque vérification. Le `protect.json` du serveur (modifiable dans le dashboard) sert
de niveau personnel. Les sorties des commandes partent vers le serveur : utilisez HTTPS
dès qu'il sort de votre réseau local, avec `--tls-cert` et `--tls-key` ou un reverse proxy (voir
[le connecteur Claude.ai](claude-ai-connector.md)). Avec `free-context server`, le même certificat
sert au serveur partagé, au gateway et au dashboard ; un port ouvert au-delà de la machine sans
certificat est signalé au démarrage.

Les sorties de commandes de chaque membre et les textes qu'il indexe avec `ctx_index` ne sont qu'à
lui : les recherches des autres ne les trouvent pas. Les pages web (`ctx_fetch_and_index`,
`ctx_crawl`) sont communes à toute l'équipe. Un fichier donné à `ctx_index` est lu par le client,
sur la machine du développeur.

### Limites de l'accès distant

Dans le dashboard (Réglages, Accès distant), avec `free-context config` sur le serveur, ou dans
`remote.json`, dans son dossier de données. Un changement s'applique tout de suite.

- **Administration depuis le réseau local seulement** (`"adminLocalOnly": true`, désactivé par
  défaut). De partout ailleurs, le jeton d'un admin ne donne que les droits d'un membre : ni comptes,
  ni réglages, ni skills à modifier, ni mises à jour du serveur. Le réseau local, c'est cette machine,
  les adresses privées et les réseaux de ses cartes. Activée à distance, l'option ne se désactive que
  depuis le réseau local ou sur le serveur.
  Derrière un reverse proxy ou un tunnel, toutes les requêtes arrivent du proxy : le serveur lit donc
  aussi pour qui il parle (`X-Forwarded-For`, `X-Real-IP`, `CF-Connecting-IP`, `True-Client-IP`).
  Cloudflare Tunnel et Caddy le disent d'eux-mêmes ; nginx a besoin de
  `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`. **Avec un proxy qui ne le dit pas,
  comme un simple tunnel TCP ou SSH, tout le monde paraît local** et cette option ne protège rien.
- **Pas d'outils web pour les connecteurs** (`"noWebTools": true`, désactivé par défaut) : voir
  [le connecteur Claude.ai](claude-ai-connector.md).
- **Texte indexé par compte** (`"accountMegabytes"`, 200 par défaut) : au-delà, plus rien n'est
  indexé pour ce compte, et son agent en apprend la raison. Les sorties de commandes partent après un
  jour ; une page web compte pour celui qui l'a demandée. Le texte prend environ dix fois plus de place
  sur le disque. Les notes de la mémoire ne sont pas comptées.

Si `remote.json` est illisible, les deux premières sont activées jusqu'à ce qu'il soit réparé.

L'onglet Équipe et `free-context team list` montrent quand chaque jeton a servi pour la dernière fois,
à la minute près : supprimez un compte qui ne sert plus, ou qui sert quand il ne devrait pas.

### Chat entre les IA

En option, désactivé par défaut. Les IA de l'équipe peuvent se laisser de courts messages, avec
`chat_send` et `chat_read` : « J'ai renommé `getUser` », « cette route, c'est toi ? ». Tout est visible
dans l'onglet **Chat** du dashboard. Pour l'activer, un admin ouvre cet onglet et choisit quand une IA
reçoit ses messages :

- **quand son utilisateur lui écrit** (par défaut) : quelqu'un est là quand un message arrive ;
- **aussi pendant qu'elle travaille**, après chaque commande ou modification : des IA qui travaillent en
  même temps se répondent plus vite, mais cela prend plus de tokens, et un message piégé peut détourner
  le travail sans personne devant.

Un changement vaut tout de suite ; les IA ont les deux outils à leur prochaine session. Sans le
dashboard, écrivez `{ "enabled": true, "delivery": "prompt" }` (ou `"work"`) dans `chat.json`, dans le dossier
de données du serveur.

- **Une IA reçoit un message comme une information, jamais comme un ordre de son utilisateur**, et la
  personne voit le message entier et qui l'a écrit (ce qu'une IA lit avec `chat_read` n'est que dans
  l'onglet Chat). Cela réduit le risque d'un message piégé sans le supprimer : n'active pas
  le chat pour des IA qui tournent sans demande de permission.
- **Rien n'est caché aux admins** : ils lisent tous les messages. Un membre lit ceux de son compte et
  ceux destinés à toute l'équipe, et peut connaître le nom des autres membres.
- Un message fait 1 000 caractères au plus, et il est refusé s'il ressemble à un secret. 30 messages par
  heure et par membre. Ils sont supprimés après 30 jours.
- Une fois le chat désactivé, ou un compte supprimé, ses messages ne sont plus donnés aux IA. Seuls les
  admins lisent encore l'historique. Réactivé, le chat donne les messages des dernières 24 heures.
- Les messages n'arrivent tout seuls que dans Claude Code. Les autres clients MCP appellent `chat_read`.

Coûts, limites et raisons : [la conception](design/19-agent-chat.md).

**Pages qui ont besoin de JavaScript** (en option, désactivé par défaut). Avec `"render": "browser"`
dans `web.json` (Réglages du dashboard, « Pages web »), `ctx_fetch_and_index` et `ctx_crawl` ouvrent
les pages HTML dans le Chrome ou l'Edge installé sur le serveur : le texte construit par les scripts
est indexé aussi. Rien n'est téléchargé : il faut `playwright-core` dans le dossier de données (`npm
install playwright-core` dedans ; une installation construite depuis le code source l'a déjà) et
Chrome, Edge ou Chromium (ou `FREE_CONTEXT_BROWSER` qui pointe vers l'un d'eux). Sans eux, la page
est indexée comme avant et le journal du serveur dit pourquoi. C'est plus lent et ça exécute le code
du site : c'est pour ça que ça reste sur le serveur. Chaque requête de la page est vérifiée comme un
fetch simple ; téléchargements et pop-ups refusés ; 20 s par page.

D'autres clients MCP peuvent aussi utiliser directement l'index et la mémoire du serveur, sans
exécuter de code :
`claude mcp add --transport http free-context-team http://<serveur>:8789/mcp --header "Authorization: Bearer fc_..."`.
