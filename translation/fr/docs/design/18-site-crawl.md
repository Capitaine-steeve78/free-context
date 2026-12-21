🇬🇧 [English version](../../../../docs/design/18-site-crawl.md)

# Idée 18 : explorer un site entier

## Objectif
Indexer un site de documentation entier (la doc d'une librairie, une référence d'API) en un seul
appel, pour que l'agent y cherche avec `ctx_search` au lieu de lire les pages une par une.
Aujourd'hui, `ctx_fetch_and_index` prend une page. Idée reprise de
[Firecrawl](https://github.com/firecrawl/firecrawl) (AGPL-3.0) : seulement l'idée, d'après sa
description publique. Aucun code, texte, test ou nom d'outil n'en est repris (voir
[CLEAN-ROOM.md](../../CLEAN-ROOM.md)).

## Partie 1 : explorer un site (léger, intégré)
Un nouvel outil MCP, `ctx_crawl` :
- **Entrée :** une URL de départ, `max_pages` (50 par défaut, 500 au plus), `max_depth`
  (3 par défaut), un préfixe de chemin facultatif sous lequel rester (par défaut : le dossier de
  l'URL de départ, par exemple `/docs/`), `ttl_hours` comme `ctx_fetch_and_index`.
- **Quelles pages :** d'abord le `sitemap.xml` du site s'il liste des pages sous le préfixe,
  sinon les liens de chaque page, en largeur d'abord. Même origine seulement (schéma, hôte,
  port) ; les `#fragments` et les URL en double sont ignorés ; seules les pages `text/html` et
  `text/plain` sont gardées.
- **Politesse :** `robots.txt` lu une fois par exploration et appliqué à chaque page, y compris
  son `Crawl-delay` ; une requête à la fois, espacées d'au moins 250 ms ; le User-Agent, les
  limites de taille et la protection SSRF actuels (pas d'adresses privées ou locales,
  revérifiées après chaque redirection).
- **Indexation :** chaque page devient sa propre source, étiquetée par son URL, avec la même
  conversion HTML vers texte et le même découpage que `ctx_fetch_and_index`. Une page déjà
  indexée et pas expirée est sautée : relancer l'exploration ne télécharge que ce qui manque.
- **Sortie :** un court rapport (pages indexées, sautées et pourquoi, les premiers titres),
  jamais les pages elles-mêmes. L'exploration s'arrête à `max_pages`, ou au bout de 5 minutes,
  et le dit.
- **Où ça tourne :** dans le serveur MCP, et sur le serveur d'équipe partagé (il n'a pas besoin
  des fichiers locaux) : une équipe explore un site une seule fois pour tout le monde.

## Partie 2 : les pages qui ont besoin de JavaScript (en option)
Certains sites n'affichent rien sans JavaScript. Avec `"render": "browser"` dans un nouveau
réglage `web.json` (Settings du dashboard), les pages sont ouvertes dans un navigateur sans
interface avant la conversion.
- **Navigateur :** le Chrome ou l'Edge déjà installé sur la machine, piloté avec
  `playwright-core` (Apache-2.0), qui ne télécharge rien de lui-même. Pas de navigateur trouvé :
  la page est récupérée comme aujourd'hui, et le rapport le dit.
- **Désactivé par défaut :** c'est lent, lourd, et ça exécute le code du site. Prévu pour le
  serveur d'équipe plutôt que pour la machine de chaque développeur.
- **Sécurité :** le navigateur bloque les requêtes vers les adresses privées et locales comme
  le fait le téléchargement simple ; téléchargements et fenêtres surgissantes refusés ; chaque
  page a une limite de temps.

## Laissé de côté
L'extraction structurée selon un schéma : l'agent le fait déjà bien à partir de ce que renvoie
`ctx_search`.

## Décisions du mainteneur
1. Limites par défaut : 50 pages, profondeur 3, 500 pages au plus.
2. Partie 2 seulement sur le serveur d'équipe, pas dans le binaire autonome : c'est le serveur
   qui fait les calculs lourds.

## Étapes
1. **Fait.** `src/web/crawl.ts` : lecture du sitemap, extraction des liens, file d'attente avec les
   limites, robots.txt et délai ; tests avec un site de test local (sans réseau).
2. **Fait.** `ctx_crawl` dans le serveur MCP et le serveur partagé ; doc EN/FR ; tableau de compatibilité.
3. **Fait.** Rendu par navigateur (`web.json`, `src/web/browser.ts`), sur le serveur d'équipe seulement.
