🇬🇧 [English version](../../../../docs/design/16-remote-connector.md)

# Idée 16 : connecteur distant et skills

Ceci est la conception. Elle est faite ; comment s'en servir est dans
[la page du connecteur](../claude-ai-connector.md).

## But
Permettre d'utiliser le serveur partagé comme connecteur MCP distant depuis Claude.ai et l'appli
mobile, et servir des skills d'équipe aux agents.

## Décision : état par défaut de l'accès distant
- Serveur local (même machine que le client) : accès distant **désactivé** par défaut.
- Serveur installé en « server only » : accès distant **activé** par défaut.
- Dans les deux cas, modifiable dans le dashboard (Settings) et en ligne de commande.

## Ce qui existe
Le serveur partagé parle déjà MCP en Streamable HTTP sur `/mcp`, avec un jeton d'équipe envoyé
en `Authorization: Bearer`.

## Ce qui manque
1. URL HTTPS publique : reverse proxy ou tunnel devant le serveur (documenté, pas intégré).
2. Authentification : à vérifier dans la doc actuelle de Claude avant de coder. Les connecteurs
   personnalisés n'envoient peut-être pas de jeton Bearer fixe. Options : un petit OAuth avec le
   compte admin du dashboard (préféré), ou une URL secrète sans authentification (plus simple,
   moins sûr).
3. Outils côté serveur uniquement : recherche dans l'index, web, mémoire d'équipe, skills, graphe
   de code (idée 15). L'exécution de commandes reste réservée au client local (Claude Code).

## Étape 1 : faite
Vérifié dans la doc actuelle de Claude (claude.com/docs/connectors/building/authentication) : un
connecteur personnalisé peut envoyer un en-tête fixe (connexion « clé API »), donc le jeton
d'équipe existant marche en `Authorization: Bearer fc_...` sans OAuth. OAuth reste une option
pour plus tard, pour distinguer les membres derrière un même connecteur. L'interrupteur d'accès
distant est `remote.json` (`free-context remote on|off`, réglages du dashboard), lu à chaque
requête ; le client léger (en-tête `x-free-context-client: thin`) est toujours servi.

## Skills
- Claude Code : `install` écrit des fichiers `SKILL.md` dans `.claude/skills/` (chargés à la
  demande, faible coût en contexte). Les hooks peuvent ajouter un skill au contexte seulement
  quand la tâche correspond (recherche dans l'index).
- Autres agents : un bloc dans le fichier d'instructions de l'agent (`AGENTS.md`...) via les
  adapters.
- Claude.ai et mobile : skills exposés en outils ou prompts MCP, utilisés à la demande (pas
  d'injection automatique, il n'y a pas de hooks).
- L'équipe garde ses skills sur le serveur partagé ; le dashboard les liste, active et édite.

## Étape 2 : faite
Les skills sont rangés dans le dossier de données du serveur, en `skills/<nom>/SKILL.md` (front
matter avec `name` et `description`), vérifiés avant l'enregistrement (format du nom,
description, taille, aucun secret). `skills.json` liste ceux qui sont désactivés. Chaque serveur
MCP, local ou partagé, propose `skill_list` et `skill_read` ; la description de `skill_read`
nomme déjà les skills actifs. Le dashboard a un onglet Skills. Les écrire dans `.claude/skills/`
pour Claude Code viendra ensuite.

## Limites
Sur mobile, le contexte vient de la conversation : le gain est la recherche et la mémoire, pas la
compression automatique des sorties. Pas testé avec le vrai Claude.ai.
