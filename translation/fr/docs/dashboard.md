🇬🇧 [English version](../../../docs/dashboard.md)

# Dashboard Insight

```sh
free-context dashboard    # http://127.0.0.1:8788
```

Une page locale pour voir et gérer Free-Context. Elle ne charge rien depuis internet.

| Onglet   | Ce que tu peux faire                                                                     |
| -------- | ---------------------------------------------------------------------------------------- |
| Activity | Octets et tokens économisés, et leur valeur en dollars au prix d'entrée du premier modèle de `prices.json` ; par jour et par outil, requêtes et coûts du gateway, sessions récentes ; supprimer une source indexée. Rafraîchi toutes les 15 s. |
| Team     | Ajouter un compte du gateway (son jeton n'est affiché qu'une fois) ou en retirer un.     |
| Memory   | Voir et supprimer tes notes personnelles, tous projets confondus.                        |
| Skills   | Écrire, activer ou désactiver, modifier et supprimer les skills de l'équipe (`SKILL.md` avec un nom et une description). |
| Code     | Voir les projets du graphe de code (fichiers, symboles, dernière mise à jour) et chercher dans leurs symboles. |
| Settings | La version, avec des boutons pour chercher et installer une mise à jour. Des formulaires pour la recherche sémantique, les mises à jour, le sandbox, les prix des modèles (avec le modèle de référence de la carte « $ saved »), les règles de protection, le gateway et l'accès distant ; le fichier JSON reste modifiable sous « Advanced ». Chaque changement est vérifié avant d'être enregistré. |

Pour l'ouvrir au-delà de cette machine, donne un jeton (`--token` ou `FREE_CONTEXT_DASHBOARD_TOKEN`).
Chaque modification demande en plus une clé d'écriture que seule la page servie par le dashboard
connaît : un autre site ouvert dans ton navigateur ne peut rien changer.

Les données sont rangées dans `%USERPROFILE%\.free-context` (Windows ; `%LOCALAPPDATA%\free-context` avant la 0.3.0, recopié une fois), `~/.local/share/free-context`
(Linux) ou `~/Library/Application Support/free-context` (macOS). La variable
`FREE_CONTEXT_DATA_DIR` permet de changer ce dossier.
