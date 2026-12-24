🇬🇧 [English version](../../../docs/memory.md)

# Mémoire de projet

Les outils `memory_*` gardent des faits courts sur un projet d'une session à l'autre : une décision,
une commande de build, un piège connu. Un résumé (1 500 caractères au plus) est injecté au début de
chaque session.

- les notes `personal` restent sur votre machine (`memory.jsonl` dans le dossier de données), ou sur
  votre [serveur d'équipe](team-server.md), où seul votre compte les voit ;
- les notes `team` vont dans `.free-context/memory.jsonl` dans le projet, pour être commitées et partagées.

Une note fait au plus 1 000 caractères, et une note qui ressemble à un secret (clé d'API, clé
privée, mot de passe) est refusée.
