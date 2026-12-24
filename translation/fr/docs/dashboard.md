🇬🇧 [English version](../../../docs/dashboard.md)

# Dashboard Insight

```sh
free-context dashboard    # http://127.0.0.1:8788
```

Une page locale pour voir et gérer Free-Context. Elle ne charge rien depuis internet. Elle est en
anglais ou en français : la langue du navigateur par défaut, ou celle choisie dans Réglages. Les
textes français sont dans `src/dashboard/i18n/fr.ts` ; un test liste tout texte anglais qui n'en
a pas. Sur ordinateur, les onglets sont dans une bande à gauche ; sur téléphone, un bouton de
menu affiche l'onglet en cours et ouvre les autres. Quand une nouvelle version est sortie, elle
s'affiche en bas
de la bande (en bas de l'écran sur téléphone), sur tous les onglets, avec un bouton pour l'installer
et le pourcentage téléchargé. Le dashboard vérifie au plus une fois par heure.

Quand le binaire autonome change de version (le bouton, `free-context update`, une mise à jour
automatique ou un retour à une version précédente), un dashboard lancé redémarre tout seul avec elle,
dans le même terminal, et la page ouverte se recharge sur le même onglet, toujours connectée. Un texte
en cours de saisie est gardé : la page attend alors que vous l'enregistrez, ou que vous cliquez sur
« Recharger maintenant ». Si la nouvelle version ne démarre pas, l'ancienne continue et le dit. Sur un
client léger, la page se recharge aussi quand le serveur d'équipe redémarre. Votre agent, lui, reste à
redémarrer par vous. Le premier dashboard qui sait le faire est celui de la v0.9.3 : la mise à jour vers
elle demande encore un redémarrage à la main.

| Onglet   | Ce que vous pouvez faire                                                                 |
| -------- | ---------------------------------------------------------------------------------------- |
| Home     | Octets et tokens gardés hors du contexte par les sorties passées par Free-Context (pas une part de tout le contexte ; une sortie de 30 000 caractères ou plus ne compte pas, car Claude Code la raccourcit déjà ; ce que les recherches relisent est retiré, pour les appels faits depuis la v0.9.4), et leur valeur en dollars au prix d'entrée du premier modèle des prix, les vôtres d'abord (voir [gateway](gateway.md)) ; par jour et par outil, requêtes et coûts du gateway, sessions récentes ; supprimer une source indexée. Rafraîchi toutes les 15 s. Une partie sans données n'est pas affichée. |
| Graphiques | Tokens (et dollars) économisés par jour sur 30 jours, économies par outil, coût de la passerelle par modèle et par membre de l'équipe. Dessinés par la page elle-même, rien n'est chargé. Rafraîchis toutes les 15 s. Tant qu'il n'y a rien à dessiner, un popup dit d'attendre. |
| Contexte | Ce qui remplit le contexte de vos dernières sessions Claude Code sur cette machine (10 au plus, sans les sous-agents) : début de session, réponses, sorties du terminal, fichiers, Free-Context lui-même ; ce qui compose le début, par plugin et serveur MCP ; la taille de chaque session. Les totaux sont ceux que Claude Code a notés ; leur répartition est une estimation d'après la longueur des textes. Une carte estime la part de tout le contexte évitée par Free-Context : ce que les sorties raccourcies auraient ajouté à chaque étape jusqu'à la compaction suivante, moins ses propres outils et recherches ; négative quand il a coûté plus ; le graphe de code et les pages web ne sont pas comptés. Des tailles seulement, lues sur place, jamais envoyées à un serveur d'équipe (dont le dashboard n'a pas cet onglet). |
| Équipe   | Ajouter un compte du gateway (son jeton n'est affiché qu'une fois) ou en retirer un. Tant que les comptes ne sont ni exigés ni créés sur cette machine, un popup devant de faux comptes floutés explique comment les activer.     |
<<<<<<< HEAD
| Mémoire  | Voir et supprimer vos notes personnelles, tous projets confondus. Tant qu'il n'y en a pas, un popup devant de fausses données floutées dit quoi demander à votre agent.                      |
| Code     | Voir les projets du graphe de code (fichiers, symboles, dernière mise à jour) et chercher dans leurs symboles. Tant qu'il n'y en a pas, un popup devant de fausses données floutées dit quoi demander à votre agent. |
| Chat     | Les messages entre les IA d'un serveur d'équipe : un admin les voit tous, peut les supprimer, et active ou désactive le chat ; un membre voit les siens et ceux destinés à toute l'équipe. Désactivé par défaut : un popup devant de faux messages floutés le dit alors ; un admin retrouve les anciens messages en dessous. Rafraîchi toutes les 15 s. Activé mais encore sans message : un popup dit quoi demander à votre agent. |
| Skills   | Les skills de l'équipe : une liste, puis un seul skill à la fois. Les créer, les activer ou désactiver, les modifier et les supprimer : un nom, quand l'utiliser, les instructions (`SKILL.md`), et des fichiers texte à côté comme des références, des scripts ou des exemples (au plus 50 fichiers, 100 Ko chacun, 1 Mo en tout). Un seul bouton enregistre tout. Un skill s'importe aussi depuis un `.zip` : il est affiché d'abord, une confirmation est demandée avant de remplacer un skill, et rien n'est enregistré si un fichier est refusé. Les agents suivent ce que dit un skill : relisez chaque fichier d'un skill venu d'internet avant de l'enregistrer. La partie Marketplace suit des dépôts GitHub de skills, installe depuis ces dépôts et montre leurs mises à jour : voir [skills](skills.md). Un membre d'une équipe lit la même page sans rien pouvoir changer. |
=======
| Mémoire  | Voir et supprimer tes notes personnelles, tous projets confondus. Tant qu'il n'y en a pas, un popup devant de fausses données floutées dit quoi demander à ton agent.                        |
| Code     | Voir les projets du graphe de code (fichiers, symboles, dernière mise à jour) et chercher dans leurs symboles. Tant qu'il n'y en a pas, un popup devant de fausses données floutées dit quoi demander à ton agent. |
| Journal  | Ce que les [règles Protect](protect.md#le-journal) ont fait sur cette machine, du plus récent au plus ancien (500 au plus) : l'action, la règle, et si elle a été bloquée, soumise à confirmation ou seulement notée. Les journaux des fils cloud s'importent pour apparaître dans la même liste. Tant qu'il n'y a rien, un popup devant de fausses données floutées le dit. Rafraîchi toutes les 15 s. Absent d'un serveur d'équipe et de ses clients légers. |
| Chat     | Les messages entre les IA d'un serveur d'équipe : un admin les voit tous, peut les supprimer, et active ou désactive le chat ; un membre voit les siens et ceux destinés à toute l'équipe. Désactivé par défaut : un popup devant de faux messages floutés le dit alors ; un admin retrouve les anciens messages en dessous. Rafraîchi toutes les 15 s. Activé mais encore sans message : un popup dit quoi demander à ton agent. |
| Skills   | Les skills de l'équipe : une liste, puis un seul skill à la fois. Les créer, les activer ou désactiver, les modifier et les supprimer : un nom, quand l'utiliser, les instructions (`SKILL.md`), et des fichiers texte à côté comme des références, des scripts ou des exemples (au plus 50 fichiers, 100 Ko chacun, 1 Mo en tout). Un seul bouton enregistre tout. Un skill s'importe aussi depuis un `.zip` : il est affiché d'abord, une confirmation est demandée avant de remplacer un skill, et rien n'est enregistré si un fichier est refusé. Les agents suivent ce que dit un skill : relis chaque fichier d'un skill venu d'internet avant de l'enregistrer. La partie Marketplace suit des dépôts GitHub de skills, installe depuis ces dépôts et montre leurs mises à jour : voir [skills](skills.md). Un membre d'une équipe lit la même page sans rien pouvoir changer. |
>>>>>>> origin/main
| Réglages | La langue du dashboard, puis un panneau par fichier de réglages, chacun avec ce à quoi il sert et une ligne d'aide sous chaque champ, en quatre groupes. **Général** : mises à jour (avec des boutons pour en chercher et en installer une, et pour [revenir à l'une des trois dernières](install.md#revenir-à-une-version-précédente)), sessions trop lourdes, ressources (les cœurs du processeur pour la recherche par le sens, avec combien elle en utilise en ce moment), [mode dev](development.md#trouver-un-bug--le-mode-dev), et tout en bas un cadre « À propos » (version, mode d'installation, canal de mise à jour, système, dossiers). **Recherche et web** : recherche par le sens, pages web. **Sécurité** : sandbox, règles Protect, accès distant. **Passerelle** : la passerelle, prix des modèles (un tableau groupé par fournisseur, avec recherche, prix modifiés repérés et retour au prix livré, et les prix des longs prompts à un clic ). Le fichier lui-même reste modifiable sous « Modifier le fichier ». Chaque changement est vérifié avant d'être enregistré. |

Pour l'ouvrir au-delà de cette machine, donnez un jeton d'au moins 16 caractères tirés au hasard
(`--token` ou `FREE_CONTEXT_DASHBOARD_TOKEN`) : la page le demande, puis un cookie vous garde connecté
12 heures. Après cinq jetons faux, il faut attendre 15 minutes. Sur un client léger d'un serveur
d'équipe, le dashboard montre les données du serveur, comme votre compte peut les voir, et la commande
l'ouvre dans votre navigateur, déjà connecté ; seuls la version, l'onglet Contexte et l'onglet Code
restent ceux de votre machine : voir [le dashboard d'équipe](team-server.md). Chaque modification
demande en plus une clé d'écriture que seule la page servie par le dashboard connaît : un autre site
ouvert dans votre navigateur ne peut rien changer.

## Où sont les données

- Windows : `%USERPROFILE%\.free-context` (avant la 0.3.0 : `%LOCALAPPDATA%\free-context`, recopié
  une fois) ;
- Linux : `~/.local/share/free-context` ;
- macOS : `~/Library/Application Support/free-context`.

La variable `FREE_CONTEXT_DATA_DIR` permet de changer ce dossier.
