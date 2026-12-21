🇬🇧 [English version](../../CLEAN-ROOM.md)

# Règles clean-room

Free-Context reprend des **idées et des fonctionnalités** (sandbox d'exécution, index SQLite FTS5,
hooks par agent, suivi de session), jamais du **code** ni des **textes**. Le projet dont il
s'inspire, `mksglu/context-mode`, est sous Elastic License 2.0 (ELv2), qui n'est pas une licence
open source. Pour que Free-Context reste libre sous Apache-2.0, ces règles s'appliquent à tout
contributeur, humain ou IA.

## Interdit

1. Lire, ouvrir ou parcourir le code source, les tests ou les fichiers de configuration du dépôt
   `mksglu/context-mode` (y compris ses forks, son paquet npm publié et ses plugins).
2. Copier ou paraphraser de près ses textes : README, descriptions d'outils, messages, prompts,
   documentation.
3. Réutiliser le nom « context-mode », son logo ou son identité visuelle.
4. Coller dans une conversation avec une IA un extrait de ce code pour « s'en inspirer ».

## Autorisé

- S'appuyer sur la description fonctionnelle de haut niveau (ce que fait un outil, pas comment
  il est écrit), formulée avec nos propres mots dans nos specs.
- Lire les documentations publiques des agents (Claude Code, OpenCode, Codex CLI, OpenClaw…),
  des API de modèles, de SQLite et du protocole MCP.
- Étudier le concept général de graphe de code (graphes d'appels, analyse statique) et la
  description publique de niveau README d'autres outils comme GitNexus (PolyForm Noncommercial) et
  Firecrawl (AGPL-3.0)
  pour comprendre ce que fait une fonctionnalité ; jamais leur code, textes, noms ou tests.
- Utiliser des bibliothèques open source sous licence compatible (MIT, BSD, ISC, Apache-2.0).

## En pratique

- Chaque module part d'une spec écrite par nous, puis du code écrit à partir de cette spec.
- En cas de doute sur une source, ne pas l'utiliser et en parler dans l'issue ou la PR.
- Toute PR doit pouvoir répondre « oui » à : « ce code a-t-il été écrit sans regarder celui de
  context-mode ? ».

Ce document n'est pas un avis juridique. Avant une diffusion large, faire relire par un juriste.
