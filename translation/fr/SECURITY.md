🇬🇧 [English version](../../SECURITY.md)

# Politique de sécurité

## Signaler une faille

Merci de ne pas ouvrir d'issue publique. Utilisez plutôt le signalement privé de GitHub : onglet
**Security** du dépôt, puis **Report a vulnerability**. Dites ce qui est touché, comment le
reproduire et ce qu'un attaquant pourrait faire. Vous devriez avoir une réponse sous une semaine.

## Ce que Free-Context protège, et ce qu'il ne protège pas

**Le sandbox limite les fichiers et le réseau là où le système le permet.** `ctx_execute` lance
les scripts dans un sous-processus avec un délai maximal, une sortie plafonnée (20 Mo par flux) et
un environnement débarrassé des secrets (seule une liste de variables comme `PATH` est transmise).
En plus, le code ne voit que son dossier temporaire et le dossier du projet, et n'a pas de réseau,
sauf si `sandbox.json` l'autorise :

- Linux avec bubblewrap (`bwrap`) : tous les langages, dans leurs propres espaces de noms.
- macOS : tous les langages, avec `sandbox-exec` (testé par la CI sur une machine macOS).
- Ailleurs, JavaScript et TypeScript seulement, avec le modèle de permissions de Node (Node 25 ou
  plus récent pour le réseau). Node prévient lui-même que ce modèle n'arrête pas un code malveillant.
- Python, shell et PowerShell sous Windows : pas encore isolés. Les processus qu'un script laisse
  derrière lui sont arrêtés environ une seconde après sa fin.
- Sur un serveur, `"isolation": "docker"` lance plutôt chaque script dans un conteneur jetable
  (aucune capacité, système en lecture seule, 1 024 processus et 4 Go de mémoire au plus).

Le projet est fixé par Free-Context (`CLAUDE_PROJECT_DIR`, ou le dossier où l'agent l'a lancé),
jamais par l'agent : un `cwd` hors du projet est refusé, même par un lien symbolique, et un projet
qui serait la racine d'un disque ou le dossier personnel n'est pas ouvert. `ctx_index` et les outils
de code ne lisent que dans le projet. Avec bubblewrap, sous macOS et avec Docker, `.git`, `.claude`
et `.free-context` restent en lecture seule dans le sandbox, car ce qu'ils contiennent (hooks git,
réglages de l'agent, règles d'équipe) s'exécute plus tard en dehors. Le modèle de permissions de
Node ne sait pas exclure un sous-dossier : là, un script peut les modifier. Dans tous les modes, un
de ces dossiers créé par un script est supprimé après son exécution, et les outils de code ne
lancent pas git sur un dépôt dont la configuration lance des programmes. Avec bubblewrap et sous
macOS, un script tourne avec des limites plus basses (processus, taille de fichier, et mémoire sauf
pour Node), et chaque processus qu'il a lancé est arrêté à la fin, même s'il a quitté son groupe de
processus. Sous macOS, il ne peut pas ouvrir d'application (`open`), envoyer d'Apple Events ni lire
le presse-papiers.

`test/escape.test.ts` essaie d'en sortir dans chaque langage isolé : lire un fichier extérieur
par son chemin, par `../` et par un lien symbolique, écrire dehors, un processus enfant qui lit,
et une requête vers un serveur local ; et les cas du pentest du 21/12/2026 : un `cwd` ou un chemin
hors du projet, un hook git planté, un processus qui survit à l'exécution, un espace de noms
utilisateur imbriqué, l'ouverture d'une appli sous macOS. Chaque tentative est d'abord lancée sans
isolation pour prouver qu'elle marche, quand c'est possible, puis doit échouer avec. La CI le lance
sous Linux (bubblewrap) et macOS.

`free-context doctor` montre ce qui s'applique sur votre machine. Considérez ce que l'agent y lance
comme ce qu'il lance dans son propre shell tant que doctor n'indique pas une isolation complète.

**Les règles Protect sont une ceinture de sécurité, pas un verrou.** Elles attrapent les erreurs
courantes (`rm -rf ~`, un push forcé, la lecture d'un `.env`) avec des expressions régulières et
des motifs glob. Un script déterminé peut les éviter, par exemple en construisant la commande ou le
nom du fichier à l'exécution : elles testent le texte d'un script, quel que soit son langage, pas ce
qu'il fait.

**Ce qui est conçu pour résister aux attaques :**

- `ctx_fetch_and_index` et chaque page de `ctx_crawl` refusent les adresses privées, de bouclage,
  link-local et multicast, et celles des réseaux des cartes de cette machine, vérifient chaque redirection, respectent `robots.txt` et limitent le
  temps (20 s) et la taille (5 Mo). La connexion se fait à l'adresse vérifiée : une réponse DNS qui
  change entre-temps (DNS rebinding) ne peut pas la détourner.
- Le rendu par navigateur (serveur d'équipe, désactivé par défaut) exécute les scripts du site dans
  un navigateur sans fenêtre : chacune de leurs connexions (redirections et WebSockets compris)
  passe par un proxy local qui applique la même vérification d'adresse et se connecte à l'adresse
  vérifiée ; service workers, téléchargements et pop-ups refusés.
- Le gateway n'écoute au-delà de cette machine que si les comptes sont obligatoires. Les jetons
  sont stockés sous forme d'empreinte SHA-256 et retirés avant la transmission de la requête. Les
  clés d'API ne sont jamais stockées. Une page web ne peut pas s'en servir : les requêtes avec un
  `Origin` ou sans corps JSON sont refusées, et sur cette machine le `Host` doit être cette machine
  (contre le DNS rebinding).
- Le dashboard n'écoute au-delà de cette machine qu'avec un jeton, comparé en temps constant, et
  envoie une Content Security Policy stricte. Sans jeton, il ne répond qu'aux requêtes dont le
  `Host` est cette machine (contre le DNS rebinding). Chaque modification demande une clé d'écriture
  générée à chaque démarrage et présente seulement dans sa propre page, et un corps JSON (contre le
  CSRF). Les fichiers de réglages sont vérifiés avant d'être écrits. Le dashboard d'un serveur
  d'équipe est désactivé par défaut ; activé, chaque membre s'y connecte avec son propre jeton, et
  le serveur vérifie son rôle à chaque requête. Sur un client léger, le dashboard demande aussi une
  connexion : le lien qu'ouvre la commande ne marche qu'une fois.
- Le serveur d'équipe partagé (`serve --http`) refuse toute requête sans jeton d'équipe valide et
  n'exécute jamais de code : les commandes tournent toujours sur la machine du développeur. Les
  notes personnelles sont rangées par membre. Les clients légers lui envoient leurs sorties de
  commandes, leurs événements de hooks et ce qui a été indexé pendant son absence : il ne parle en
  HTTP simple que sur un réseau de confiance, mettez-le derrière HTTPS sinon. Le client garde son
  jeton dans `client.json` (lisible par son seul utilisateur sous Linux et macOS). Son administration
  peut être réservée au réseau local, et le texte indexé par chaque compte est limité :
  [docs/team-server.md](docs/team-server.md#limites-de-laccès-distant).
- Les notes de mémoire qui ressemblent à des secrets sont refusées.
- Aucune télémétrie : un test échoue si du code hors des dossiers qui en ont besoin (gateway,
  dashboard, téléchargement web, recherche sémantique, serveur d'équipe, client léger, dépôts de skills) et de la mise
  à jour peut ouvrir une connexion réseau. La recherche sémantique télécharge son modèle une fois.
  La mise à jour lit GitHub : toutes les cinq minutes, un fichier public qui dit quelle version est
  la plus récente ([docs/install.md](docs/install.md#mises-à-jour)), et les releases. Elle n'envoie
  rien sur vous.
- Un skill venu d'un dépôt est un ordre donné à l'agent. Il n'est installé qu'après que vous avez vu son
  texte ; une mise à jour s'installe seule uniquement depuis un dépôt vérifié par le projet ou par vous
  (ou si vous le demandez), trois jours après avoir été vue, et jamais si elle apporte un script, un
  site, un paquet ou des caractères cachés. Ces contrôles lisent le texte et ne peuvent pas juger une
  instruction : voir [docs/skills.md](docs/skills.md#les-mises-à-jour).
- Le mode dev ([docs/development.md](docs/development.md#trouver-un-bug--le-mode-dev)), désactivé par
  défaut, écrit un journal détaillé sur cette machine seulement, pour son seul utilisateur, avec les
  secrets de forme connue masqués.

## Intégrité des versions

Ce sur quoi reposent aujourd'hui une mise à jour ou un script d'installation :

- Les binaires sont compilés par le workflow de release public de ce dépôt, à partir des sources
  du tag, pas sur la machine d'un développeur. Les actions qu'il utilise sont fixées à un commit.
- À partir de la v0.7.0, chaque binaire a une attestation signée de l'exécution du workflow qui l'a
  compilé. Pour en vérifier un :
  `gh attestation verify <fichier> --repo Capitaine-steeve78/free-context`. Les mises à jour et les
  scripts d'installation ne la vérifient pas eux-mêmes.
- Ils sont téléchargés en HTTPS depuis la release GitHub, et vérifiés avec l'empreinte SHA-256 que
  GitHub calcule pour chaque fichier (les scripts d'installation la lisent dans `docs/updates.json`). Un binaire
  qui ne correspond pas n'est pas installé.
- Les tags de version (`v*`) sont protégés : ils ne peuvent être ni déplacés ni supprimés. À partir
  de la v0.7.0, une release a tous ses fichiers avant d'être publiée, et rien ne les change ensuite.

Les versions ne sont pas signées par une clé à part, gardée par une personne : la confiance repose sur ce dépôt GitHub et
son workflow de release. Ce choix sera revu si le projet grandit.
