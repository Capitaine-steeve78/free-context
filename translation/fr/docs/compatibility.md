🇬🇧 [English version](../../../docs/compatibility.md)

# Compatibilité

Ce que Free-Context apporte à chaque app. « Claude.ai » désigne la page web et le chat de l'app
de bureau ; avec l'app mobile, ils passent par le [connecteur](claude-ai-connector.md), qui demande
un [serveur partagé](team-server.md) avec une adresse HTTPS publique. « Autres agents MCP »
désigne tout agent auquel on peut donner un serveur MCP à la main (`free-context serve`) : il a
les outils, mais aucun des hooks.

| Fonctionnalité | Claude Code (terminal, bureau, IDE) | Claude.ai | App mobile Claude | OpenClaw | Autres agents MCP |
| --- | --- | --- | --- | --- | --- |
| Installation en une commande (`free-context install`) | ✅ | ❌ connecteur ajouté à la main | ❌ utilise le connecteur ajouté sur Claude.ai | ❌ plugin copié à la main | ❌ serveur MCP ajouté à la main |
| Exécuter du code sans remplir le contexte (`ctx_execute`) | ✅ | ❌ rien ne tourne sur votre machine | ❌ idem | ❌ pas encore de MCP | ✅ |
| Sandbox isolé pour ce code | ✅ sous Windows, JavaScript et TypeScript seulement | ❌ | ❌ | ❌ | ✅ idem |
| Indexer et chercher (`ctx_index`, `ctx_search`, pages et sites web) | ✅ | ✅ l'index du serveur partagé | ✅ idem | ❌ | ✅ |
| Recherche sémantique | ✅ | ✅ | ✅ | ❌ | ✅ |
| Graphe de code (`code_*`) | ✅ | ❌ il faut les fichiers du projet | ❌ idem | ❌ | ✅ |
| Mémoire du projet | ✅ | ✅ notes d'équipe et personnelles | ✅ idem | ❌ | ✅ |
| Skills d'équipe | ✅ | ✅ | ✅ | ❌ | ✅ |
| Chat entre les IA (serveur d'équipe, désactivé par défaut) | ✅ les messages arrivent tout seuls | ✅ quand elle appelle `chat_read` | ✅ idem | ❌ pas encore de MCP | ✅ quand elle appelle `chat_read` |
| Règles Protect (bloquer les commandes risquées) | ✅ toutes les commandes | ❌ pas de commandes | ❌ idem | ✅ toutes les commandes | ✅ seulement les scripts de `ctx_execute` |
| Garde-fou des gros fichiers | ✅ | ❌ | ❌ | ✅ | ❌ pas de hooks |
| Longues sorties de son propre shell envoyées à l'index | ✅ | ❌ | ❌ | ❌ ses hooks ne peuvent pas remplacer une sortie | ❌ pas de hooks |
| Session Guide après compaction | ✅ | ❌ | ❌ | ✅ avec le prompt suivant | ❌ pas de hooks |
| Gateway (comptage des tokens et des coûts, compression) | ✅ `ANTHROPIC_BASE_URL` | ❌ | ❌ | ❌ | ✅ si l'agent peut changer son adresse d'API (format Messages d'Anthropic ou Chat Completions d'OpenAI) |
| Testé en conditions réelles | ✅ | ❌ pas encore | ❌ pas encore | ❌ pas encore | ❌ pas encore |

Le [dashboard](dashboard.md) est une page web : il marche quelle que soit l'app.
