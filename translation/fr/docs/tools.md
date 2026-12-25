🇬🇧 [English version](../../../docs/tools.md)

# Outils MCP

| Outil                 | Rôle                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------ |
| `ctx_execute`         | Exécute un script (JS, TS, Python, shell, PowerShell). Une grosse sortie (plus de 4 Ko) est indexée ; les fichiers source affichés par un script shell arrivent entiers jusqu'à 30 Ko. Arrêté au bout de 30 s, ou du temps que demande l'agent (10 minutes au plus). |
| `ctx_batch_execute`   | Lance jusqu'à 20 scripts (4 à la fois), indexe les sorties et répond à des requêtes dessus. |
| `ctx_index`           | Range un texte ou un fichier dans la base de recherche locale.                             |
| `ctx_fetch_and_index` | Télécharge une page web, la convertit en texte et l'indexe (cache, protection SSRF).       |
| `ctx_crawl`           | Indexe un site de documentation entier : son sitemap, ou ses liens sur le même site et sous le dossier de départ (50 pages et 3 niveaux de liens par défaut, 500 pages au plus ; robots.txt et son Crawl-delay respectés, une page à la fois). Renvoie un court rapport. |
| `ctx_search`          | Retrouve les passages pertinents (SQLite FTS5, mots + trigrammes, fusion RRF ; en option, par le sens). |
| `ctx_stats`           | Montre combien d'octets ont été gardés hors du contexte, pour les sorties passées par ces outils seulement : pas une part de tout le contexte. |
| `ctx_doctor`          | Vérifie l'installation (Node.js, SQLite FTS5, dossier de données, langages, agents).       |
| `ctx_update`          | La version qui tourne, celle installée et la plus récente du canal de l'utilisateur ; avec `install: true`, installe cette release officielle (vérifiée par SHA-256). Aucune adresse ni version à choisir. Désactivé avec `"agent": false` dans `update.json`. Sur un serveur d'équipe, c'est la version et la mise à jour du serveur, pour les comptes admin seulement (vérifié à chaque appel à partir du jeton). Après une installation, il dit à l'agent de demander à l'utilisateur avant de redémarrer son application, ou que le serveur d'équipe doit être redémarré. |
| `memory_save`, `memory_search`, `memory_list`, `memory_delete` | Notes courtes sur le projet, gardées d'une session à l'autre. |
| `chat_send`, `chat_read` | De courts messages entre les IA d'un [serveur d'équipe](team-server.md#chat-entre-les-ia), seulement si son admin a activé le chat. |
| `code_context`        | Jusqu'à 10 noms par appel (TypeScript, JavaScript, Python, Go, Rust et Java). Pour une fonction, une classe ou une méthode : où elle est, qui l'utilise, ce qu'elle utilise, la valeur des constantes dont elle a besoin et son code (400 lignes au plus ; pour une classe de plus de 150 lignes, la liste de ce qu'elle contient). Quand plusieurs fichiers déclarent ce nom : tous s'ils sont courts, sinon où ils sont ; `src/file.ts:nom` en choisit un. Pour un fichier : la liste de ce qu'il déclare, ou le fichier entier jusqu'à 150 lignes. [Langages](languages.md). |
| `code_impact`         | Ce qu'un changement d'un symbole peut toucher : ses utilisateurs, puis les leurs, niveau par niveau. |
| `code_search`         | Trouve des symboles par des mots de leur nom, de leur classe ou de leur fichier (`protect refusal` → protectRefusal). |
| `skill_list`, `skill_read` | Les skills de l'équipe : la liste (nom et quand s'en servir), puis les instructions d'un skill à la demande, avec la liste de ses fichiers ; `skill_read` avec `file` en lit un, seulement si besoin. |
| `code_changes`        | Ce que touchent les modifications non commitées (`git diff`, ou par rapport à une branche), puis ce qui l'utilise. |

Sans les outils MCP, `free-context search <mots> [--source <nom>] [--limit 5]` cherche dans le même
index depuis le terminal, par les mots seulement. Sur un [client léger](team-server.md), l'index est
sur le serveur : utiliser `ctx_search`.

Mesuré sur des données générées (`npm run bench`, voir [BENCHMARKS.md](../BENCHMARKS.md)) : un
log de 3 Mo, un grep de 230 Ko et une page de documentation de 500 Ko arrivent chacun dans le
contexte en moins de 5 Ko, et la ligne que cherchait l'agent est toujours dans la réponse.

Le sandbox limite le temps et la sortie (20 Mo par flux, début et fin gardés), nettoie
l'environnement, et là où le système le permet ne montre au code que son dossier temporaire et le
projet, sans réseau. Voir [SECURITY.md](../SECURITY.md) et `free-context doctor`.
